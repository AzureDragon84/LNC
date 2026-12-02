# PLANS

Living roadmap for this repo. Every item has an ID, a status and a definition of done, so
"done" is checkable instead of a feeling. Cleanup debt lives in [CLEANUP.md](CLEANUP.md);
items here point at its sections.

**Status legend:** ✅ done · 🔄 in progress · ⬜ planned · 🚫 blocked · 💤 later

**Rules of use**

- Change the row, not the history: an item becomes ✅ with the date it landed, and gets a line
  in the decision log if the *why* is not obvious.
- Done means the definition of done was verified, not that the edit was made.
- New work gets an ID before it gets code (P4.2, P2.1, …) so a commit message can name it.

## Snapshot

| ID | Plan | Status |
|---|---|---|
| P0.1 | Heavenlib unpacked as the base in `LNC/` | ✅ 2026-12-01 |
| P0.2 | Japanese crawler sources removed | ✅ 2026-12-01 |
| P0.3 | `sources/en` letter folders flattened | ✅ 2026-12-01 |
| P0.4 | Redundancy audit written (CLEANUP §4–§9) | ✅ 2026-12-01 |
| P0.5 | Web UI page audit written (CLEANUP §3) | ✅ 2026-12-01 |
| P0.6 | `wtrlab` moved from `multi` to `en` | ✅ 2026-12-01 |
| P1 | Prune approved dead weight | ✅ 2026-12-01 (P1.2 cancelled) |
| P2 | Single-user hardening | ✅ 2026-12-01 |
| P3 | Frontend ownership | ✅ 2026-12-01 (P3.4 optional) |
| P4 | Translation pipeline | 🔄 2026-12-02 (B1–B7 done; B8–B13 planned; glossary + real-key check pending) |
| P5 | Notebooks / Colab | ⬜ |

---

## P0 — Foundations ✅

- [x] **P0.1** Base project lives in `LNC/` (only heavenlib-main content). `Codes/`,
      `CLEANUP.md`, `PLANS.md` stay outside it.
      *Done when:* `LNC/` holds `lightnovel-crawler/`, `tools/`, `ui/`, `.gitignore`.
- [x] **P0.2** `sources/ja/` removed and the generated metadata cleaned.
      *Done when:* no `sources/ja`, index has no orphan crawler, SOURCES.md has no `ja` section.
- [x] **P0.3** `sources/en/*/*.py` moved to `sources/en/*.py`.
      *Done when:* 34 crawler files, 34 index entries, every computed `__id__` still matches.
- [x] **P0.4** Redundancy audit in CLEANUP.md §4–§9.
- [x] **P0.5** Page-by-page audit in CLEANUP.md §3 (keep / delete / reuse).
- [x] **P0.6** `sources/multi/wtrlab.py` → `sources/en/wtrlab.py`, class + index language set to
      `en`, `sources/multi/` removed.
      *Done when:* 34 files = 34 index entries, computed id unchanged, index `language` is `en`,
      SOURCES.md lists wtr-lab under English.

## P1 — Prune the dead weight ✅

Source of truth: CLEANUP §4 (safe), §5 (superseded), §6 (packaging), §8 (Codes).

- [x] **P1.1** Deleted the two upload zips, `tools/probe.log`, `tools/probe2.log`,
      `tools/probe_results.json` and `tools/attic/`. **2026-12-01**
- [ ] **P1.2** ~~Delete the duplicate scripts in `Codes/`~~ — **cancelled by owner.** The files
      look duplicated but differ; nothing was moved or archived.
- [x] **P1.3** Decided `lnclib` over `tools/nb_app`. nb_app stays on disk until
      `Codes/colab.ipynb` has run once, then it goes (376 KB, 20 files).
- [x] **P1.4** Decided `ui/` stays and is the canonical editable frontend. **2026-12-01**
- [ ] **P1.5** Open: the standalone `scripts/{build_glossary,gemini_client,translate_chapters,
      export_for_translator}.py` are still in place.
- [ ] **P1.6** Open: packaging/CI files (`Dockerfile`, `.github/`, installer) are still in place.
      *DoD for P1:* every deleted path is listed in CLEANUP with a reason — met for P1.1.

## P2 — Single-user hardening ✅

Applied to both frontend trees that existed at the time (`ui/assets/` and
`lncrawl/server/web/assets/`; one tree since P3.5). Full file list: CLEANUP §10.

- [x] **P2.1** Announcements removed: page, router, service, DAO, model, banner render sites,
      and the banner's fetch/POST helpers reduced to no-ops. **2026-12-01**
