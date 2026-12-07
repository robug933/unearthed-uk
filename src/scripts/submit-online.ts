/**
 * The online submission form (/guides/submit/online/). Talks to the submission Worker:
 * sign-in comes back as `#session=…`, kept in sessionStorage and sent as a Bearer token.
 * Photos are re-encoded through a canvas here, which shrinks them and drops EXIF/GPS.
 */
import { guessCategory, guessModelCodes, shortTitle } from '../../scripts/lib/listing-page';

const SESSION_KEY = 'unearthed-session';
const MAX_PHOTOS = 12;
const MAX_EDGE = 2000;
const MAX_BYTES = 950_000;

interface Options {
  kinds: { value: string; label: string }[];
  hazards: { value: string; label: string }[];
}
interface Photo {
  id: number;
  blob: Blob;
  url: string;
  el: HTMLLIElement;
}
interface Lookup {
  marketplaceName: string;
  listingId: string;
  existing?: { product: string; productName?: string };
  details?: {
    title?: string;
    priceGbp?: number;
    sellerName?: string;
    sellerId?: string;
    soldBy?: string;
    fulfilledBy?: string;
    brand?: string;
    modelNumber?: string;
    ean?: string;
  };
  seller?: { businessName?: string; businessAddress?: string; businessType?: string; vatNumber?: string; tradeRegisterNumber?: string };
  detailsError?: string;
}

const $ = <T extends Element = HTMLElement>(root: ParentNode, sel: string) => root.querySelector<T & Element>(sel) as T | null;
const slot = (root: ParentNode, name: string) => $<HTMLElement>(root, `[data-slot="${name}"]`)!;

function status(el: HTMLElement, text: string, tone: 'info' | 'error' | 'ok' = 'info', html = false) {
  el.hidden = !text;
  el.dataset.tone = tone;
  if (html) el.innerHTML = text;
  else el.textContent = text;
}

async function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not encode'))), 'image/jpeg', quality));
}

/** Upright, at most 2000px, JPEG under ~1 MB, no metadata. */
async function compress(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  let scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  for (;;) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const q of [0.82, 0.72, 0.62]) {
      const blob = await toBlob(canvas, q);
      if (blob.size <= MAX_BYTES) return blob;
    }
    scale *= 0.8;
  }
}

