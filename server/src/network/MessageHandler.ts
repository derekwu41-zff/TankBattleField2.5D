import type WebSocket from 'ws';
import { GameRoom } from '../game/GameRoom';
import { normalizeSkin, normalizeTankClass, TANK_CLASSES } from '../models/Player';
import type { AuthService } from '../game/AuthService';
import {
  MsgType,
  type PlayerSnapshot,
} from './Protocol';
import { decodeFrame } from './BinaryProtocol';
import type { DatabaseService } from '../database/Database';

/**
 * 消息分发：把解码后的报文路由到房间逻辑。
 * 会话规则：一个 playerId 只允许一个活动连接（后到者踢掉前者）。
 */
export class MessageHandler {
  private activeByPlayer = new Map<string, string>(); // playerId -> socketId

  constructor(
    private room: GameRoom,
    private auth: AuthService,
    private db: DatabaseService,
  ) {}

  handle(socketId: string, raw: Buffer): void {
    // V20：统一走二进制帧解码（兼容 JSON payload 的低频事件）
    const msg = decodeFrame(raw);
    if (!msg) {
      this.sendSocket(socketId, MsgType.ERROR, { reason: 'malformed_message' });
      return;
    }
    const now = Date.now();
    const data = msg.data as Record<string, unknown>;

    switch (msg.type) {
      case MsgType.REGISTER: {
        if (this.room.getPlayerBySocket(socketId)) return;
        if (this.room.isFull) {
          this.sendSocket(socketId, MsgType.ROOM_FULL, { maxPlayers: 64 });
          return;
        }
        // 同名玩家在线：拒绝进入（不写库、不断开连接），提示客户端换昵称
        const wanted = String(data.nickname ?? '').trim().slice(0, 20) || 'Player';
        if (this.room.isNicknameOnline(wanted)) {
          this.sendSocket(socketId, MsgType.ERROR, { reason: 'nickname_taken', nickname: wanted });
          return;
        }
        const { playerId, authToken } = this.auth.register(wanted, now);
        // 注册后自动绑定进房间；凭证返回给客户端持久化
        const spawn = this.room.pickInitialSpawn();
        const skin = normalizeSkin(data.skin);
        const tankClass = normalizeTankClass(data.tankClass);
        const player = GameRoom.newPlayer(spawn, wanted, socketId, skin, tankClass);
        player.id = playerId; // 使用 DB 生成的 uuid
        this.enforceSingleSession(playerId, socketId);
        this.room.bindPlayerWithStats(socketId, player, {
          totalKills: 0, totalDeaths: 0,
        });
        this.sendSocket(socketId, MsgType.AUTH_SUCCESS, {
          playerId, authToken, nickname: player.nickname,
          totalKills: 0, totalDeaths: 0,
        });
        break;
      }

      case MsgType.AUTHENTICATE: {
        if (this.room.getPlayerBySocket(socketId)) return;
        const playerId = String(data.playerId ?? '');
        const token = String(data.authToken ?? '');
        const row = this.auth.authenticate(playerId, token, now);
        if (!row) {
          this.sendSocket(socketId, MsgType.AUTH_FAILED, { reason: 'invalid_credentials' });
          return;
        }
        // 不同身份但昵称与在线玩家重名（历史数据可能存在同名账号）：同样拒绝并要求换名
        if (this.room.isNicknameOnline(row.nickname, row.id)) {
          this.sendSocket(socketId, MsgType.ERROR, { reason: 'nickname_taken', nickname: row.nickname });
          return;
        }
        if (this.room.isFull && !this.room.hasPlayer(playerId)) {
          this.sendSocket(socketId, MsgType.ROOM_FULL, { maxPlayers: 64 });
          return;
        }
        this.enforceSingleSession(playerId, socketId);
        const spawn = this.room.pickInitialSpawn();
        const skin = normalizeSkin(data.skin);
        const tankClass = normalizeTankClass(data.tankClass);
        const player = GameRoom.newPlayer(spawn, row.nickname, socketId, skin, tankClass);
        player.id = row.id;
        player.health = TANK_CLASSES[tankClass].baseHealth;
        this.room.bindPlayerWithStats(socketId, player, {
          totalKills: row.total_kills, totalDeaths: row.total_deaths,
        });
        this.sendSocket(socketId, MsgType.AUTH_SUCCESS, {
          playerId: row.id, nickname: row.nickname,
          totalKills: row.total_kills, totalDeaths: row.total_deaths,
        });
        break;
      }

      case MsgType.INPUT: {
        const p = this.room.getPlayerBySocket(socketId);
        if (p) this.room.handleInput(p, data, now);
        break;
      }

      case MsgType.SHOOT: {
        const p = this.room.getPlayerBySocket(socketId);
        if (p) this.room.handleShoot(p, now);
        break;
      }

      case MsgType.ARTILLERY: {
        const p = this.room.getPlayerBySocket(socketId);
        if (p) this.room.handleArtillery(p, now);
        break;
      }

      case MsgType.UPDATE_PROFILE: {
        const p = this.room.getPlayerBySocket(socketId);
        if (!p) break;
        const cleanNick = String(data.nickname ?? p.nickname).trim().slice(0, 20);
        if (!cleanNick) {
          this.sendSocket(socketId, MsgType.PROFILE_UPDATED, { ok: false, reason: 'empty_nickname' });
          break;
        }
        if (this.room.isNicknameOnline(cleanNick, p.id)) {
          this.sendSocket(socketId, MsgType.PROFILE_UPDATED, {
            ok: false, reason: 'nickname_taken', nickname: cleanNick,
          });
          break;
        }
        const nextClass = normalizeTankClass(data.tankClass ?? p.tankClass);
        const nextSkin = normalizeSkin(data.skin ?? p.skin);
        if (cleanNick !== p.nickname && !p.isBot) {
          this.db.updateNickname(p.id, cleanNick);
        }
        this.room.updatePlayerProfile(p, cleanNick, nextClass, nextSkin);
        this.sendSocket(socketId, MsgType.PROFILE_UPDATED, {
          ok: true, nickname: p.nickname, tankClass: p.tankClass, skin: p.skin,
        });
        break;
      }

      case MsgType.EMOTE: {
        const p = this.room.getPlayerBySocket(socketId);
        if (p) this.room.handleEmote(p, String(data.emote ?? ''), now);
        break;
      }

      case MsgType.RESPAWN: {
        const p = this.room.getPlayerBySocket(socketId);
        if (p) this.room.requestRespawn(p, now);
        break;
      }

      case MsgType.PING: {
        this.sendSocket(socketId, MsgType.PONG, { t: data.t ?? now });
        break;
      }

      case MsgType.GET_LEADERBOARD: {
        // V13：WS 榜同样返回击杀榜与存活榜各前 20，相互独立
        const top = this.db.permanentLeaderboard(20);
        const survivalTop = this.db.survivalLeaderboard(20);
        const list = top.map((r, i) => ({
          rank: i + 1, nickname: r.nickname,
          totalKills: r.total_kills, totalDeaths: r.total_deaths,
        }));
        const survival = survivalTop.map((r, i) => ({
          rank: i + 1, nickname: r.nickname, survivalMs: r.longest_survival_ms,
        }));
        this.sendSocket(socketId, MsgType.LEADERBOARD, { players: list, survival });
        break;
      }

      default:
        this.sendSocket(socketId, MsgType.ERROR, { reason: 'unknown_type', type: msg.type });
    }
  }

  onDisconnect(socketId: string): void {
    for (const [pid, sid] of this.activeByPlayer) {
      if (sid === socketId) this.activeByPlayer.delete(pid);
    }
    this.room.removeConnection(socketId);
  }

  private enforceSingleSession(playerId: string, newSocketId: string): void {
    const old = this.activeByPlayer.get(playerId);
    if (old && old !== newSocketId) this.room.kickSocket(old, 'session_replaced');
    this.activeByPlayer.set(playerId, newSocketId);
  }

  private sendSocket(socketId: string, type: string, data: unknown): void {
    this.room.sendToSocket(socketId, type, data);
  }
}
