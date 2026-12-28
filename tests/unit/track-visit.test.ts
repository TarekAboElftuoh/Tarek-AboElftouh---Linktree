import { setImmediate } from 'node:timers/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { trackVisit } from '../../src/features/presence/share';

describe('trackVisit', () => {
  const storage = new Map<string, string>();
  const dialog = Object.assign(new EventTarget(), { returnValue: '' });
  const fetchVisit = vi.fn<() => Promise<Response>>();

  beforeEach(() => {
    storage.clear();
    fetchVisit.mockReset();
    fetchVisit.mockImplementation(async () => Response.json({ ok: true }));
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    vi.stubGlobal('document', { getElementById: () => dialog });
    vi.stubGlobal('fetch', fetchVisit);
    storage.set('ta13_device_id', 'test-device-id');
  });

  it('marks a successful visit and skips parallel attempts and later reloads', async () => {
    trackVisit();
    trackVisit();
    expect(fetchVisit).toHaveBeenCalledTimes(1);
    await setImmediate();
    expect(storage.get('ta13_visit_recorded')).toBe('1');
    trackVisit();
    expect(fetchVisit).toHaveBeenCalledTimes(1);
  });

  it('retries later when the server fails', async () => {
    fetchVisit.mockResolvedValueOnce(new Response(null, { status: 503 }));
    trackVisit();
    await setImmediate();
    expect(storage.has('ta13_visit_recorded')).toBe(false);
    trackVisit();
    await setImmediate();
    expect(fetchVisit).toHaveBeenCalledTimes(2);
    expect(storage.get('ta13_visit_recorded')).toBe('1');
  });

  it('persists the owner exclusion when the server sees an owner session', async () => {
    fetchVisit.mockResolvedValueOnce(Response.json({ ok: true, skipped: 'owner' }));
    trackVisit();
    await setImmediate();
    expect(storage.get('ta13_vault_owner_device')).toBe('1');
    expect(storage.has('ta13_visit_recorded')).toBe(false);
    trackVisit();
    expect(fetchVisit).toHaveBeenCalledTimes(1);
  });

  it('remembers a successful PIN unlock even on a browser that already recorded a visit', () => {
    storage.set('ta13_visit_recorded', '1');
    trackVisit();
    dialog.returnValue = 'cancel';
    dialog.dispatchEvent(new Event('close'));
    expect(storage.has('ta13_vault_owner_device')).toBe(false);
    dialog.returnValue = 'ok';
    dialog.dispatchEvent(new Event('close'));
    expect(storage.get('ta13_vault_owner_device')).toBe('1');
    storage.delete('ta13_visit_recorded');
    trackVisit();
    expect(fetchVisit).not.toHaveBeenCalled();
  });

  it('carries forward the legacy owner flag when Vault clears it on startup', () => {
    storage.set('ta13_is_admin', 'true');
    trackVisit();
    storage.delete('ta13_is_admin');
    trackVisit();
    expect(storage.get('ta13_vault_owner_device')).toBe('1');
    expect(fetchVisit).not.toHaveBeenCalled();
  });
});
