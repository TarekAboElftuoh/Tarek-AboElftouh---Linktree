// GET: public link and settings overlay. POST: vault-only save.
// data/links.json is the base; Redis holds one overlay stamped with the base hash,
// so a git edit always wins over an older vault edit.

const crypto = require('crypto');
const baseLinks = require('../data/links.json');
const auth = require('./_lib/auth');
const redis = require('./_lib/redis');
const rateLimit = require('./_lib/rate-limit');
const { guard, fail, rateLimited } = require('./_lib/cors');
const { FEATURES, readBody, mergeLinks, resolveSpotifyMode, parseVaultUpdate } = require('./_lib/validation');

const KEYS = {
  overlay: 'ta13_links_overlay',
  bio: 'ta13_bio_quote',
  spotify: 'ta13_spotify_enabled',
  spotifyMode: 'ta13_spotify_mode',
  features: 'ta13_live_features'
};
const DEFAULT_REPO = 'TarekAboElftuoh/Tarek-AboElftouh---Linktree';
const BASE = crypto.createHash('sha256').update(JSON.stringify(baseLinks)).digest('hex').slice(0, 12);

function features(stored) {
  const saved = redis.parseJson(stored);
  return Object.fromEntries(
    FEATURES.map((name) => [name, typeof saved?.[name] === 'boolean' ? saved[name] : true])
  );
}

function readOverlay(rawOverlay) {
  const overlay = redis.parseJson(rawOverlay);
  // Revalidate persisted titles and fill in bundled titles for legacy overlays.
  return overlay?.base === BASE ? mergeLinks(overlay.items, baseLinks) : null;
}

async function read(res) {
  let values;
  try {
    values = await redis.mget(KEYS.overlay, KEYS.bio, KEYS.spotify, KEYS.features, KEYS.spotifyMode);
  } catch (_) {
    return fail(res, 503, 'unavailable');
  }
  if (!Array.isArray(values) || values.length !== Object.keys(KEYS).length) {
    return fail(res, 503, 'unavailable');
  }
  const [rawOverlay, bio, spotify, rawFeatures, mode] = values;
  const spotifyMode = resolveSpotifyMode(mode, spotify);
  return res.status(200).json({
    ok: true,
    base: BASE,
    links: readOverlay(rawOverlay),
    bioQuote: typeof bio === 'string' ? bio : '',
    spotifyMode,
    spotifyEnabled: spotifyMode !== 'hidden',
    liveFeatures: features(rawFeatures)
  });
}

async function saveToRedis(update) {
  const commands = [];
  if (update.links) {
    commands.push(['SET', KEYS.overlay, JSON.stringify({ base: BASE, items: update.links })]);
  }
  if ('bioQuote' in update) commands.push(['SET', KEYS.bio, update.bioQuote]);
  if ('spotifyMode' in update) {
    commands.push(['SET', KEYS.spotifyMode, update.spotifyMode]);
    commands.push(['SET', KEYS.spotify, String(update.spotifyMode !== 'hidden')]);
  }
  if (update.liveFeatures) {
    commands.push(['SET', KEYS.features, JSON.stringify(update.liveFeatures)]);
  }
  try {
    const replies = await redis.pipeline(commands, { atomic: true });
    return replies.length === commands.length && replies.every((reply) => reply === 'OK');
  } catch (_) {
    return false;
  }
}

async function commitToGitHub(links) {
  const token = process.env.GITHUB_TOKEN;
  if (!token || !links) return 'skipped';
  const repo = process.env.GITHUB_REPO || DEFAULT_REPO;
  const url = `https://api.github.com/repos/${repo}/contents/data/links.json`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Linktree-Vault-Sync'
  };
  try {
    const current = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
    if (!current.ok && current.status !== 404) return 'failed';
    const sha = current.ok ? (await current.json()).sha : undefined;
    const res = await fetch(url, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        message: 'chore: Update platform links from Admin Vault',
        content: Buffer.from(`${JSON.stringify(links, null, 2)}\n`).toString('base64'),
        sha
      })
    });
    return res.ok ? 'saved' : 'failed';
  } catch (_) {
    return 'failed';
  }
}

async function write(req, res) {
  const session = await auth.verifySession(req);
  if (session === 'unauthorized') return fail(res, 401, 'unauthorized');
  if (session === 'unavailable') return fail(res, 503, 'unavailable');

  try {
    const attempt = await rateLimit.hit('vault', req);
    if (!attempt.allowed) return rateLimited(res, attempt.retryAfter);
  } catch (_) {
    return fail(res, 503, 'unavailable');
  }

  const body = readBody(req);
  if (body.error) return fail(res, body.status, body.error);
  // Everything is validated before anything is written.
  const update = parseVaultUpdate(body.value, baseLinks);
  if (update.error) return fail(res, update.status, update.error);
  if (update.value.links && body.value.links.some((link) => !Object.hasOwn(link, 'group'))) {
    try {
      const [rawOverlay] = await redis.mget(KEYS.overlay);
      const previous = readOverlay(rawOverlay);
      if (previous) update.value.links = mergeLinks(body.value.links, baseLinks, previous);
    } catch (_) {
      // A legacy payload cannot restore previously saved groups on its own.
      return fail(res, 503, 'unavailable');
    }
  }

  if (!await saveToRedis(update.value)) return fail(res, 503, 'unavailable');
  const mirror = await commitToGitHub(update.value.links);
  return res.status(200).json({ ok: true, saved: { redis: true, github: mirror === 'saved' }, mirror });
}

module.exports = async (req, res) => {
  if (guard(req, res, ['GET', 'POST'])) return undefined;
  return req.method === 'GET' ? read(res) : write(req, res);
};
