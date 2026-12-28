import { expect, it, vi } from 'vitest';
import { subscribeLanyard } from '../../src/features/presence/lanyard-ws';

it('replaces a stalled open socket on visibility return and accepts the new snapshot', () => {
  const sockets: FakeSocket[] = [];
  class FakeSocket extends EventTarget {
    static OPEN = 1;
    readyState = FakeSocket.OPEN;

    constructor() {
      super();
      sockets.push(this);
    }

    close() { this.dispatchEvent(new Event('close')); }

    snapshot(status: string) {
      this.dispatchEvent(new MessageEvent('message', {
        data: JSON.stringify({ op: 0, t: 'INIT_STATE', d: { discord_status: status } }),
      }));
    }
  }
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('WebSocket', FakeSocket);
  const update = vi.fn();
  const stop = subscribeLanyard(update);
  try {
    sockets[0].snapshot('online');
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(sockets).toHaveLength(1);
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(sockets).toHaveLength(2);
    sockets[0].snapshot('dnd');
    sockets[1].snapshot('offline');
    expect(update.mock.calls).toEqual([[{ discord_status: 'online' }], [{ discord_status: 'offline' }]]);
  } finally {
    stop();
  }
});
