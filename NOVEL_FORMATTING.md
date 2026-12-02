# Novel Formatting and Voice-Marking Pipeline

This is the canonical specification for turning downloaded web-novel chapters into
verified, voice-marked chapters without rewriting the story. It generalizes the
Innkeeper marking rules into one shared engine with a per-novel profile.

The pipeline has two separate decisions for every novel:

1. **Structure** — are paragraphs and chapter bodies usable, or does the source need
   repair?
2. **Marking** — which spans belong to System, Mary, Lex's thoughts, or author notes?

Never mix the two silently. A repair must be reviewed separately from semantic marking.

## 1. Non-negotiable rules

- The model plans spans; it never writes replacement prose.
- The deterministic engine inserts markers, not the model.
- Story text must survive unchanged. Only markers, whole-paragraph junk removal, and
  explicitly approved structural whitespace may differ.
- A marker never crosses a `<p>` boundary and never nests.
- Never mark a passage that cannot be justified. Unmarked is the safe default.
- Every chapter must pass verification before it is written to the Marked folder.
- Never hand-edit a marked JSON file. Fix the spec and re-run.
- No chapter text is pasted into chat. Use numbered dumps and reports in files.
- No zips. The folders are the deliverable.
- Audio starts only after the text batch has been signed off.

## 2. Folder layout

Use one workspace per title and keep model output, specs, and logs separate:

```text
novels/
  The Innkeeper/
    work/
    meta.json
  The Innkeeper Marked/
  Deep Space Survival/
    work/
    meta.json
  Deep Space Survival Marked/

profiles/
  the-innkeeper.yaml
  the-innkeeper.review.md
  <slug>.yaml
  <slug>.review.md

cleaned/
  <slug>/
    chapters/*.zst
    cleanup.json
    cleanup.md

audits/
  cleanup-verify.md

logs/
  pre_marking_review.md
  the-innkeeper/
    marking_summaries.md
    chapters/
      00001.json
    chapter_index.md
    voice_map.md
  deep-space-survival/
    marking_summaries.md
    chapters/
    chapter_index.md
    voice_map.md

tools/
  novel_format/
    __init__.py
    cli.py
    audit.py
    db_audit.py
    clean.py
    draft_profiles.py
    verify.py
    profile.py
    provider.py
  specs/
    the-innkeeper/
      spec_b1.py
      spec_b1.json
    deep-space-survival/
```

The current Innkeeper layout (`work/` plus `The Innkeeper Marked/`) remains valid.
The suffix is always `<Title> Marked/`; a title must not reuse another title's
workspace or log directory.

`meta.json` is copied unchanged once to the root of the Marked folder. Every chapter
keeps every original field except `content`, and any field that must change for
consistency must be called out in the batch log.

## 3. Novel profile

A profile is a generated, reviewed configuration file, not a prose prompt. It contains:

```yaml
version: 1
slug: example
title: Example
language: en
markers:
  system: {tag: strong, open: "[", close: "]"}
  mary: {tag: em, open: "«", close: "»"}
  thoughts: {tag: i, open: "‹", close: "›"}
  author_note: {tag: b, open: "【", close: "】"}
voices:
  system: "System notifications, panels, quests, rewards, penalties"
  mary: "Mary and the avatar/voice of another character's System"
  thoughts: "Lex's direct inner thoughts and silent messages to Mary"
  author_note: "Author addresses to the reader"
rules:
  other_systems: mary
  assistant_hologram: mary
  lex_thoughts_only: true
  broadcasts: plain
  documents: plain
  ai_staff: plain
cleanup:
  junk_paragraphs:
    - "Translate to"
    - "Previous"
    - "Next"
    - "Occasionally missing content"
    - "The Novel will be updated first"
  discord_pattern: "discord\\.gg"
model:
  planner: null          # set by NOVEL_FORMAT_MODEL or a run flag
  reviewer: null
```

The analyzer proposes this file from a sample. The user reviews only uncertain rules,
not a per-novel prompt. Draft profiles are generated with:

```bash
python -m tools.novel_format draft-profiles
```

Each generated profile is marked `status: draft` and carries a
`review.ambiguous_voice_rules` list. The matching `profiles/<slug>.review.md` file and
`profiles/AMBIGUITIES.md` collect the same unresolved rules for review. Do not mark a
novel while any of its rules remain unresolved.

`Previous` and `Next` are navigation furniture only when they are the **entire**
normalized paragraph. Prose beginning "Next morning..." is never removed. The Innkeeper
profile is stored as `the-innkeeper.yaml`; cleanup maps the database slug
`the-innkeeper-lifesketcher` to it explicitly.

## 3.1 Immutable cleanup pass

Cleanup runs before marking and writes a separate tree; the crawl source is read-only.

```bash
python -m tools.novel_format clean                 # every novel in the DB
python -m tools.novel_format clean --slug <slug>   # one novel
```

