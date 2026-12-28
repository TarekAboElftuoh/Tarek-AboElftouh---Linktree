/**
 * Pure state-resolution and Steam profile parsing helpers for steam-local-sync.js.
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function cleanText(value) {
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

function parseRegDword(output, valueName) {
  if (typeof output !== 'string' || !valueName) return 0;
  const escaped = valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = output.match(new RegExp(`${escaped}\\s+REG_DWORD\\s+0x([0-9a-fA-F]+)`, 'i'));
  return match ? parseInt(match[1], 16) : 0;
}

const AWAY_PATTERN = /\b(away|snooze)\b/i;

function parseSteamProfile(html) {
  if (typeof html !== 'string') return null;
  for (const match of html.matchAll(/<div\b[^>]*\sclass=(?:"([^"]*)"|'([^']*)')/gi)) {
    const classes = (match[1] ?? match[2]).toLowerCase().split(/\s+/);
    if (!classes.includes('profile_in_game') || !classes.includes('persona')) continue;

    if (classes.includes('in-game')) {
      const game = html.match(/<div\b[^>]*\sclass=["']profile_in_game_name["'][^>]*>([\s\S]*?)<\/div>/i)?.[1];
      return { status: 'in-game', game: cleanText(game) };
    }
    if (classes.includes('away') || classes.includes('snooze') || classes.includes('awayorsnooze')) {
      return { status: 'away', game: null };
    }
    if (classes.includes('online')) {
      const header = cleanText(html.match(/<div\b[^>]*\sclass=["']profile_in_game_header["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]);
      return { status: header && AWAY_PATTERN.test(header) ? 'away' : 'online', game: null };
    }
    if (classes.includes('offline')) return { status: 'offline', game: null };
  }
  return null;
}

function parseSteamMiniProfile(html) {
  if (typeof html !== 'string') return null;
  const classes = new Set(Array.from(html.matchAll(/<[^>]+\sclass=(?:"([^"]*)"|'([^']*)')/gi))
    .flatMap((match) => (match[1] ?? match[2]).toLowerCase().split(/\s+/)));
  const field = (name) => html.match(new RegExp(
    `<(span|div)\\b[^>]*\\sclass=["'](?:[^"']*\\s)?${name}(?=\\s|["'])[^"']*["'][^>]*>([\\s\\S]*?)</\\1>`, 'i'
  ))?.[2];
  const label = cleanText(field('friend_status_online')) || cleanText(field('friend_status_away')) || '';
  if (classes.has('border_color_in-game') || classes.has('miniprofile_gamesection')) {
    return { status: 'in-game', game: cleanText(field('miniprofile_game_?name')) };
  }
  if (classes.has('friend_status_away') || classes.has('friend_status_snooze')
      || classes.has('away') || classes.has('snooze') || classes.has('awayorsnooze')
      || AWAY_PATTERN.test(label)) {
    return { status: 'away', game: null };
  }
  if (classes.has('border_color_online') || classes.has('friend_status_online')) {
    return { status: 'online', game: null };
  }
  if (classes.has('border_color_offline') || classes.has('friend_status_offline')) {
    return { status: 'offline', game: null };
  }
  return null;
}

// The public profile alone decides whether a game shows and what it is called. Steam hides private
// games there, so the local RunningAppID never adds a game or a name of its own.
function resolveSteamState({ local, visibility }) {
  if (!local || !local.running || !local.activeUser) {
    return { status: 'offline', game: null, appId: 0 };
  }
  if (!visibility) return null;
  if (visibility.status === 'offline') {
    return { status: 'offline', game: null, appId: 0 };
  }
  if (visibility.status === 'away') {
    return { status: 'away', game: null, appId: 0 };
  }

  if (visibility.status === 'in-game') {
    const appId = Number.isInteger(local.appId) && local.appId > 0 ? local.appId : 0;
    return { status: 'in-game', game: cleanText(visibility.game), appId };
  }

  return { status: 'online', game: null, appId: 0 };
}

function formatStateKey(state) {
  return `${state.status}:${state.appId || 0}:${state.game || ''}`;
}

module.exports = {
  cleanText,
  parseRegDword,
  parseSteamProfile,
  parseSteamMiniProfile,
  resolveSteamState,
  formatStateKey
};
