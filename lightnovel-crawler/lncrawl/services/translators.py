"""Novel translation through the built-in Gemini pool.

The public surface is unchanged (`translate_novel`, `translate_volume`,
`translate_chapter`), so jobs and the reader keep working. A chapter is one
request: no chunking, whole result accepted or retried as a unit, and the
content hash makes a re-run skip work that is already stored. The opt-in
`allow_oversize_split` handles a malformed scrape by paragraph boundaries.
Keys, quotas and failover live in `services/llm`; nothing here knows about a key.
"""

from __future__ import annotations

from hashlib import sha256
import logging
import re
from threading import Event
from typing import Dict, Optional

import sqlmodel as sq

from ..context import ctx
from ..dao import (
    Chapter,
    ChapterTranslation,
    Novel,
    NovelGlossary,
    NovelTranslation,
    Volume,
    VolumeTranslation,
)
from ..enums import LanguageCode
from ..exceptions import AbortedException
from .llm.estimate import DEFAULT_REQUEST_TOKENS
from .llm.gemini import AuthError, ModelError, RequestError
from .llm.retry import retry_call
from .llm.translate import (
    ChapterTooLarge,
    html_to_text,
    translate_chapter_html,
    translate_plain,
)

logger = logging.getLogger(__name__)

_PREV_TAIL_CHARS = 500
_CJK_RE = re.compile(r"[\u3000-\u9fff\uff00-\uffef]")

# A malformed scrape is retried; a blocked or rejected prompt is not.
_NON_RETRYABLE = (ChapterTooLarge, RequestError, ModelError, AuthError)


def should_translate(translation, content_hash: str) -> bool:
    """Resume predicate: skip only a stored translation of the same source."""
    return not (
        translation is not None
        and translation.content_hash == content_hash
        and translation.is_available
    )


def _code(lang) -> str:
    if isinstance(lang, LanguageCode):
        return lang.value
    value = getattr(lang, "value", None)
    return str(value if value is not None else lang)


def _source_code(novel: Novel) -> Optional[str]:
    lang = getattr(novel, "language", None)
    if not lang:
        return None
    try:
        return LanguageCode(lang).value
    except ValueError:
        return None


