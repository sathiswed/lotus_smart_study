from collections.abc import Collection
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import TeacherStudent


def student_owned_by(student_id, teacher_id):
    return (
        select(TeacherStudent.student_id)
        .where(
            TeacherStudent.student_id == student_id,
            TeacherStudent.teacher_id == teacher_id,
            TeacherStudent.status == "active",
        )
        .correlate_except(TeacherStudent)
        .exists()
    )


async def lock_owned_students(
    db: AsyncSession, student_ids: Collection[UUID], teacher_id: UUID
) -> set[UUID]:
    if not student_ids:
        return set()
    return set(await db.scalars(
        select(TeacherStudent.student_id)
        .where(
            TeacherStudent.student_id.in_(student_ids),
            TeacherStudent.teacher_id == teacher_id,
            TeacherStudent.status == "active",
        )
        .order_by(TeacherStudent.student_id)
        .with_for_update(read=True)
    ))
