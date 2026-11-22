import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NO_RECORDING } from '../api/errors';
import { resetTracking, routeOf, track, trackView, tracking } from './track';
import { outboundOf, startCore } from './trackCore';
import { runErr } from './trackRun';

// What www.erenmutlu.me/api/e/ checks (src/lib/server/ingest.ts there).
const PATH_RE = /^\/[A-Za-z0-9\-._~%/]{0,199}$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SHORT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/;

afterEach(() => resetTracking());

describe('routeOf', () => {
  it.each([
    ['/', 'home', '/', undefined],
    ['/library', 'library', '/library', undefined],
    ['/Library/', 'library', '/library', undefined],
    ['/explore/', 'explore', '/explore', undefined],
    ['/explore/stats', 'explore_stats', '/explore/stats', undefined],
    ['/explore/quiz', 'explore_quiz', '/explore/quiz', undefined],
    ['/explore/f4', 'idea', '/explore/F4', 'F4'],
    ['/explore/X05/full', 'idea', '/explore/X05/full', 'X05'],
    ['/discover', 'discover', '/discover', undefined],
    ['/discover/featured', 'featured', '/discover/featured', undefined],
    ['/discover/featured/D1', 'featured', '/discover/featured/D1', 'D1'],
    ['/compare', 'compare', '/compare', undefined],
    ['/history', 'history', '/history', undefined],
  ])('%s is %s', (pathname, view, path, id) => {
    expect(routeOf(pathname)).toEqual(id ? { view, path, id } : { view, path });
  });

  it('never sends anything typed into the address', () => {
    expect(routeOf('/explore/my secret notes')).toEqual({ view: 'idea', path: '/explore/unknown' });
    expect(routeOf('/discover/featured/hello-there')).toEqual({ view: 'featured', path: '/discover/featured/unknown' });
    expect(routeOf('/history/6f1c2a90-0e5b-4c4e-9a43-8d2b3f1e7c55')).toEqual({ view: 'history_item', path: '/history/item' });
    expect(routeOf('/jane.doe@example.com')).toEqual({ view: 'other', path: '/other' });
    expect(routeOf('/explore/F4/full/more')).toEqual({ view: 'other', path: '/other' });
  });

  it('gives paths, sections and ids the server accepts', () => {
    for (const p of ['/', '/explore/F4/full', '/discover/featured/D1', '/history/x', '/nope', '/explore/stats']) {
      const r = routeOf(p);
      expect(r.path).toMatch(PATH_RE);
      expect(r.view.replace(/_/g, '-')).toMatch(ID_RE);
      if (r.id) expect(r.id).toMatch(SHORT_ID);
    }
  });
});

describe('outboundOf', () => {
  const here = 'https://librain.erenmutlu.me/explore';
  it.each([
    ['https://github.com/erennmutlu1/librain', { kind: 'github', id: 'repo-librain' }],
    ['https://github.com/erennmutlu1/librain/blob/main/LICENSE', { kind: 'github', id: 'repo-librain' }],
    ['https://github.com/erennmutlu1/librain/blob/main/docs/LIBRAIN-discoveries-explained.pdf', { kind: 'github', id: 'explainer-librain' }],
    ['https://doi.org/10.5281/zenodo.20745782', { kind: 'other', id: 'doi-librain', host: 'doi.org' }],
    ['https://erenmutlu.me', { kind: 'other', id: 'portfolio', host: 'erenmutlu.me' }],
    ['https://www.erenmutlu.me/privacy/', { kind: 'other', id: 'privacy', host: 'www.erenmutlu.me' }],
    ['https://arxiv.org/abs/2005.11401', { kind: 'other', host: 'arxiv.org' }],
    ['https://console.anthropic.com/settings/keys', { kind: 'other', host: 'console.anthropic.com' }],
  ])('%s', (href, expected) => {
    expect(outboundOf(href, here)).toEqual(expected);
  });

  it('ignores the demo’s own links and non-web ones', () => {
    expect(outboundOf('/explore/F4', here)).toBeNull();
    expect(outboundOf('mailto:someone@example.com', here)).toBeNull();
  });
});

describe('runErr', () => {
  const http = (status: number, extra: Partial<ConstructorParameters<typeof ApiError>[0]> = {}) =>
    new ApiError({ kind: 'http', status, title: 'x', ...extra });
  it('maps failures to short codes', () => {
    expect(runErr(new DOMException('stop', 'AbortError'))).toBe('cancel');
    expect(runErr(new ApiError({ kind: 'aborted', title: 'Request cancelled' }))).toBe('cancel');
    expect(runErr(http(404, { title: NO_RECORDING }))).toBe('no_recording');
    expect(runErr(http(401, { provider: 'anthropic' }))).toBe('provider');
    expect(runErr(http(401))).toBe('keys');
    expect(runErr(http(429))).toBe('rate_limit');
    expect(runErr(http(400))).toBe('bad_request');
    expect(runErr(http(503))).toBe('server');
    expect(runErr(new ApiError({ kind: 'network', title: 'Network error' }))).toBe('network');
    expect(runErr(new Error('boom'))).toBe('other');
  });
});

describe('outside the public demo', () => {
  it('reports nothing and loads nothing', () => {
    expect(tracking()).toBe(false);
    track('lb_quiz', { right: true, item: 'D1-2' });
    trackView('/explore');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('the core', () => {
  it('sends one well-formed batch per path, with the page view first', () => {
    vi.useFakeTimers();
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        expect(url).toBe('https://example.test/api/e/');
        expect(init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'include', mode: 'cors' });
        sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return Promise.resolve(new Response(null, { status: 204 }));
      }),
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    window.localStorage.setItem('did-optout', '1');

    const core = startCore('https://example.test/api/e/', { ref: 'www.erenmutlu.me', utm_source: 'linkedin' }, [
      { path: '/explore', section: 'explore' },
      { name: 'lb_view', props: { view: 'explore' }, t: 120, now: false },
    ]);
    core.event('lb_explore', { action: 'sort', value: 'novelty' }, 300, false);
    core.route('/explore/F4', 'idea');
    core.event('lb_view', { view: 'idea', id: 'F4' }, 400, false);
    // The route change sent the first batch; the next one leaves 15 s later.
    vi.advanceTimersByTime(15000);
    vi.useRealTimers();

    expect(sent).toHaveLength(2);
    const [first, second] = sent as [Record<string, unknown>, Record<string, unknown>];
    expect(Object.keys(first)).toEqual(['v', 'site', 'pv', 'p', 'l', 's', 'a', 'nodid', 'e']);
    expect(first).toMatchObject({ v: 1, site: 'librain', p: '/explore', l: 'en', s: 'explore', nodid: 1 });
    expect(first.pv).toMatch(/^[A-Za-z0-9_-]{8,24}$/);
    expect(first.e).toEqual([
      ['pageview', { ref: 'www.erenmutlu.me', utm_source: 'linkedin', device: 'desktop', vw: expect.any(Number), theme: 'light' }, 0],
      ['lb_view', { view: 'explore' }, 120],
      ['lb_explore', { action: 'sort', value: 'novelty' }, 300],
    ]);
    expect(second).toMatchObject({ p: '/explore/F4', s: 'idea', pv: first.pv, e: [['lb_view', { view: 'idea', id: 'F4' }, 400]] });
  });
});
