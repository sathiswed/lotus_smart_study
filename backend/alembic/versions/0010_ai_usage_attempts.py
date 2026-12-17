"""Record provider attempts without fabricating historical usage.

Revision ID: 0010_ai_usage_attempts
Revises: 0009_single_teacher_ownership
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0010_ai_usage_attempts"
down_revision = "0009_single_teacher_ownership"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "ai_usage_attempts",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("operation_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("attempt_number", sa.Integer(), nullable=False),
        sa.Column("teacher_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("batch_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("generation_batches.id"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("provider", sa.String(80), nullable=False),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("duration_ms", sa.Integer()),
        sa.Column("input_tokens", sa.Integer()),
        sa.Column("output_tokens", sa.Integer()),
        sa.Column("total_tokens", sa.Integer()),
        sa.Column("cached_input_tokens", sa.Integer()),
        sa.Column("estimated_cost_usd", sa.Numeric(18, 8)),
        sa.Column("pricing", postgresql.JSONB()),
        sa.Column("failure_type", sa.String(80)),
        sa.UniqueConstraint("operation_id", "attempt_number", name="uq_ai_usage_operation_attempt"),
        sa.CheckConstraint("status IN ('pending', 'succeeded', 'failed')", name="ck_ai_usage_status"),
        sa.CheckConstraint("kind IN ('batch', 'regeneration')", name="ck_ai_usage_kind"),
        sa.CheckConstraint("attempt_number > 0", name="ck_ai_usage_attempt_positive"),
        sa.CheckConstraint("input_tokens >= 0 AND output_tokens >= 0 AND total_tokens >= 0 AND cached_input_tokens >= 0 AND duration_ms >= 0 AND estimated_cost_usd >= 0", name="ck_ai_usage_nonnegative"),
    )
    op.create_index("ix_ai_usage_started", "ai_usage_attempts", ["started_at"])
    op.create_index("ix_ai_usage_teacher_started", "ai_usage_attempts", ["teacher_id", "started_at"])


def downgrade():
    op.drop_table("ai_usage_attempts")
