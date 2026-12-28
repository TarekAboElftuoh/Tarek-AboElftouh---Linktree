// Same-origin policy plus the small response helpers every handler shares.
// No wildcard is ever sent. Only allowlisted origins are echoed back.

const ALLOWED = new Set(['https://ta13.online', 'https://www.ta13.online']);
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (ALLOWED.has(origin)) return true;
  // Same host covers Vercel preview deployments.
  if (req.headers.host && origin === `https://${req.headers.host}`) return true;
  return process.env.VERCEL_ENV === 'development' && LOCAL.test(origin);
}

function fail(res, status, error) {
  return res.status(status).json({ ok: false, error });
}

function methodNotAllowed(res, allow) {
  res.setHeader('Allow', allow);
  return fail(res, 405, 'method_not_allowed');
}

function rateLimited(res, retryAfter) {
  res.setHeader('Retry-After', String(retryAfter));
  return fail(res, 429, 'rate_limited');
}

// Sets no-store and CORS headers. Returns true when the request is already answered.
// Every POST/DELETE must carry an allowed Origin.
function guard(req, res, methods) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Origin');
  const allowed = originAllowed(req);
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  if (req.method === 'OPTIONS' && allowed) {
    res.setHeader('Access-Control-Allow-Methods', methods.join(', '));
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
    return true;
  }
  if (!methods.includes(req.method)) {
    methodNotAllowed(res, methods.join(', '));
    return true;
  }
  if (req.method !== 'GET' && !allowed) {
    fail(res, 403, 'forbidden_origin');
    return true;
  }
  return false;
}

module.exports = { guard, fail, methodNotAllowed, rateLimited, originAllowed };