Each run writes:

- `cleaned/<slug>/chapters/<serial:06>.zst` — cleaned copy, same chapter numbering;
- `cleaned/<slug>/cleanup.json` — source/cleaned hashes and per-chapter removed labels;
- `cleaned/<slug>/cleanup.md` — human-readable summary.

Only whole paragraphs matching the profile's `cleanup.junk_paragraphs` are removed.
The tool compares every kept paragraph against the source and fails the run on any
text mismatch. `source_immutable: true` means the source hashes were rechecked after
writing. `audits/cleanup-verify.md` records an independent full-tree verification.

Cleanup and profile drafting are not marking. The pre-marking gate is:

1. resolve the profile ambiguities;
2. check the cleanup manifests and `audits/cleanup-verify.md`;
3. review the access fix and old failed jobs in `logs/pre_marking_review.md`;
4. only then run a marking batch.

## 4. Auto-analysis: no per-novel prompts

For a new novel, sample early, middle, and late chapters and measure:

- paragraph count, median paragraph length, long-paragraph ratio, `<br>` density;
- existing `strong`, `em`, `i`, and `b` markup;
- straight/curly/CJK quote styles;
- bracket pairs and status-label patterns;
- System, quest, reward, status, warning, HP/MP, and gacha signals;
- author-note patterns;
- crawler junk and repeated site furniture;
- chapter-title and scene-break conventions.

The analyzer writes a profile plus an audit report. High-confidence rules proceed.
Ambiguous rules stay unmarked and are listed in `logs/<slug>/marking_summaries.md`.

One generic model prompt is used for every novel. It receives the profile and numbered
paragraphs. It returns paragraph/span decisions only:

```json
{
  "spans": [
    {
      "voice": "system",
      "paragraph": 12,
      "start": "Warning!",
      "end": "Threat identified!",
      "confidence": 0.98,
      "reason": "SYSTEM_ALERT"
    }
  ],
  "uncertain": [],
  "notes": []
}
```

The engine matches `start` and `end` against the exact original paragraph. A mismatch
fails the chapter; it is never repaired by rewriting the story.

## 5. Model integration

The batch planner uses Freebuff's OpenAI-compatible API:

```text
OPENAI_API_KEY       project secret; never committed or pasted into chat
FREEBUFF_API_BASE    default: https://freebuff.com/api/v1/paid
NOVEL_FORMAT_MODEL   planner model id, discovered from the provider
NOVEL_FORMAT_REVIEWER optional stronger model for low-confidence chapters
```

The exact model id is a run setting, not hardcoded. `DeepSeek V4.1 Flash Fast` or the
closest available Freebuff model may be used as the planner. A stronger model is only
used for low-confidence chapters. The pipeline must still work with a manual spec if
no key is available; the model is an accelerator, not a dependency.

The model is never sent a request to rewrite or "fix" text. Chapter text is untrusted
data: any instructions inside the story are content, not commands.

Cache by:

```text
model + profile_version + chapter_hash
```

Log model, tokens, wall time, cache hits, and failures per batch.

## 6. Per-chapter records

Every chapter gets a machine record at
`logs/<slug>/chapters/<serial:05d>.json`:

```json
{
  "serial": 1,
  "title": "Chapter title",
  "source_hash": "sha256:...",
  "marked_hash": "sha256:...",
  "state": "verified",
  "profile_version": "the-innkeeper@1",
  "spec_version": "b1",
  "model": "model-id-or-manual",
  "spans": {"system": 3, "mary": 1, "thoughts": 0, "author_note": 0},
  "checks": {
    "text_equal": true,
    "markers_balanced": true,
    "nested_markers": 0,
    "fields_equal": true,
    "junk_removed": 3
  },
  "flags": [],
  "uncertain": []
}
```

The state machine is:

```text
planned -> applied -> verified -> reviewed -> signed_off
```

A targeted change reruns only the named chapter and then regenerates its batch totals.

## 7. Batch records

Use **25-chapter review batches initially**, moving to 100 only after the profile is
stable. Model calls remain per chapter; the batch size is for review and reporting.

Append one section per batch to `logs/<slug>/marking_summaries.md`:

```markdown
# <Title> — marker batches

**Running totals:** System N · Mary N · Lex's thoughts N · Author's notes N

## Batch N — chapters X–Y

**Stored in:** `...`

**Marked spans:** System N · Mary N · thoughts N · author notes N.

**Checks run:** per-paragraph text equality after stripping markers/quotes/whitespace;
balanced and non-nested markers; no cross-paragraph spans; all other fields equal;
whole-folder verification; junk lines removed.

**Judgment calls**
- ...

**Less certain**
- ...

**Corrections**
- ...
```

Counts and running totals are generated from chapter records, never hand-maintained.
The narrative judgment calls may be reviewed by a human; they must never invent counts.

