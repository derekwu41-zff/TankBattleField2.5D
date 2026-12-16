import * as crypto from 'node:crypto';
import type { DatabaseService, PlayerRow } from '../database/Database';

/**
 * 匿名身份认证。客户端不能自造凭证；服务端只保存 token 的 sha256 哈希。
 * 依据 tank.txt §3：首次注册发 token，重连凭 playerId+authToken 验证。
 */
export class AuthService {
  constructor(private db: DatabaseService) {}

  private hash(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /** 生成足够强度的随机凭证（32 字节），只把哈希交给调用方存库。 */
  issueToken(): { token: string; hash: string } {
    const token = crypto.randomBytes(32).toString('hex');
    return { token, hash: this.hash(token) };
  }

  register(nickname: string, now: number): { playerId: string; authToken: string } {
    const clean = String(nickname ?? '').trim().slice(0, 20) || 'Player';
    const playerId = crypto.randomUUID();
    const { token, hash } = this.issueToken();
    const row: PlayerRow = {
      id: playerId,
      nickname: clean,
      auth_token_hash: hash,
      total_kills: 0,
      total_deaths: 0,
      longest_survival_ms: 0,
      created_at: now,
      last_login_at: now,
    };
    this.db.createPlayer(row);
    return { playerId, authToken: token };
  }

  /** 返回玩家行表示凭证有效，否则 null。 */
  authenticate(playerId: string, authToken: string, now: number): PlayerRow | null {
    if (!playerId || !authToken) return null;
    const row = this.db.getPlayer(playerId);
    if (!row) return null;
    const provided = this.hash(String(authToken));
    // 用时间恒定比较，避免时序侧信道
    if (!timingSafeEqualHex(provided, row.auth_token_hash)) return null;
    this.db.updateLastLogin(playerId, now);
    return row;
  }
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}
