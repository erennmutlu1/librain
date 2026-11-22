# Visit counts: what the demo sends

The public demo at https://librain.erenmutlu.me reports anonymous visit counts to
the owner's own counter at `https://www.erenmutlu.me/api/e/`, the same endpoint,
batch format and rules as erenmutlu.me itself. Code: `src/lib/track.ts` (the typed
API the screens call), `src/lib/trackCore.ts` (batches, presence, page view, links
out, errors; its own chunk, loaded after the page has loaded), `src/lib/trackRun.ts`
(runs). Tests: `src/lib/track.test.ts`.

## Who reports

Only the public build (`VITE_PUBLIC_DEMO=true`) on `https://librain.erenmutlu.me`.
Nothing is sent, and the core chunk is never loaded:

- with Global Privacy Control or Do Not Track;
- from an automated browser (`navigator.webdriver`);
- from any other host: localhost, forks, copies, previews, the owner's own builds
  (which do not even contain the core).

`npm run dev` only: `?track=force` reports from localhost and from an automated
browser, never past GPC or DNT. `VITE_TRACK_URL` overrides the endpoint (for
example `http://localhost:4321/api/e/` for a local portfolio).

The demo's own code sets no cookies and stores nothing to recognise the visitor.
The page-load id lives in memory. The `em_did` device cookie that `/api/e/` sets
(`Domain=erenmutlu.me`, HttpOnly) is the server's, not the demo's, but a visitor's
browser receives it from a demo visit too. The demo reads one flag:
`localStorage['did-optout'] === '1'` on its own origin adds `nodid: 1` to every batch.

## Transport

| When | How |
| --- | --- |
| While the page is up | `fetch(url, { method: 'POST', keepalive: true, mode: 'cors', credentials: 'include', headers: { 'Content-Type': 'application/json' } })`. This is preflighted. 429, 502, 503, 504 or a network error keeps the batch's events in memory (at most 200, oldest dropped first; presence signals are never kept) and resends them, oldest first, with the next flush while the page is visible. |
| The hide / leave flush | `navigator.sendBeacon(url, new Blob([json], { type: 'text/plain' }))`, so there is no preflight. If that flush carries events that failed before, it uses the `fetch` above instead, so their answer can still be read. |

Batches leave 5 s after the core starts, then every 15 s while something is
queued, at once for a link that leaves, when the route changes (see `p`), with
each heartbeat, and on hide / leave. A batch holds at most 25 events.

## The batch

```ts
{
  v: 1,
  site: 'librain',
  pv: string,      // 12 chars [A-Za-z0-9_-], random per page load, memory only
  p: string,       // the route, below; never a query string
  l: 'en' | 'tr',  // <html lang>
  s?: string,      // the screen: lb_view.view with '_' → '-' ('explore-quiz'); passes ID_RE
  a: number,       // ms since the page started, when sent
  nodid?: 1,       // only when localStorage['did-optout'] === '1'
  e: [name: string, props: object, t: number][]  // t: ms since the page started
}
```

