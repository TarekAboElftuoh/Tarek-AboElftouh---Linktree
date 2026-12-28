// Upstash Redis REST client. Every failure throws, so "key missing" (null) and
// "Redis unavailable" are never confused. Response bodies are never logged.

const TIMEOUT_MS = 3000;

function config() {
  let url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  let token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url) {
    const raw = process.env.KV_URL || process.env.REDIS_URL || process.env.UPSTASH_REDIS_URL;
    if (raw) {
      try {
        const parsed = new URL(raw);
        url = `https://${parsed.hostname}`;
        if (!token && parsed.password) token = parsed.password;
      } catch (_) {}
    }
  }
  if (url) {
    url = url.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//.test(url)) url = `https://${url}`;
  }
  return { url, token };
}

async function call(path, body) {
  const { url, token } = config();
  if (!url || !token) throw new Error('redis_unconfigured');
  const res = await fetch(url + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`redis_http_${res.status}`);
  return res.json();
}

async function command(...args) {
  const reply = await call('', args);
  if (!reply || reply.error) throw new Error('redis_command_failed');
  return reply.result;
}

// atomic: true uses /multi-exec. Per-command errors arrive with HTTP 200.
async function pipeline(commands, { atomic = false } = {}) {
  const replies = await call(atomic ? '/multi-exec' : '/pipeline', commands);
  if (!Array.isArray(replies) || replies.some((r) => r.error)) {
    throw new Error('redis_pipeline_failed');
  }
  return replies.map((r) => r.result);
}

function mget(...keys) {
  return command('MGET', ...keys);
}

// Stored JSON may be corrupt or absent; both read as null.
function parseJson(value) {
  if (typeof value !== 'string') return value ?? null;
  try {
    return JSON.parse(value);
  } catch (_) {
    return null;
  }
}

module.exports = { command, pipeline, mget, parseJson };
