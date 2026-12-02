# PLAN — Notebook pipeline inside lncrawl

Status: **B1–B11 implemented and verified offline** (backend + dashboard + in-repo reader, no SPA pages).
**B11 landed 2026-12-02; B12–B13 are the agreed plan and are not implemented yet.** This revision is the plan of
record as of 2026-12-02; companion roadmap entry: `PLANS.md` P4. Real Gemini calls still
wait for a key.

Goal: replace the external `lncrawl-translator` package with the multi-key Gemini code from
`Codes/novel_scraper_translator_colab_(2).py` (steps 4–6), and add the chapter summarizer
(`chapter_summarizer_(1).ipynb`) and chapter narration (`Codes/chapter_tts_colab_(1).py`) as
first-class jobs whose outputs are downloadable artifacts.

## What this round adds

1. Data lives in the workspace (`LNC/lightnovel-crawler/.data/`), not `/tmp`.
2. `AQ.`-prefixed Gemini keys work: native `generateContent`, not the OpenAI-compatible path.
3. Selectable models with the quota table the owner supplied.
4. Quota is multiplied by the number of **GCP projects**, but TPM stays a per-project ceiling.
5. **A chapter is never split.** One chapter = one request; batches shrink instead.
6. A live quota ledger (RPM/TPM/RPD, Pacific reset) and a token calculator that is correct for
   English source novels.
7. Summaries and narration use a **target language, default `en`**, so a Chinese novel is
   summarized and narrated from its translation.
8. A way to browse, read and export summaries instead of typing chapter serials.
9. Reader/SPA UI work is planned explicitly instead of being an unexplained gap.
10. UUID shortening is **deferred** (see Decisions 22).

## Non-goals (this pass)

- No edits to the generated SPA (`lncrawl/server/web/`). `AGENTS.md` forbids it; reader work is
  either a FastAPI page in this repo (B11) or an upstream SPA change (B12).
- No chapter chunking in any pipeline. No glossary extraction/review (job types 90/91 stay
  reserved), no volume-recap audio, no Sites hosting (Sites cannot run Python/FastAPI).
- No primary-key migration. UUIDs stay; the UI never shows them.
- No real Gemini request in offline verification: no key exists in the repo.

## Decisions

| # | Question | Decision |
|---|---|---|
| 1 | Admin page route | Keep `/admin/translator`. The SPA page only iframes `/api/translator/#token=…`, so route, sidebar and token flow stay; the mounted app is our dashboard. Zero SPA edits. |
| 2 | Audio types | One narration per **text source**: full chapter, plus one per summary profile. Profiles default `detailed` 40–45% and `brief` 25–30%. Three MP3+SRT per chapter possible. |
| 3 | Summary length | Percent of the source word count, clamped by `min_words`/`max_words` (120/4000). A 3,000-word chapter → detailed 1,200–1,350, brief 750–900. |
| 4 | Summary modes | `single` (1 chapter per request, always) and `batch` (several chapters per request). The batch size is **computed from tokens**, not a fixed 25: pack chapters until the next one would exceed the request budget. Never split a chapter to fill a group. |
| 5 | Summary/narration source | **Target language**, default `en`, independent of the novel's own language. Use the translation in that language if present; use raw text only when the novel is already in that language (or its language is unknown and the text is not CJK). Otherwise refuse with "translate N chapters first". |
| 6 | Summary profiles | Named bands stored on every row, so editing bands later never relabels old summaries or audio. Defaults in `config.translator.summary_profiles`; the job snapshots the band it used. |
| 7 | Narration storage | `Narration` row links MP3 + SRT artifacts + duration/voice; files under `novels/{id}/artifacts/`. Re-narrating replaces the row's files. |
| 8 | Key formats | `AIza…`, `AQ.…` (new-style keys), optional `,project`, optional `NAME=`. One key per project is the expected setup: a GCP project is one quota unit, and two keys in the same project share it. The parser accepts dots after `AQ`; the old regex rejected them. |
| 9 | Quota unit | **`(project, model)`**, not `(project, task)`. Gemini quota is per project per model, so translation and summaries on the same model must share one bucket. |
| 10 | TPM across projects | RPM and RPD multiply per project. **TPM does not become one pooled bucket**: 225k/min is a hard ceiling for each project, and a request reserves from exactly one project. The aggregate is only the sum of per-project ceilings (see "Capacity"). |
| 11 | Safe caps | RPM 75% (15→11, 5→3), TPM 90% (250k→225k), RPD 100% (500, 20). Per project, configurable. |
| 12 | Chapter atomicity | **No chapter is ever split for translation or summarization.** Whole chapter in one request, whole result accepted or retried as a unit. This replaces the 6,000-char translation chunks and the recursive summary split. |
| 13 | Batch policy | Chapters may share a summary request; a group is shrunk until it fits the token budget (`request_token_budget`, default 60k). Translation stays 1 chapter = 1 request. |
| 14 | Oversized chapter | If one chapter alone exceeds the per-request guard, it fails as `chapter_too_large` and is listed in the job; an explicit `allow_oversize_split` job flag can split it on paragraph boundaries, minimum number of parts, and records `parts` in the job. Off by default. |
| 15 | Retry | Per chapter, up to 2 retries with backoff; a failed chapter does not fail its group or job. Resume mode skips chapters already stored, so a cancelled job never re-pays for finished work. |
| 16 | Token estimation | English-first (sources are English): `chars/4` ≈ `words/0.75`; +800 prompt overhead; +15% safety; target-dependent output. CJK detection switches to `~1 token/char`. Calibrated from `usageMetadata` actuals (EWMA per novel/task). |
| 17 | Transport | Native `POST /v1beta/models/{model}:generateContent` with `x-goog-api-key`. The OpenAI-compatible `/v1beta/openai` Bearer path is dropped; it rejects `AQ.` keys. |
| 18 | Model selection | Catalog + per-task default; dashboard selectors. Defaults: translation `gemini-3.1-flash-lite`, summaries `gemini-3.5-flash-lite`; `gemini-3.8-flash` selectable for spot quality only (20 RPD). |
| 19 | Offline testing | `provider: "fake"` (explicit config only; dashboard shows a FAKE badge). Fake output passes length checks and FILE markers, so the whole pipeline is testable with no key. |
| 20 | Route/engine cleanup | `lncrawl-translator` dependency, `/api/translator`'s `ctx.translator.engine` and `config_file` are removed. `ctx.translator` remains the translation service (public methods unchanged). |
| 21 | Existing translate UI | Kept untouched: the SPA's translate buttons call the same endpoints, now backed by the pool. |
| 22 | UUID shortening | **Deferred — no schema change.** UUIDs stay primary keys; the UI hides them and addresses content by novel `slug` + chapter `serial` + language/profile. A short nullable public id can be added later without touching FKs. |
| 23 | Data home | `LNC/lightnovel-crawler/.data/` (gitignored). `/tmp` is not checkpointed, so the crawled novel disappears on restore. |
| 24 | Summary visibility | Reader drawer at `/read/{slug}/{serial}` (B11); dashboard browse/read/export (B9–B10) stays for batch work and exports. |

