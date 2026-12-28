// Strict request-body schemas. Parsers return { value } or { status, error }.

const BODY_LIMIT = 32 * 1024;
const CAPS = { title: 60, subtitle: 80, url: 300, bioQuote: 90, pin: 256 };
const FEATURES = [
  'discordStatusEnabled',
  'codingEnabled',
  'streamEnabled',
  'githubEnabled',
  'psnEnabled'
];
const SPOTIFY_MODES = ['auto', 'always', 'compact', 'hidden'];
const LINK_GROUPS = ['message', 'follow', 'play'];
const bad = { status: 400, error: 'bad_request' };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOnly = (obj, keys) => Object.keys(obj).every((k) => keys.includes(k));

function readBody(req) {
  let body;
  try {
    // Vercel's req.body getter throws on malformed JSON.
    body = req.body;
    if (Buffer.isBuffer(body)) body = body.toString('utf8');
    const size = typeof body === 'string' ? body : JSON.stringify(body ?? null);
    if (Buffer.byteLength(size) > BODY_LIMIT) return { status: 413, error: 'payload_too_large' };
    if (typeof body === 'string') body = JSON.parse(body);
  } catch (_) {
    return bad;
  }
  return isObject(body) ? { value: body } : bad;
}

function safeUrl(value) {
  if (typeof value !== 'string' || !value || value.length > CAPS.url) return false;
  // URL() silently strips whitespace and control characters, so reject them first.
  if (/[\u0000-\u0020\u007f]/.test(value)) return false;
  try {
    const { protocol, username, password } = new URL(value);
    if (username || password) return false;
    return protocol === 'https:' || protocol === 'mailto:';
  } catch (_) {
    return false;
  }
}

function defaultGroup({ id, group }) {
  if (LINK_GROUPS.includes(group)) return group;
  if (['card-whatsapp', 'card-telegram', 'card-gmail'].includes(id)) return 'message';
  if (['card-discord', 'card-steam', 'card-playstation'].includes(id)) return 'play';
  return 'follow';
}

function cleanTitle(value) {
  if (typeof value !== 'string' || /[<>\p{Cc}]/u.test(value)) return null;
  const title = value.trim();
  return title && title.length <= CAPS.title ? title : null;
}

// The submitted index orders legacy payloads and breaks ties for explicit ranks.
function mergeLinks(items, base, previous = []) {
  if (!Array.isArray(items) || items.length !== base.length) return null;
  const remaining = new Map(base.map((link) => [link.id, link]));
  const savedGroups = new Map(previous.map(({ id, group }) => [id, group]));
  const merged = [];
  for (const [index, item] of items.entries()) {
    const original = isObject(item) ? remaining.get(item.id) : undefined;
    if (!original) return null;
    const title = Object.hasOwn(item, 'title') ? cleanTitle(item.title) : original.title;
    if (title === null) return null;
    const { subtitle, url, visible, group, order } = item;
    if (typeof subtitle !== 'string' || subtitle.length > CAPS.subtitle) return null;
    if (!safeUrl(url) || typeof visible !== 'boolean') return null;
    if ('group' in item && !LINK_GROUPS.includes(group)) return null;
    if ('order' in item && (!Number.isSafeInteger(order) || order < 0)) return null;
    remaining.delete(item.id);
    merged.push({
      ...original, title, subtitle, url, visible,
      group: group ?? savedGroups.get(item.id) ?? defaultGroup(original),
      order: order ?? index
    });
  }
  return merged.sort((a, b) => a.order - b.order).map((link, order) => ({ ...link, order }));
}

function resolveSpotifyMode(mode, enabled) {
  return SPOTIFY_MODES.includes(mode) ? mode : enabled === 'false' || enabled === false ? 'hidden' : 'auto';
}

function parseVaultUpdate(body, base, previous) {
  const keys = ['links', 'bioQuote', 'spotifyMode', 'spotifyEnabled', 'liveFeatures'];
  if (!Object.keys(body).length || !hasOnly(body, keys)) return bad;
  const value = {};
  if ('links' in body) {
    value.links = mergeLinks(body.links, base, previous);
    if (!value.links) return bad;
  }
  if ('bioQuote' in body) {
    if (typeof body.bioQuote !== 'string' || body.bioQuote.length > CAPS.bioQuote) return bad;
    value.bioQuote = body.bioQuote;
  }
  if ('spotifyEnabled' in body) {
    if (typeof body.spotifyEnabled !== 'boolean') return bad;
    value.spotifyMode = resolveSpotifyMode(undefined, body.spotifyEnabled);
  }
  if ('spotifyMode' in body) {
    if (!SPOTIFY_MODES.includes(body.spotifyMode)) return bad;
    if ('spotifyEnabled' in body && body.spotifyEnabled !== (body.spotifyMode !== 'hidden')) return bad;
    value.spotifyMode = body.spotifyMode;
  }
  if ('liveFeatures' in body) {
    const features = body.liveFeatures;
    // Legacy drawers can still send the retired flag during the DOM port.
    if (!isObject(features) || !hasOnly(features, [...FEATURES, 'timeEnabled'])) return bad;
    if (!FEATURES.every((name) => typeof features[name] === 'boolean')) return bad;
    if ('timeEnabled' in features && typeof features.timeEnabled !== 'boolean') return bad;
    value.liveFeatures = Object.fromEntries(FEATURES.map((name) => [name, features[name]]));
  }
  return { value };
}

function parsePin(body) {
  const { pin } = body;
  if (!hasOnly(body, ['pin']) || typeof pin !== 'string') return bad;
  return pin && pin.length <= CAPS.pin ? { value: pin } : bad;
}

function parseDeviceId(body) {
  const { deviceId } = body;
  if (!hasOnly(body, ['deviceId']) || typeof deviceId !== 'string') return bad;
  return /^[\w-]{8,64}$/.test(deviceId) ? { value: deviceId } : bad;
}

module.exports = { FEATURES, readBody, safeUrl, mergeLinks, resolveSpotifyMode, parseVaultUpdate, parsePin, parseDeviceId };