**One batch names one path.** On a route change, whatever is queued (other than
presence signals) leaves under the old path first. So every event's `p` is the
screen it happened on, and the visit's first batch carries the landing path. Calls
made before the core loads are replayed with their own `t`. The page view has
`t = 0` (the page's start), so it sorts before them.

## Paths and screens

`p`, `lb_view.view` and `lb_view.id` come from the pathname alone. A trailing slash
(GitHub Pages serves `/explore/` as a directory index) and letter case are normalised.

| Route | `view` | `id` | `p` |
| --- | --- | --- | --- |
| `/` | `home` | | `/` |
| `/library` | `library` | | `/library` |
| `/ask` | `ask` | | `/ask` |
| `/discover` | `discover` | | `/discover` |
| `/discover/featured` | `featured` | | `/discover/featured` |
| `/discover/featured/:id` | `featured` | `D1` | `/discover/featured/D1` |
| `/explore` | `explore` | | `/explore` |
| `/explore/stats` | `explore_stats` | | `/explore/stats` |
| `/explore/quiz` | `explore_quiz` | | `/explore/quiz` |
| `/explore/:id` | `idea` | `F4` | `/explore/F4` |
| `/explore/:id/full` | `idea` | `F4` | `/explore/F4/full` |
| `/compare` | `compare` | | `/compare` |
| `/history` | `history` | | `/history` |
| `/history/:id` | `history_item` | never | `/history/item` |
| anything else | `other` | | `/other` |

An idea id is `/^[A-Z]{1,2}\d{1,3}$/`, uppercase (A7, F4, X05, D1); it passes
`SHORT_ID`. A segment that isn't one is never sent: it becomes `/explore/unknown`
or `/discover/featured/unknown`, with no `id`. A History record's id (a run's
correlation id, unique to the visitor's own run) is never sent.

## Events

Every property is a short enum, a number or an id, never typed text.

### Shared with erenmutlu.me (same props)

| Event | Props | Sent |
| --- | --- | --- |
| `pageview` | `device: 'mobile'\|'tablet'\|'desktop'`, `vw: 0\|360\|480\|768\|1024\|1280\|1600\|1920`, `theme: 'light'\|'dark'`, `ref?: host`, `utm_source?`, `utm_medium?`, `utm_campaign?`, `utm_term?`, `utm_content?` (≤ 100 chars each) | Once per page load, `t = 0`. `ref` is the referrer's host and is kept for `erenmutlu.me` / `www.erenmutlu.me` ("came from the portfolio"); only the demo's own host is dropped. `?s=` / `?ref=` become `utm_source` (`li` → `linkedin`, `wa` → `whatsapp` …, as on the portfolio) and are removed from the address before the router starts, for every visitor. No `gpu`. |
| `outbound` | `kind: 'github'\|'other'`, `id?` (ID_RE), `host?` (only with `other`) | Each click (or middle click) on a link to another site, sent at once. Ids: `repo-librain` (any `github.com/erennmutlu1/librain/…` link: repo, LICENSE, experiments folder), `explainer-librain` (the "Ideas explained" PDF), `doi-librain` (`host: doi.org`), `portfolio` (`host: erenmutlu.me`), **`privacy`** (`host: www.erenmutlu.me`, the footer's privacy link). Other sites: `host` only (`arxiv.org`, `console.anthropic.com`, `platform.openai.com`). |
| `lang_switch` | `to: 'en'\|'tr'` | The language actually changed (header switch or command palette). |
| `theme_switch` | `to: 'light'\|'dark'` | The theme actually changed (header, menu or command palette). |
| `err` | `k: 'js'\|'promise'\|'asset'`, `src` (path, or host/path; no query; ≤ 200), `line?`, `msg` (≤ 120, links and emails removed) | At most 3 per page load. No `d` (the build's commit isn't in the demo's build) and no `gl`. Cancelled requests (`AbortError`) are not errors. |
| `hb`, `hide`, `leave`, `back` | `{}` | As on the portfolio: `hb` every 20 s while visible and used in the last 15 min (and at once on input after a longer idle); `hide` when hidden; `leave` on pagehide; `back` when visible again or restored from the back/forward cache. |

`vitals` is not sent: the demo has no `web-vitals` dependency.

### The demo's own

**`lb_view`** `{ view, id? }`: a screen shown. Sent on every route change,
including the first; the same path twice in a row is sent once. See the table above.

**`lb_explore`** `{ action, value? }`: Explore used.

| `action` | `value` | When |
| --- | --- | --- |
| `filter` | a category prefix, uppercase (`D A C N F J P S W X M L E`), or `saved`, or `all` | A category chip; the Saved filter turned on; the All chip or "Show all". Turning Saved off sends nothing. |
| `sort` | `rating`\|`novelty`\|`plausibility`\|`risk` | The sort select changed. |
| `search` | none | The search box got its first non-empty text, at most once per page load. Never the text. |
| `shuffle` | the idea id it opened (`A3`) | "Surprise me" (on any Explore screen). |
| `page` | `ratings` | "How ratings work" opened (on the list or an idea page). Explore has no pages of results, so `page` carries this one panel. |

The grid/list layout and bookmarks are not sent.

**`lb_quiz`** `{ right: boolean, item }`: a Spot the risk answer. `item` is the
sentence id with its dot as a hyphen (`D1.2` → `D1-2`; SHORT_ID has no dot).
Sent for every answer.

**`lb_run`** `{ mode, phase, keys, ms?, err? }`: a Discover, Ask or Compare run.

- `mode`: `discover` | `ask` | `compare`.
- `phase`: `start` | `done` | `fail`.
- `keys`: `true` when the run went to the API with the visitor's own keys (Live,
  both keys saved). `false` for every Recorded replay, whether or not keys are
  saved. Never the keys.
- `ms`: an integer, 0 to 3 600 000, on `done` and `fail`.
- `err`, on `fail`:

  | `err` | Meaning |
  | --- | --- |
  | `cancel` | Cancelled: the Cancel button, a new run, a switch between Recorded and Live. |
  | `no_recording` | Recorded mode, and the inputs match no recording. |
  | `provider` | Anthropic or OpenAI refused (key rejected, no credit, provider rate limit). |
  | `keys` | 401: keys missing. |
  | `rate_limit` | 429 from the LIBRAIN API. |
  | `bad_request` | 400 or 422. |
  | `server` | 5xx. |
  | `http` | Any other HTTP status. |
  | `network`, `parse`, `stream` | The client's own error kinds. |
  | `other` | Anything else. |

Recorded replays count as runs. Discover and Ask turn down unmatched inputs
before starting, so their `no_recording` is a `fail` without a `start` (and
without `ms`). Compare starts, then fails with `no_recording`. The topics, the
question and the chosen recording are never sent.

**`lb_share`** `{ what }`: **requested addition, not yet accepted by the server.**
`what` is `link` | `run_id` | `markdown` | `json` | `csv`:

- `link`: "Copy link" on an idea, when the copy worked;
- `run_id`: the copy button next to a request id;
- `markdown`, `json`, `csv`: every download (a run's Markdown or JSON, History's
  export, a table's CSV).

Until `/api/e/` has `lb_share: { what: oneOf([...]) }` in its schema, these events
are dropped one by one. The rest of their batch is unaffected; a batch holding only
an `lb_share` answers 400 and is not resent.

## Never sent

Topics, questions, search text or anything else typed; API keys; answers; History
record ids and correlation ids; query strings. The Library's arXiv ingest and PDF
upload are hidden in the public build, so there is no ingest event.

## For the server side

- **Origin and serving.** The origin is `https://librain.erenmutlu.me`: GitHub
  Pages, custom domain, base path `/`. It is a single-page app, with a copy of
  `index.html` at each known route and `404.html` for the rest. Every route change
  is client-side, so expect one page view per load and many `lb_view`s.
- **Same-site cookies.** `librain.erenmutlu.me` → `www.erenmutlu.me` is same-site
  (`Sec-Fetch-Site: same-site`). Both the beacon and the `fetch` carry `Origin` and
  the cookies of `www.erenmutlu.me` / `.erenmutlu.me`.
- **CORS on every answer.** Every answer, including 400, 413 and 503, needs
  `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials`. Otherwise
  the `fetch` sees a network error and resends the batch, which duplicates its
  events. A beacon's answer is never read.
- **Origin check.** The beacon is not subject to CORS, so the `Origin` check on
  POST is what keeps other sites out.
- **Dev servers.** In dev, the demo runs on Vite's port, 5173 by default (the next
  free one if taken), with `VITE_PUBLIC_DEMO=true npm run dev` and `?track=force`.
  `npm run preview` (4173) never reports: `force` is dev-only. Any other port needs
  `LIBRAIN_ORIGINS`.
- **Rate.** A batch per route change means more, smaller batches than the
  portfolio. Clicking through 30 screens a minute is about 60 events + batches,
  well under 150.