## Capacity and quota model

Per **project** and **model**, from the owner's table:

| Model | RPM | TPM | RPD | Safe RPM | Safe TPM | Safe RPD |
|---|---|---|---|---|---|---|
| `gemini-3.8-flash` | 5 | 250,000 | 20 | 3 | 225,000 | 20 |
| `gemini-3.5-flash-lite` | 15 | 250,000 | 500 | 11 | 225,000 | 500 |
| `gemini-3.1-flash-lite` | 15 | 250,000 | 500 | 11 | 225,000 | 500 |

With 10 **distinct** projects:

| Dimension | Aggregate | How the pool uses it |
|---|---|---|
| RPM | 110 | Real shared capacity: 8–16 workers take work from whichever project has a free slot. |
| RPD | 5,000 | Real shared capacity: the day is done when every project hits 500. |
| TPM | 2.25M **sum** | **Not a bucket.** Each request reserves against one project's 225k ceiling. The sum is informational headroom, never a dispatch budget, and no request may span projects. |

Consequences encoded in the scheduler:

- A batch request that needs more than one project's remaining TPM waits for that project or
  moves to another project; it is never "paid for" by the aggregate.
- The calculator and the packer read the **per-project** TPM, not `projects × TPM`.
- If the same key is added twice, or two keys come from one GCP project, quota does **not**
  double. The dashboard shows `projects / keys` and warns when a project holds more than one key.
- 10 keys in one project multiply nothing. Distinct projects are a precondition for the numbers.
- With `thinkingBudget: 0` (below), hidden thinking tokens do not consume TPM; if a model
  ignores the budget, `thoughtsTokenCount` is counted in the ledger like any output token.

Planning numbers for the fixture (2,567 English chapters, ~3,000 words each):

| Question | Number |
|---|---|
| Input per chapter | ~4,800 tokens (4,000 text + 800 prompt) |
| Output per chapter | ~4,600 translation / ~1,800 detailed summary |
| Reserved per translation chapter | (4,800 + 5,500 ceiling) × 1.15 ≈ 11,800 |
| Summary batch at 60k budget | ~7 detailed chapters per request |
| Whole novel translation | ~24M tokens ≈ 11 minutes at 10 × 225k/min |
| Requests (translation + batched summaries) | ~2,934 |
| RPD needed with 10 projects | ~293/project — under 500 |
| Wall clock at 8 parallel, ~30 s/request | ~3 hours; RPM ceiling alone allows 27 min of slots |

So TPM is not the bottleneck for one novel; RPD and latency are. `gemini-3.8-flash` at 20 RPD
is a spot-check model, not a bulk translating model: 2,567 chapters need ~128 days on one
project (~13 days across 10 projects even in the best case).

## Request policy: chapter atomicity

1. Translation: **exactly one request per chapter**, whole chapter text in the prompt. The
   prompt includes the title on the first (only) request.
2. Single summary: one chapter, one request.
3. Batch summary: chapters are packed until adding the next would exceed
   `request_token_budget` (default 60,000 reserved tokens). The group shrinks; the chapter
   does not. A 3,000-word chapter reserves ~7,600 tokens for a detailed summary, so a 60k
   budget fits ~7 chapters, not 25.
4. `split_paragraphs()` survives only for the opt-in oversized path. It is removed from the
   normal translation flow, and `translate_max_chars` (6,000) stops being a split threshold.
5. `finishReason == MAX_TOKENS` on a whole chapter is a failure, not a cue to split: retry once
   with the model's maximum output budget; if it truncates again, mark the chapter failed and
   show the reason. `allow_oversize_split` is the only escape hatch.
6. Retry is per chapter, 2 attempts + 1 initial, exponential backoff (5 s, 20 s). A 429 is
   handled by the pool (project cooldown + another project), not by the chapter retry.
7. Failures are reported per chapter in the job result (`failed`, `blocked`, `too_large`,
   `missing`) and never abort the remaining chapters. Only a stop signal aborts.
8. Resume is the default for re-runs: existing translation/summary rows with a matching
   content hash are skipped, so a retry after a cancel costs only the unfinished chapters.

Rationale accepted by the owner: a half-translated chapter that fails one half is harder to
retry and can leave mixed text; one request per chapter is retryable as a unit, and per-chapter
RPD is affordable at 500/day/project. The "0-chunk, finish in seconds" idea is rejected because
it would spend ~10 requests on a single chapter.

## Token estimation and calculator

Sources are English, so the default path is the English one:

