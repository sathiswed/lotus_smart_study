"""Add teacher profiles, roster relationships, and admin audit storage.

Revision ID: 0008_multi_teacher_foundation
Revises: 0007_student_school_fields
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision = "0008_multi_teacher_foundation"
down_revision = "0007_student_school_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # SQLAlchemy's existing role enum stores member names. Leave the enum
    # addition in the migration transaction and use only old labels below.
    op.execute("ALTER TYPE role ADD VALUE IF NOT EXISTS 'SUPER_ADMIN'")

    op.create_table(
        "teacher_profiles",
        sa.Column("user_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("mobile", sa.String(32)),
        sa.Column("teacher_type", sa.String(80)),
        sa.Column("school_name", sa.String(255)),
        sa.Column("location", sa.String(255)),
        sa.Column("classes_handled", postgresql.ARRAY(sa.Integer())),
        sa.Column("subjects_handled", postgresql.ARRAY(sa.String(160))),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "teacher_students",
        sa.Column("teacher_id", sa.UUID(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("student_id", sa.UUID(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("status", sa.String(16), nullable=False, server_default=sa.text("'pending'")),
        sa.Column("linked_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("provenance", sa.String(64), nullable=False),
        sa.CheckConstraint("teacher_id <> student_id", name="ck_teacher_students_distinct_users"),
        sa.CheckConstraint("status IN ('pending', 'active', 'inactive')", name="ck_teacher_students_status"),
    )
    op.create_index("ix_teacher_students_teacher_status", "teacher_students", ["teacher_id", "status"])
    op.create_index("ix_teacher_students_student_teacher", "teacher_students", ["student_id", "teacher_id"])

    op.create_table(
        "admin_audit_events",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("actor_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("action", sa.String(80), nullable=False),
        sa.Column("target_id", sa.UUID(), sa.ForeignKey("users.id")),
        sa.Column("reason", sa.Text()),
        sa.Column("metadata", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("jsonb_typeof(metadata) = 'object'", name="ck_admin_audit_events_metadata_object"),
    )
    op.create_index("ix_admin_audit_events_actor_created", "admin_audit_events", ["actor_id", "created_at"])
    op.create_index("ix_admin_audit_events_target_created", "admin_audit_events", ["target_id", "created_at"])
    op.create_index("ix_admin_audit_events_created_at", "admin_audit_events", ["created_at"])

    op.execute("""
        INSERT INTO teacher_profiles (user_id)
        SELECT id FROM users WHERE role = 'TEACHER'
        ON CONFLICT (user_id) DO NOTHING
    """)
    op.execute("""
        WITH evidence AS (
            SELECT t.teacher_id, a.student_id, 'assignment' AS source
            FROM test_assignments AS a
            JOIN tests AS t ON t.id = a.test_id
            UNION ALL
            SELECT t.teacher_id, a.student_id, 'attempt' AS source
            FROM attempts AS a
            JOIN tests AS t ON t.id = a.test_id
        ),
        pairs AS (
            SELECT e.teacher_id, e.student_id,
                   bool_or(e.source = 'assignment') AS has_assignment,
                   bool_or(e.source = 'attempt') AS has_attempt
            FROM evidence AS e
            JOIN users AS teacher ON teacher.id = e.teacher_id AND teacher.role = 'TEACHER'
            JOIN users AS student ON student.id = e.student_id AND student.role = 'STUDENT'
            GROUP BY e.teacher_id, e.student_id
        )
        INSERT INTO teacher_students (teacher_id, student_id, status, provenance)
        SELECT teacher_id, student_id,
               CASE WHEN count(*) OVER (PARTITION BY student_id) = 1
                    THEN 'active' ELSE 'pending' END,
               CASE WHEN has_assignment AND has_attempt THEN 'legacy_assignment_and_attempt'
                    WHEN has_assignment THEN 'legacy_assignment'
                    ELSE 'legacy_attempt' END
        FROM pairs
        ON CONFLICT (teacher_id, student_id) DO NOTHING
    """)


def downgrade() -> None:
    raise RuntimeError("Pilot migrations are forward-only; restore from backup instead")
