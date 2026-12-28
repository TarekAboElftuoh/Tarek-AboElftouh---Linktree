// POST { pin } -> session cookie. DELETE -> revoke and clear it.
// GET /api/vault-session reports whether a session cookie is valid.

const auth = require('./_lib/auth');
const rateLimit = require('./_lib/rate-limit');
const { guard, fail, rateLimited } = require('./_lib/cors');
const { readBody, parsePin } = require('./_lib/validation');

async function login(req, res) {
  if (!process.env.VAULT_PIN || !process.env.VAULT_SESSION_SECRET) {
    return fail(res, 503, 'unavailable');
  }
  const body = readBody(req);
  if (body.error) return fail(res, body.status, body.error);
  const pin = parsePin(body.value);
  if (pin.error) return fail(res, pin.status, pin.error);

  // The attempt is counted before the PIN is compared and released on success,
  // so only failures accumulate. No Redis means no login.
  let attempt;
  try {
    attempt = await rateLimit.hit('login', req);
  } catch (_) {
    return fail(res, 503, 'unavailable');
  }
  if (!attempt.allowed) return rateLimited(res, attempt.retryAfter);

  if (!auth.safeEqual(pin.value, process.env.VAULT_PIN)) return fail(res, 401, 'unauthorized');

  await attempt.release();
  try {
    await auth.revokeSession(req);
  } catch (_) {
    return fail(res, 503, 'unavailable');
  }
  auth.createSession(res);
  return res.status(200).json({ ok: true });
}

async function logout(req, res) {
  auth.clearSession(res);
  try {
    await auth.revokeSession(req);
  } catch (_) {
    // The browser cookie is gone, but a copied token could not be revoked.
    return fail(res, 503, 'unavailable');
  }
  return res.status(200).json({ ok: true });
}

module.exports = async (req, res) => {
  if (guard(req, res, ['POST', 'DELETE'])) return undefined;
  return req.method === 'POST' ? login(req, res) : logout(req, res);
};
