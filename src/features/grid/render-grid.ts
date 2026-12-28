// Renders link rooms into Message / Follow / Play groups plus the fixed Spotify room.

import { el, sanitizeUrl } from '../../lib/dom';
import { linkSymbolId, useIcon } from '../../lib/icons';
import type { ConfiguredLink, LinkGroup, SpotifyMode, VaultLiveFeatures } from '../../lib/types';
import type { PresenceState } from '../presence/presence-state';
import { createEntrance } from './entrance';
import { confirmInPlace, copyText } from './feedback';
import { createPerspectiveObserver } from './perspective';
import { createPresenceView } from './presence-view';
import { settle } from './slots';
import { CHECKING } from './status-text';

export interface GridRenderState {
  links: readonly ConfiguredLink[];
  spotifyMode: SpotifyMode;
  liveFeatures: VaultLiveFeatures;
  presence: PresenceState;
}

const ROOM_IDS: ReadonlyMap<string, string> = new Map([
  ['card-whatsapp', 'room-whatsapp'],
  ['card-telegram', 'room-telegram'],
  ['card-gmail', 'room-email'],
  ['card-instagram', 'room-instagram'],
  ['card-tiktok', 'room-tiktok'],
  ['card-facebook', 'room-facebook'],
  ['card-discord', 'room-discord'],
  ['card-steam', 'room-steam'],
  ['card-playstation', 'room-playstation'],
]);

function cleanHandle(link: ConfiguredLink): string {
  return link.subtitle.replace(/^(?:User|ID|PSN):\s*/i, '').trim();
}

// One hollow box per room. .cut-light paints nothing: room-light clones it as .cut-fading
// to say which color is fading out, and cuts.css paints that color on every face's .was.
function makeCuts(): HTMLSpanElement[] {
  const hollow = el('span', 'hollow');
  for (const side of ['back', 'top', 'bottom', 'left', 'right']) {
    const face = el('span', `face face-${side}`);
    face.append(el('span', 'was'));
    if (side === 'back') face.append(el('span', 'cast'));
    hollow.append(face);
  }
  const well = el('span', 'cut well');
  well.append(hollow);
  return [el('span', 'cut cut-light'), well];
}

function makeStatusNode(): HTMLSpanElement {
  const status = el('span', 'status');
  const shape = useIcon('s-unavailable', 'shape');
  const word = el('span', 'word', CHECKING);
  const doing = el('span', 'doing');
  doing.hidden = true;
  status.append(shape, word, doing);
  return status;
}

function makeLinkRoom(link: ConfiguredLink, url: string): HTMLLIElement {
  const isPsn = link.id === 'card-playstation';
  const isSteam = link.id === 'card-steam';
  const isDiscord = link.id === 'card-discord';
  const room = el('li', 'room');
  room.id = ROOM_IDS.get(link.id) ?? `room-${link.id}`;
  room.dataset.id = link.id;
  if (isPsn) {
    room.dataset.fixed = '';
    room.hidden = true;
  } else {
    room.hidden = !link.visible;
  }

  const door = el('a', 'door');
  door.href = url;
  door.draggable = false;
  if (url.startsWith('https:')) {
    door.target = '_blank';
    door.rel = 'noopener noreferrer';
  }

  const plate = el('span', 'plate');
  if (isDiscord || isSteam) plate.append(makeStatusNode());
  const name = el('span', 'name', link.title);
  const handle = el('span', 'handle');
  const displayHandle = isSteam ? 'Community profile' : cleanHandle(link);
  const told = el('bdi', 'told', displayHandle);
  told.dir = 'ltr';
  const copied = el('span', 'copied', isSteam ? 'ID copied' : 'Copied');
  copied.setAttribute('aria-hidden', 'true');
  handle.append(told, copied);
  plate.append(name, handle);
  door.append(useIcon(linkSymbolId(link.id), 'glyph'), plate);
  room.append(...makeCuts(), door);

  const copyValue = cleanHandle(link);
  if (copyValue) {
    const copyBtn = el('button', 'copy');
    copyBtn.type = 'button';
    copyBtn.dataset.copy = copyValue;
    const label = isSteam
      ? 'Copy Steam ID'
      : link.id === 'card-gmail'
        ? 'Copy Email address'
        : `Copy ${link.title} handle`;
    copyBtn.setAttribute('aria-label', label);
    copyBtn.append(useIcon('i-copy'), useIcon('i-check', 'tick'));
    copyBtn.addEventListener('click', async () => {
      if (await copyText(copyValue)) {
        confirmInPlace(room, `${label.replace(/^Copy\s+/i, '')} copied`);
      }
    });
    room.append(copyBtn);
  }

  return room;
}

function makeSpotifyRoom(): HTMLLIElement {
  const room = el('li', 'room');
  room.id = 'room-spotify';
  room.dataset.id = 'spotify';
  room.dataset.fixed = '';
  room.dataset.slot = 'slit';
  room.dataset.blind = '';

  const door = el('a', 'door');
  const plate = el('span', 'plate');
  const name = el('span', 'name', 'Spotify');
  const handle = el('span', 'handle');
  const told = el('bdi', 'told', 'Status unavailable');
  told.dir = 'ltr';
  const copied = el('span', 'copied', 'Copied');
  copied.setAttribute('aria-hidden', 'true');
  handle.append(told, copied);
  plate.append(name, handle);

  const track = el('span', 'track');
  track.setAttribute('aria-hidden', 'true');
  track.hidden = true;
  const fill = el('span', 'track-fill');
  fill.id = 'track';
  track.append(fill);

  door.append(useIcon('i-spotify', 'glyph'), plate, track);
  room.append(...makeCuts(), door);
  return room;
}

export function initGrid(wall: HTMLElement) {
  const lists: Record<LinkGroup, HTMLElement | null> = {
    message: wall.querySelector('.rooms[data-group="message"]'),
    follow: wall.querySelector('.rooms[data-group="follow"]'),
    play: wall.querySelector('.rooms[data-group="play"]'),
  };
  const perspective = createPerspectiveObserver(wall);
  const presenceView = createPresenceView(wall);
  const entrance = createEntrance(wall);

  function render(state: GridRenderState): void {
    const buckets: Record<LinkGroup, HTMLLIElement[]> = { message: [], follow: [], play: [] };
    let psnRoom: HTMLLIElement | null = null;

    for (const link of state.links) {
      const url = sanitizeUrl(link.url);
      if (!url) continue;
      const room = makeLinkRoom(link, url);
      if (link.id === 'card-playstation') {
        psnRoom = room;
      } else {
        buckets[link.group].push(room);
      }
    }

    lists.message?.replaceChildren(...buckets.message);
    lists.follow?.replaceChildren(...buckets.follow);
    if (lists.play) {
      const playNodes: HTMLLIElement[] = [...buckets.play, makeSpotifyRoom()];
      if (psnRoom) playNodes.push(psnRoom);
      lists.play.replaceChildren(...playNodes);
    }

    presenceView.update(state.presence, state.links, state.spotifyMode, state.liveFeatures);
    perspective.observeRooms();
    entrance.pace();
  }

  function updatePresence(state: GridRenderState): void {
    presenceView.update(state.presence, state.links, state.spotifyMode, state.liveFeatures);
  }

  return { render, updatePresence, settle: () => settle(wall) };
}
