// GET: does this cookie hold a live vault session? Signature, age and logout
// revocation are checked by _lib/auth. Fails closed (503) when Redis is down.
// `ok` is the original contract; `authenticated` mirrors it.

const auth = require('./_lib/auth');
const { guard } = require('./_lib/cors');

const REPLIES = {
  ok: [200, { ok: true, authenticated: true }],
  unauthorized: [401, { ok: false, authenticated: false, error: 'unauthorized' }],
  unavailable: [503, { ok: false, authenticated: false, error: 'unavailable' }]
};

module.exports = async (req, res) => {
  if (guard(req, res, ['GET'])) return undefined;
  const [status, body] = REPLIES[await auth.verifySession(req)];
  return res.status(status).json(body);
};
