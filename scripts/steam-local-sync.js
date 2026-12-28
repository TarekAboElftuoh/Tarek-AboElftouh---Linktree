/**
 * Steam Local Sync for ta13.online
 * Runs in the background on your Windows PC.
 * Combines local Steam registry state (3s) with Steam profile visibility (8s)
 * so Offline / Invisible status is strictly respected.
 *
 * Requires STEAM_SYNC_TOKEN in env or .env.sync (same value as in Vercel).
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  parseRegDword,
  parseSteamProfile,
  parseSteamMiniProfile,
  resolveSteamState,
  formatStateKey
} = require('./steam-sync-state');

function readSyncToken() {
  const fromEnv = (process.env.STEAM_SYNC_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  const envFile = path.join(__dirname, '..', '.env.sync');
  try {
    const content = fs.readFileSync(envFile, 'utf8').replace(/^\uFEFF/, '');
    const match = content.match(/^\s*STEAM_SYNC_TOKEN\s*=\s*(.+?)\s*$/m);
    if (!match) return '';
    return match[1].replace(/^(['"])(.*)\1$/, '$2').trim();
  } catch (_) {
    return '';
  }
}

const SITE_URL = 'https://ta13.online';
const STEAM_ACCOUNT_ID = 1032511245;
const PROFILE_URL = 'https://steamcommunity.com/profiles/76561198992776973';
const MINI_URL = `https://steamcommunity.com/miniprofile/${STEAM_ACCOUNT_ID}`;
const SYNC_TOKEN = readSyncToken();
const POLL_INTERVAL = 3000;
const VISIBILITY_INTERVAL_MS = 8000;
const VISIBILITY_STALE_MS = 60000;
const HEARTBEAT_MS = 60000;

if (!SYNC_TOKEN) {
  console.error('STEAM_SYNC_TOKEN is not set. Set it to the same value as in Vercel, then restart.');
  process.exit(1);
}

const EXEC_OPTS = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 5000 };

let lastState = null;
let lastLocalKey = null;
let lastPushAt = 0;
let lastVisibility = null;
let lastVisibilityAt = 0;

function queryRegDword(keyPath, valueName) {
  try {
    return parseRegDword(execFileSync('reg', ['query', keyPath, '/v', valueName], EXEC_OPTS), valueName);
  } catch (error) {
    // reg exits with 1 when the value does not exist. A timeout says nothing about it.
    if (error.code === 'ETIMEDOUT') throw error;
    return 0;
  }
}

// Returns null when Windows did not answer, so a slow PC is never reported as offline.
function getLocalSteamSnapshot() {
  try {
    const tasklist = execFileSync('tasklist', ['/FI', 'IMAGENAME eq steam.exe', '/NH'], EXEC_OPTS);
    if (!tasklist.toLowerCase().includes('steam.exe')) {
      return { running: false, activeUser: 0, appId: 0 };
    }
    const activeUser = queryRegDword('HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser');
    if (!activeUser) {
      return { running: true, activeUser: 0, appId: 0 };
    }
    const appId = queryRegDword('HKCU\\Software\\Valve\\Steam', 'RunningAppID');
    return { running: true, activeUser, appId };
  } catch (_) {
    console.error(`[${new Date().toLocaleTimeString()}] Windows did not answer; will retry.`);
    return null;
  }
}

async function fetchMiniVisibility() {
  try {
    const res = await fetch(`${MINI_URL}?_=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ta13-local-sync)' }
    });
    if (!res.ok) return null;
    return parseSteamMiniProfile(await res.text());
  } catch (_) {
    return null;
  }
}

async function fetchVisibility() {
  try {
    const res = await fetch(`${PROFILE_URL}?_=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ta13-local-sync)' }
    });
    if (!res.ok) return null;
    const profile = parseSteamProfile(await res.text());
    if (!profile) return null;
    if (profile.status === 'online') {
      const mini = await fetchMiniVisibility();
      if (mini?.status === 'away') return mini;
    }
    return profile;
  } catch (_) {
    return null;
  }
}

async function getVisibility(local, now, localChanged) {
  if (!local.running || local.activeUser !== STEAM_ACCOUNT_ID) {
    lastVisibility = null;
    lastVisibilityAt = 0;
    return { status: 'offline', game: null };
  }
  const due = !lastVisibility || (now - lastVisibilityAt >= VISIBILITY_INTERVAL_MS);
  if (localChanged || due) {
    const fresh = await fetchVisibility();
    if (fresh) {
      lastVisibility = fresh;
      lastVisibilityAt = now;
    }
  }
  return lastVisibility && (now - lastVisibilityAt <= VISIBILITY_STALE_MS) ? lastVisibility : null;
}

async function pushUpdate(payload) {
  try {
    const res = await fetch(`${SITE_URL}/api/steam-status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SYNC_TOKEN}`
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000)
    });
    const json = await res.json();
    if (res.ok && json.ok === true) {
      console.log(`[${new Date().toLocaleTimeString()}] Pushed status:`, payload.status, payload.game || '');
      return true;
    }
  } catch (_) {}
  console.error(`[${new Date().toLocaleTimeString()}] Steam status push failed; will retry.`);
  return false;
}

async function syncOnce(started) {
  const local = getLocalSteamSnapshot();
  if (!local) return;
  const localKey = `${local.running ? 1 : 0}:${local.activeUser}:${local.appId}`;
  const localChanged = localKey !== lastLocalKey;
  lastLocalKey = localKey;

  const visibility = await getVisibility(local, started, localChanged);
  const resolved = resolveSteamState({ local, visibility });
  if (resolved) {
    const stateKey = formatStateKey(resolved);
    const due = started - lastPushAt >= HEARTBEAT_MS;
    if (stateKey !== lastState || due) {
      if (await pushUpdate({ status: resolved.status, game: resolved.game })) {
        lastState = stateKey;
        lastPushAt = started;
      } else {
        lastState = null;
      }
    }
  }
}

async function loop() {
  const started = Date.now();
  await syncOnce(started);
  setTimeout(loop, Math.max(0, POLL_INTERVAL - (Date.now() - started)));
}

console.log('--- Steam Local Sync Active ---');
console.log('Target:', SITE_URL);
loop();