```
en_tokens(text)   = ceil(len(text) / 4)             # ≈ words / 0.75
cjk_tokens(text)  = cjk_chars + ceil(other_chars / 4)
detect            = cjk_chars / max(1, len(text)) > 0.2
overhead          = ceil(len(system_prompt)/4) + 800   # format rules, title, FILE markers
input             = source_tokens + overhead + glossary_tokens
output_translate  = input * 1.15                       # 1.25 for a CJK target
output_summary    = words * pct/100 * 1.33 + 150       # markers/headings
output_ceiling    = min(model.max_output, ceil(expected_output * 1.5))
reserve           = ceil((input + output_ceiling) * 1.15)
```

- `estimate` is shown; `reserve` is what the pool books against TPM, so a bad estimate cannot
  overshoot the project's minute.
- Per-novel calibration: `factor = EWMA(actual_total / reserved_total)` from `usageMetadata`,
  clamped 0.7–1.6, stored in `llm_calibration` (or `app.json`). The calculator shows both the
  raw estimate and the calibrated one, plus how many chapters fit in one request.
- `POST /api/admin/llm/estimate` takes `{novel_id?, chapter_serials?, operation, model,
  profile?, chapters_per_request?, target_language?, source_language?}` and returns
  `{per_chapter, total_input, total_output, total_reserved, requests, chapters_per_request,
  fits_rpd, eta_seconds, warnings[]}`. Warnings include "3.8 Flash allows 20 requests/day".
- The dashboard calculator has the same inputs and a "use these settings" button that fills
  the translate/summary forms, so the user never has to guess a batch size.
- The estimator is also the packer: `plan_groups()` returns chapter groups, and both the API
  and the job use it, so what the calculator promises is what the job runs.

## Models

Catalog in `lncrawl/services/llm/models.py` (`ModelSpec`: id, label, rpm, tpm, rpd, context,
max_output, thinking support). Config gets `model` (translation) and `summary_model`; the
numeric RPM/TPM/RPD fields become optional overrides (`0` = take the catalog value).
Defaults: `gemini-3.1-flash-lite` for translation, `gemini-3.5-flash-lite` for summaries,
`gemini-3.8-flash` only when chosen explicitly. A model the catalog does not know is rejected
at job creation, not at request time.

## Keys and transport

Key parsing:

```
AIza[0-9A-Za-z_-]{35}          # classic
AQ\.[0-9A-Za-z_.-]{20,}        # new-style, dots allowed
[NAME=]KEY[,project]
```

- Trim quotes/whitespace; reject `< 20` chars; dedupe on the key string; project defaults to a
  unique `p1`, `p2`, … (not the key name, which caused collisions).
- The store remains `data/llm/keys.json` (0600), masked in every GET, never logged.

Transport (`gemini.py`):

```
POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
x-goog-api-key: <key>
{"systemInstruction": {"parts": [{"text": system}]},
 "contents": [{"role": "user", "parts": [{"text": prompt}]}],
 "generationConfig": {"temperature": 0.3, "maxOutputTokens": 16000,
                      "thinkingConfig": {"thinkingBudget": 0}}}
```

Parse `candidates[0].content.parts[*].text`, `usageMetadata.{promptTokenCount,
candidatesTokenCount, thoughtsTokenCount, totalTokenCount}`, `finishReason`, and
`promptFeedback.blockReason`. Error map: 400 invalid key/format → `AuthError`; 401/403 →
`AuthError` (AQ. key on the wrong endpoint is the likely cause); 404 → `ModelError`; 429 →
`QuotaError` with `RetryInfo.retryDelay`; 5xx/network → `ProviderError` (retry); safety block →
`ContentBlocked`. This is the fix for `AQ.` keys: the Bearer/OpenAI-compatible endpoint
returns 400/401 for them, while `x-goog-api-key` (or `?key=`) on the native endpoint works.

## Ledger

Two tables (new migration after `2026_12_01_12_00_00_summaries_narrations.py`):

| Table | Columns |
|---|---|
| `llm_quota_daily` | `id`, `day`, `project`, `model`, `requests`, `prompt_tokens`, `output_tokens`, `total_tokens`, `errors`, `updated_at`; unique `(day, project, model)` |
| `llm_requests` | `id`, `ts`, `day`, `project`, `model`, `task`, `novel_id`, `chapter_serial`, `job_id`, `status`, `latency_ms`, `prompt_tokens`, `output_tokens`, `thought_tokens`, `total_tokens`, `reserved_tokens`, `error_class`, `provider_request_id` |

- `day` is `America/Los_Angeles`: a request at 23:59 PT belongs to that day; nothing resets on
  a timer, the key is derived per request (no cron, no midnight drift).
- Live RPM/TPM are rolling 60 s deques in memory, rebuilt on boot from `llm_requests` where
  `ts > now-60s`; RPD comes from `llm_quota_daily`. This survives a restart without trusting
  the old `usage.json` (which is retired).
- Reserve → send → reconcile: book `reserve` before the HTTP call, then replace it with
  `actual_total` from `usageMetadata` (refund the difference). Concurrent workers therefore
  cannot double-spend a project's minute.
- Retention: append-only request rows pruned after 90 days; daily rows kept.
- `GET /api/admin/llm/ledger?window=minute|hour|day|week` returns per `(project, model)`:
  used/cap for RPM/TPM/RPD, errors, p95 latency, and the aggregate line clearly labelled
  "sum of per-project caps". The dashboard polls it every 5 s while a job runs.

## Target language

- `target_language` (global default `en`) is passed by summary/narration jobs and stored on the
  row; it is never inferred from `novel.language`.
- Resolution order: translation in `target_language` → raw text if `novel.language` matches
  target → raw text if the novel's language is unknown and the text is not CJK → error
  `not_translated` with the missing count.
- `GET /api/assist/coverage?novel_id=&language=` returns per-chapter flags
  `translated / summarized(profiles) / narrated(sources)` plus totals per volume.
- Dashboard preflight: when coverage is short, the Summaries/Audio forms show
  "Translate N missing chapters first" and offer a translate job for exactly that range
  instead of failing mid-job.