- [x] **P2.2** Removed `/admin/users` and `/admin/user/:id`. `server/api/users.py` is trimmed to
      `GET /user/{id}` instead of deleted — `LibraryDetails` calls it for the owner chip.
- [x] **P2.3** Removed `/signup`, `/forgot-password`, `/reset-password` pages and the two Login
      links. The auth endpoints and `services/mail.py` stay (unreachable, harmless).
- [x] **P2.4** Collapsed: one route (`/admin/settings`) and one sidebar entry; the app-level
      `/settings` route is gone.
- [x] **P2.5** `tags` page deleted, plus the "Tags" button inside NovelList.
- [x] **P2.6** `DiscoverPage` deleted. It was already unreachable — `/` redirects to
      `/requests`, so no route had to change.
      *DoD for P2:* the sidebar has no dead links; every lazy import in both entries resolves;
      no route points at a removed chunk. **Runtime check done 2026-12-01:** fresh venv, both
      builds booted, all nine sidebar routes plus `/login` and `/admin/translator` render with
      no failed requests and no console errors (CLEANUP §10).

## P3 — Frontend ownership ✅

- [x] **P3.1** Decided: `ui/` is the canonical **content** (it was a newer release — settings
      v5 — and readable). Resolved by P3.5: that content now sits in `lncrawl/server/web/`, which
      is the only build.
- [x] **P3.2** Service worker dropped from `server/web` and replaced with a kill switch, because
      in-place chunk edits left the Workbox precache pinning the old entry chunk. **2026-12-01**
- [x] **P3.3** ~~Fix `ui/README.md`~~ — moot: `ui/` was deleted in P3.5, taking the stale path
      with it.
- [ ] **P3.4** Optional: own branding in `index.html` (title, icons, manifest).
- [x] **P3.5** **Consolidated the two builds.** `ui/{index.html,assets}` was copied over
      `lncrawl/server/web/` (assets tree byte-identical, verified with `diff -rq`), keeping
      `sw.js`, `registerSW.js`, `PRIVACY_POLICY.html`, `TERMS_OF_SERVICE.html`, `support.svg` and
      the migration-only `<script src="/registerSW.js">` tag. `ui/` is deleted and `app.py` no
      longer reads `LNCRAWL_WEB_DIR`; `web_dir` is just `<package>/server/web`. The 2026-12-01
      runtime walk (CLEANUP §10) passed on the merged build. **2026-12-01**
      *DoD for P3:* one documented source for the SPA and no stale absolute paths — met.

## P4 — Translation pipeline 🔄

Plan: [PLAN_LLM.md](PLAN_LLM.md). Backend B1–B11 landed 2026-12-02; B12–B13 remain. Items
below mirror PLAN_LLM's build order, so a commit can name its phase.

- [x] **P4.1** Choose the engine: in-app `services/translators.py` (job scheduler) with the
      notebook's multi-key Gemini pool. `lncrawl-translator` and `ctx.translator.engine` are
      retired; the public translator methods are unchanged.
- [x] **P4.3** Chapter TTS to MP3/SRT (edge-tts, `Narration` rows + MP3/SRT artifacts).
- [x] **P4.4** *(B5)* Workspace data home: move `/tmp/lncrawl-data` to
      `LNC/lightnovel-crawler/.data`, ignore it, restart against it. **2026-12-01**
      *Done when:* the server boots on `.data` and the novel, summaries, narrations and
      downloads all work from there. Met; also fixed the re-narration path bug that had
      left the full-chapter MP3/SRT missing.
- [x] **P4.5** *(B6)* Key formats + native transport + model catalog: `AQ.` keys via
      `generateContent` + `x-goog-api-key`, project-unique defaults, catalog with
      `gemini-3.8-flash` / `3.5-flash-lite` / `3.1-flash-lite` and their caps. **2026-12-01**
      *Done when:* parser cases pass and `/test` with a real key succeeds or returns the exact
      provider error. Offline checks pass (11/11 smoke, mock transport, API); a live key is
      still needed for the last half.
- [x] **P4.6** *(B7)* Quota engine + ledger: `(project, model)` buckets, per-project TPM (never a
      pooled 2.25M bucket), reserve/reconcile, Pacific day, `llm_quota_daily` + `llm_requests`,
      `/ledger`. **2026-12-02**
      *Done when:* 8 threads cannot exceed a project's 11 RPM / 225k TPM and a restart keeps
      RPD. Met offline: 8-thread reservation test, 429 failover, ledger actuals, restart RPD,
      SQLite tables + Postgres migration, 18/18 smoke.
