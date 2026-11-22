/*
 * The public demo's visit counts, first-party, sent to the owner's own counter at
 * https://www.erenmutlu.me/api/e/ (the same counter and rules as erenmutlu.me;
 * web/TRACKING.md is the exact wire format).
 *
 * This module is the small, typed API the screens call (`track('lb_quiz', …)`,
 * `trackView`; runs go through trackRun.ts). It has no imports, so any module
 * can use it. It decides once whether this page reports at all and,
 * if it does, keeps the calls in memory until trackCore.ts (its own chunk: the
 * batches, presence, the page view, clicks out, errors) loads in an idle moment
 * after the page has loaded. Everywhere else every call is a no-op:
 *   - only the public build (VITE_PUBLIC_DEMO) on https://librain.erenmutlu.me
 *     reports; forks, copies, previews, localhost and the owner's builds never do;
 *   - nothing with Global Privacy Control or Do Not Track, or from an automated browser;
 *   - `npm run dev` only: ?track=force reports from localhost and from an automated
 *     browser (never past GPC / DNT), to VITE_TRACK_URL when that is set.
 * This code stores nothing on the device (no cookies, no storage; the page-load id
 * lives in memory). Every property is a short enum, a number or an id, never typed text.
 */
/** The demo's address: the only host that reports. */
export const TRACK_HOST = 'librain.erenmutlu.me';
export const TRACK_URL: string = import.meta.env.VITE_TRACK_URL || 'https://www.erenmutlu.me/api/e/';

/** The screens, one per route (lb_view.view). */
export type LbView =
  | 'home'
  | 'library'
  | 'ask'
  | 'discover'
  | 'featured'
  | 'explore'
  | 'explore_stats'
  | 'explore_quiz'
  | 'idea'
  | 'compare'
  | 'history'
  | 'history_item'
  | 'other';
export type RunMode = 'ask' | 'discover' | 'compare';
/** Why a run failed (lb_run.err). */
export type RunErr =
  | 'cancel'
  | 'no_recording'
  | 'provider'
  | 'keys'
  | 'rate_limit'
  | 'bad_request'
  | 'server'
  | 'http'
  | 'network'
  | 'parse'
  | 'stream'
  | 'other';
export type ShareWhat = 'link' | 'run_id' | 'markdown' | 'json' | 'csv';
type Utm = 'utm_source' | 'utm_medium' | 'utm_campaign' | 'utm_term' | 'utm_content';

/** Each event's properties, exactly as sent. */
export interface EventProps {
  pageview: { device: 'mobile' | 'tablet' | 'desktop'; vw: number; theme: 'light' | 'dark'; ref?: string } & Partial<Record<Utm, string>>;
  outbound: { kind: 'github' | 'other'; id?: string; host?: string };
  lang_switch: { to: 'en' | 'tr' };
  theme_switch: { to: 'light' | 'dark' };
  err: { k: 'js' | 'promise' | 'asset'; src: string; line?: number; msg: string };
  lb_view: { view: LbView; id?: string };
  lb_explore: { action: 'filter' | 'sort' | 'search' | 'shuffle' | 'page'; value?: string };
  lb_quiz: { right: boolean; item?: string };
  lb_run: { mode: RunMode; phase: 'start' | 'done' | 'fail'; keys: boolean; ms?: number; err?: RunErr };
  lb_share: { what: ShareWhat };
}
export type EventName = keyof EventProps;

export interface TrackOptions {
  /** Send at once instead of with the next batch (links that leave). */
  now?: boolean;
  /** At most once per page load under this key. */
  once?: string;
}

/** Where a visit came from, read once at startup (ref, utm_*, the short ?s= / ?ref= tags). */
export type Landing = Pick<EventProps['pageview'], 'ref' | Utm>;

/** What the core does with what this module hands it. */
export interface TrackCore {
  event(name: string, props: Record<string, unknown>, t: number, now: boolean): void;
  route(path: string, section: string): void;
}

/** A call made before the core loaded, replayed in order when it does. */
export type BufferedOp = { name: string; props: Record<string, unknown>; t: number; now: boolean } | { path: string; section: string };

const HOST_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
/** An idea's id as the URLs write it: F4, X05, D1. */
const IDEA_ID = /^[A-Za-z]{1,2}\d{1,3}$/;
/** ?s= codes and the source they stand for, as on erenmutlu.me (anything else is kept as written). */
const S_TAGS: Record<string, string> = { wa: 'whatsapp', li: 'linkedin', ig: 'instagram', tg: 'telegram', fb: 'facebook', x: 'x', gh: 'github', mail: 'email', cv: 'cv' };
const MAX_OPS = 200;

let allowed: boolean | null = null;
let core: TrackCore | null = null;
let landing: Landing = {};
let lastPath = '';
const ops: BufferedOp[] = [];
const onceKeys = new Set<string>();

const now = () => Math.round(performance.now());

/** Whether this page reports at all; decided once per page load. */
export function tracking(): boolean {
  if (allowed !== null) return allowed;
  if (import.meta.env.VITE_PUBLIC_DEMO !== 'true' || typeof window === 'undefined') return (allowed = false);
  const n = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const w = window as Window & { doNotTrack?: string };
  if (n.globalPrivacyControl === true || n.doNotTrack === '1' || w.doNotTrack === '1' || n.msDoNotTrack === '1') return (allowed = false);
  const force = import.meta.env.DEV && /[?&]track=force\b/.test(location.search);
  if (force) return (allowed = true);
  return (allowed = n.webdriver !== true && location.protocol === 'https:' && location.hostname === TRACK_HOST);
}