## Data model additions

Existing tables stay as in the B1–B4 pass (`chapter_summaries`, `narrations`, `artifacts`).
This round adds only `llm_quota_daily` and `llm_requests`, plus `Job.extra` keys for
`allow_oversize_split`, `parts`, `target_language`, `estimated_tokens`.

## API surface

| Endpoint | Change |
|---|---|
| `GET /api/admin/llm/models` | new — catalog + safe caps + defaults |
| `GET /api/admin/llm/ledger` | new — per project/model live + history |
| `POST /api/admin/llm/estimate` | new — calculator/packer |
| `GET /api/admin/llm/pool` | reshaped — buckets by model, safe caps, aggregate labelled |
| `GET /api/admin/llm/keys` | unchanged shape, now includes `AQ.` keys and project warnings |
| `GET /api/assist/coverage` | new |
| `GET /api/assist/summaries` | new — filter by novel/profile/language, paged |
| `GET /api/assist/summaries/export` | new — zip of Markdown/text for a novel+profile |
| `GET /api/assist/summary/{id}` | unchanged |
| `POST /api/jobs` (70/71/80/81) | accepts `target_language`, `model`, `chapters_per_request`, `allow_oversize_split` |

## Dashboard (B10)

Panels on `/admin/translator`:

1. **Keys** — paste box (AIza + AQ.), masked list, project grouping, "same project shares
   quota" warning, per-key test.
2. **Capacity** — projects × per-project caps: RPM 110 / RPD 5,000, and TPM shown as
   "225k each (not pooled)".
3. **Ledger** — live meters per (project, model), 24 h table from `llm_quota_daily`, recent
   request log with task/chapter/latency/error, refresh 5 s.
4. **Calculator** — novel + range + operation + model + chapters/request → tokens, requests,
   time, warnings; "use these settings".
5. **Translate / Summaries / Audio forms** — model selector, target language (default `en`),
   coverage preflight, batch size auto-filled from the packer.
6. **Browse summaries** — novel → profile → chapter list → read modal → download MP3/zip.

## Reader / SPA UI (B11–B12)

Constraint: `lncrawl/server/web/` is a minified generated build and `AGENTS.md` forbids editing
it; `ui/` was merged in P3.5 and deleted, so the SPA **source is not in this workspace**.

- **B11 — in-repo reader (implemented 2026-12-02).** FastAPI-served pages under `/read/{slug}` and
  `/read/{slug}/{serial}`, reusing the existing chapter API, with:
  - chapter list with `T` / `S` / `A` badges from `/api/assist/coverage`;
  - a right-hand summary drawer (profile tabs, read, copy, MP3);
  - an audio bar (`<audio>` + `<track>` SRT, speed, voice);
  - "Translate / Summarize / Listen" buttons that enqueue the existing jobs;
  - a jobs drawer with per-chapter failures and a Retry button.
  This ships in this repo with no SPA edits and makes summaries usable.
- **B12 — SPA source work (upstream).** Port the same five features into the real SPA source
  (`lncrawl-web`): Summaries tab in novel details, badge column, reader toolbar drawer,
  translate-missing dialog with the calculator, jobs drawer. Definition of done: an upstream
  build replaces `server/web/` byte-for-byte and the flows work without the B11 pages.
  **Blocked 2026-12-02:** `lncrawl/lncrawl-web` returns 404 and `git ls-remote` asks for
  credentials; there are no source maps. The only local tree is the decompiled generated
  build, which `AGENTS.md` forbids editing and which cannot produce the required upstream
  build. Need repository access or a source zip (or explicit approval to change the DoD and
  work in the decompiled tree).

Implemented (2026-12-02) in `lncrawl/server/reader/` and mounted at `/read` in `app.py`:
`/read/` is the library, `/read/{slug}` rewrites to the first chapter, and
`/read/{slug}/{serial}` is the chapter page. The shell and assets are public; every data call
uses the dashboard's stored token. The client reads coverage for the T/S/A badges, the chapter
read API for text, and the assist summaries/narrations for the drawer and audio bar; the
toolbar posts `/api/job/create/…`, and the right drawer tabs between Summary and Jobs, where a
failed job can be replayed. No SPA files changed.

Reader work is deliberately behind the backend phases: the APIs and coverage/flags it needs
are B9, so building UI first would mean faking them.

## Build order

