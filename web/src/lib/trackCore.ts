/*
 * The tracker's working part, its own chunk: lib/track.ts loads it after the page has
 * loaded, and only when the page reports. It mirrors erenmutlu.me's own tracker
 * (src/lib/track.ts there), so the owner's panel reads both sites alike:
 *
 *   - events queue in memory and leave in batches (web/TRACKING.md): a few seconds
 *     after load, every 15 s while something is queued, at once for links that leave,
 *     when the route changes (a batch names one path) and when the page is hidden or left;
 *   - presence: a heartbeat every 20 s while the page is visible and was used in the
 *     last 15 min, `hide` when it is hidden, `leave` on pagehide, `back` when it shows again;
 *   - while the page is up a batch goes by fetch (keepalive, with credentials) so its
 *     answer says whether to keep it: a 429 / 502 / 503 / 504 or no network keeps the
 *     events in memory (never on the device) for the next flush. The hide / leave flush
 *     uses sendBeacon (text/plain: no CORS preflight), unless it carries such events;
 *   - links that leave are read from one delegated click listener, errors from two
 *     capture listeners. Nothing runs per frame.
 */
import type { BufferedOp, Landing, TrackCore } from './track';

type Ev = [string, Record<string, unknown>, number];

const BATCH = 25;
const FIRST_FLUSH = 5000;
const FLUSH = 15000;
const HEARTBEAT = 20000;
const IDLE_STOP = 15 * 60_000;
/** Events kept for another try, at most (the oldest go first). */
const PENDING_MAX = 200;
const MAX_ERRORS = 3;
/** Presence signals: never kept for another try (the next batch says where things are). */
const SIGNALS = new Set(['hb', 'hide', 'leave', 'back']);
/** Answers that mean "try again later". */
const RETRY = new Set([429, 502, 503, 504]);
const HOST_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The LIBRAIN paper's DOI (10.5281/zenodo.20745782). */
const LIBRAIN_DOI = /20745782/;
/** The visitor's "don't recognise this device" choice on this origin, as on erenmutlu.me. */
const DID_OPTOUT_KEY = 'did-optout';

let endpoint = '';
let pv = '';
let path = '';
let section = '';
let timer = 0;
let hbTimer = 0;
let lastAct = 0;
let errors = 0;
let flushed = false;
/** What the server was last told about this page: visible, hidden or left. */
let presence: 'active' | 'hidden' | 'left' = 'active';
const queue: Ev[] = [];
/** Events whose batch did not get through, oldest first. */
const pending: Ev[] = [];

const now = () => Math.round(performance.now());
const lang = () => (document.documentElement.lang === 'tr' ? 'tr' : 'en');
const theme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

/** The visitor asked this origin not to be recognised across days (localStorage did-optout = "1"). */
function noDeviceId(): boolean {
  try {
    return localStorage.getItem(DID_OPTOUT_KEY) === '1';
  } catch {
    return false;
  }
}

function schedule() {
  if (!timer) timer = window.setTimeout(() => flush(), flushed ? FLUSH : FIRST_FLUSH);
}

function keep(events: Ev[]) {
  for (const e of events) if (!SIGNALS.has(e[0])) pending.push(e);
  if (pending.length > PENDING_MAX) pending.splice(0, pending.length - PENDING_MAX);
}

/** One batch. `beacon`: the hide / leave flush, whose answer nobody waits for. */
function send(json: string, events: Ev[], beacon: boolean) {
  if (beacon) {
    try {
      if (navigator.sendBeacon?.(endpoint, new Blob([json], { type: 'text/plain' }))) return;
    } catch {
      // use fetch
    }
  }
  try {
    void fetch(endpoint, {
      method: 'POST',
      body: json,
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      mode: 'cors',
      credentials: 'include',
    })
      .then((r) => {
        if (RETRY.has(r.status)) keep(events);
      })
      .catch(() => keep(events));
  } catch {
    keep(events);
  }
}

