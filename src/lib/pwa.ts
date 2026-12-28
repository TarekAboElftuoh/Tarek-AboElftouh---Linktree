const updateInterval = 5 * 60_000;

export function initPwa(canReload: () => boolean): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  const workers = navigator.serviceWorker;
  let controller = workers.controller;
  let updateReady = false;
  let timer: number | undefined;

  function reloadIfReady(): void {
    if (updateReady && !document.hidden && canReload()) window.location.reload();
  }

  workers.addEventListener('controllerchange', () => {
    const next = workers.controller;
    if (controller && next && next !== controller) updateReady = true;
    controller = next;
    reloadIfReady();
  });

  void workers.register('/sw.js').then((registration) => {
    async function check(): Promise<void> {
      window.clearTimeout(timer);
      if (document.hidden) return;
      reloadIfReady();
      timer = window.setTimeout(check, updateInterval);
      await registration.update().catch(() => {});
    }

    document.addEventListener('visibilitychange', () => void check());
    if (!document.hidden) timer = window.setTimeout(check, updateInterval);
  }).catch(() => {});
}