| # | Bundle | Status | Definition of done |
|---|---|---|---|
| B1 | Pool, key store, fake backend, `/admin/llm/*`, dashboard shell | ✅ | verified 2026-12-01 |
| B2 | Narration MP3+SRT, `Narration` DAO, jobs 80/81, artifacts | ✅ | verified 2026-12-01 |
| B3 | Translation swap, drop `lncrawl-translator` | ✅ | verified 2026-12-01 |
| B4 | Summarizer, profiles, single/batch, jobs 70/71, summaries API | ✅ | verified 2026-12-01 |
| **B5** | **Workspace data home** — move `/tmp/lncrawl-data` → `LNC/lightnovel-crawler/.data`, add to `LNC/.gitignore`, restart with `LNCRAWL_DATA_PATH="$PWD/.data"` | ✅ 2026-12-01 | server boots on `.data`; *The Innkeeper* 2,567 chapters, 10 summaries (5 chapters × 2 profiles), 2 narrations, downloads 200; `/tmp` copy gone |
| **B6** | **Keys + native transport + models** — `keys.py` (AQ., project uniqueness), `gemini.py` (`generateContent`), `llm/models.py`, config defaults, `/models` | ✅ 2026-12-01 | parser/catalog/mock-transport checks pass; a real key still has to confirm the endpoint end to end; fake path unchanged |
| **B7** | **Quota engine + ledger** — `(project, model)` buckets, per-project TPM, reserve/reconcile, PT day, two tables + migration, `/ledger` | ✅ 2026-12-02 | 8 threads stay within the project's RPM/TPM; 429 cools one project and work moves to another; ledger totals match the mock `usageMetadata`; restart keeps RPD |
| **B8** | **Chapter atomicity + estimator** — remove translation chunking, `plan_groups()`, `chapter_too_large`, per-chapter retry/resume, parallel dispatch | ✅ 2026-12-02 | a 2,000-word chapter sends exactly 1 request; a 25-chapter summary job packs to the 60k budget; an oversized chapter fails cleanly with no partial text; parallel results are stored in serial order |
| **B9** | **Target language + coverage + browse** — summarizer/narration semantics, `/coverage`, translate-missing preflight, summaries list/export | ✅ 2026-12-02 | English novel summarizes raw; a Chinese novel without translation refuses with `not_translated`; coverage counts match the DB; export zip opens |
| **B10** | **Dashboard** — capacity, ledger, calculator, model selects, coverage, browse | ✅ 2026-12-02 | all six panels load under the fake provider; calculator matches `plan_groups()` in the smoke test; a non-default model is stored on the job and its output; no dashboard console errors (cloud-browser check) |
| **B11** | **In-repo reader** — `/read/…`, summary drawer, audio bar, badges, jobs drawer | ✅ 2026-12-02 | one chapter page shows T/S/A, opens a summary, plays its MP3, retries a failed chapter |
| **B12** | **SPA source** — the same five features upstream, build replaces `server/web/` | ⬜ | upstream build passes its checks; reader flows work without B11 |
| **B13** | **Real-key E2E + Postgres** — translate → summarize → narrate ch.1–5 on *The Innkeeper*; `alembic upgrade head` on Postgres | ✅ 2026-12-02 | real French ch.1–5 translation/summary/audio; 57,759 translation tokens (with probes) + 16,021 French summary tokens; 0 429s (peak 9/min); fresh Postgres upgrade reaches head with no native enums |

Backend B5–B10 was the implementation scope; B11 is the in-repo UI, B12 is the SPA port, and
B13 is verification. No phase starts before the previous one's DoD is checked.

## Verification plan

| Phase | Checks |
|---|---|
| B5 | `git status` shows `.data/` ignored; boot log points at `.data`; novel/summaries/narration/download endpoints return 200; no `/tmp/lncrawl-data` reads |
| B6 | key-parser unit table; `POST /test` with one real key; `/models` returns the three models and caps; bad model rejected at job create |
| B7 | concurrent dispatch test (8 threads, counter ≤ cap); simulated 429 → cooldown + project switch; ledger vs. provider usage; restart mid-day |
| B8 | request-count assertions per chapter; packing table for 1/5/10/25 chapters; oversized fixture; resume after cancel |
| B9 | en novel raw path; zh novel translation path; `not_translated`; coverage totals |
| B10 | dashboard loads under fake; calculator equals packer; ledger buckets/recent rows render. Successful fake calls do not write ledger rows, so live success-meter movement is checked in B13 |
| B11 | chapter page badges, drawer, MP3 `<audio>`, retry |
| B13 | real E2E ch.1–5, no truncation, ledger actuals, Postgres migration |

Not planned as automated tests: visual polish of the dashboard/reader. Those are checked by
loading the page; if a browser is unavailable, that is reported, not claimed.

## B13 verification (2026-12-02)

| Check | Result |
|---|---|
| Target | French. Gemini's recitation filter suppressed every Spanish request for chapter 5 (3.1 and 3.5, full chapter and halves); the same chapter translated to French on the first request. Chapters 1–4 also ran in French. |
| Translation | ch.1–5 stored with `gemini-3.1-flash-lite`, 5,778 / 8,419 / 11,115 / 10,943 / 12,468 chars, titles and prose in French. |
| Summaries | `brief` in French with `gemini-3.1-flash-lite`: 222 / 294 / 360 / 379 / 419 words for source chapters of 875 / 1,389 / 1,770 / 1,708 / 1,880 words. |
| Narration | summary `brief`, `fr-FR-DeniseNeural`: 86 / 126 / 160 / 137 / 152 s MP3, 26 / 39 / 54 / 41 / 49 SRT cues; every narration row has audio and SRT artifacts. |
| Ledger | 16 successful translation requests / 57,759 tokens (including Spanish probes); 5 French summary requests / 16,021 tokens (7 / 20,882 with the two Spanish probes); 0 requests with 429; peak 9 requests in 60 s on p1 (cap 11). Remaining errors are provider 503s, the chapter-5 recitation block and pre-fix 3.5 `INVALID_ARGUMENT`s. |
| Postgres | Fresh `pgserver` database, `alembic upgrade head` twice: head `a1c4d8e2f9b7`, 26 tables. `jobs.type/status/priority` and `users.tier` are `smallint`; `users.role` and `artifacts.format` are `varchar`; zero native enum types. `ctx.db.bootstrap()` is a no-op at head. |
| Fixes found by the run | Translation prompts now take source and target languages instead of hardcoding Chinese→English; 3.5 no longer forces `thinkingBudget: 0` (3.1 keeps it); narration skips punctuation-only segments (the French chapter-3 summary had `", "` between bracketed terms and every voice returned no audio); the summaries migration no longer recreates native enums; `drop_native_enums` also removes orphaned `feedbacktype`/`feedbackstatus`. |
| Checks | `dev llm-smoke` exits 0; `/read/the-innkeeper-lifesketcher/1` returns 200. |

## B11 verification (2026-12-02)