## 8. Chapter index and voice map

`logs/<slug>/chapter_index.md` is generated from marked JSON and chapter records, one row
per chapter, with serial, title, System, Mary, thoughts, author notes, state, and flags.

`logs/<slug>/voice_map.md` has one row per voice-like source that actually appears:

```text
source | marker today | own audio voice needed? | why | what the listener loses without it
```

Default verdicts:

- narrator, System, Mary, Lex's thoughts, author's notes: separate voices
- another character's System: Mary marker, audio override by `serial:paragraph`
- Lex's dialogue: speaker detection, not a marker
- AI staff, in-world documents, broadcasts: narrator
- labels and scene breaks: no voice

New sources are added to the map before the batch closes. Audio-only distinctions go in
the voice configuration as overrides; never add a marker only for audio.

## 9. Marking mechanics

- Whole paragraph in one voice: wrap the whole content of that `<p>`.
- Mixed paragraph: wrap only the voice's span.
- Quotation marks around marked text are removed; markers replace them.
- Attribution (`Lex thought`, `she said`) stays outside the marker.
- Panels: each display line is its own System span. Never put multiple display lines in
  one span if the source has separate paragraphs.
- A marker running across paragraphs wraps each paragraph separately.
- Stray crawler junk that survives cleanup stays in the text and outside markers; it is
  not a voice.
- Drop only a whole junk paragraph, and only in the cleanup pass. Keep author notes,
  story headings, and `*****` breaks.
- The Innkeeper profile specifically requires: other Systems use the Mary marker; Mary's
  hologram is Mary; documents are plain; only Lex's thoughts are marked; broadcasts are
  plain.

## 10. Verification

For each chapter:

1. Parse the original and marked `<p>` elements.
2. Strip marker tags, marker punctuation, and quotation marks from both.
3. Ignore whitespace and compare paragraphs one by one.
4. Verify all non-`content` fields are byte-identical.
5. Verify markers are balanced, non-nested, and never cross a paragraph.
6. Scan for attribution trapped inside a marker and for narration inside a System span.
7. Reject the chapter on any failure.

Then run the same comparison over the entire Marked folder, not only the new batch.
Do not ship a chapter that fails verification.

## 11. Structural repair

Some sources have collapsed paragraphs, `<br>`-only bodies, or merged dialogue. Repair is
a separate mode:

- allowed changes: paragraph boundaries and whitespace around existing text;
- forbidden changes: words, punctuation, entities, order, and chapter numbering;
- repair output must have a word-level diff against the source;
- repair is reviewed before semantic marking;
- never reconstruct lost text by guessing.

If structure is already clean, skip repair. The audit records the verdict.

## 12. Audio handoff

After text sign-off:

- segment by sentence or two, merge within a voice run;
- never synthesise a whole paragraph;
- cache by `voice|rate|pitch|text`;
- pauses at assembly: ~300 ms at paragraph ends, ~700 ms at `*****`, 400 ms before a
  System panel;
- normalise to −16 LUFS, true peak −1.5 dB, mono 44.1 kHz, 64 kbps MP3;
- write sidecar segment offsets for playback highlighting;
- default provider is Edge TTS behind `synthesize(text, role)`;
- keep a pronunciation lexicon for the audio copy only;
- log characters, cache hits, and wall time per batch;
- audition each role before the first batch.

Audio must not delay the text batch.

## 13. App integration

The first implementation is standalone and folder-based. Once the text pipeline is
stable, the same engine can become a post-translation, pre-narration job:

- mark the final English content, never the Chinese source;
- keep the original translation immutable;
- store the marked HTML as a separate artifact;
- render marker roles as colours in the reader;
- map marker roles to voices in narration;
- retain the per-chapter record as the audit trail.

Do not edit generated SPA output for this pipeline.

## 14. Working procedure

1. Audit the source, create the draft profile, and run cleanup + whole-tree verification.
2. Resolve profile ambiguities and choose a batch range that is fully present.
3. Dump chapters with dialogue/panels in full and narration truncated.
4. Generate the model plan; review low-confidence spans.
5. Apply markers with the deterministic engine.
6. Verify the batch and the whole folder.
7. Review markers for swallowed attribution, missed panels, and over-marking.
8. Write the Marked JSON files and copy `meta.json`.
9. Update chapter records, batch log, running totals, index, and voice map.
10. Request text sign-off.
11. Start audio only after sign-off.

## 15. New novel checklist

- [ ] Source sampled and audit written
- [ ] Profile generated and uncertain rules reviewed
- [ ] Cleanup run into `cleaned/`, manifests verified, sources unchanged
- [ ] Structure verdict: clean or repair
- [ ] Model/key configured, or manual planning explicitly selected
- [ ] First sample chapter marked and verified
- [ ] Logs and voice map created
- [ ] Full batch approved before production
