"""Enforce one roster owner per student after legacy mapping review.

Revision ID: 0009_single_teacher_ownership
Revises: 0008_multi_teacher_foundation
"""

from alembic import op


revision = "0009_single_teacher_ownership"
down_revision = "0008_multi_teacher_foundation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("LOCK TABLE teacher_students IN ACCESS EXCLUSIVE MODE")
    op.execute("""
        DO $$
        DECLARE conflict_count bigint;
        BEGIN
            SELECT count(*) INTO conflict_count
            FROM (
                SELECT student_id FROM teacher_students
                GROUP BY student_id HAVING count(*) > 1
            ) AS conflicts;
            IF conflict_count > 0 THEN
                RAISE EXCEPTION
                    'LSS-03: % students have conflicting roster rows. Review docs/MANUAL_SETUP.md before retrying.',
                    conflict_count;
            END IF;
        END $$;
    """)
    op.create_unique_constraint(
        "uq_teacher_students_student_id", "teacher_students", ["student_id"]
    )
    # The unique index replaces the earlier reverse lookup index.
    op.drop_index("ix_teacher_students_student_teacher", table_name="teacher_students")


def downgrade() -> None:
    raise RuntimeError("Pilot migrations are forward-only; restore from backup instead")
