// Vault session: HMAC-SHA256 signed __Host- cookie, revocable by jti.
// Token format "<issuedMs>:<jti>.<signature>" is shared with api/vault-session.js.

const crypto = require('crypto');
const redis = require('./redis');

const COOKIE_NAME = '__Host-ta13_vault_session';
const SESSION_TTL = 60 * 60;
const COOKIE_FLAGS = 'Path=/; HttpOnly; Secure; SameSite=Strict';

// HMAC both sides to a fixed length so timingSafeEqual never leaks length.
function safeEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) {
    return false;
  }
  const key = crypto.randomBytes(32);
  const a = crypto.createHmac('sha256', key).update(provided, 'utf8').digest();
  const b = crypto.createHmac('sha256', key).update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function sign(value) {
  return crypto
    .createHmac('sha256', process.env.VAULT_SESSION_SECRET)
    .update(value)
    .digest('base64url');
}

function createSession(res) {
  const payload = `${Date.now()}:${crypto.randomBytes(16).toString('hex')}`;
  const token = `${payload}.${sign(payload)}`;
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; Max-Age=${SESSION_TTL}; ${COOKIE_FLAGS}`);
}

function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Max-Age=0; ${COOKIE_FLAGS}`);
}

// Signature and age only. Returns { jti, expiresAt } or null.
function readSession(req) {
  if (!process.env.VAULT_SESSION_SECRET) return null;
  const token = String(req.headers.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`))
    ?.slice(COOKIE_NAME.length + 1);
  if (!token) return null;
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  if (!safeEqual(token.slice(dot + 1), sign(payload))) return null;
  const [issuedRaw, jti] = payload.split(':');
  const expiresAt = Number(issuedRaw) + SESSION_TTL * 1000;
  if (!jti || !Number.isFinite(expiresAt) || Date.now() >= expiresAt) return null;
  return { jti, expiresAt };
}

const revokedKey = (jti) => `ta13_revoked:${jti}`;

// Full check: 'ok' | 'unauthorized' | 'unavailable'. Fails closed when Redis is down.
async function verifySession(req) {
  const session = readSession(req);
  if (!session) return 'unauthorized';
  try {
    const revoked = await redis.command('EXISTS', revokedKey(session.jti));
    return Number(revoked) === 0 ? 'ok' : 'unauthorized';
  } catch (_) {
    return 'unavailable';
  }
}

// Only a validly signed, unexpired token is written, so the key space stays bounded.
async function revokeSession(req) {
  const session = readSession(req);
  if (!session) return;
  const ttl = Math.max(1, Math.ceil((session.expiresAt - Date.now()) / 1000));
  await redis.command('SET', revokedKey(session.jti), '1', 'EX', String(ttl));
}

module.exports = { safeEqual, createSession, clearSession, readSession, verifySession, revokeSession };