| Check | Result |
|---|---|
| Routes | `/read/`, `/read/the-innkeeper-lifesketcher` (rewritten in-page to `/read/…/1`) and `/read/…/1` return 200 with `reader.css` and `reader.js`; `/read/` lists The Innkeeper and the dashboard header links to it |
| Badges | English chapter 1 shows `S` + `A`; French chapter 1 shows `T` + `S` + `A` after a fake-provider French `brief` summary (162 words) and its French narration (60 s). Coverage still reports 2,567 chapters |
| Chapter read | English chapter 1 reads 824 raw words; the French translation reads 220 words with `translated by gemini-3.5-flash-lite` |
| Chapter-read fix | A chapter-only translation has no `novel_translations` row, so `/api/chapter/{id}/read?language=fr` returned `404 No such novel`. `ChapterService.read` now falls back to the original novel metadata when that row is absent; the French chapter loads |
| Summary drawer | `detailed` / `brief` tabs, the stored 378-word English detailed text, Copy, and Play MP3; the French brief summary renders 162 words |
| Audio bar | English full-chapter MP3 played (261.8 s) with an 87-cue `<track>` built from the SRT; summary MP3s played for English detailed (106.4 s) and French brief (59.8 s); speed select and the narration's voice label render |
| Toolbar | Summarize (existing English detailed → `e7abe54a…` done 1/1), Translate (existing French → `8df38cf9…` done 1/1), Listen (`e0a4e087…` queued, cancelled with status 4 before writing) |
| Jobs + Retry | The jobs drawer lists the novel's jobs; failed `d3c82bf3…` shows `Failed chapter(s): 1` and a Retry button. Retry created `2529048b…`, which finished with the same provider error. Batch rows expand to per-chapter child jobs |
| Console | No reader JavaScript errors across reloads, language switches, drawer, audio, toolbar actions and retry; only the preview host's `manifest.webmanifest` 403 appeared |
| Static checks | `dev llm-smoke` PASS 35/35; `compileall`, ruff and `node --check` pass |

The French summary and narration were produced under `provider=fake` because no Gemini key
exists; the provider was restored to `gemini` afterwards. The French chapter translation was
already fake dev data. Real-key summaries/audio and ledger actuals remain B13 checks.

## B10 verification (2026-12-02)

| Check | Result |
|---|---|
| Panel load | `/api/translator/` opened inside `/admin/translator` in the cloud browser under `provider=fake`: badge `FAKE backend — plumbing only`, auth hidden, all six tabs, 11 cards. The key list, capacity grid and pool table rendered with two projects |
| Capacity | Cards show 2 projects, 11 RPM / 225.0k TPM / 500 RPD per project for both models, 44 RPM and 2,000 RPD summed, and TPM as `225.0k each` / `not pooled` |
| Ledger | `/ledger?window=day` populated five aggregate cards, four `(project, model)` bucket rows with meters, and recent-request rows; the `TPM / project` card reads `225.0k each; not pooled`; polling is every 5 s |
| Calculator | *The Innkeeper* chapters 1–5, `summary`, `detailed`, max 25: 5 chapters, 1 request, 24.8k reserved (14.1k in / 5.0k out), 5-request group, 30 s, fits RPD. `Use these settings` filled the Summaries form with 1–5, `en`, the chosen model and batch size 5 |
| Packer parity | `dev llm-smoke` compares `estimate()` groups with `ctx.summarizer.plan_groups()`: `groups=[10] vs [10]`, translation requests 10; PASS |
| Coverage preflight | Translate form, chapters 1–5, target `ja`: `0/5 ready` with a `Translate 5 missing` button. Target `en`: `5/5 ready`; Summaries showed `5/5 ready · 5/5 summarized`; the batch hint auto-filled 5 chapters/request, 1 request, 24.8k reserved |
| Browse | 45 detailed `en` summaries for *The Innkeeper*, page `1–20 of 45`; Read opened the modal with the stored text; Audio loaded the chapter-1 detailed MP3 URL; the zip endpoint is the B9-verified export |
| Model override: summary | Selected `gemini-3.8-flash` in the Summary form (default is `gemini-3.5-flash-lite`), one chapter, `brief`, `redo`; the job completed 1/1. Job `extra.model` and the stored summary row both read `gemini-3.8-flash`, and the row's `job_id` is the queued job. The summary service passes that same value to `LLMService.generate` |
| Model override: translation | Selected `gemini-3.5-flash-lite` in the Translate form (default is `gemini-3.1-flash-lite`), chapter 1 → `fr`; the job completed 1/1. Job `extra.model` and the new `chapter_translations.extra.engine` both read `gemini-3.5-flash-lite` |
| Translation metadata fix | Chapter translations recorded `extra.engine` from `ctx.config.translator.model`, even when the job selected another model. `translate_chapter` now records `model or configured default`; the `fr` row proves the selected value after restart |
| Fake job | A fake-provider `brief` summary for chapter 1 with `redo` completed 1/1, `failed=0`; the panel's run path was exercised separately and showed the real-transport failure before the provider switch. The key config was restored to `gemini` afterwards |
| Failure display | A real-transport attempt with the placeholder keys returned provider `400 (INVALID_ARGUMENT)`; the job panel showed `failed · 1/1` and the ledger showed two `RequestError` rows with latency and reserved tokens |
| Console | No dashboard JavaScript errors across tab switches, calculator, coverage, browse, modal, audio and both model jobs. The final reload produced no console entries; earlier proxy `manifest.webmanifest` 403 and restart-time 502s came from the preview host, not the dashboard |
| Assets | `/api/translator/static/app.js` and `app.css` return 200 with `text/javascript` / `text/css`; `node --check`, `compileall` and ruff pass |
| `dev llm-smoke` | PASS 35/35 (34 B6–B9 + B10 packer parity) |

The fake backend bypasses provider calls, so it writes no `llm_requests` rows; the ledger's
success meters therefore stay at zero under fake. Bucket caps, recent error rows and 5 s
polling were checked, but a successful live meter movement still needs B13's real key.

## B9 verification (2026-12-02)

