const auth = require('./_lib/auth');
const rateLimit = require('./_lib/rate-limit');
const redis = require('./_lib/redis');
const { fail, methodNotAllowed, rateLimited } = require('./_lib/cors');
const { readBody } = require('./_lib/validation');
const { isNonSteam } = require('./_lib/steam-filter');
const { within, keepAlive } = require('./_lib/steam-deadline');

const STEAM_ID_64 = '76561198992776973';
const STEAM_ACCOUNT_ID = '1032511245';
const PUSH_KEY = 'ta13_steam_push';
const CACHE_KEY = 'ta13_steam_live_cache';
const LAST_KEY = 'ta13_steam_last_good';
const LAST_SECONDS = 120;
const PUBLIC_CACHE = 'public, s-maxage=15, stale-while-revalidate=30';
const LIVE_HEADER = 'X-TA13-Steam-Live';
const STATUSES = ['offline', 'away', 'online', 'in-game'];
const CACHE_SOURCES = ['api', 'xml', 'mini'];
const CONFIRMED_SOURCES = ['api', 'mini'];
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function clean(value) {
  if (typeof value !== 'string') return null;
  const text = value
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
      if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? match;
      const hex = entity[1].toLowerCase() === 'x';
      const code = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return text || null;
}

function result(status, game, details, source) {
  const name = clean(game);
  const filtered = status === 'in-game' && isNonSteam(name);
  const playing = status === 'in-game' && !filtered;
  return {
    ok: true,
    status: filtered ? 'online' : status,
    game: playing ? name : null,
    details: playing ? clean(details) : null,
    source,
    updatedAt: new Date().toISOString()
  };
}

async function get(url, signal, headers) {
  const res = await fetch(url, {
    signal,
    redirect: headers ? 'error' : 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ta13-status)', ...headers }
  });
  if (!res.ok) throw new Error(`http_${res.status}`);
  return res;
}

// Each source throws when it cannot tell, so a real "offline" stays distinct.
async function fromApi(signal) {
  const key = process.env.STEAM_API_KEY?.trim();
  if (!key) throw new Error('no_key');
  const res = await get(
    'https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/' +
      `?steamids=${STEAM_ID_64}`,
    AbortSignal.any([signal, AbortSignal.timeout(850)]), { 'x-webapi-key': key }
  );
  const player = (await res.json())?.response?.players?.[0];
  if (!player || (player.steamid !== undefined && player.steamid !== STEAM_ID_64)) {
    throw new Error('no_player');
  }
  const game = clean(player.gameextrainfo);
  if (game || (typeof player.gameid === 'string' && /^[1-9]\d*$/.test(player.gameid))) {
    return result('in-game', player.gameextrainfo, null, 'api');
  }
  const state = player.personastate;
  if (!Number.isInteger(state) || state < 0 || state > 6
      || (state === 0 && player.communityvisibilitystate === 1)) {
    throw new Error('unrecognized');
  }
  const status = state === 0 ? 'offline' : (state === 3 || state === 4) ? 'away' : 'online';
  return result(status, null, null, 'api');
}

async function fromXml(signal) {
  const xml = await (await get(`https://steamcommunity.com/profiles/${STEAM_ID_64}?xml=1`, signal)).text();
  const tag = (name) => xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i'))?.[1];
  const rawState = clean(tag('onlineState'))?.toLowerCase();
  const stateMessage = clean(tag('stateMessage'));
  const state = rawState === 'snooze' || (rawState === 'online' && /\b(away|snooze)\b/i.test(stateMessage || ''))
    ? 'away'
    : rawState;
  const hidden = clean(tag('visibilityState')) === '1';
  if (hidden && (state === 'offline' || !STATUSES.includes(state))) throw new Error('private');
  if (!STATUSES.includes(state)) throw new Error('unrecognized');
  // Only the current game: the profile also lists <gameName> under most played.
  const current = tag('inGameInfo')?.match(/<gameName>([\s\S]*?)<\/gameName>/i)?.[1];
  const message = stateMessage?.match(/in-game\s+(.+)$/i)?.[1];
  return result(state, current || message || null, null, 'xml');
}