class TranslationService:
    # ------------------------------------------------------------------ #
    def close(self) -> None:
        pass

    def detect_language(self, text: str) -> Optional[str]:
        """Local CJK detection: enough to decide whether a crawl needs translation."""
        sample = (text or "")[:4000]
        if not sample:
            return None
        cjk = len(_CJK_RE.findall(sample))
        return "zh" if cjk / max(1, len(sample)) > 0.05 else None

    # ------------------------------------------------------------------ #
    def _glossary(self, novel_id: str, target) -> Dict[str, str]:
        with ctx.db.session() as sess:
            row = sess.exec(
                sq.select(NovelGlossary).where(
                    sq.col(NovelGlossary.novel_id) == novel_id,
                    sq.col(NovelGlossary.language) == _code(target),
                )
            ).first()
            return dict(row.terms) if row else {}

    def _previous_chapter_tail(self, chapter: Chapter, target) -> Optional[str]:
        if chapter.serial <= 1:
            return None
        with ctx.db.session() as sess:
            prev = sess.exec(
                sq.select(ChapterTranslation).where(
                    sq.col(ChapterTranslation.novel_id) == chapter.novel_id,
                    sq.col(ChapterTranslation.chapter_serial) == chapter.serial - 1,
                    sq.col(ChapterTranslation.language) == _code(target),
                )
            ).first()
        if not prev or not prev.is_available:
            return None
        try:
            text = html_to_text(ctx.files.load_text(prev.content_file))
        except Exception:
            return None
        return text[-_PREV_TAIL_CHARS:] if text else None

    def _text(self, value: str, signal, source: Optional[str], target: str) -> str:
        return translate_plain(
            ctx.llm,
            value,
            censor=ctx.config.pipeline.censor,
            signal=signal,
            source=source,
            target=target,
        )

    # ------------------------------------------------------------------ #
    def translate_novel(
        self, novel: Novel, target: LanguageCode, signal: Optional[Event] = None
    ) -> None:
        if ctx.novels.get_novel_translation(novel, target):
            return
        if signal is not None and signal.is_set():
            raise AbortedException()

        source = _source_code(novel)
        target_code = _code(target)
        title = self._text(novel.title, signal, source, target_code) or novel.title
        authors = (
            self._text(novel.authors or "", signal, source, target_code)
            if novel.authors
            else ""
        )
        synopsis = ""
        if novel.synopsis:
            plain = html_to_text(novel.synopsis)
            if plain:
                translated = self._text(plain, signal, source, target_code)
                synopsis = "\n".join(
                    f"<p>{line}</p>" for line in translated.splitlines() if line.strip()
                )

        with ctx.db.session() as sess:
            sess.add(
                NovelTranslation(
                    novel_id=novel.id,
                    language=_code(target),
                    title=title,
                    authors=authors or None,
                    synopsis=synopsis or None,
                    extra={"engine": ctx.config.translator.model},
                )
            )
            sess.commit()

    def translate_volume(
        self, volume: Volume, target: LanguageCode, signal: Optional[Event] = None
    ) -> None:
        if ctx.volumes.get_volume_translation(volume, target):
            return
        if signal is not None and signal.is_set():
            raise AbortedException()
        novel = ctx.novels.get(volume.novel_id)
        source = _source_code(novel) if novel else None
        title = self._text(volume.title, signal, source, _code(target)) or volume.title
        with ctx.db.session() as sess:
            sess.add(
                VolumeTranslation(
                    novel_id=volume.novel_id,
                    volume_serial=volume.serial,
                    language=_code(target),
                    volume_title=title,
                    extra={"engine": ctx.config.translator.model},
                )
            )
            sess.commit()

    def translate_chapter(
        self,
        chapter: Chapter,
        target: LanguageCode,
        signal: Optional[Event] = None,
        *,
        allow_oversize_split: bool = False,
        model: Optional[str] = None,
    ) -> Dict:
        """Translate one chapter atomically. Returns `{parts, skipped}`."""
        content = ctx.files.load_text(chapter.content_file)
        content_hash = sha256(content.encode()).hexdigest()
        translation = ctx.chapters.get_chapter_translation(chapter, target)
        if not should_translate(translation, content_hash):
            return {"parts": 0, "skipped": True}
        if signal is not None and signal.is_set():
            raise AbortedException()

        cfg = ctx.config.translator
        engine = (model or "").strip() or cfg.model
        novel = ctx.novels.get(chapter.novel_id)
        source = _source_code(novel) if novel else None
        target_code = _code(target)
        meta = {"novel_id": chapter.novel_id, "chapter_serial": chapter.serial}

        def request() -> Dict:
            return translate_chapter_html(
                ctx.llm,
                content,
                chapter.title,
                censor=ctx.config.pipeline.censor,
                min_len_ratio=cfg.min_len_ratio,
                glossary=self._glossary(chapter.novel_id, target),
                signal=signal,
                meta=meta,
                allow_oversize_split=bool(allow_oversize_split),
                budget=int(cfg.request_token_budget or DEFAULT_REQUEST_TOKENS),
                max_output=cfg.max_output_tokens,
                serial=chapter.serial,
                model=model,
                source=source,
                target=target_code,
            )

        result = retry_call(
            request,
            signal=signal,
            label=f"chapter {chapter.serial}",
            non_retryable=_NON_RETRYABLE,
        )
        title = result.get("title_en") or chapter.title
        translated = result["html"] or ""
        parts = int(result.get("parts") or 0)

        with ctx.db.session() as sess:
            if not translation:
                translation = ChapterTranslation(
                    novel_id=chapter.novel_id,
                    chapter_serial=chapter.serial,
                    language=_code(target),
                    chapter_title=title,
                    content_hash=content_hash,
                    extra={"engine": engine, "parts": parts},
                )
                sess.add(translation)
            else:
                extra = dict(translation.extra)
                extra["engine"] = engine
                extra["parts"] = parts
                sess.exec(
                    sq.update(ChapterTranslation)
                    .where(sq.col(ChapterTranslation.id) == translation.id)
                    .values(chapter_title=title, content_hash=content_hash, extra=extra)
                )
            sess.commit()
            sess.refresh(translation)

        ctx.files.save_text(translation.content_file, translated)
        return {"parts": parts, "skipped": False}