/** One event. Inert unless tracking(). */
export function track<N extends EventName>(name: N, props: EventProps[N], opts: TrackOptions = {}): void {
  if (!tracking()) return;
  if (opts.once) {
    if (onceKeys.has(opts.once)) return;
    onceKeys.add(opts.once);
  }
  const p = props as unknown as Record<string, unknown>;
  if (core) core.event(name, p, now(), Boolean(opts.now));
  else if (ops.length < MAX_OPS) ops.push({ name, props: p, t: now(), now: Boolean(opts.now) });
}

/**
 * The screen a path shows, and the path as sent: the route with a valid idea id,
 * never anything typed (an unknown path is "/other", a History record "/history/item").
 */
export function routeOf(pathname: string): { view: LbView; path: string; id?: string } {
  const seg = pathname.split('/').filter(Boolean).map((s) => s.toLowerCase());
  const [a = '', b = '', c = ''] = seg;
  const n = seg.length;
  const other = { view: 'other', path: '/other' } as const;
  if (n === 0) return { view: 'home', path: '/' };
  if (n === 1 && (a === 'library' || a === 'ask' || a === 'compare' || a === 'history' || a === 'discover' || a === 'explore')) return { view: a, path: `/${a}` };
  if (a === 'history' && n === 2) return { view: 'history_item', path: '/history/item' };
  if (a === 'discover' && b === 'featured') {
    if (n === 2) return { view: 'featured', path: '/discover/featured' };
    if (n === 3 && IDEA_ID.test(c)) return { view: 'featured', path: `/discover/featured/${c.toUpperCase()}`, id: c.toUpperCase() };
    return n === 3 ? { view: 'featured', path: '/discover/featured/unknown' } : other;
  }
  if (a === 'explore') {
    if (n === 2 && (b === 'stats' || b === 'quiz')) return { view: b === 'stats' ? 'explore_stats' : 'explore_quiz', path: `/explore/${b}` };
    if (n === 2 || (n === 3 && c === 'full')) {
      const id = IDEA_ID.test(b) ? b.toUpperCase() : undefined;
      const path = `/explore/${id ?? 'unknown'}${n === 3 ? '/full' : ''}`;
      return id ? { view: 'idea', path, id } : { view: 'idea', path };
    }
  }
  return other;
}

/** A route shown (App, on every pathname): lb_view, and the path later events are sent under. */
export function trackView(pathname: string): void {
  if (!tracking()) return;
  const r = routeOf(pathname);
  if (r.path === lastPath) return; // the same screen (StrictMode's second effect, a re-render)
  lastPath = r.path;
  const section = r.view.replace(/_/g, '-');
  if (core) core.route(r.path, section);
  else if (ops.length < MAX_OPS) ops.push({ path: r.path, section });
  track('lb_view', r.id ? { view: r.view, id: r.id } : { view: r.view });
}

/**
 * Once, before the app renders (main.tsx, public build): reads where the visit
 * came from, takes the short ?s= / ?ref= tags out of the address (before the
 * router sees them, so the shared link stays clean), and, when this page
 * reports, loads the core after the page has loaded, in an idle moment.
 */
export function startTracking(): void {
  if (typeof window === 'undefined') return;
  const q = new URLSearchParams(location.search);
  const l: Landing = {};
  try {
    const r = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : '';
    // Kept when it is erenmutlu.me: that is how "came from the portfolio" is counted.
    if (r && r !== location.hostname && HOST_RE.test(r)) l.ref = r;
  } catch {
    // no referrer
  }
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const) {
    const v = q.get(k)?.replace(/\s+/g, ' ').trim().slice(0, 100);
    if (v) l[k] = v;
  }
  const short = q.get('s') ?? q.get('ref');
  if (short !== null) {
    const tag = short.toLowerCase().replace(/[^a-z0-9._-]+/g, '').slice(0, 40);
    if (tag && !l.utm_source) l.utm_source = S_TAGS[tag] ?? tag;
    q.delete('s');
    q.delete('ref');
    const rest = q.toString();
    try {
      history.replaceState(history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
    } catch {
      // a sandboxed frame
    }
  }
  landing = l;
  if (!tracking()) return;

  const load = () =>
    import('./trackCore').then(
      ({ startCore }) => {
        core = startCore(TRACK_URL, landing, ops.splice(0));
      },
      () => {
        // No core (offline, a failed chunk): nothing is counted, nothing breaks.
        ops.length = 0;
        allowed = false;
      },
    );
  const idle = () => ('requestIdleCallback' in window ? requestIdleCallback(() => void load(), { timeout: 3000 }) : setTimeout(() => void load(), 1500));
  if (document.readyState === 'complete') idle();
  else addEventListener('load', idle, { once: true });
}

/** Tests only: forget the decision and every queued call. */
export function resetTracking(): void {
  allowed = null;
  core = null;
  lastPath = '';
  landing = {};
  ops.length = 0;
  onceKeys.clear();
}
