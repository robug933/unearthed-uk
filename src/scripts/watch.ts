/**
 * Email updates (worker/src/watch.ts and worker/src/notify.ts): the "Email me" form on product
 * pages, and the alerts page, which acts on links from emails. Their tokens are in the URL
 * fragment, which browsers never send to a server, and nothing happens until a button is pressed.
 */

function show(el: HTMLElement, text: string, tone: 'ok' | 'error' = 'ok') {
  el.textContent = text;
  el.dataset.tone = tone;
  el.hidden = false;
}

async function post(api: string, path: string, body: unknown): Promise<{ ok: boolean; status: number; message?: string; data: Record<string, unknown> }> {
  try {
    const res = await fetch(`${api}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    // Our handlers answer { message } or { error: { message } }.
    const err = data.error as { message?: unknown } | undefined;
    const message = typeof data.message === 'string' ? data.message : typeof err?.message === 'string' ? err.message : undefined;
    return { ok: res.ok, status: res.status, message, data };
  } catch {
    return { ok: false, status: 0, message: 'We couldn’t reach the server. Check your connection and try again.', data: {} };
  }
}

export function startWatchForms() {
  document.querySelectorAll<HTMLElement>('[data-watch]').forEach((box) => {
    const form = box.querySelector('form')!;
    const input = form.querySelector<HTMLInputElement>('input[name="email"]')!;
    const status = box.querySelector<HTMLElement>('[data-slot="watch-status"]')!;
    const button = form.querySelector<HTMLButtonElement>('button')!;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!input.value.trim() || !input.checkValidity()) {
        input.focus();
        return show(status, 'Enter your email address.', 'error');
      }
      button.disabled = true;
      const r = await post(box.dataset.api!, '/api/watch', { email: input.value.trim(), product: box.dataset.product });
      button.disabled = false;
      if (!r.ok) return show(status, r.message ?? `Something went wrong (${r.status}). Try again later.`, 'error');
      form.hidden = true;
      show(status, `Check your inbox: we’ve sent a link to ${input.value.trim()}. Updates start once you confirm.`);
    });
  });
}

/** The alerts page: confirm a watch, or stop emails, from the link's fragment. */
export function startAlertsPage(root: HTMLElement) {
  const api = root.dataset.api!;
  const productBase = root.dataset.productBase!;
  const params = new URLSearchParams(location.hash.slice(1));
  // Keep the token out of the address bar (and so out of history and screenshots).
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  const panel = (name: string) => root.querySelector<HTMLElement>(`[data-panel="${name}"]`)!;
  const status = root.querySelector<HTMLElement>('[data-slot="status"]')!;

  const act = (name: string, path: string, body: Record<string, string>, done: (data: Record<string, unknown>) => void) => {
    const p = panel(name);
    p.hidden = false;
    panel('none').hidden = true;
    const button = p.querySelector<HTMLButtonElement>('button')!;
    button.addEventListener('click', async () => {
      button.disabled = true;
      const r = await post(api, path, body);
      if (!r.ok) {
        button.disabled = false;
        return show(status, r.message ?? `Something went wrong (${r.status}). Try again later.`, 'error');
      }
      p.hidden = true;
      done(r.data);
    });
  };

  const confirm = params.get('confirm');
  const stop = params.get('stop');
  const submission = params.get('submission');
  const k = params.get('k') ?? '';
  if (confirm) {
    act('confirm', '/api/watch/confirm', { token: confirm }, (data) => {
      const link = document.createElement('a');
      link.href = `${productBase}${String(data.product)}/`;
      link.textContent = 'Back to the product';
      show(status, 'Done. We’ll email you when something changes, at most once a day. ');
      status.append(link);
    });
  } else if (stop) {
    act('stop', '/api/watch/stop', { h: stop, k }, () => show(status, 'Done. You won’t get any more updates, and we’ve deleted your address.'));
  } else if (submission) {
    act('stop-submission', '/api/email/stop-submission', { id: submission, k }, () =>
      show(status, 'Done. You won’t get any more emails about this submission, and we’ve deleted your address.'),
    );
  }
}
