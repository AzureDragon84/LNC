"""Chapter summaries and narrations

Revision ID: f3b7c9d21a80
Revises: b7c9e1a24f10
Create Date: 2026-12-01 12:00:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "f3b7c9d21a80"
down_revision: Union[str, Sequence[str], None] = "b7c9e1a24f10"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "chapter_summaries",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
        sa.Column("updated_at", sa.BigInteger(), nullable=False),
        sa.Column("extra", sa.JSON(), nullable=False),
        sa.Column("novel_id", sa.String(), sa.ForeignKey("novels.id", ondelete="CASCADE"), nullable=False),
        sa.Column("chapter_serial", sa.Integer(), nullable=False),
        sa.Column("language", sa.String(), nullable=False),
        sa.Column("profile", sa.String(), nullable=False),
        sa.Column("chapter_title", sa.String(), nullable=False, server_default=""),
        sa.Column("word_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("summary_words", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("min_pct", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("max_pct", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("content_hash", sa.String(), nullable=False, server_default=""),
        sa.Column("model", sa.String(), nullable=False, server_default=""),
        sa.Column("job_id", sa.String(), sa.ForeignKey("jobs.id", ondelete="SET NULL"), nullable=True),
        sa.UniqueConstraint(
            "novel_id", "chapter_serial", "language", "profile", name="uq_chapter_summary"
        ),
    )
    op.create_index("ix_chapter_summaries_novel_id", "chapter_summaries", ["novel_id"])
    op.create_index("ix_chapter_summaries_profile", "chapter_summaries", ["profile"])
    op.create_index(
        "ix_chapter_summary_lookup",
        "chapter_summaries",
        ["novel_id", "chapter_serial", "language"],
    )

    op.create_table(
        "narrations",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
        sa.Column("updated_at", sa.BigInteger(), nullable=False),
        sa.Column("extra", sa.JSON(), nullable=False),
        sa.Column("novel_id", sa.String(), sa.ForeignKey("novels.id", ondelete="CASCADE"), nullable=False),
        sa.Column("chapter_id", sa.String(), sa.ForeignKey("chapters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("chapter_serial", sa.Integer(), nullable=False),
        sa.Column("language", sa.String(), nullable=False, server_default=""),
        sa.Column("source", sa.String(), nullable=False, server_default="full"),
        sa.Column("profile", sa.String(), nullable=False, server_default=""),
        sa.Column(
            "summary_id",
            sa.String(),
            sa.ForeignKey("chapter_summaries.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("voice", sa.String(), nullable=False),
        sa.Column("system_voice", sa.String(), nullable=False, server_default=""),
        sa.Column("rate", sa.String(), nullable=False, server_default="+0%"),
        sa.Column("pitch", sa.String(), nullable=False, server_default="+0Hz"),
        sa.Column("duration", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "audio_artifact_id",
            sa.String(),
            sa.ForeignKey("artifacts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "srt_artifact_id",
            sa.String(),
            sa.ForeignKey("artifacts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.UniqueConstraint(
            "chapter_id", "source", "profile", "language", "voice", name="uq_narration"
        ),
    )
    op.create_index("ix_narrations_novel_id", "narrations", ["novel_id"])
    op.create_index("ix_narrations_chapter_id", "narrations", ["chapter_id"])
    op.create_index(
        "ix_narration_lookup", "narrations", ["novel_id", "chapter_serial", "language"]
    )
    # Native enums were removed in c3d4e5f6a7b8 (drop_native_enums). Do not
    # recreate them here: jobs.type and artifacts.format stay plain scalars.


def downgrade() -> None:
    op.drop_index("ix_narration_lookup", table_name="narrations")
    op.drop_index("ix_narrations_chapter_id", table_name="narrations")
    op.drop_index("ix_narrations_novel_id", table_name="narrations")
    op.drop_table("narrations")
    op.drop_index("ix_chapter_summary_lookup", table_name="chapter_summaries")
    op.drop_index("ix_chapter_summaries_profile", table_name="chapter_summaries")
    op.drop_index("ix_chapter_summaries_novel_id", table_name="chapter_summaries")
    op.drop_table("chapter_summaries")