| Check | Result |
|---|---|
| Target language default | `translator.target_language` defaults to `en` and is exposed by `/api/admin/llm/profiles`; summary/narration jobs without a language store `language=en` and `target_language=en` in `Job.extra` |
| English raw path | *The Innkeeper* (`en`) with target `en`: coverage reports 2,567/2,567 ready, 0 missing, 0 translated; summaries read the raw chapter text |
| `not_translated` | A real summary job for chapters 1–2 with `target_language=ja` failed as `not_translated: 2 chapters are not translated to ja; translate them first`, with 1 total and no child jobs; the job was deleted afterwards |
| Decision table | `raw_allowed`: known matching language and unknown non-CJK text use raw; a zh novel with target `en` does not, so it needs a translation; `NotTranslated` carries the missing count and chapter serial. Covered by smoke, not by a CJK novel in `.data` |
| Coverage counts | `/api/assist/coverage` totals equal direct DB counts: 2,567 chapters, 0 en translations, 45 detailed summaries, 1 full audio, 0 missing; 26 volume rows and one flag row per chapter |
| Summaries list | `/api/assist/summaries?novel_id=…&profile=detailed&language=en&limit=3` returns total 45, page 3, ordered by chapter serial |
| Export zip | `/api/assist/summaries/export` returns 200 `application/zip`; `unzip -l` shows 45 `.md` files (173,424 bytes uncompressed) |
| Body readability | Each export file starts with `# Chapter N: title` and carries the stored summary text |
| `dev llm-smoke` | PASS 34/34 (27 B6–B8 + 7 B9: language default, source-path table, `not_translated` count, job default, coverage vs DB, raw en path, list/export) |
| `compileall` + ruff | PASS |

The live job used the configured Gemini provider but the preflight refused before any
request, so no key was needed. The summary browser UI landed in B10; B9 ships the three endpoints
it reads. A real `zh` novel with an `en` translation is still untested end to end (no such
novel in `.data`); the path is the same `find_translation()` branch the existing translation
rows use.

## B8 verification (2026-12-02)

| Check | Result |
|---|---|
| Chapter atomicity | A 2,000-word chapter sends exactly 1 request; the prompt contains the whole chapter; 10,741 tokens reserved |
| Token-packed summaries | 8,592-token chapters, max 25: 1→1, 5→1, 10→2, 25→5 groups; every group ≤60k and maximal |
| `chapter_too_large` | A ~90k-token chapter raises before any call (0 requests), message names `chapter_too_large` and chapter 7; `allow_oversize_split=true` splits on paragraphs into 3 parts / 3 calls |
| Per-chapter retry | Two transient failures then success on attempt 3; a persistent failure gives up after 3 (delays 5 s / 20 s, interruptible) |
| Resume predicate | No row → translate; same hash and available → skip; changed hash → translate |
| Parallel dispatch | 3 chapter translation children ran at once; serials 6–8 all stored with `parts=1`; 20-chapter summary packed 10/8/2, parent 4/4 success, 20/20 summaries |
| Job totals | A batch counts itself plus its children; `summary_batch` no longer overrides the total, so parents finish at `done == total` |
| API | `TranslateChaptersRequest.allow_oversize_split` defaults to false; `/api/admin/llm/profiles` returns `request_token_budget=60000` |
| `dev llm-smoke` | PASS 26/26 (18 B6/B7 + 8 B8) |
| `compileall` + ruff | PASS |

These ran against the fake provider so no real key was needed; a real-key E2E remains B13.
Translation no longer reads `chunk_chars`, and summaries no longer read
`summary_max_chars_per_request` — both stay only so older config files load. `chunk_chars` is
kept for the deprecated setter, and `summary_chapters_per_request` is now the maximum group
size the packer may use, not a fixed slice.

## B7 verification (2026-12-02)

| Check | Result |
|---|---|
| Quota buckets | `(project, model)`: `p1`/`p2` each expose separate `gemini-3.1-flash-lite` (translate) and `gemini-3.5-flash-lite` (summary) buckets; a shared model would share one bucket |
| 8-thread reservation | 8 threads × 2 requests, 2 projects: RPM peak 4/4 (cap 4), in-flight token peak 3/3 (1,186-token reserve, 4,000 TPM); no thread failed |
| Reserve/reconcile | 16 reserved requests reconciled to 200 actual tokens each; both `llm_requests` and `llm_quota_daily` total 3,200 |
| Restart keeps RPD | A new `KeyPool` on the same ledger reports `used_today` 8 + 8 from the DB |
| 429 failover | First project returns 429 → 30 s cooldown; the second call goes to the other project and succeeds; the first project's row is `error` |
| Pacific day | 07:30 UTC → `2026-12-01`, 08:30 UTC → `2026-12-02` (PST) |
| SQLite / migration | Boot reconciliation added `llm_quota_daily` + `llm_requests`; Alembic revision `a1c4d8e2f9b7` written for Postgres |
| `/api/admin/llm/ledger` | 200 for `minute`, `day`, `week`; per-bucket used/cap for RPM/TPM/RPD and an aggregate labelled "sum of per-project caps" |
| `/api/admin/llm/pool` | 200; legacy `tasks` shape kept for the dashboard, per-model `buckets` added |
| `dev llm-smoke` | PASS 18/18 |
| `compileall` + ruff | PASS |

The 8-thread check runs at 4 RPM / 4k TPM so it completes in seconds; the mechanism is the
same configured caps (11 RPM / 225k TPM by default). A real Google 429 is still unverified.

Implementation notes: the rolling minute is rebuilt from `llm_requests` on first use, RPD
comes from `llm_quota_daily`, and `llm/usage.json` is no longer read or written. Ledger
writes are best-effort: a database failure logs and the request proceeds (the in-memory
reservation is still enforced).

## B6 verification (2026-12-01)