async function fromMini(signal) {
  const html = await (await get(`https://steamcommunity.com/miniprofile/${STEAM_ACCOUNT_ID}`, signal)).text();
  const classes = new Set(Array.from(html.matchAll(/<[^>]+\sclass=(?:"([^"]*)"|'([^']*)')/gi))
    .flatMap((match) => (match[1] ?? match[2]).toLowerCase().split(/\s+/)));
  const field = (name) => html.match(new RegExp(
    `<(span|div)\\b[^>]*\\sclass=["'](?:[^"']*\\s)?${name}(?=\\s|["'])[^"']*["'][^>]*>([\\s\\S]*?)</\\1>`, 'i'
  ))?.[2];
  const friendStatus = clean(field('friend_status_online')) || clean(field('friend_status_away')) || '';
  let status = null;
  if (classes.has('border_color_in-game') || classes.has('miniprofile_gamesection')) status = 'in-game';
  else if (classes.has('friend_status_away') || classes.has('friend_status_snooze')
      || classes.has('away') || classes.has('snooze') || classes.has('awayorsnooze')
      || /\b(away|snooze)\b/i.test(friendStatus)) status = 'away';
  else if (classes.has('border_color_online') || classes.has('friend_status_online')) status = 'online';
  else if (classes.has('border_color_offline') || classes.has('friend_status_offline')) status = 'offline';
  if (!status) throw new Error('unrecognized');
  return result(status, field('miniprofile_game_?name'), field('rich_presence'), 'mini');
}

function warn(source, error) {
  const reason = /^(?:http_\d{3}|no_player|unrecognized)$/.test(error?.message) ? error.message
    : ['AbortError', 'TimeoutError'].includes(error?.name) ? error.name : 'unknown';
  console.warn(`steam-status: ${source} failed (${reason})`);
  return null;
}

async function fetchUpstream(lastGood, signal) {
  const api = await fromApi(signal).catch((error) => (error.message === 'no_key' ? null : warn('api', error)));
  if (api) return api;
  let hidden = false;
  const [xml, mini] = await Promise.all([
    fromXml(signal).catch((error) => { hidden = error.message === 'private'; return null; }),
    fromMini(signal).catch((error) => warn('miniprofile', error))
  ]);
  // A private profile hides presence, so the miniprofile's "offline" proves nothing.
  if (mini) return hidden && mini.status === 'offline' ? null : mini;
  // The client drops old timestamps, so restate it here; Redis keeps the real one.
  if (lastGood) return restate(lastGood);
  // Steam caches the XML for up to an hour: too old to confirm "offline" or a running game.
  return xml?.status === 'online' || xml?.status === 'away' ? xml : null;
}

function restate(lastGood) {
  return lastGood && { ...lastGood, updatedAt: new Date().toISOString(), confirmedAt: lastGood.updatedAt };
}

async function remember(payload) {
  const value = JSON.stringify(payload);
  const writes = [redis.command('SET', CACHE_KEY, value, 'EX', '20')];
  if (CONFIRMED_SOURCES.includes(payload.source)) {
    writes.push(redis.command('SET', LAST_KEY, value, 'EX', String(LAST_SECONDS)));
  }
  await Promise.allSettled(writes);
}

function readStored(value, sources, maxAge) {
  const data = redis.parseJson(value);
  if (data?.ok !== true || !STATUSES.includes(data.status) || !sources.includes(data.source)
      || typeof data.updatedAt !== 'string') return null;
  const age = Date.now() - Date.parse(data.updatedAt);
  if (!Number.isFinite(age) || age < -5000 || age > maxAge) return null;
  return {
    ok: true,
    status: data.status,
    game: data.status === 'in-game' && typeof data.game === 'string' ? data.game.slice(0, 120) : null,
    details: data.status === 'in-game' && typeof data.details === 'string' ? data.details.slice(0, 120) : null,
    source: data.source,
    updatedAt: data.updatedAt
  };
}

async function read(req, res) {
  res.setHeader('Vary', LIVE_HEADER);
  const stored = await within(500, () => redis.mget(PUSH_KEY, CACHE_KEY, LAST_KEY));
  const [push, cache, last] = Array.isArray(stored) ? stored : [];
  let payload = readStored(push, ['push'], 150_000) || readStored(cache, CACHE_SOURCES, 20_000);
  const fetched = !payload;
  if (!payload) {
    const lastGood = readStored(last, CONFIRMED_SOURCES, LAST_SECONDS * 1000);
    const upstream = await within(1800, (signal) => fetchUpstream(lastGood, signal));
    payload = upstream === undefined ? restate(lastGood) : upstream;
    // Prefer a local update that arrived while Steam was answering.
    const latest = await within(250, () => redis.mget(PUSH_KEY));
    const fresh = readStored(latest?.[0], ['push'], 150_000);
    if (fresh) return res.status(200).json(fresh);
    if (!payload) return fail(res, 503, 'unavailable');
  }
  if (payload.source !== 'push' && req.headers[LIVE_HEADER.toLowerCase()] !== '1') {
    res.setHeader('Cache-Control', PUBLIC_CACHE);
  }
  const response = res.status(200).json(payload);
  if (fetched && !payload.confirmedAt) keepAlive(remember(payload));
  return response;
}

// No Origin check: the sync script is not a browser and authenticates by token.
async function push(req, res) {
  const expected = (process.env.STEAM_SYNC_TOKEN || '').trim();
  const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const provided = header.match(/^Bearer\s+(\S+)$/i)?.[1] || '';
  let attempt;
  try { attempt = await rateLimit.hit('steam', req); }
  catch (_) { return fail(res, 503, 'unavailable'); }
  if (!attempt.allowed) return rateLimited(res, attempt.retryAfter);
  // Fails closed with 401 when the token is unset, as phase 0.5 did.
  if (!auth.safeEqual(provided, expected)) return fail(res, 401, 'unauthorized');
  await attempt.release();

  const body = readBody(req);
  if (body.error) return fail(res, body.status, body.error);
  const { status, game, details } = body.value;
  const optionalText = (v) => v === undefined || v === null || typeof v === 'string';
  const knownKeys = Object.keys(body.value).every((k) => ['status', 'game', 'details'].includes(k));
  if (!knownKeys || !STATUSES.includes(status) || !optionalText(game) || !optionalText(details)) {
    return fail(res, 400, 'bad_request');
  }
  try {
    const payload = JSON.stringify(result(status, game, details, 'push'));
    await redis.pipeline([
      ['SET', PUSH_KEY, payload, 'EX', '150'],
      ['SET', CACHE_KEY, 'null', 'EX', '1'],
      ['SET', LAST_KEY, 'null', 'EX', '1'],
    ], { atomic: true });
  } catch (_) {
    return fail(res, 503, 'unavailable');
  }
  return res.status(200).json({ ok: true });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') return read(req, res);
  if (req.method === 'POST') return push(req, res);
  return methodNotAllowed(res, 'GET, POST');
};
