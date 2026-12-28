async function within(ms, operation) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined);
      controller.abort();
    }, ms);
  });
  try {
    return await Promise.race([timeout, operation(controller.signal)]);
  } catch (_) {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function keepAlive(work) {
  // Legacy Vercel Node handlers receive the same request context as waitUntil().
  globalThis[Symbol.for('@vercel/request-context')]?.get()?.waitUntil?.(work);
}

module.exports = { within, keepAlive };