export function startSubmitForm() {
  const app = document.getElementById('submit-app');
  if (!app) return;
  const api = app.dataset.api!;
  const fallbackDefault = app.dataset.fallback || '';
  const options = JSON.parse(app.dataset.options!) as Options;
  const form = document.getElementById('submit-form') as HTMLFormElement;
  const field = <T extends HTMLElement = HTMLInputElement>(name: string) => form.elements.namedItem(name) as T | null;

  // --- Session ------------------------------------------------------------------------------------
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('session')) sessionStorage.setItem(SESSION_KEY, hash.get('session')!);
  if (hash.get('error')) status(slot(app, 'auth-error'), hash.get('error')!, 'error');
  if (hash.has('session') || hash.has('error')) history.replaceState(null, '', location.pathname + location.search);

  let token = sessionStorage.getItem(SESSION_KEY);
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${api}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { code: string; message: string } };
    if (res.status === 401) signOut();
    return { ok: res.ok, status: res.status, body };
  };
  const showSignedIn = (login: string | null) => {
    app.querySelectorAll<HTMLElement>('[data-when]').forEach((el) => (el.hidden = (el.dataset.when === 'signed-in') !== !!login));
    if (login) slot(app, 'login').textContent = login;
  };
  function signOut() {
    token = null;
    sessionStorage.removeItem(SESSION_KEY);
    showSignedIn(null);
  }
  $(app, '[data-action="sign-out"]')!.addEventListener('click', signOut);

  // --- Can we take submissions right now? --------------------------------------------------------
  const showServiceProblem = (message: string, fallbackUrl?: string) => {
    const box = slot(app, 'service-status');
    slot(app, 'service-message').textContent = `${message} You can still send your evidence through GitHub’s own form.`;
    const link = $<HTMLAnchorElement>(box, '[data-slot="fallback-link"]')!;
    if (fallbackUrl || fallbackDefault) link.href = fallbackUrl || fallbackDefault;
    box.hidden = false;
  };
  fetch(`${api}/api/status`)
    .then((r) => r.json() as Promise<{ open: boolean; message?: string; fallbackUrl?: string }>)
    .then((s) => {
      if (!s.open) showServiceProblem(s.message ?? 'Online submission isn’t available right now.', s.fallbackUrl);
    })
    .catch(() => showServiceProblem('The online submission service isn’t responding.'));
  if (token) {
    call('/api/me')
      .then((r) => (r.ok ? showSignedIn(String(r.body.login)) : signOut()))
      .catch(() => status(slot(app, 'auth-error'), 'Couldn’t reach the submission service. Please try again later.', 'error'));
  }

  // --- Listing lookup -----------------------------------------------------------------------------
  const urlInput = field('listingUrl')!;
  const lookupStatus = slot(form, 'lookup-status');
  const newListing = slot(form, 'new-listing');
  let looked: { url: string; data: Lookup } | null = null;
  let eans: string[] = [];
  const setIfEmpty = (name: string, value: string | number | undefined) => {
    const el = field<HTMLInputElement | HTMLSelectElement>(name);
    if (el && value !== undefined && value !== '' && (!el.value || el instanceof HTMLSelectElement)) el.value = String(value);
  };
  const toggleSeller = () => (slot(form, 'seller-fields').hidden = field<HTMLSelectElement>('soldBy')!.value !== 'third-party');
  field<HTMLSelectElement>('soldBy')!.addEventListener('change', toggleSeller);

  async function lookup(): Promise<Lookup | null> {
    const url = urlInput.value.trim();
    if (!url) {
      status(lookupStatus, 'Paste the listing link first.', 'error');
      urlInput.focus();
      return null;
    }
    if (looked?.url === url) return looked.data;
    status(lookupStatus, 'Looking it up…');
    const r = await call('/api/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    if (!r.ok) {
      status(lookupStatus, r.body.error?.message ?? 'That link didn’t work.', 'error');
      return null;
    }
    const data = r.body as unknown as Lookup;
    looked = { url, data };
    if (data.existing) {
      newListing.hidden = true;
      status(lookupStatus, `${data.marketplaceName} ${data.listingId} is already on Unearthed as “${data.existing.productName ?? data.existing.product}”. Your report will be added to it.`, 'ok');
    } else {
      newListing.hidden = false;
      const d = data.details ?? {};
      setIfEmpty('title', d.title);
      setIfEmpty('sellerName', d.sellerName);
      setIfEmpty('sellerId', d.sellerId);
      setIfEmpty('soldBy', d.soldBy);
      setIfEmpty('fulfilledBy', d.fulfilledBy);
      setIfEmpty('priceGbp', d.priceGbp);
      if (d.title) {
        const short = shortTitle(d.title);
        setIfEmpty('productName', short);
        setIfEmpty('category', guessCategory(d.title));
        setIfEmpty('summary', `${short}, sold on ${data.marketplaceName}${d.brand ? ` under the ${d.brand} brand` : ''}.`);
        setIfEmpty('modelCodes', [...new Set([d.modelNumber, ...guessModelCodes(d.title)].filter(Boolean))].join(', '));
      }
      setIfEmpty('brands', d.brand);
      const s = data.seller;
      setIfEmpty('sellerBusinessName', s?.businessName);
      setIfEmpty('sellerBusinessAddress', s?.businessAddress);
      const notes = [s?.businessType, s?.vatNumber && `VAT number ${s.vatNumber}`, s?.tradeRegisterNumber && `trade register number ${s.tradeRegisterNumber}`].filter(Boolean).join('; ');
      field<HTMLInputElement>('sellerNotes')!.value = notes ? `From the seller profile on ${new Date().toISOString().slice(0, 10)}: ${notes}.` : '';
      eans = d.ean ? [d.ean] : [];
      toggleSeller();
      status(
        lookupStatus,
        d.title
          ? `${data.marketplaceName} ${data.listingId}: new to Unearthed. We filled in what we could read from the page; please check it.`
          : `${data.marketplaceName} ${data.listingId}: new to Unearthed. We couldn’t read the page${data.detailsError ? ` (${data.detailsError})` : ''}, so please copy the details from it.`,
        'info',
      );
    }
    return data;
  }
  $(form, '[data-action="lookup"]')!.addEventListener('click', () => void lookup());
  urlInput.addEventListener('change', () => void lookup());

  // --- Hazards ------------------------------------------------------------------------------------
  const chosenHazards = () => [...form.querySelectorAll<HTMLInputElement>('input[name="hazard"]:checked')].map((i) => i.value);
  form.querySelectorAll<HTMLElement>('[data-hazard]').forEach((wrap) => {
    const box = $<HTMLInputElement>(wrap, 'input[type="checkbox"]')!;
    box.addEventListener('change', () => {
      ($(wrap, '.field') as HTMLElement).hidden = !box.checked;
      refreshPhotoHazards();
    });
  });

  // --- Photos -------------------------------------------------------------------------------------
  const photoList = slot(form, 'photos');
  const photoInput = document.getElementById('f-photos') as HTMLInputElement;
  const photos: Photo[] = [];
  let nextId = 0;

  function refreshPhotoHazards() {
    const chosen = chosenHazards();
    for (const p of photos) {
      const box = $(p.el, '[data-slot="photo-hazards"]')!;
      const was = new Set([...box.querySelectorAll<HTMLInputElement>('input:checked')].map((i) => i.value));
      box.replaceChildren(
        ...chosen.map((h) => {
          const label = document.createElement('label');
          label.className = 'choice';
          const input = Object.assign(document.createElement('input'), { type: 'checkbox', value: h, checked: was.has(h) || chosen.length === 1 });
          label.append(input, ` ${options.hazards.find((o) => o.value === h)?.label ?? h}`);
          return label;
        }),
      );
      (box.parentElement as HTMLElement).hidden = chosen.length === 0;
    }
  }

  function addPhotoRow(blob: Blob, name: string) {
    const id = nextId++;
    const el = document.createElement('li');
    el.className = 'card grid gap-4 p-4 sm:grid-cols-[10rem_1fr]';
    const url = URL.createObjectURL(blob);
    el.innerHTML = `
      <img src="${url}" alt="" class="w-40 h-auto border border-line" />
      <div>
        <p class="text-sm text-muted" data-slot="photo-name"></p>
        <div class="field"><label for="ph-cap-${id}">What does it show?</label><input id="ph-cap-${id}" name="ph-caption" required maxlength="500" /></div>
        <div class="field"><label for="ph-kind-${id}">Kind</label><select id="ph-kind-${id}" name="ph-kind">${options.kinds
          .map((k) => `<option value="${k.value}">${k.label}</option>`)
          .join('')}</select></div>
        <div class="field"><span class="label">Which problems does it show?</span><div data-slot="photo-hazards"></div></div>
        <button type="button" class="mt-2 underline" data-action="remove-photo">Remove photo</button>
      </div>`;
    $(el, '[data-slot="photo-name"]')!.textContent = `${name} · ${Math.round(blob.size / 1000)} KB, location data removed`;
    const cap = $<HTMLInputElement>(el, 'input')!;
    cap.addEventListener('input', () => ($<HTMLImageElement>(el, 'img')!.alt = cap.value));
    $(el, '[data-action="remove-photo"]')!.addEventListener('click', () => {
      URL.revokeObjectURL(url);
      el.remove();
      photos.splice(photos.findIndex((p) => p.id === id), 1);
    });
    photoList.append(el);
    photos.push({ id, blob, url, el });
  }

  photoInput.addEventListener('change', async () => {
    const files = [...(photoInput.files ?? [])];
    photoInput.value = '';
    const submitStatus = slot(form, 'submit-status');
    for (const f of files) {
      if (photos.length >= MAX_PHOTOS) {
        status(submitStatus, `That’s the limit of ${MAX_PHOTOS} photos.`, 'error');
        break;
      }
      try {
        addPhotoRow(await compress(f), f.name);
      } catch {
        status(submitStatus, `Couldn’t open ${f.name}. If it’s a HEIC photo from an iPhone, export it as JPEG first.`, 'error');
      }
    }
    refreshPhotoHazards();
  });

  // --- Actions ------------------------------------------------------------------------------------
  const actionList = slot(form, 'actions');
  const template = document.getElementById('action-template') as HTMLTemplateElement;
  $(form, '[data-action="add-action"]')!.addEventListener('click', () => {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    $<HTMLInputElement>(row, 'input[name="date"]')!.value = new Date().toISOString().slice(0, 10);
    $(row, '[data-action="remove-action"]')!.addEventListener('click', () => row.remove());
    actionList.append(row);
    $<HTMLSelectElement>(row, 'select')!.focus();
  });

  // --- Submit -------------------------------------------------------------------------------------
  const list = (s: string) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  const val = (name: string) => field<HTMLInputElement>(name)?.value.trim() ?? '';

  // --- Fallback to the GitHub issue form ---------------------------------------------------------
  function showFallback(url: string) {
    const box = slot(form, 'fallback');
    if (url) $<HTMLAnchorElement>(box, '[data-slot="fallback-submit-link"]')!.href = url;
    box.hidden = !url;
  }
  /** The answers as plain text, to paste into the GitHub issue form. */
  function answersAsText(): string {
    const out: string[] = [];
    const add = (label: string, v: string | undefined) => v && out.push(`${label}: ${v}`);
    add('Listing', urlInput.value.trim());
    add('Listing title', val('title'));
    add('Sold by', val('sellerName'));
    add('Seller ID', val('sellerId'));
    add('Seller business name', val('sellerBusinessName'));
    add('Seller business address', val('sellerBusinessAddress'));
    add('Product', val('productName'));
    add('Model codes', val('modelCodes'));
    add('Brands', val('brands'));
    add('Order date', val('purchased'));
    add('Price paid', val('priceGbp') && `£${val('priceGbp')}`);
    add('Markings', [...form.querySelectorAll<HTMLInputElement>('input[name="markings"]:checked')].map((i) => i.value).join(', '));
    for (const h of chosenHazards()) {
      out.push(`\nProblem: ${options.hazards.find((o) => o.value === h)?.label ?? h}`);
      add('What I saw', (field<HTMLTextAreaElement>(`desc-${h}`)?.value ?? '').trim());
    }
    photos.forEach((p, i) => add(`Photo ${i + 1}`, $<HTMLInputElement>(p.el, 'input[name="ph-caption"]')!.value.trim()));
    actionList.querySelectorAll<HTMLElement>('[data-action-row]').forEach((row) => {
      const get = (n: string) => ($<HTMLInputElement>(row, `[name="${n}"]`)?.value ?? '').trim();
      out.push(`\nReported to ${get('organisation')} (${get('to')}) on ${get('date')}: ${get('outcome')}`);
      add('Their reply', get('quote'));
    });
    add('\nIn my own words', val('account'));
    return out.join('\n');
  }
  $(form, '[data-action="copy-answers"]')!.addEventListener('click', async () => {
    const note = slot(form, 'copy-status');
    try {
      await navigator.clipboard.writeText(answersAsText());
      note.textContent = 'Copied. Paste them into the GitHub form, and attach your photos there.';
    } catch {
      note.textContent = 'Couldn’t copy automatically. Select the text in each box and copy it across.';
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitStatus = slot(form, 'submit-status');
    const button = $<HTMLButtonElement>(form, 'button[type="submit"]')!;
    const hazards = chosenHazards();
    if (!hazards.length) return status(submitStatus, 'Tick at least one problem in section 4.', 'error');
    if (!field<HTMLInputElement>('confirmPublic')!.checked) return status(submitStatus, 'Please tick the box to confirm the submission is public.', 'error');
    const captionless = photos.find((p) => !$<HTMLInputElement>(p.el, 'input[name="ph-caption"]')!.value.trim());
    if (captionless) {
      $<HTMLInputElement>(captionless.el, 'input')!.focus();
      return status(submitStatus, 'Every photo needs a description.', 'error');
    }
    // The same rules a maintainer's /verify checks, so nothing comes back for fixing.
    const hazardName = (h: string) =>
      form.querySelector(`[data-hazard="${h}"] strong`)?.textContent?.trim() ?? h;
    const undescribed = hazards.find((h) => !(field<HTMLTextAreaElement>(`desc-${h}`)?.value ?? '').trim());
    if (undescribed) {
      field(`desc-${undescribed}`)?.focus();
      return status(submitStatus, `Say what you saw or measured for “${hazardName(undescribed)}” (section 4).`, 'error');
    }
    const unphotographed = hazards.find((h) => !photos.some((p) => $<HTMLInputElement>(p.el, `[data-slot="photo-hazards"] input[value="${h}"]:checked`)));
    if (unphotographed) {
      (photos[0] ? $<HTMLInputElement>(photos[0].el, '[data-slot="photo-hazards"] input') : photoInput)?.focus();
      return status(
        submitStatus,
        `Every problem needs at least one photo that shows it. Tick “${hazardName(unphotographed)}” under a photo in section 5, or add one.`,
        'error',
      );
    }
    if (!val('account')) {
      field('account')!.focus();
      return status(submitStatus, 'Tell us what happened in your own words (section 7).', 'error');
    }

    button.disabled = true;
    try {
      const found = await lookup();
      if (!found) return status(submitStatus, 'Check the listing link in section 2.', 'error');
      if (!found.existing) {
        for (const name of ['title', 'productName', 'summary']) {
          if (!val(name)) {
            field(name)!.focus();
            return status(submitStatus, 'Fill in the listing and product details in section 2.', 'error');
          }
        }
      }
      const soldBy = val('soldBy');
      const data = {
        listingUrl: urlInput.value.trim(),
        ...(!found.existing && {
          listing: {
            title: val('title'),
            soldBy,
            fulfilledBy: val('fulfilledBy'),
            ...(soldBy === 'third-party' && val('sellerName') && { sellerName: val('sellerName') }),
            ...(soldBy === 'third-party' && val('sellerId') && { sellerId: val('sellerId') }),
            ...(soldBy === 'third-party' && val('sellerBusinessName') && { sellerBusinessName: val('sellerBusinessName') }),
            ...(soldBy === 'third-party' && val('sellerBusinessAddress') && { sellerBusinessAddress: val('sellerBusinessAddress') }),
            ...(soldBy === 'third-party' && val('sellerNotes') && { sellerNotes: val('sellerNotes') }),
          },
          product: {
            name: val('productName'),
            category: val('category'),
            summary: val('summary'),
            modelCodes: list(val('modelCodes')),
            brands: list(val('brands')),
            eans,
          },
        }),
        ...(val('purchased') && { purchased: val('purchased') }),
        ...(val('priceGbp') && { priceGbp: Number(val('priceGbp')) }),
        markings: [...form.querySelectorAll<HTMLInputElement>('input[name="markings"]:checked')].map((i) => i.value),
        findings: hazards.map((h) => ({
          hazard: h,
          description: (field<HTMLTextAreaElement>(`desc-${h}`)?.value ?? '').trim(),
          photos: photos.flatMap((p, i) => ($<HTMLInputElement>(p.el, `[data-slot="photo-hazards"] input[value="${h}"]:checked`) ? [i] : [])),
        })),
        photos: photos.map((p) => ({
          caption: $<HTMLInputElement>(p.el, 'input[name="ph-caption"]')!.value.trim(),
          kind: $<HTMLSelectElement>(p.el, 'select[name="ph-kind"]')!.value,
        })),
        actions: [...actionList.querySelectorAll<HTMLElement>('[data-action-row]')].map((row) => {
          const get = (n: string) => ($<HTMLInputElement>(row, `[name="${n}"]`)?.value ?? '').trim();
          return { to: get('to'), date: get('date'), organisation: get('organisation'), outcome: get('outcome'), ...(get('quote') && { quote: get('quote') }) };
        }),
        account: val('account'),
        credit: (form.querySelector<HTMLInputElement>('input[name="credit"]:checked')?.value ?? 'anonymous') as 'github' | 'anonymous',
        confirmPublic: true,
      };
      const body = new FormData();
      body.set('data', JSON.stringify(data));
      photos.forEach((p, i) => body.append('photos', new File([p.blob], `photo-${i + 1}.jpg`, { type: 'image/jpeg' })));

      status(submitStatus, 'Sending… this can take a minute with lots of photos.');
      const r = await call('/api/submit', { method: 'POST', body });
      if (!r.ok) {
        const err = r.body.error as { code?: string; message?: string; fallbackUrl?: string } | undefined;
        if (err?.code === 'needs-listing-details') newListing.hidden = false;
        if (err?.fallbackUrl) showFallback(err.fallbackUrl);
        return status(submitStatus, err?.message ?? `Something went wrong (${r.status}).`, 'error');
      }
      const pr = String(r.body.pullRequest);
      status(
        submitStatus,
        `Thank you. Your evidence is in: <a href="${encodeURI(pr)}">view your pull request on GitHub</a>. A maintainer will check it, and may ask you questions there.`,
        'ok',
        true,
      );
      form.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, select, textarea, button').forEach((el) => (el.disabled = true));
    } catch {
      showFallback(fallbackDefault);
      status(submitStatus, 'Couldn’t reach the submission service. Nothing was sent. Try again, or use GitHub’s form.', 'error');
    } finally {
      if (!form.querySelector('[data-tone="ok"]:not([hidden])')) button.disabled = false;
    }
  });
}