- [x] **P4.7** *(B8)* Chapter atomicity + token estimator: no chapter splitting anywhere,
      whole-chapter requests, token-packed summary groups, per-chapter retry/resume, parallel
      dispatch. **2026-12-02**
      *Done when:* a chapter sends exactly one request and an oversized chapter fails cleanly
      instead of being halved. Met offline: 2,000-word chapter = 1 request; 1/5/10/25-chapter
      packing table; `chapter_too_large` with 0 calls and opt-in 3-part split; 5 s/20 s retry
      and hash-based resume; 3 parallel translation children and a 10/8/2 summary job; 26/26
      smoke.
- [x] **P4.8** *(B9)* Target language (`en` default), coverage preflight, summaries
      list/read/export. **2026-12-02**
      *Done when:* an English novel summarizes raw, a Chinese novel refuses until translated,
      and coverage counts match the DB. Met offline: The Innkeeper 2,567/2,567 ready on the
      raw path; a `target_language=ja` summary job refused with `not_translated` before any
      request; coverage totals equal direct DB counts; the 45-file export zip opens; 34/34
      smoke.
- [x] **P4.9** *(B10)* Dashboard: keys with project warnings, capacity, live ledger, token
      calculator, model selects, summary browser. **2026-12-02**
      *Done when:* every panel loads under the fake provider and the calculator agrees with the
      packer. Met in the cloud browser: all six panels, capacity + TPM-per-project cards, ledger
      buckets/recent rows, calculator matching `plan_groups()` (35/35 smoke), coverage
      preflight and translate-missing button, packer-filled summary batch, paged browse modal
      with MP3 and zip export. A dashboard-selected non-default summary model (`gemini-3.8-flash`)
      and translation model (`gemini-3.5-flash-lite`) were recorded on both the jobs and their
      output rows; translation `extra.engine` was fixed to record the selected model, not the
      configured default. Fake calls do not write ledger rows, so live success-meter movement
      remains a B13 real-key check.
- [x] **P4.10** *(B11)* In-repo reader: `/read/` library, `/read/{slug}` and
      `/read/{slug}/{serial}` pages with T/S/A badges, a Summary/Jobs drawer, an
      `<audio>` + SRT subtitle bar, and Translate/Summarize/Listen buttons. **2026-12-02**
      *Done when:* summaries and audio are usable from a chapter page without the dashboard.
      Met in the cloud browser: English chapter 1 showed S/A and the French one showed T/S/A;
      the drawer opened stored summaries with Copy and MP3; full and summary MP3s played with
      subtitles; Retry replayed a failed chapter job. Also fixed chapter reads to work when a
      chapter translation exists without a novel-level translation. The French summary/audio
      used the fake provider, so real-key output remains B13.
- [ ] **P4.10b** *(B12)* **Blocked 2026-12-02.** Port the same reader features into the SPA
      source (`lncrawl-web`); an upstream build must replace `server/web/` byte-for-byte and
      work without B11. `lncrawl/lncrawl-web` is 404 and asks for credentials; no source maps.
      The only local tree is the decompiled generated build, which `AGENTS.md` forbids editing.
      Need repository access or a source zip (or explicit approval to change the DoD).
- [x] **P4.11** *(B13)* Real-key E2E on *The Innkeeper* ch.1–5 and the Postgres enum-sync
      migration. **2026-12-02** French ch.1–5: real 3.1 translations (57,759 tokens including
      probes), real French `brief` summaries (16,021 tokens) and five MP3+SRT narrations; 0 429s, peak
      9 requests/min. A fresh Postgres `alembic upgrade head` reaches `a1c4d8e2f9b7` with
      scalar enum columns and no native enum types. The run also fixed source→target
      translation prompts, the 3.5 thinking budget, punctuation-only TTS segments, and the
      stale enum recreation in the summaries migration.
- [ ] **P4.2** Glossary built before chapter 1 (not learned as you go). Reserved job types 90/91;
      deliberately after P4.4–P4.11.
      *DoD for P4:* one novel goes crawl → glossary → translate → EPUB (+ audio) without manual
      file shuffling, over a real key. Offline backend (fake provider, real edge-tts, batch +
      single summaries, full/summary audio) already passed on *The Innkeeper*.

## P5 — Notebooks / Colab ⬜

