// Sliding-window rate limiter on a Redis sorted set (one member per counted hit).
// The hit is reserved before the guarded work runs, so parallel requests cannot
// all pass the check. Callers release() hits that should not count.

const crypto = require('crypto');
const net = require('net');
const redis = require('./redis');

const LIMITS = {
  login: { limit: 5, windowSec: 15 * 60 },
  visit: { limit: 20, windowSec: 60 },
  vault: { limit: 30, windowSec: 60 },
  steam: { limit: 5, windowSec: 15 * 60 }
};

// One IPv6 subscriber usually holds a whole /64, so the prefix is the client.
function network(ip) {
  const address = ip.split('%')[0];
  if (!net.isIPv6(address)) return ip;
  const [head, tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  // IPv4-mapped addresses (::ffff:a.b.c.d) share one /64, so keep each IPv4 client apart.
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return groups.slice(6)
      .flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255])
      .join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

// Raw IPs are never stored.
function clientId(req) {
  const ip = String(req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown');
  return crypto
    .createHmac('sha256', process.env.VAULT_SESSION_SECRET || 'ta13-rate-limit')
    .update(network(ip))
    .digest('hex')
    .slice(0, 16);
}

// Throws when Redis is unavailable; the caller decides to fail open or closed.
async function hit(scope, req) {
  const { limit, windowSec } = LIMITS[scope];
  const windowMs = windowSec * 1000;
  const key = `ta13_rl:${scope}:${clientId(req)}`;
  const now = Date.now();
  const member = `${now}-${crypto.randomBytes(8).toString('hex')}`;
  const [, , count, oldest] = await redis.pipeline(
    [
      ['ZREMRANGEBYSCORE', key, '0', String(now - windowMs)],
      ['ZADD', key, String(now), member],
      ['ZCARD', key],
      ['ZRANGE', key, '0', '0', 'WITHSCORES'],
      ['PEXPIRE', key, String(windowMs)]
    ],
    { atomic: true }
  );
  const release = () => redis.command('ZREM', key, member).catch(() => {});
  if (Number(count) <= limit) return { allowed: true, release };

  // Blocked requests must not extend the lockout or grow the set.
  await release();
  const since = Number(oldest?.[1]) || now;
  const retryAfter = Math.max(1, Math.ceil((since + windowMs - now) / 1000));
  return { allowed: false, retryAfter, release };
}

module.exports = { hit, clientId };
