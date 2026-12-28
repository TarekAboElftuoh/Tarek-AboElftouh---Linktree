// Unique visitors in a HyperLogLog (bounded memory). The pre-HLL SET is frozen
// and added to the count, so history survives. Reading the count needs a session.

const crypto = require('crypto');
const auth = require('./_lib/auth');
const redis = require('./_lib/redis');
const rateLimit = require('./_lib/rate-limit');
const { guard, fail, rateLimited } = require('./_lib/cors');
const { readBody, parseDeviceId } = require('./_lib/validation');

const HLL_KEY = 'ta13_visitors_hll';
const LEGACY_KEY = 'ta13_unique_visitors';
const AUTOMATION = /bot\b|crawler|spider|headless|playwright|puppeteer|selenium|curl\b|wget\b|python-requests|vercel|uptime|pingdom|statuscake|kube-probe/i;

// null means Redis could not be read.
async function readCount() {
  try {
    const [recent, legacy] = await redis.pipeline([
      ['PFCOUNT', HLL_KEY],
      ['SCARD', LEGACY_KEY]
    ]);
    return (Number(recent) || 0) + (Number(legacy) || 0);
  } catch (_) {
    return null;
  }
}

function firstForwardedIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  return typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '';
}

async function record(req, res) {
  const agent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].trim() : '';
  if (!agent || AUTOMATION.test(agent)) return res.status(200).json({ ok: true, skipped: 'bot' });

  const session = await auth.verifySession(req);
  if (session === 'ok') return res.status(200).json({ ok: true, skipped: 'owner' });
  const salt = process.env.VAULT_SESSION_SECRET;
  if (session === 'unavailable' || !salt) return fail(res, 503, 'unavailable');

  const body = readBody(req);
  if (body.error) return fail(res, body.status, body.error);
  const deviceId = parseDeviceId(body.value);
  if (deviceId.error) return fail(res, deviceId.status, deviceId.error);

  try {
    const attempt = await rateLimit.hit('visit', req);
    if (!attempt.allowed) return rateLimited(res, attempt.retryAfter);
  } catch (_) {
    // Not ok:true, or the client would mark this visit as recorded and never retry.
    return fail(res, 503, 'unavailable');
  }

  const forwarded = firstForwardedIp(req);
  const realIp = typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'].trim() : '';
  const direct = realIp || req.socket?.remoteAddress || '';
  const ip = (realIp || forwarded || direct).toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
  const ua = agent.toLowerCase().replace(/\/\d[\w.-]*/g, '').replace(/\s+/g, ' ').trim();
  const id = crypto.createHmac('sha256', salt)
    .update(JSON.stringify(['ta13-visit', ip, ua]))
    .digest('hex');
  const legacyId = crypto.createHash('sha256')
    .update(`${deviceId.value}_${forwarded || direct || 'noip'}`).digest('hex').slice(0, 24);
  try {
    // A visitor already in the legacy SET must not be added a second time.
    if (Number(await redis.command('SISMEMBER', LEGACY_KEY, legacyId)) === 0) {
      await redis.command('PFADD', HLL_KEY, id);
    }
  } catch (_) {
    return fail(res, 503, 'unavailable');
  }

  return res.status(200).json({ ok: true });
}

module.exports = async (req, res) => {
  if (guard(req, res, ['GET', 'POST', 'DELETE'])) return undefined;
  if (req.method === 'POST') return record(req, res);

  const session = await auth.verifySession(req);
  if (session === 'unauthorized') return fail(res, 401, 'unauthorized');
  if (session !== 'ok') return fail(res, 503, 'unavailable');

  if (req.method === 'GET') {
    const count = await readCount();
    return count === null ? fail(res, 503, 'unavailable') : res.status(200).json({ ok: true, count });
  }

  try {
    await redis.command('DEL', HLL_KEY, LEGACY_KEY, 'ta13_total_visitors');
  } catch (_) {
    return fail(res, 503, 'unavailable');
  }
  return res.status(200).json({ ok: true, count: 0 });
};