- [ ] **P5.1** Freeze the canonical set: `colab.ipynb` + the six `ui_*.ipynb`.
- [ ] **P5.2** Prune the 32 duplicates (overlaps P1.2).
- [ ] **P5.3** Decide whether the notebook vendors its own crawler copy
      (`vendor/lightnovel-crawler`, 491 files) or points at `LNC/lightnovel-crawler`.
      *DoD for P5:* the notebook runs from a clean Colab runtime with one obvious entry point.

## P6 — Later / ideas 💤

- [ ] **P6.1** Optional local-only auth bypass so `/login` never appears.
- [ ] **P6.2** Trim the job scheduler to the handlers you actually use.
- [ ] **P6.3** Write down the crawl → translate → export workflow once P4 settles.

---

## Decisions taken (2026-12-01)

| # | Question | Decision |
|---|---|---|
| 1 | Announcements | Deleted, not reused. |
| 2 | Landing page | `/` stays on `Requests`; `DiscoverPage` deleted as dead code. |
| 3 | Translation engine | `lnclib`. `nb_app` retained until the Colab notebook runs once. |
| 4 | Frontend | One build: `ui/`'s content in `lncrawl/server/web/`; `ui/` deleted, `LNCRAWL_WEB_DIR` dropped. |
| 5 | `Codes/` scripts | Kept untouched — the files differ, and archiving would be the same as deleting. |

## Decision log

| Date | Decision | Why |
|---|---|---|
| 2026-12-01 | Base = `heavenlib-main.zip` only; nothing else goes in `LNC/` | the second zip is a separate project (`translation-library`) |
| 2026-12-01 | `sources/en` flattened, `_index.json`/`SOURCES.md` left pointing upstream | `file_path` drives GitHub view links; ids come from file names, so flattening is transparent |
| 2026-12-01 | `sources/ja` deleted rather than disabled | single-language use, and the crawlers were the only `ja` sources |
| 2026-12-01 | `wtrlab` moved to `en` with an explicit `language = "en"` | only English raws will be scraped; the crawler used to inherit `"multi"` from the index and sent that to the chapter API |
| 2026-12-01 | Announcements, users, activity, tags, signup, reset and Discover pages removed | single-user install; every removal mirrored in `ui/` and `server/web` |
| 2026-12-01 | `GET /user/{id}` kept when the users router was trimmed | `LibraryDetails` calls it for the owner chip and shows an error toast on 404 |
| 2026-12-01 | `Codes/` left untouched | JS/notebook copies differ in small ways; no archive, no deletion |
| 2026-12-01 | Service worker removed instead of revision-bumped | chunks are edited in place under fixed hashes, so the precache goes stale on every UI edit; `ui/` never had a worker |
| 2026-12-01 | `ui/` merged into `lncrawl/server/web/` and deleted (P3.5) | the trees were different releases (v5 vs v4), so every UI edit had to be made twice and the default build was the older one |
| 2026-12-01 | RPM/RPD multiply per GCP project; TPM does not form a pooled bucket | 225k TPM is a per-project ceiling a single request must obey, so the pool reserves against one project only; 10 projects give 10 × 225k headroom, never one 2.25M bucket |
| 2026-12-01 | A chapter is never split; one chapter = one request | a half-translated chapter is harder to retry and can leave mixed text; shrinking the batch is cheaper than fragmenting a chapter |
| 2026-12-01 | English-first token estimator (`chars/4`, `words/0.75`) with CJK detection | the crawler's sources are English, so the calculator must be right for English, not assume CJK |
| 2026-12-01 | Native Gemini `generateContent` with `x-goog-api-key` | `AQ.`-prefixed keys are rejected by the OpenAI-compatible Bearer endpoint |
| 2026-12-01 | UUIDs stay primary keys; shortening deferred | hiding ids in the UI and addressing by slug + serial costs nothing; a nullable short id can be added later without touching FKs |
| 2026-12-01 | App data moves to `LNC/lightnovel-crawler/.data/` | `/tmp` is outside the checkpoint, so the crawled novel would vanish on restore |
| 2026-12-01 | Re-narration must not delete a path it just wrote | the artifact name is stable per chapter/source/voice, so the new render overwrites the old file and the old-artifact cleanup was deleting it |
| 2026-12-01 | Bare keys each get their own project (`p1`, `p2`, …) | a project is the quota unit; naming the project after the key made two bare keys share one unit by accident |
| 2026-12-01 | Model caps live in a catalog, not in hand-set config | 15 RPM / 250k TPM / 500 RPD must follow the selected model; config numbers are now optional overrides (`0` = catalog) |
