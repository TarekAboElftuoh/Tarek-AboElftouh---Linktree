// Accessible native <dialog> PIN modal for Vault authentication.
// Uses data-state (checking | error | locked) and Retry-After 429 countdown; zero inline styles.

const LOGIN_URL = '/api/vault-login';
const SESSION_URL = '/api/vault-session';

let lockedUntil = 0;

export async function checkVaultSession(): Promise<boolean> {
  try {
    const res = await fetch(SESSION_URL, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (res.status !== 200) return false;
    const data = (await res.json()) as { authenticated?: unknown } | null;
    return data?.authenticated === true;
  } catch {
    return false;
  }
}

export async function logoutVault(): Promise<boolean> {
  try {
    const res = await fetch(LOGIN_URL, {
      method: 'DELETE',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    return res.ok;
  } catch {
    return false;
  }
}

function parseRetryAfter(header: string | null): number {
  if (!header) return 60;
  const seconds = Number.parseInt(header, 10);
  if (Number.isFinite(seconds) && seconds > 0) return seconds;
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) {
    return Math.max(1, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return 60;
}

function formatClock(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function openPinModal(trigger?: HTMLElement | null): Promise<boolean> {
  const dialog = document.getElementById('pinDialog') as HTMLDialogElement | null;
  const form = document.getElementById('pinForm') as HTMLFormElement | null;
  const input = document.getElementById('vaultPinInput') as HTMLInputElement | null;
  const status = document.getElementById('pinDialogStatus') as HTMLParagraphElement | null;
  const countdown = document.getElementById('pinCountdown') as HTMLSpanElement | null;
  const cancelBtn = document.getElementById('pinCancelBtn') as HTMLButtonElement | null;
  const submitBtn = document.getElementById('pinSubmitBtn') as HTMLButtonElement | null;

  if (!dialog || !form || !input || !status || !countdown || !cancelBtn || !submitBtn) {
    return Promise.resolve(false);
  }
  if (dialog.open) return Promise.resolve(false);

  const ac = new AbortController();
  let countdownId: number | null = null;
  let busy = false;

  return new Promise<boolean>((resolve) => {
    let settled = false;

    const clearCountdown = () => {
      if (countdownId !== null) {
        window.clearInterval(countdownId);
        countdownId = null;
      }
    };

    const setIdle = () => {
      delete dialog.dataset.state;
      input.disabled = false;
      submitBtn.disabled = false;
      submitBtn.removeAttribute('aria-busy');
      countdown.textContent = '';
    };

    const triggerError = (message: string) => {
      delete dialog.dataset.state;
      void dialog.offsetWidth;
      dialog.dataset.state = 'error';
      input.disabled = false;
      submitBtn.disabled = false;
      submitBtn.removeAttribute('aria-busy');
      status.textContent = message;
      input.focus();
    };

    const tickLockout = () => {
      const remaining = Math.ceil((lockedUntil - Date.now()) / 1000);
      if (remaining > 0) {
        countdown.textContent = formatClock(remaining);
        return true;
      }
      clearCountdown();
      lockedUntil = 0;
      setIdle();
      status.textContent = '';
      input.focus();
      return false;
    };

    const startLockout = (seconds: number) => {
      lockedUntil = Date.now() + seconds * 1000;
      clearCountdown();
      dialog.dataset.state = 'locked';
      input.disabled = true;
      submitBtn.disabled = true;
      submitBtn.removeAttribute('aria-busy');
      status.textContent = 'Too many attempts. Wait for the timer to finish.';
      cancelBtn.focus();
      if (tickLockout()) {
        countdownId = window.setInterval(tickLockout, 1000);
      }
    };

    const finish = (authenticated: boolean) => {
      if (settled) return;
      settled = true;
      clearCountdown();
      ac.abort();
      input.value = '';
      setIdle();
      status.textContent = '';
      if (dialog.open) dialog.close(authenticated ? 'ok' : 'cancel');
      if (!authenticated && trigger?.isConnected) trigger.focus();
      resolve(authenticated);
    };

    input.type = 'password';
    input.value = '';
    setIdle();
    status.textContent = '';

    cancelBtn.addEventListener('click', () => finish(false), { signal: ac.signal });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(false);
    }, { signal: ac.signal });
    dialog.addEventListener('close', () => finish(false), { signal: ac.signal });
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        e.clientX >= rect.left && e.clientX <= rect.right
        && e.clientY >= rect.top && e.clientY <= rect.bottom;
      if (!inside) finish(false);
    }, { signal: ac.signal });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy || Date.now() < lockedUntil) return;
      const pin = input.value.trim();
      if (!pin) {
        triggerError('Enter your Vault PIN.');
        return;
      }

      busy = true;
      dialog.dataset.state = 'checking';
      input.disabled = true;
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      status.textContent = 'Checking PIN...';

      try {
        const res = await fetch(LOGIN_URL, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin }),
        });
        busy = false;
        if (res.status === 200) {
          finish(true);
          return;
        }
        input.value = '';
        if (res.status === 429) {
          startLockout(parseRetryAfter(res.headers.get('Retry-After')));
          return;
        }
        triggerError(res.status === 401 ? 'Incorrect PIN. Try again.' : 'Vault service unavailable.');
      } catch {
        busy = false;
        triggerError('Network error. Try again.');
      }
    }, { signal: ac.signal });

    dialog.showModal();
    if (Date.now() < lockedUntil) {
      startLockout(Math.ceil((lockedUntil - Date.now()) / 1000));
    } else {
      input.focus();
    }
  });
}