| Check | Result |
|---|---|
| `dev llm-smoke` | PASS 11/11: parser, AQ projects, label, catalog, payload, mock transport, auth mapping, fake translation/summary/narration |
| `AQ.` key parsing | `AQ.` + 30 chars stored; bare keys become `p1`, `p2`; duplicate and invalid counters correct |
| Explicit project | `named=KEY,proj-a` keeps both name and project |
| Model catalog | 3 models; safe caps `3.8-flash` 3/225k/20, both lite models 11/225k/500 |
| Native request (mock) | `POST …/models/gemini-3.1-flash-lite:generateContent`, `x-goog-api-key` set, `Authorization` absent, usage parsed (15 tokens) |
| Error mapping (mock) | 400 “API key not valid” → `AuthError` |
| `/api/admin/llm/models` | 200; raw + safe caps, defaults, factors |
| `/api/admin/llm/status` | 200; limits `11/225000/500`, selected models, `model_error: null` |
| `/api/admin/llm/pool` | 200; projects `p1`, `p2`, each with the selected model and caps |
| API key round trip | Add `AQ.` key → new project `p3`; delete → back to 2 keys |
| Fake provider | Translation, summary band, FILE split and narration planning still pass |
| `compileall` + ruff | PASS |

Not verified: a live `AQ.` key against Google. The request shape is checked with a mock
transport; only `/test` with a real key can confirm the endpoint accepts it.

Config note: stored `rpm`/`tpm`/`rpd` (and the summary pair) were reset to `0`, meaning
“use the model catalog × safe factor”. A non-zero value remains a manual override.

## B5 verification (2026-12-01)

| Check | Result |
|---|---|
| `mv /tmp/lncrawl-data LNC/lightnovel-crawler/.data` | PASS; 52 MB moved, `/tmp/lncrawl-data` no longer exists |
| Stored DB path | `config.json` held `/tmp/lncrawl-data/sqlite.db`; rewritten to `.data/sqlite.db` before boot. A copied data dir needs this step. |
| Server on `.data` | PASS; `/health` 200, log shows `sqlite:///…/.data/sqlite.db`, `LNCRAWL_DATA_PATH` in the process env |
| Novel | PASS; *The Innkeeper*, 2,567 chapters, same id |
| Summaries | PASS; 10 rows (5 chapters × 2 profiles); ch.1 text identical (1,937 chars) |
| Downloads | PASS; summary MP3 638,496 / SRT 3,215 / EPUB 22,000,935 / JSON 9,462,968 |
| `.data` ignored | PASS; `LNC/.gitignore:23`, `git add -n` refuses the path |
| Full-chapter audio | FOUND 404 before the move: re-narration wrote the new file, then unlinked it as the old artifact (same path). Fixed in `narration.py` with a new-path guard; re-ran ch.1 → MP3 1,570,608 + SRT 7,710, both 200 |
| `compileall` + ruff on the fix | PASS |

## Prior verification (2026-12-01, B1–B4)

| Check | Result |
|---|---|
| `python -m compileall -q lncrawl` | PASS |
| `uvx ruff check` on every touched package | PASS (after fixes) |
| `node --check lncrawl/server/dashboard/static/app.js` | PASS |
| `dev llm-smoke` (fake, no key) | PASS 5/5: key parser, translation + title, summary band, FILE split, narration plan |
| `dev llm-smoke --tts` | PASS 6/6: edge-tts reachable — 19,296-byte MP3, 2 cues |
| Server boot on `/tmp/lncrawl-data` | PASS; `chapter_summaries` + `narrations` created by `create_all` |
| Narrate *The Innkeeper* ch.1 (full) | PASS; 262 s, 1,570,608-byte MP3, 7,710-byte SRT |
| Summarize ch.1–5, detailed + brief, 5/request | PASS; parent 3/3, two children; ch.1 836 words → 378 detailed / 253 brief |
| Summarize single chapter (`chapters_per_request=1`, `redo`) | PASS after detached-row fix |
| Narrate detailed summary of ch.1 | PASS; 106 s, 38 cues, 638,496-byte MP3 |
| Translate ch.1 → `es` (fake) | PASS; row + content file |
| `/api/translator/`, `app.js`, `app.css` | 200, 5,131 / 19,981 / 3,744 bytes |
| `/api/admin/llm/status`, `/profiles`, `/pool` | 200; fake provider, profiles as configured |

Defects fixed in that pass: missing `JobService._create(total=…)`; detached `ChapterSummary`
refresh; dashboard `/novel` vs `/novels`; hardcoded `en` and `novel.language` used as target;
failed-job status; empty-profile guard; lint/format.

Not verified: real Gemini quality (no key), Postgres enum migration (SQLite only), dashboard
visuals (HTTP only).

## Test data

*The Innkeeper* (`https://novelbuddy.me/the-innkeeper`): novel `ec62cd9d-33c6-45aa-a029-897d59dfba9c`,
English, 2,567 chapters, 26 volumes, all chapter files present. Chapters 1–5 are the E2E
fixture; no translation is needed for summary or audio on this novel, which makes it the right
first target-language test (`target_language=en`, raw path).

## Risks

- **A live `AQ.` key has not been used** in this workspace. The native request shape is
  verified with a mock, not with Google; if a key still fails, `/test` must surface the exact
  Google error before any bulk job runs.
- **Keys from one GCP project share quota.** The "10×" numbers only hold for 10 distinct
  projects; the dashboard must say so instead of implying 10 keys always means 10×.
- **TPM is assumed per project/model at 250k.** If the real limit is lower (free tier varies),
  the catalog is the one place to change and the ledger will show the overshoot immediately.
- **No chapter splitting** means one very large chapter (malformed scrape) cannot be processed
  by default; it fails visibly and the opt-in split exists for it.
- **Postgres enums** are native: the sync migration must be run in B13; SQLite uses `create_all`.
- **edge-tts needs network** to Microsoft's endpoint; verified reachable here, offline sandboxes
  will report a clear error.
- **`gemini-3.8-flash` at 20 RPD** is not a bulk model; the calculator warns before a job starts.
- **`/tmp` data is not checkpointed** — B5 moved it to `.data`. If the tree is relocated again, rewrite absolute paths in `.data/config.json` (the DB URL is stored there).