/** Sends what is queued. `final`: the hide / leave flush, the last chance for events that failed before. */
function flush(final = false): void {
  clearTimeout(timer);
  timer = 0;
  const retry = pending.length > 0 && (final || document.visibilityState === 'visible');
  if (retry) queue.unshift(...pending.splice(0)); // older first, so the batch stays in order
  if (!queue.length) return;
  // A batch that leaves while the page is hidden says so (the server reads any other batch as "visible").
  if (presence !== 'active' && !queue.some((e) => e[0] === 'hide' || e[0] === 'leave')) queue.push([presence === 'left' ? 'leave' : 'hide', {}, now()]);
  flushed = true;
  const nodid = noDeviceId();
  while (queue.length) {
    const events = queue.splice(0, BATCH);
    const body: Record<string, unknown> = { v: 1, site: 'librain', pv, p: path, l: lang() };
    if (section) body.s = section;
    body.a = now();
    if (nodid) body.nodid = 1;
    body.e = events;
    send(JSON.stringify(body), events, final && !retry);
  }
}

function event(name: string, props: Record<string, unknown>, t: number, immediate: boolean) {
  queue.push([name, props, t]);
  if (immediate) flush();
  else schedule();
}

/** A new route: what is queued leaves under the old path first, since a batch names one path. */
function route(next: string, s: string) {
  if (next === path) return;
  if (path && queue.some((e) => !SIGNALS.has(e[0]))) flush();
  path = next;
  section = s;
}

/* ---------------------------------------------------------------- the page view */

function pageview(landing: Landing) {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const device = !coarse ? 'desktop' : Math.min(screen.width, screen.height) >= 600 ? 'tablet' : 'mobile';
  const vw = [1920, 1600, 1280, 1024, 768, 480, 360].find((b) => innerWidth >= b) ?? 0;
  // t 0: the page view dates from the page's start, before the events this chunk replays.
  queue.push(['pageview', { ...landing, device, vw, theme: theme() }, 0]);
}

/* ---------------------------------------------------------------- links that leave */

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');

/** A link out, as erenmutlu.me names them: repo-librain, explainer-librain, doi-librain, portfolio … */
export function outboundOf(href: string, here: string): { kind: 'github' | 'other'; id?: string; host?: string } | null {
  let u: URL;
  try {
    u = new URL(href, here);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || u.origin === new URL(here).origin) return null;
  const h = u.hostname.toLowerCase();
  const bare = h.replace(/^www\./, '');
  const seg = u.pathname.split('/').filter(Boolean);
  let o: { kind: 'github' | 'other'; id?: string; host?: string };
  if (bare === 'github.com') {
    o = { kind: 'github' };
    if (seg.length >= 2) o.id = /discoveries-explained/i.test(u.pathname) ? `explainer-${slug(seg[1]!)}` : slug(`repo-${seg[1]!}`);
  } else if ((bare === 'doi.org' || bare === 'zenodo.org') && LIBRAIN_DOI.test(u.pathname)) {
    o = { kind: 'other', id: 'doi-librain' };
  } else if (bare === 'erenmutlu.me') {
    o = { kind: 'other', id: /^\/(privacy|tr\/gizlilik)(\/|$)/.test(u.pathname) ? 'privacy' : 'portfolio' };
  } else {
    o = { kind: 'other' };
  }
  if (o.kind === 'other' && HOST_RE.test(h)) o.host = h;
  if (o.id && !ID_RE.test(o.id)) delete o.id;
  return o;
}

function onClick(e: MouseEvent) {
  const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null;
  if (!a) return;
  const o = outboundOf(a.href, location.href);
  if (o) event('outbound', o, now(), true);
}

/* ---------------------------------------------------------------- errors */

