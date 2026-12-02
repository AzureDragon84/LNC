from ....context import ctx
from ....enums import JobType
from ._base import BaseHandler, HandlerException


class SummaryHandler(BaseHandler):
    @staticmethod
    def can_activate(job) -> bool:
        return job.type == JobType.SUMMARY

    def run(self) -> None:
        chapter_ids = self.job.extra.get("chapter_ids") or []
        profile = self.job.extra.get("profile")
        if not chapter_ids:
            raise HandlerException("No chapters to summarize")
        if not profile:
            raise HandlerException("No summary profile")

        if not self.job.is_running:
            self._set_running()

        # Refuse the whole group before spending a request per chapter.
        try:
            ctx.coverage.require(chapter_ids, self.job.extra.get("language"))
        except RuntimeError as error:
            raise HandlerException(str(error))

        result = ctx.summarizer.summarize_group(
            chapter_ids,
            profile,
            self.job.extra.get("language"),
            job_id=self.job.id,
            redo=bool(self.job.extra.get("redo")),
            signal=self.signal,
            model=self.job.extra.get("model") or None,
        )
        self._set_extra(
            summary_count=result["stored"],
            summary_missing=result["missing"],
            summary_failed=result.get("failed") or [],
            profile=profile,
        )
        # A failed chapter is listed in `summary_failed` and does not abort the
        # job; only a group that produced nothing at all is a failure.
        if not result["stored"] and result["missing"]:
            raise HandlerException(f"{result['missing']} chapter(s) could not be summarized")
        if not result["stored"] and not result["skipped"]:
            raise HandlerException("No summaries were produced")
