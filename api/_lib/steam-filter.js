// The one list of titles that must not show as Steam activity: non-Steam games,
// launchers and editors. Matching is on the whole normalized name, never a
// substring ("code" must not hide "Code Vein").

const NON_STEAM = [
  'osu!', 'osu!lazer', 'osu!game',
  'VALORANT', 'Riot Client', 'League of Legends', 'TFT', 'Teamfight Tactics',
  'Fortnite', 'Minecraft', 'Minecraft Launcher', 'Badlion', 'Badlion Client', 'Lunar Client',
  'Genshin Impact', 'Honkai Impact 3rd', 'Honkai: Star Rail', 'Star Rail', 'Zenless Zone Zero',
  'Roblox', 'Escape from Tarkov', 'Tarkov',
  'Visual Studio Code', 'Visual Studio Code - Insiders', 'Visual Studio', 'Code', 'VSCodium',
  'Cursor', 'Neovim', 'Vim', 'IntelliJ IDEA', 'WebStorm', 'PyCharm', 'Sublime Text', 'Rider',
  'Android Studio',
  'PlayStation', 'PlayStation 4', 'PlayStation 5'
];

function normalize(name) {
  return String(name)
    .toLowerCase()
    .replace(/[\u00ae\u2122\u00a9]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const BLOCKED = new Set(NON_STEAM.map(normalize));

function isNonSteam(name) {
  return Boolean(name) && BLOCKED.has(normalize(name));
}

module.exports = { isNonSteam };