/** A message without links, emails or query strings, at most 120 characters. */
const scrub = (m: string) =>
  m
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'")]+/gi, '<url>')
    .replace(/[^\s@'"<>]+@[^\s@'"<>]+\.[a-z]{2,}/gi, '<email>')
    .replace(/\?[^\s'")]*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

/** A file as a path (this site) or host/path (elsewhere), without its query; null for an extension's or a data: URL. */
function srcOf(url: string | undefined | null): string | null {
  if (!url) return '';
  let u: URL;
  try {
    u = new URL(url, location.href);
  } catch {
    return '';
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  return (u.origin === location.origin ? u.pathname : `${u.host}${u.pathname}`).slice(0, 200);
}

function reportError(k: 'js' | 'promise' | 'asset', src: string | null, msg: string, line?: number) {
  if (src === null || errors >= MAX_ERRORS) return;
  const m = scrub(msg);
  if (/^ResizeObserver loop|^Script error\.?$/i.test(m)) return; // benign, or a cross-origin script with no detail
  errors++;
  const d: Record<string, unknown> = { k, src, msg: m };
  if (line && line > 0) d.line = Math.round(line);
  event('err', d, now(), false);
}

function watchErrors() {
  addEventListener(
    'error',
    (e) => {
      const t = e.target;
      if (t instanceof Element && t !== document.documentElement) {
        // A file that failed to load (only those reach the capture phase with an element target).
        const el = t as Partial<HTMLImageElement & HTMLLinkElement>;
        reportError('asset', srcOf(el.currentSrc || el.src || el.href), t.tagName.toLowerCase());
        return;
      }
      const ev = e as ErrorEvent;
      reportError('js', srcOf(ev.filename), String(ev.error?.message ?? ev.message ?? 'error'), ev.lineno);
    },
    true,
  );
  addEventListener('unhandledrejection', (e) => {
    const r = (e as PromiseRejectionEvent).reason as { message?: string; name?: string } | string | undefined;
    if (typeof r === 'object' && r?.name === 'AbortError') return; // a request the page cancelled itself
    reportError('promise', '', typeof r === 'string' ? r : String(r?.message ?? r ?? 'rejection'));
  });
}

/* ---------------------------------------------------------------- presence */

const signal = (name: 'hb' | 'hide' | 'leave' | 'back') => queue.push([name, {}, now()]);

function heartbeat() {
  hbTimer = 0;
  if (document.visibilityState !== 'visible' || presence !== 'active' || Date.now() - lastAct > IDLE_STOP) return;
  signal('hb');
  flush();
  hbTimer = window.setTimeout(heartbeat, HEARTBEAT);
}
const beatLater = () => {
  clearTimeout(hbTimer);
  hbTimer = window.setTimeout(heartbeat, HEARTBEAT);
};

/** Hidden or left: no more heartbeats, and what is queued goes at once. */
function away(how: 'hide' | 'leave') {
  if (presence === 'left' || (how === 'hide' && presence === 'hidden')) return;
  presence = how === 'leave' ? 'left' : 'hidden';
  clearTimeout(hbTimer);
  hbTimer = 0;
  signal(how);
  flush(true);
}

/** Visible again, or back from the back/forward cache: said at once, then the heartbeat resumes. */
function back() {
  if (presence === 'active') return;
  presence = 'active';
  lastAct = Date.now();
  signal('back');
  flush();
  beatLater();
}

/* ---------------------------------------------------------------- start */

/** Once per page load (lib/track.ts): the page view, the calls made so far, the listeners. */
export function startCore(url: string, landing: Landing, buffered: BufferedOp[]): TrackCore {
  endpoint = url;
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  pv = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  lastAct = Date.now();
  watchErrors();

  const first = buffered.find((op): op is Extract<BufferedOp, { path: string }> => 'path' in op);
  path = first?.path ?? '/other';
  section = first?.section ?? '';
  pageview(landing);
  let urgent = false;
  for (const op of buffered) {
    if ('path' in op) route(op.path, op.section);
    else {
      queue.push([op.name, op.props, op.t]);
      urgent ||= op.now;
    }
  }

  const opts = { capture: true, passive: true };
  document.addEventListener('click', onClick, opts);
  document.addEventListener('auxclick', onClick, opts);
  // Input after a long idle (the heartbeat had stopped): still here, at once.
  const act = () => {
    lastAct = Date.now();
    if (!hbTimer && presence === 'active' && document.visibilityState === 'visible') {
      signal('hb');
      flush();
      beatLater();
    }
  };
  for (const t of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(t, act, opts);
  // A page that was left comes back only through the back/forward cache (pageshow), never through visibilitychange.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') away('hide');
    else if (presence === 'hidden') back();
  });
  addEventListener('pagehide', () => away('leave'));
  addEventListener('pageshow', (e) => {
    if (e.persisted) back();
  });
  if (document.visibilityState === 'hidden') {
    presence = 'hidden';
    signal('hide');
  } else beatLater();

  if (urgent) flush();
  else schedule();

  return { event, route };
}
