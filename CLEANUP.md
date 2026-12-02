# Heavenlib cleanup audit

Working layout:

```
/
├── LNC/                    everything from heavenlib-main.zip (the base)
│   ├── lightnovel-crawler/  package: CLI + FastAPI server + crawlers
│   ├── tools/               dev scripts, attic, nb_app (older Colab app)
│   ├── ui/                  decompiled, editable copy of the web frontend
│   └── .gitignore
├── Codes/                  second zip (notebooks + translation-library.zip)
├── CLEANUP.md              this file
└── PLANS.md                roadmap / status tracker
```

Nothing outside `LNC/` came from heavenlib-main.zip. `Codes/` is kept apart on purpose.

---

## 1. Done — restructure

| Change | Detail |
|---|---|
| Base moved into `LNC/` | `lightnovel-crawler/`, `tools/`, `ui/`, `.gitignore` |
| English sources flattened | `sources/en/a … en/w/*.py` (12 letter folders) → `sources/en/*.py`, no collisions |
| `multi/` retired | `sources/multi/wtrlab.py` → `sources/en/wtrlab.py`; the class now declares `language = "en"` (it used to inherit `"multi"` from the index, which is what got sent to wtr-lab's chapter API), and the index entry's `language` is now `en` |
| Counts now | `sources/en/` 26, `sources/zh/` 8 — 34 files, one per index entry |

Verified after flattening: 34 crawler files, 34 index entries, and **all 34 compute the same
`__id__` as before** — the id is `md5("<class 'md5(filename).ClassName'>")`, so it depends on
the file name, never the folder. The loader globs `sources/**/*.py`, so nothing else changed.

`_index.json` and `SOURCES.md` still show the old nested paths **on purpose**: `file_path` is
what builds the "view source on GitHub" link (`GithubClient.get_remote_view_link`), and that
link points at upstream commits where the nested layout is correct. Local loading never reads
`file_path`. The wtr-lab entry keeps its upstream `sources/multi/wtrlab.py` link for the same
reason, while its `language` is now `en`. If you ever want the tree and the index to agree,
run `make index-gen` — it regenerates both from the files on disk (and the GitHub links then
point at paths upstream does not have).

## 2. Done — Japanese crawler sources removed

| Removed | What it was |
|---|---|
| `LNC/lightnovel-crawler/sources/ja/syosetu.py` | ncode.syosetu.com crawler |
| `LNC/lightnovel-crawler/sources/ja/syosetuorg.py` | syosetu.org crawler |
| `sources/_index.json` | 2 crawler entries + their 2 supported URLs dropped |
| `sources/_index.zip` | regenerated from the patched index (a gzip, despite the name) |
| `SOURCES.md` | `### ja Japanese` section removed, count now "43 sources and 34 crawlers" |

Verified: index and gzip payload identical, every supported URL points at a surviving crawler,
all sources compile, no `syosetu` / `sources/ja` reference left in code or docs.

---

## 3. Web UI pages — keep / delete / reuse

> **Status: applied 2026-12-01.** Every row of §3.2 is gone from both frontend builds and the
> announcements backend. Details and the exact file list: §10.

The SPA has 26 lazy-loaded pages. Routes and endpoints below come from
`lncrawl/server/web/assets/index-*.js` (the route table) and each page chunk (its `/api/…` calls).

### 3.1 Keep — these are the app you actually use

| Route | Page | Backend it needs |
|---|---|---|
| `/` | DiscoverPage | `job/create/search-sources`, `job/create/fetch-novels` |
| `novels` | NovelList | `novels`, `novel/tags`, `novel/domains` |
| `novel/:id/:language?` | NovelDetails | novel, volume, artifact, glossary, job-create endpoints |
| `volume/:id/:language?` | VolumeDetails | volume, chapter list, artifact, translate |
| `read/:id/:language?` | NovelReader | `chapter/:id/read`, `read-history/add`, glossaries, job cancel |
| `libraries` / `library/:id` | LibraryList / LibraryDetails | `library/*` |
| `history` | ReadingHistory | `read-history`, `auth/me/stats` |
| `job/:id` | JobDetails + JobDetailsCard | `job/:id`, cancel, replay |
| `settings` | SettingsPage | `admin/configs`, `admin/proxies`, `admin/runner/*`, `admin/soft-restart` |
| `sources` | SourceList | `sources`, `admin/update-sources` |
| `source/:domain` | SourceDetails | `source/:d`, `/code`, `/diagnosis`, `/pr` |
| `source/:domain/code` | SourceEditor | same + save / open PR |
| `/admin/translator` | TranslatorDashboard | `/api/translator` (admin-gated) |
| `tutorial` | Tutorial | none |
| `/login` | Login | `auth/login`, `auth/me`, OTP endpoints |
| `*` | NotFound | none |

### 3.2 Delete — pointless for one person

| Route | Page | Result on disk |
|---|---|---|
| `/admin/announcements` | AnnouncementList | also removes the global banner calls in the entry chunk (`announcement/active`, `announcement/:id/interact`) |
| `/admin/users`, `/admin/user/:id` | UserList, UserDetails | no other users exist |
| `/admin/activity` | ActivityDashboard | admin view of everyone's activity |
| `tags` | TagList | duplicates the tag filter already inside NovelList (`novel/tags`) |
| `/signup` | Signup | stop anyone creating an account |
| `/forgot-password`, `/reset-password` | Forgot/Reset | need SMTP (`services/mail.py`); useless single-user |

### 3.3 Reuse — keep the shell, change the meaning

| Route | Page | Reuse as |
|---|---|---|
| `/admin/announcements` | AnnouncementList | A **personal notice board**: the model is `title`, `message` (raw HTML), `type` (info/warning/error/success), `is_active`, plus `click_count`/`close_count`. That is a ready-made "notes / reading-order / do-not-forget" banner. If you want it, keep the page and just rename the labels. |
| `/admin/activity` | ActivityDashboard | **Personal stats**: it already aggregates `UserActivity` (`activity_type` + `target_id` + `visit_count`). With one user it becomes "what I read / crawled / translated". `services/activity.py` is also called by the artifact download path, so the backend has to stay anyway. |
| `requests` | Requests | **Add novels**: it is the search-sources + fetch-novels flow. `Discover` (`/`) hits the same two endpoints, so one of the two is redundant — decide which stays as the landing page. |
| `/settings` + `/admin/settings` | SettingsPage | Two routes render the same chunk. Keep **one** route; `admin/settings` is the natural one since every endpoint behind it is `admin`-gated. |
| `/profile` | UserProfile | Keep, but strip `auth/me/send-invite` and `settings/notifications` if you drop mail. |

### 3.4 What deleting a page actually costs

The SPA is a compiled Vite build (`lncrawl/server/web/`), mirrored as the decompiled `ui/`
tree. Removing a page is a three-part edit, not a file delete:

1. remove its lazy `import("./X.js")` and its `path:` entry in `assets/index-*.js`;
2. delete the page chunk (and any `*-Card.js` used only by it);
3. remove the backend router + service + DAO, and the `include_router(...)` block in
   `lncrawl/server/api/__init__.py`.

Do it in `lncrawl/server/web/` (what the server serves) and mirror it in `ui/` if you keep the
editable copy. Reload the page afterwards; a missing chunk shows as a blank route, not an error.

### 3.5 Backend files that go with the deleted pages

**Announcements** — `server/api/announcements.py`, `services/announcements.py`,
`dao/announcement.py`, `server/models/announcement.py`, the router include, and the banner
calls in the entry chunk. Keep the two old migrations; the table simply stops being used.

**Users admin** — `server/api/users.py` + its router include + the two pages. Do **not** delete
`dao/user.py`, `services/users.py` or `server/models/user.py`: login depends on all three.

**Activity page** — the `GET /admin/activity` handler in `server/api/admin.py` and the page.
Keep `dao/activity.py` / `services/activity.py` (artifact downloads record through them).

**Tag page** — the page and route only; `novel/tags` stays.

**Signup / password reset** — the pages, the lazy imports, and (optionally) the endpoint
bodies in `server/api/auth.py` plus `services/mail.py` + the 6 templates in `assets/emails/`.
Removing mail also frees `imap-tools` from `pyproject.toml`.

---

## 4. Safe to delete — done 2026-12-01

Actually deleted: both upload zips, `tools/probe.log`, `tools/probe2.log`,
`tools/probe_results.json`, and `tools/attic/` (24 KB, 3 files).
Everything under `Codes/` was **kept by owner decision** — the scripts look like duplicates but
there are small differences between them, so none of §4's or §8's `Codes/` rows apply anymore.

| Path | Size | Why |
|---|---|---|
| `heavenlib-main.zip`, `Codes.zip` | 6.3 + 3.3 MB | archives of trees already unpacked |
| `LNC/tools/probe.log`, `probe2.log` | 16 KB | console output of a past probe run |
| `LNC/tools/probe_results.json` | 56 KB | generated probe output; also still lists syosetu |
| `LNC/tools/attic/` (3 files) | 24 KB | `novel_glossary.py` imports `....enums`, i.e. it only ever ran from inside `lncrawl/services/scheduler/handlers/`; `glossary_builder.py` / `gemini_pool.py` are the orphaned halves of the same dropped feature (there is no `services/glossary_builder.py`) |
| `Codes/Dui Bu Qi … .json (1)/` | — | crawl output, not code |
| `Codes/Dui Bu Qi … .txt (1)/` | — | same book as plain text — second copy |

## 5. Superseded but still functional — confirm first

| Path | Size | Why |
|---|---|---|
| `LNC/tools/nb_app/` | 376 KB, 20 files | older Colab app; its `notebook.ipynb` imports `config`, `llm_pool`, `glossary_apply` from the folder, so it works — but `Codes/translation-library.zip` → `lnclib/` is the maintained successor with the same pieces |
| ~~`LNC/ui/`~~ | 5.2 MB, ~100 files | **Deleted 2026-12-01.** Its newer release now *is* `lncrawl/server/web/`; `LNCRAWL_WEB_DIR` is gone. See §11. |
| `LNC/lightnovel-crawler/scripts/{build_glossary,gemini_client,translate_chapters,export_for_translator}.py` | ~200 KB | standalone export → glossary → translate pipeline duplicating `services/translators.py` + the glossary job |
| `LNC/lightnovel-crawler/scripts/research/novel-urls.json` | most of `scripts/` | one-off host research data (lists syosetu too) |
| `LNC/tools/{probe_sources,live_check,check_hosts,inspect_html,try_source,seed_toc_fixtures}` | ~30 KB | one-off source-hunting / debugging helpers |

**Decisions taken 2026-12-01:** `tools/nb_app/` is retired in favour of `lnclib` (kept on disk
until `Codes/colab.ipynb` has run once); `ui/` was merged into `lncrawl/server/web/` and deleted
(P3.5), so the packaged build is the only copy.

## 6. Packaging, CI and publishing only

`LNC/lightnovel-crawler/.github/` (45 KB, 5 workflows + templates), `Dockerfile`,
`compose.yml`, `scripts/server-compose.yml`, `installer/installer.iss`, `setup_pyi.py`,
`scripts/{entry_point,bitanon,rebrandly}.sh`, `res/screenshots/` (2.6 MB, README images),
`server/web/{PRIVACY_POLICY,TERMS_OF_SERVICE}.html`, `Makefile`, `CHANGELOG.md` (80 KB).

## 7. Multi-user features — needs code edits, not `rm`

Wired into `server/api/__init__.py` (`ensure_user` / `ensure_admin`) and `context.py`:

| Area | Files |
|---|---|
| Accounts, auth, tiers | `server/api/auth.py`, `server/security.py`, `dao/user.py`, `services/users.py`, `services/access.py` |
| Admin + announcements | `server/api/admin.py`, `services/admin/` (2), `server/api/announcements.py`, `services/announcements.py`, `dao/announcement.py` |
| Email + notifications | `services/mail.py`, `services/notifications/` (7), `assets/emails/*.j2` (6) |
| Secrets | `dao/secrets.py`, `services/secrets.py` |
| Activity / history | `dao/activity.py`, `services/activity.py`, `dao/read_history.py`, `services/history.py`, `server/api/history.py` |
| LSP (desktop IDE bridge) | `server/api/lsp.py`, `services/lsp.py`, the `lsp` extra in `pyproject.toml`, the `pylsp` branch in `lncrawl/__init__.py` |

**Do not delete `lncrawl/migrations/`** (21 files): `ctx.setup()` runs Alembic at startup.

## 8. `Codes/` — second zip

Keep: `README.md`, `colab.ipynb`, the six `ui_*.ipynb`, `translation-library.zip`.

32 duplicate script/notebook versions across 8 families (1.8 MB): `alpha_colab` (2),
`chapter_tts_colab` (2), `endlessfiction_colab` (3), `glosskit_colab*` (6),
`lightnovel_crawler_colab*` + `copy_of_*` (6), `novel_pipeline_colab*.ipynb` (4),
`novel_scraper_translator_colab_*` (2), `novel_translator*` + `novel_final_colab.py` (7).
Keep at most one per family — all carry the same timestamp, so pick by content.

`translation-library.zip` carries 491 files under `vendor/lightnovel-crawler/` (a second copy
of the crawler inside the archive), and `Codes/README.md` links to `docs/ui.md`, which is not
in the snapshot.

## 9. Keep — these only look redundant

- ~~`LNC/ui/` vs `lncrawl/server/web/`~~ — no longer two trees: P3.5 made `server/web` the only
  build (§11).
- `lncrawl/utils/github.py` vs `lncrawl/services/github.py`: a client and a service, both used.
- `assets/languages.py` still maps `"ja": "Japanese"` — an ISO-639 table, not a crawler.
- `sources/_rejected.json` and `scripts/research/novel-urls.json` mention syosetu: historical
  data, never loaded as crawlers.

---

## 10. Done — P2 removals (2026-12-01)

Nine pages, their routes, and the announcement backend were removed from both frontend trees
that existed at the time: `ui/assets/` (editable) and `lncrawl/server/web/assets/` (shipped).
They have been one tree since P3.5.

### Frontend

| Removed | Route it used to serve |
|---|---|
| `AnnouncementList-DKpPhqdE.js` | `/admin/announcements` |
| `UserList-BrLg-Omz.js` | `/admin/users` |
| `UserDetails-DFuxfmBL.js` | `/admin/user/:id` |
| `ActivityDashboard-B8tYzbj6.js` | `/admin/activity` |
| `TagList-DEecQdC3.js` | `/tags` |
| `Signup-B7C7eiQO.js` | `/signup` |
| `ForgotPassword-DHGK0Acf.js` | `/forgot-password` |
| `ResetPassword-CNi8ybQS.js` | `/reset-password` |
| `DiscoverPage-BCNsgzJA.js` | none — already orphaned; `/` redirects to `/requests` |

Also edited rather than deleted:

- **entry chunk** — lazy imports and route entries for the nine pages, the announcement banner
  render sites, `W0()` (the `/api/announcement/active` fetch) and `Zo()` (the interaction POST)
  reduced to no-ops, the Administration sidebar group reduced to Translator.
- **`Login`** — "Forgot password?" link and the "Create a new account" CTA removed.
- **`NovelList`** — the "Tags" button removed (the tag filter lives in that page already).
- **`Tutorial`** — Announcements, User Management and Activity Dashboard sections removed;
  the admin tab now covers Instance Settings, Translator and Source Management.
- **`server/web/sw.js` + `registerSW.js`** — the service worker is **gone**, not just pruned.
  Every chunk was edited in place under its original hashed filename, and Workbox records
  hashed assets as `revision: null` (immutable). A client that had installed the worker would
  therefore keep its cached copy of the old entry chunk — the one that still requests the
  deleted pages. `sw.js` is now a kill switch (clear caches → unregister → reload open tabs),
  `registerSW.js` unregisters any existing registration instead of creating one, and
  `workbox-8c29f6e4.js` is deleted. `ui/` never had a worker, so this also makes the two
  builds behave identically.

  Deleting the nine precache entries alone was not enough: the remaining manifest still
  versioned `index-CB_ymHI8.js`, `Login`, `NovelList` and `Tutorial`, whose bytes changed.

Routes now: `/login` (auth); `/`, `requests`, `novels`, `tags`→gone, `libraries`, `library/:id`,
`novel/:id/:language?`, `volume/:id/:language?`, `read/:id/:language?`, `history`, `job/:id`,
`sources`, `source/:domain`, `source/:domain/code`, `profile`, `tutorial`, `/admin/settings`,
`/admin/translator`.

### Backend

| Removed | Note |
|---|---|
| `server/api/announcements.py`, `services/announcements.py`, `dao/announcement.py`, `server/models/announcement.py` | plus the router include, `ctx.announcements`, and the DAO/model exports |
| `GET /api/admin/activity` | the activity *service* stays: artifact downloads record through it |
| `server/api/users.py` list/create/update/delete/activity-stats | **kept `GET /user/{id}`** — `LibraryDetails` calls it for the owner chip and would show an error toast otherwise |

`/api/auth/signup`, `/api/auth/send-password-reset-link` and `/api/auth/reset-password-with-token`
still exist server-side; they are simply unreachable from the UI now. `services/mail.py` and the
auth stack are untouched.

### Verification performed

- `node --check` on both entry chunks, both `Login`, both `NovelList`, and `Tutorial` — all parse.
- 17 lazy imports per entry, all resolving to files that exist.
- 0 `/api/announcement` references left in either entry.
- No references to any removed page var (`yh`, `bh`, `jh`, `Nh`, `_h`, `Ch`, `Bh`, `Uh`, `Hh`).
- All 245 `lncrawl` modules still compile; no dangling `announcement` import anywhere.

### Review pass (same day)

The first pass left stubs behind. This pass removed them and fixed four things it found:

1. **Tutorial linked to a dead route.** Four prose links pointed at `/settings`, which P2.4
   deleted. They now point at `/admin/settings` (the page also gained two links from the
   pre-existing admin-tab text, so it carries six).
2. **The announcement banner was still half there.** `W0` and `Zo` had been reduced to no-ops
   instead of removed, and `us`/`Qo` were still defined with no callers. The whole cluster is
   gone now — 3,069 bytes per entry (`Qo` card, `H0`, `k0`, `ls`, `Xo`, `Ut`, `cs`, `q0`, `V0`,
   `W0`, `Zo`, `us`), plus the five redux touchpoints for `previewAnnouncement`.
3. **`ui/assets` was missing an asset it needs.** `no-image-B_kHeTBO.js` loads
   `no-image-tc2EHBXU.svg`, which only existed in `server/web/assets`. Copied across.
4. **`UserService.list()` and `remove()`** (62 lines) lost their only callers when the users
   router was trimmed. Removed, along with the now-unused `Paginated` import. `create` stays —
   `signup()` calls it — and `count` stays for setup/bootstrap.

### Runtime check (2026-12-01)

The JS had only been syntax-checked until now. A fresh venv (`python -m venv .venv`, then
`uv pip install -e .` — plain `pip` backtracked for minutes on `imap-tools`, uv resolved it in
under a minute) and a throwaway data dir (`LNCRAWL_DATA_PATH=/tmp/lncrawl-data`) booted
`python -m lncrawl server` against both builds that then existed: the default
`lncrawl/server/web`, then `LNCRAWL_WEB_DIR=LNC/ui` (that variable was dropped when the builds
were merged, P3.5).

Boot is clean: config created, Alembic stamped, admin seeded, scheduler started, `/health` 200.
Login `admin`/`admin` posts 200, `/api/auth/me` answers, and every sidebar target renders in the
browser with real content — `/requests`, `/novels`, `/libraries`, `/sources`, `/profile`,
`/history`, `/admin/settings`, `/tutorial`, `/admin/translator` (its dashboard iframe loads under
`/api/translator/#token=…`). No failed requests and no 4xx for any chunk, so the deleted pages'
chunks are never requested and the `__vite__mapDeps` strings stay inert. The only console error in
either build is the preview proxy's own 403 on `/manifest.webmanifest` — the app serves it 200.
`navigator.serviceWorker.getRegistrations()` is empty after load, so the kill switch works.
The Sources page reports 38 sources for 34 crawlers, which is the index (several crawlers own more
than one host), not a leftover `ja` crawler.

## 11. The two builds were not the same build

**Resolved 2026-12-01 (P3.5).** The newer `ui/` tree is now `lncrawl/server/web/`, `ui/` is
deleted and `app.py` serves only the packaged build. What follows is kept as the record of why:
the two trees looked like two formats of one release, but they were not.

| | `ui/assets` | `server/web/assets` |
|---|---|---|
| Entry chunk | 317,792 B, reader-settings **v5** | 317,459 B, reader-settings **v4** |
| Extras | — | reader prefs: `paragraphIndent`, `termColors`, settings migration 5 |
| Formatting | decompiled, readable | `index`/`Tutorial` readable, `Login`/`NovelList` minified |
| Files | 107 | 110 (three orphaned `Feedback*` chunks) |
| `index.html` | no service-worker tag | registers `/registerSW.js` |

So `ui/` was a **newer release** than the tree the server served by default, and every UI edit
had to be made twice or the served build silently lagged. P3.5 copied `ui/{index.html,assets}`
over `server/web/` (assets tree is now byte-identical), kept the policy pages, `support.svg`,
`sw.js` and `registerSW.js`, kept the migration-only `<script src="/registerSW.js">` tag in
`index.html`, and deleted `ui/`.

### Known leftovers (harmless)

- `__vite__mapDeps` at the top of each entry still lists the deleted chunk filenames. It is a
  preload lookup table indexed by number; renumbering it would shift every index, so the dead
  strings stay. Nothing preloads them because no route references those indices.
- The three `Feedback*` chunks that only the old `server/web` carried are gone with the merge;
  `server/web/assets/` is now exactly `ui/assets/`.
- The banner helpers and the `previewAnnouncement` slice are **gone** as of the review pass;
  they are no longer leftovers.
- `UserDetailsCard-DsPYY8Ti.js` stays: it is a display card used by library/referrer chips,
  not the removed admin page.
- `sw.js` and `registerSW.js` are temporary migration files. Once no client can still hold the
  old worker, delete both and drop the `<script … src="/registerSW.js">` tag from
  `server/web/index.html`.
