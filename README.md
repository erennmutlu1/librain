# LIBRAIN

> **A multi-agent RAG system that reads scientific papers and proposes new hypotheses, built in .NET 10.**

![.NET](https://img.shields.io/badge/.NET-10.0-512BD4)
![Anthropic](https://img.shields.io/badge/Anthropic-Claude-D97757)
![Qdrant](https://img.shields.io/badge/Vector%20Store-Qdrant-DC382D)
![License](https://img.shields.io/badge/license-MIT-green)
![CI](https://github.com/erennmutlu1/librain/actions/workflows/ci.yml/badge.svg)
[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.20745782.svg)](https://doi.org/10.5281/zenodo.20745782)
[![Live demo](https://img.shields.io/badge/live%20demo-librain.erenmutlu.me-8B5CF6)](https://librain.erenmutlu.me)
![Status](https://img.shields.io/badge/status-Phase%203.A.5%20shipped-brightgreen)

LIBRAIN ingests open-access scientific papers from arXiv, builds a semantically-searchable knowledge base using vector embeddings, and uses a multi-agent reasoning pipeline to generate citation-grounded research hypotheses. Every output is auditable: from the retrieved excerpts to the LLM-as-a-Judge evaluation scores.

**Try it: [librain.erenmutlu.me](https://librain.erenmutlu.me).** The recorded runs (88 discoveries in thirteen fields) replay with no account and no key. Live runs use your own Anthropic and OpenAI keys, which are sent only with your own requests and never stored; the public API is read-only and keeps nothing (see [deploy/README.md](deploy/README.md)).

---

## What It Does

```
  ┌──────────┐    ┌──────────┐    ┌─────────────────────────┐
  │  arXiv   │───►│  Reader  │───►│        Qdrant           │
  │  papers  │    │  Agent   │    │     (vector store)      │
  └──────────┘    └──────────┘    └────┬────────────────┬───┘
                                       │                │
                                       ▼                ▼
                             ┌──────────────┐  ┌──────────────────┐
  /api/query    ────────────►│  Synthesis   │  │   Discovery      │◄──── /api/discover
                             │    Agent     │  │     Agent        │
                             └──────┬───────┘  └────────┬─────────┘
                                    ▼                   ▼
                             ┌──────────────┐  ┌────────────────────┐
                             │  Evaluator   │  │ NoveltyScorer +    │
                             │    Agent     │  │ Discovery Eval. +  │
                             │              │  │ ClaimValidator     │
                             │              │  │  (Task.WhenAll)    │
                             └──────┬───────┘  └────────┬───────────┘
                                    │                   │
                                    └─────────┬─────────┘
                                              ▼
                                 ┌─────────────────────────┐
                                 │  Application Insights   │
                                 │     (audit trail)       │
                                 └─────────────────────────┘
```

1. **Reader Agent.** Extracts text from arXiv PDFs, chunks it semantically, embeds chunks via OpenAI `text-embedding-3-small`, persists to Qdrant with metadata.
2. **Synthesis Agent.** On a user query, retrieves top-K chunks via vector search, prompts Anthropic Claude to generate citation-grounded hypotheses connecting concepts across papers.
3. **Evaluator Agent.** Uses LLM-as-a-Judge with a fixed rubric (plausibility, novelty, clarity) to score and filter hypotheses, reducing hallucinations.
4. **Discovery Mode** (Phase 2.5). A separate `POST /api/discover` endpoint takes one or two topics, retrieves evidence per topic, and asks Claude to propose a hypothesis that goes BEYOND the cited sources; the unsupported portion is flagged as `novelClaim` (the discovery, not a hallucination). Scored on a multi-axis rubric: deterministic novelty (cosine distance to nearest existing chunk), LLM-judged plausibility, and structural coherence. A cross-run consistency study (N=5) validates plausibility as the discriminating axis across hypotheses, while structural coherence functions as a well-formedness baseline.
5. **Claim-Level Validation** (Phase 3.A.5). The `extrapolation_basis` schema field plus a secondary `ClaimValidatorAgent` (Haiku 4.5) classify each sentence of `novelClaim` as `GROUNDED`, `EXTRAPOLATED`, or `RISKY` against the retrieved chunks. Addresses the companion paper's finding that 3 of 5 LIBRAIN outputs were rater-flagged for factually-framed speculation inside the `novelClaim` body. The validator runs in parallel with `Discovery Evaluator` (`Task.WhenAll`) so the extra pass costs roughly one Haiku call's latency, not three.
6. **Baseline Agents** (Phase 3.A). `NaiveRagAgent` (retrieval plus structured tool-use without a citation contract) and `SingleLlmAgent` (no retrieval, plain text) ship as ablation conditions for the companion paper's three-system comparison. Both reuse the same `Discovery Evaluator` and `NoveltyScorer` so cross-system scoring isolates pipeline structure from evaluator implementation.
7. **Audit Trail.** Every step (retrieval, generation, evaluation, claim validation) is logged to Application Insights with a correlation ID, enabling full reproducibility of any output. Every Anthropic call also records `cacheRead` + `cacheCreate` token counts so prompt-cache effectiveness is observable per request.

> Discovery Mode runs as a parallel pipeline off the same retrieval layer; it does not replace the Synthesis → Evaluator path.

---

## Reuse

LIBRAIN is built to be used and extended, not only read:

- **Run it on your own corpus.** Drop your PDFs into `data/papers/`, ingest, and get citation-grounded synthesis or cross-domain Discovery hypotheses over your own literature. No code changes needed.
- **Reuse the auditable-RAG components.** The structural citation-validation contract, the `novelClaim` speculation fence, the per-sentence `ClaimValidatorAgent`, the deterministic `RecursiveChunker`, the UUIDv5 chunk-id scheme, and the correlation-ID audit layer are independent pieces you can lift into other .NET RAG systems. See the standalone, zero-key runnable example in [`examples/ContractVerification/`](examples/ContractVerification/) (`dotnet run --project examples/ContractVerification`).
- **Swap the model without touching code.** Set `Models:SynthesisModel` to run model-substitution studies (for example Sonnet vs Haiku) on the same pipeline.
- **Benchmark your own RAG variant.** The three-system harness (LIBRAIN, Naive-RAG, Single-LLM) plus the experiment CLI scores any configuration on the same four-axis rubric, so you can drop in a new system and compare on equal footing.
- **Reuse the evaluation helpers.** The scoring, novelty, fabrication-counting, and inter-rater-agreement functions are pure, dependency-free, and unit-tested, so they work on outputs from other systems.
- **Reproduce or extend the study.** Committed result data plus the CLI reproduce the companion paper's numbers offline; add topic pairs or a larger corpus to extend it.

See [`docs/EXPERIMENTS.md`](docs/EXPERIMENTS.md) for the full command reference.

---

## Why This Project

Most RAG and agent tutorials are written in Python. LIBRAIN explores what production-grade agent architectures look like in **.NET 10**: plain C# agents wired through ASP.NET Core dependency injection, with no agent framework, calling Claude through the community `Anthropic.SDK` .NET client. It's a deliberate counter-example to the "AI = Python only" assumption.

The companion technical paper (`docs/architecture.pdf`) describes the original four-agent design, the simplifications made for the MVP, and the empirical results from the Phase B baseline experiment and the AFTER-FIX human-evaluation pilot. The paper is currently in revision; an arXiv preprint and a peer-reviewed venue submission are both in preparation. The current revision (71 pages, source in `docs/paper-source/`) integrates the hardening since the archived version, corrects stale statements (RQ3 is 65–67 fabricated citations; prompt caching only takes effect for the generation call; the stack, hosting, tests and cost figures), and adds Experiment 8 (§6.8, §7.11): 46 Discovery runs in nine fields. Every change is listed in `docs/paper-source/CHANGES.md`.

---

## Engineering Challenges

### Cosmos DB → Qdrant (twice)

The original plan targeted Azure Cosmos DB for NoSQL with its DiskANN vector index for an Azure-native production story. Phase 1 pivoted away from Cosmos for two reasons: the emulator was unstable on macOS Apple Silicon, and a paid managed service offered no learning advantage over a free local alternative for a prototype. We shipped against Qdrant in local Docker, with all data access confined to a single repository class so the swap remained a one-file change.

Phase 2.5 retired the Cosmos plan entirely. Qdrant Cloud's free tier (AWS Frankfurt; 0.5 vCPU, 1 GB RAM, 4 GB disk) accommodates the 218-chunk Phase 1 corpus comfortably and absorbed the Phase B expansion to 610 chunks (and later the 1,766-chunk, 41-paper corpus) without operator intervention. It runs the same engine as local development, uses the same vector dimension, distance metric, and UUIDv5 IDs, and auto-selects between local and cloud via API key presence in user-secrets. There is no schema migration between dev and production: they are the same engine on the same code path.

### noveltyTarget knob retirement (Phase 2.5)

An early `noveltyTarget` request parameter was wired into the Discovery Agent's system prompt as a soft calibration instruction on a 0-to-1 scale. Before exposing it to callers, a pre-deployment validation protocol ran three calls at `noveltyTarget = 0.2` and three at `noveltyTarget = 0.9`, retrieval held identical across all six runs. The measured mean novelty differential was 0.0184 against a 2-sigma noise band of 0.0668, and the direction inverted. The knob did not steer model behaviour in the intended way and was retired before reaching production users. The Discovery prompt now invites extrapolation unconditionally and the deterministic NoveltyScorer measures the result. Cosine-distance novelty is treated as a measurement surface, not a control surface.

### ClaimValidator and the AFTER-FIX pilot (Phase 3.A.5)

A single-rater blinded pilot in Phase 3.A flagged 3 of 5 LIBRAIN outputs for factual hallucination inside `novelClaim` text. The flagged content sat in the speculative body of the hypothesis, not in the citations, so the existing citation-validation contract did not catch it by construction. Phase 3.A.5 added a per-sentence `ClaimValidatorAgent` that labels each `novelClaim` sentence `GROUNDED`, `EXTRAPOLATED`, or `RISKY` with a hallucination probability, aggregated halo-resistant via the max rule in C#. The AFTER-FIX rerun under the same blinded protocol moved the flag count from 3 of 5 to 0 of 5, with `novelClaim` novelty rising from 4.00 to 4.40 on the rater's 1-to-5 scale.

That pilot was then extended to a full replication: two independent blinded three-rater panels covering 30 outputs in total (n=30). Pooled across both panels, LIBRAIN and Single-LLM drew zero rater-flagged hallucinations (0/30 each) against a Naive-RAG baseline that drew three (3/30, all on a single output that described a graph-neural-network weather model as an LLM), and pooled `novelClaim` novelty was LIBRAIN 4.47, Naive-RAG 1.80, Single-LLM 2.47 on the 1-to-5 scale. The per-rater scores and the pooled summary are committed under `experiments/hallucination-pilot/` (`batch2-ratings-rater{1,2,3}.csv`, `batch2-unblind-key.csv`, `combined-n30-per-system.csv`, `combined-n30-interrater.csv`); novelty inter-rater agreement is reported within each panel (Spearman 0.81 to 0.94), not pooled by position, because the panels are independent.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | .NET 10, ASP.NET Core Minimal APIs |
| API docs | Scalar.AspNetCore on top of `Microsoft.AspNetCore.OpenApi` |
| LLM (reasoning) | Anthropic Claude Sonnet 4.6 (synthesis), Haiku 4.5 (evaluation) via Anthropic.SDK 5.10 |
| Embeddings | OpenAI `text-embedding-3-small` (1536-dim) |
| Vector store | Qdrant 1.17 (local Docker in dev, Qdrant Cloud free tier in production, AWS Frankfurt) |
| Orchestration | Plain C# agents + ASP.NET Core DI (no agent framework) |
| PDF parsing | PdfPig |
| Observability | Application Insights, structured logging |
| Hosting | Render (`render.yaml`, public API at `librain.onrender.com`) + GitHub Pages (frontend at `librain.erenmutlu.me`); Docker Compose for self-hosting |

---

## Verify without API keys

The full ingest, synthesis, and discovery pipeline needs an Anthropic key, an OpenAI key, and a Qdrant instance (see [Quick Start](#quick-start) below). Everything else verifies offline, with no keys and no network:

```bash
# 1. Install the .NET 10 SDK (free): https://dotnet.microsoft.com
# 2. Build (no keys needed)
dotnet build LIBRAIN.sln

# 3. Run the test suite (282 tests, fully offline, no keys / network / Qdrant)
dotnet test LIBRAIN.Tests/LIBRAIN.Tests.csproj

# 4. Reproduce the paper numbers from committed result data (offline)
dotnet run --project LIBRAIN.Experiments -- analyze       # per-system descriptives + Spearman rho
dotnet run --project LIBRAIN.Experiments -- human-eval    # inter-rater agreement
```

The tests make no paid API calls and need no keys:

- **Pure logic**: chunking, citation validation, scoring, claim validation, fabrication counting, inter-rater agreement.
- **Replays of the committed results**: all 30 Discovery outputs in `experiments/discovery-openai/` are run through the current pipeline with the model's recorded outputs and must reproduce the committed quality, novelty and risk scores; all 40 RQ3 free-text answers must parse to the committed citation counts.
- **The whole HTTP API, in memory**: every endpoint (including progress streaming, compare and run history) against fake LLM, embedding and vector-store implementations, with real arXiv metadata captured from export.arxiv.org as fixtures.
- **Qdrant integration** (opt-in): `LIBRAIN_QDRANT_TEST_HOST=localhost dotnet test` against `docker compose up qdrant`. CI runs it against a Qdrant service container.

---

## Quick Start

```bash
# Clone
git clone https://github.com/erennmutlu1/librain.git
cd librain

# Configure secrets (one-time)
dotnet user-secrets set "Anthropic:ApiKey" "sk-ant-..." --project LIBRAIN
dotnet user-secrets set "OpenAI:ApiKey" "sk-..." --project LIBRAIN
dotnet user-secrets set "Qdrant:Host" "localhost" --project LIBRAIN

# Start the dev vector store (Qdrant)
docker run -d --name librain-qdrant -p 6333:6333 -p 6334:6334 \
  -v ~/qdrant-data:/qdrant/storage qdrant/qdrant

# Run
dotnet run --project LIBRAIN
```

### Or run everything with Docker

```bash
cp .env.example .env          # add OPENAI_API_KEY (and ANTHROPIC_API_KEY); .env is gitignored
docker compose up --build     # Qdrant + API + web UI; UI on http://localhost:5180, API on http://localhost:5080
```

Once the API is up:

```bash
# Ingest a paper (drop a PDF in data/papers/ first)
curl -k -X POST https://localhost:7XXX/api/papers/ingest \
  -F "file=@data/papers/2005.11401.pdf"

# Run a query
curl -k -X POST https://localhost:7XXX/api/query \
  -H "Content-Type: application/json" \
  -d '{"query":"How does retrieval-augmented generation mitigate hallucination?","topK":5}'
```

(Replace 7XXX with the port from the dotnet run startup log.)

---

## Web UI

`web/` is a React + Vite + TypeScript app over the API: **Library** (upload or arXiv ingest), **Ask** (citation chips open the cited passage), **Discover** (every `novelClaim` sentence coloured by its claim-validation verdict), **Compare** (the three systems side by side, fabricated citations in red) and **History** (saved runs). Long runs show live progress.

![Discover: each novel-claim sentence marked grounded, extrapolated or risky](web/docs/screenshots/discover.png)

```bash
cd web && npm ci
npm run dev                          # mock mode: replays committed experiment results and captured API output, no backend needed
VITE_USE_MOCKS=false npm run dev     # against the API on http://localhost:5000
```

Or run the API, Qdrant and the UI together with `docker compose up --build` (UI on http://localhost:5180). Details, screenshots and the fixture inventory are in [`web/README.md`](web/README.md).

## HTTP API

Interactive reference at `/scalar` when running in Development. Errors are `application/problem+json`.

| Endpoint | What it does |
|---|---|
| `GET /api/papers` | Ingested papers (id, title, authors, year, chunk count) |
| `POST /api/papers/ingest` | Ingest an uploaded PDF (multipart field `file`; the file name becomes the paper id) |
| `POST /api/papers/arxiv` | Ingest by arXiv id (`{"arxivId": "2005.11401"}`); title, authors and year come from the arXiv API |
| `DELETE /api/papers/{paperId}` | Remove a paper and all its chunks |
| `POST /api/query` | Citation-grounded answer + evaluator scores; every citation carries the cited passage |
| `POST /api/discover` | Discovery Mode hypothesis, `novelClaim`, per-sentence claim validation, scores |
| `POST /api/naive-rag`, `POST /api/single-llm` | The paper's two baseline systems |
| `POST /api/compare` | LIBRAIN, Naive-RAG and Single-LLM on one topic pair, concurrently |
| `POST /api/query/stream`, `POST /api/discover/stream` | Same as above as server-sent events: `progress` events, then one `result` (or `error`) |
| `GET /api/runs`, `GET /api/runs/{id}`, `DELETE /api/runs/{id}` | Saved runs (SQLite). The id is the response's `correlationId`, so this is also the audit lookup |

Configuration: `Cors:AllowedOrigins` (Development allows the Vite dev server), `Runs:DatabasePath` (default `data/runs.db`), `Anthropic:MaxConcurrentRequests` (default 4). The app refuses to start without `OpenAI:ApiKey` (embeddings) and `Qdrant:Host`.

**Before exposing the API publicly**, set `Security:ApiKey` (every `/api` call must then send it as `X-Api-Key`) and `RateLimiting:PaidRequestsPerHour` (per-client hourly cap on every endpoint that calls an LLM or the embedding API; requests over it get `429` and are never sent to a model). Both are off by default for local use.

---

## Example query result

Real output from the Phase 2 smoke test:

```jsonc
{
  "hypothesis": "Retrieval-augmented generation (RAG) mitigates 
                 hallucination by combining parametric memory with 
                 non-parametric memory (a dense vector index)…",
  "citations": [
    { "paperId": "2005.11401", "section": "1 Introduction", "pageNumber": 1 },
    { "paperId": "2005.11401", "section": "4.3 Jeopardy Question Generation", "pageNumber": 6 }
  ],
  "synthesisConfidence": 0.92,
  "evaluation": {
    "qualityScore": 0.917,
    "groundednessScore": 0.95,
    "relevanceScore": 0.95,
    "completenessScore": 0.85
  }
}
```

All four citations resolved to chunks from `2005.11401` (Lewis et al., the RAG paper). The Evaluator deducted 0.15 from completeness for a real gap in the cited evidence rather than rubber-stamping the answer.

---

## Roadmap

- [x] Project plan & architecture (May 2026)
- [x] **Phase 1**: Reader Agent + ingestion pipeline (May 2026)
- [x] **Phase 2**: Synthesis & Evaluator agents + `POST /api/query` (May 2026)
- [x] **Phase 2.5**: Discovery Mode, `POST /api/discover` with novel-claim flagging + multi-axis evaluation (May 2026)
- [x] **Phase 3.A**: Three-system baseline (`NaiveRagAgent`, `SingleLlmAgent`), claim-level validation (`extrapolation_basis` + `ClaimValidatorAgent`), prompt caching across all agents, parallelized scoring (`Task.WhenAll`), `LIBRAIN.Experiments` CLI for paper reproduction (May 2026)
- [x] **Robustness analysis**: config-driven synthesis model (`Models:SynthesisModel`) + a `robustness` subcommand (topK sensitivity, Sonnet→Haiku substitution, adversarial prompting) over a 5-paper weather/energy slice (the PDFs present at run time); citation contract holds (zero fabricated citations) across every configuration
- [x] **RQ3 measured benefit + cross-family port**: free-text/starved fabrication-delta (Naive-RAG 67 fabricated vs LIBRAIN 0); the full Discovery pipeline ported to OpenAI (`provider=openai`, gpt-4o) with provider routing; corpus scaled to 41 papers / 30 pairs; novelty-metric validation (ρ=0.41) + in-code inter-rater agreement (Cohen/Fleiss/Krippendorff). Anthropic-judged tables unchanged.
- [x] **Two-panel human eval (n=30)**: a second blinded three-rater panel extends the AFTER-FIX pilot to 30 outputs (LIBRAIN 0/30 vs Naive-RAG 3/30 hallucination flags; pooled novelClaim novelty 4.47 / 1.80 / 2.47), committed under `experiments/hallucination-pilot/combined-n30-*.csv`
- [x] **Hardening**: fail-closed claim validation, one shared Discovery contract for both providers, retries, replay tests over every committed result, run history, progress streaming, arXiv ingest, API key + rate limit (see [`CHANGELOG.md`](CHANGELOG.md))
- [x] **Phase 3.B (local)**: web UI (Library, Ask, Discover, Compare, History) with live progress, and Docker Compose for the whole stack
- [x] **New discoveries (2026-11-18)**: 46 Discovery runs on new topic pairs in nine fields (incl. football, sport, web development, programming languages, future jobs), 14 featured with plain-language write-ups; bilingual explainer in [`docs/LIBRAIN-discoveries-explained.pdf`](docs/LIBRAIN-discoveries-explained.pdf)
- [x] **Phase 3.B (hosted)**: public deployment live at [librain.erenmutlu.me](https://librain.erenmutlu.me) (GitHub Pages frontend + Render read-only API via `render.yaml`; see [`deploy/README.md`](deploy/README.md))

See [`PROJECT_PLAN.md`](PROJECT_PLAN.md) for detailed scope.

---

## Performance

- Papers ingested: 67 (2,470 chunks). The original 5-paper seed, a multi-domain expansion to 41 papers (RAG/agentic methods, drug discovery & proteins, weather/climate/energy, agriculture, clinical trials, cognition/neuroscience), 14 arXiv papers added on 2026-11-18 for football, sport, web development, programming languages and labour-market studies, and 12 more the same day for music, law and wildlife conservation ([`experiments/new-domains-discoveries/`](experiments/new-domains-discoveries/)). (The pre-registered companion-paper results in [Reproducing Paper Numbers](#reproducing-paper-numbers) use the original 13-paper Phase B corpus and are unchanged.)
- Retrieval latency (p95): < 200 ms (Qdrant local, top-5).
- End-to-end query latency: ~13s synthesis path; Discovery + claim validation + evaluation now run via `Task.WhenAll` so the post-synthesis stage is bounded by the slowest single Haiku call instead of three sequential round-trips.
- Robustness: across `topK ∈ {3,5,7,10}`, a Sonnet 4.6 → Haiku 4.5 synthesis swap, and an adversarial prompt explicitly demanding out-of-corpus citations, the citation-validation contract admitted **zero** fabricated citations in every configuration, a by-construction guarantee, not a model-dependent one. Reproduce with `dotnet run --project LIBRAIN.Experiments -- robustness`.
- Anthropic prompt caching: enabled for the static system prompt and tool schema on every agent. Measured over 46 Discovery runs on 2026-11-18, it took effect only for the Sonnet generation call (11% of its prompt tokens read from cache); the Haiku judge and validator prompts are shorter than the minimum length the API caches, so they are never cached. The audit log records `cacheRead` / `cacheCreate` per call.
- Cost per Discovery run: **US$0.066 on average** (US$0.057–0.075), measured from logged token counts over 46 runs on 2026-11-18 (Sonnet 4.6 generation ≈ 70%, two Haiku 4.5 calls ≈ 30%). See [`experiments/featured-discoveries/`](experiments/featured-discoveries/) and [`experiments/new-areas-discoveries/`](experiments/new-areas-discoveries/).
- RQ3 fabrication-delta (cross-family, OpenAI gpt-4o-mini + gpt-4o, 160 cells): under free-text citations, weaker models, and starved retrieval, the contract-free baseline surfaced **67** fabricated citations (14 clean, 53 starved) while the contracted pipeline leaked **0**, a *measured* benefit, not only a structural guarantee. Reproduce with `dotnet run --project LIBRAIN.Experiments -- fabrication-delta --provider openai`.
- Tests: **282 backend** (pure logic, replay of the paper's committed results, every HTTP endpoint in memory, Qdrant integration) and **569 web UI** tests, all passing in CI.

---

## Reproducing Paper Numbers

Every numeric claim in the companion paper is backed by a runnable command + a committed CSV. The reproduction tooling lives in `LIBRAIN.Experiments`; raw responses and aggregates live in `experiments/`.

| Paper artifact | Command (from repo root) | Output |
|---|---|---|
| **Table 5** Phase B 10-pair scores | `dotnet run --project LIBRAIN.Experiments -- phase-b` | `experiments/phase-b/results/{pair-*.json, aggregate.csv}` |
| **Table 7** Three-system aggregate means | `dotnet run --project LIBRAIN.Experiments -- baseline` | `experiments/baseline-comparison/results/{librain,naive-rag,single-llm}/*.json` + `aggregate.csv` |
| **Table 8** Naive-RAG citation fabrication | (produced by `baseline`) | `experiments/baseline-comparison/results/fabrication-counts.csv` |
| **Table 9** Per-system human-eval descriptives | `dotnet run --project LIBRAIN.Experiments -- analyze` | `experiments/human-eval-pilot/analysis.csv` |
| **Spearman ρ** (rater vs LLM-as-Judge, per axis) | (produced by `analyze` once baseline is run) | `experiments/human-eval-pilot/spearman.csv` |
| **§7.8 AFTER-FIX pilot**: hallucination mitigation (Phase 3.A.5) | `dotnet run --project LIBRAIN.Experiments -- hallucination-pilot` | `experiments/hallucination-pilot/{results/, ratings-template.csv, unblind-key.csv}` |
| **§7.10 Robustness** (topK + model-swap + adversarial, on a 5-paper weather/energy slice) | `dotnet run --project LIBRAIN.Experiments -- robustness` (Haiku leg: `--model-label haiku-4.5` after restarting the API with `Models__SynthesisModel` set) | `experiments/robustness/{results.csv, *.json}` |
| **RQ3 fabrication-delta** (Naive-RAG vs LIBRAIN, cross-family) | `dotnet run --project LIBRAIN.Experiments -- fabrication-delta --provider openai --model gpt-4o-mini` | `experiments/fabrication-delta/{results.csv, summary.md}` |
| **Discovery ranking** (real pipeline on OpenAI, ranked by quality) | `dotnet run --project LIBRAIN.Experiments -- discover-run --provider openai --model gpt-4o` | `experiments/discovery-openai/{ranking.csv, best-examples.md}` |
| **Novelty validation** (cosine vs human novelty, offline) | `dotnet run --project LIBRAIN.Experiments -- novelty-validation` | `experiments/novelty-validation/{results.csv, summary.md}` |
| **Inter-rater agreement** (Cohen/Fleiss/Krippendorff, offline) | `dotnet run --project LIBRAIN.Experiments -- human-eval` | `experiments/human-eval/agreement.csv` |
| **3-system OpenAI-judge** (judge-substitution cross-check) | `dotnet run --project LIBRAIN.Experiments -- score-systems --model gpt-4o-mini` | `experiments/baseline-comparison/results/openai-judged-*.csv` |
| **Experiment 8** Discovery in new fields (46 runs) | tables: `python3 scripts/summarize_discoveries.py` (offline); runs: `python3 scripts/run_discoveries.py --pairs experiments/<batch>/pairs.json …` (paid, ~US$0.07/run) | `experiments/featured-discoveries/`, `experiments/new-areas-discoveries/` (runs, `token-usage.csv`, `ranking.csv`, `featured.json`) |
| **Statistical Verification** (SDs, paired Wilcoxon $p$-values, RQ3 factorial) | `python3 scripts/verify_paper_stats.py` (offline, zero deps) | stdout (verifies baseline, human-eval & RQ3 numbers) |
| **Cross-run consistency study** (Phase 2.5, N=5) | `scripts/cross-run-study.sh --runs 5` | stdout (per-axis mean ± std + classification verdict) |

### Prerequisites

- LIBRAIN dev server running locally: `dotnet run --project LIBRAIN`
- Anthropic + OpenAI + Qdrant Cloud keys configured via `dotnet user-secrets` (see [Quick Start](#quick-start)).
- The **pre-registered 13-paper Phase B corpus** ingested into the Qdrant collection (Phase 1 seed + Phase 2.5 expansion). This is distinct from the 67-paper live corpus. The §7.10 robustness sweep ran against a 5-paper weather/energy slice (the only PDFs present at run time, per the committed `experiments/robustness/results.csv`). The committed paper numbers below are tied to the original 13-paper set.

### Full reproduction sequence + cost estimate (~$1.24)

```bash
# 1. Discovery on all 10 pre-registered pairs → Table 5 + reused as LIBRAIN baseline column.
dotnet run --project LIBRAIN.Experiments -- phase-b              # ~$0.30 · ~15 min

# 2. Naive-RAG + Single-LLM on the same 10 pairs → Table 7 + 8.
dotnet run --project LIBRAIN.Experiments -- baseline             # ~$0.45 · ~20 min

# 3. Crunch everything that's currently on disk → Table 5/7/8/9 + Spearman ρ.
dotnet run --project LIBRAIN.Experiments -- analyze              # offline · seconds

# 4. Stage the 5 human-eval pairs + new Latin-square unblind key for rater re-scoring.
dotnet run --project LIBRAIN.Experiments -- hallucination-pilot  # offline · seconds
#    Rater fills experiments/hallucination-pilot/ratings-template.csv,
#    then re-runs `analyze` to compute the after-fix table.

# 5. (Optional) Phase 2.5 consistency study, 5 runs × 2 locked pairs.
scripts/cross-run-study.sh --runs 5                              # ~$0.40 · ~5 min
```

Prompt caching is enabled on every agent, but measured over 46 Discovery runs it only takes effect for the Sonnet generation call (11% of its prompt tokens); the Haiku judge prompts are below the API's minimum cacheable length. Treat the dollar figures above as close to actual cost rather than as upper bounds (`experiments/*/token-usage.csv`).

The human-eval rater 1 CSV and unblind key are already committed (`experiments/human-eval-pilot/`), so step 3 reproduces the companion paper's per-system descriptives (`LIBRAIN 4.00/3.40/3-of-5, Naive-RAG 2.40/4.80/0, Single-LLM 2.40/4.60/0`) without any API calls. The full two-panel n=30 replication is committed as well (all three raters per panel plus `combined-n30-per-system.csv`), so the pooled n=30 descriptives are verifiable offline directly from the raw ratings.

---

## Project Structure

```
librain/
├── LIBRAIN/                     # ASP.NET Core Web API
│   ├── Agents/                  # Reader, Synthesis, Evaluator, Discovery,
│   │                            # DiscoveryEvaluator, NoveltyScorer,
│   │                            # ClaimValidator, NaiveRag, SingleLlm,
│   │                            # ModelSelection (config-driven synthesis model)
│   ├── Endpoints/               # /api/papers, /api/query, /api/discover,
│   │                            # /api/naive-rag, /api/single-llm
│   ├── Embeddings/              # OpenAI client wrapper
│   ├── Storage/                 # Qdrant repository
│   ├── Models/                  # DTOs, domain types
│   ├── Reading/                 # PDF extraction + chunking
│   └── Program.cs
├── LIBRAIN.Tests/               # xUnit: unit, replay-of-committed-results, in-memory API, opt-in Qdrant
├── web/                         # React + Vite + TypeScript UI (Library, Ask, Discover, Compare, History)
├── LIBRAIN.Experiments/         # .NET CLI: phase-b, baseline, robustness,
│                                # fabrication-delta, discover-run, score-systems,
│                                # novelty-validation, human-eval,
│                                # hallucination-pilot, analyze, generate-unblind-key
├── experiments/                 # Pre-registered topic pairs + raw run outputs
│   ├── topic-pairs.json
│   ├── phase-b/results/
│   ├── baseline-comparison/results/{librain,naive-rag,single-llm}/
│   ├── human-eval-pilot/        # rater 1 data, rubric, unblind key
│   ├── hallucination-pilot/     # Phase 3.A.5 RQ4 re-scoring + two-panel n=30 human eval (batch2 + combined-n30-*.csv)
│   └── robustness/              # §7.10 topK/model-swap/adversarial sweep outputs
├── scripts/
│   └── cross-run-study.sh       # Phase 2.5 N=5 consistency study
├── docs/
│   └── architecture.pdf         # Companion paper
├── data/papers/                 # Local PDFs for ingestion (gitignored)
├── PROJECT_PLAN.md              # Single source of truth for scope
└── README.md
```

---

## Author

**Eren Mutlu**, Full-Stack Developer (.NET, Node.js, Microservices)
- Website: [erenmutlu.me](https://erenmutlu.me)
- LinkedIn: [linkedin.com/in/erennmutlu](https://linkedin.com/in/erennmutlu)
- Email: erennmutlu@outlook.com

---

## How to cite

If you use LIBRAIN in your work, please cite the companion paper, archived on Zenodo with DOI [10.5281/zenodo.20745782](https://doi.org/10.5281/zenodo.20745782):

> Mutlu, E. (2026). LIBRAIN: A Multi-Agent RAG System for Scientific Discovery. Zenodo. https://doi.org/10.5281/zenodo.20745782

BibTeX:

```bibtex
@misc{mutlu2026librain,
  author    = {Mutlu, Eren},
  title     = {{LIBRAIN: A Multi-Agent RAG System for Scientific Discovery}},
  year      = {2026},
  publisher = {Zenodo},
  doi       = {10.5281/zenodo.20745782},
  url       = {https://doi.org/10.5281/zenodo.20745782}
}
```

GitHub also renders a "Cite this repository" button from [`CITATION.cff`](CITATION.cff).

---

## License

MIT, see [`LICENSE`](LICENSE).

---

*LIBRAIN is open research software for auditable, citation-grounded hypothesis discovery. Issues, discussions, and clearly-scoped pull requests are welcome.*
