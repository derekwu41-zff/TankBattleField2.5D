'use strict';
// 测试辅助：模拟浏览器 codec.js 的行为——解码服务端二进制帧、编码客户端上行帧。
const { decodeFrame, encodeFrame } = require('../dist/network/BinaryProtocol');
const P = require('../dist/network/Protocol');

/** Buffer/字符串 -> {type, data} envelope */
function decodeSent(payload) {
  if (typeof payload === 'string') return JSON.parse(payload);
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const env = decodeFrame(buf);
  if (!env) throw new Error('decodeFrame returned null (len=' + buf.length + ')');
  return env;
}

/** 编码客户端上行帧（input 走紧凑二进制，其余走 typeId+JSON） */
function encodeClient(type, data) {
  return encodeFrame(type, data);
}

module.exports = { decodeSent, encodeClient };
