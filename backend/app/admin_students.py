"""Read-only global student academic history for Super Admin."""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Query, Response
from sqlalchemy import select

from .admin_dashboard import resolve_range
from .admin_teachers import paginated
from .dependencies import DB, SuperAdmin
from .enums import Role, ResultStatus
from .errors import APIError
from .models import User, Test, TestAssignment, Attempt, Result

router = APIRouter(prefix="/students", tags=["admin"])


@router.get("/{student_id}/history/{kind}")
async def student_history(
    student_id: UUID, kind: Literal["tests", "submissions", "results"],
    db: DB, _: SuperAdmin, response: Response,
    limit: int = Query(default=25, ge=1, le=100), offset: int = Query(default=0, ge=0),
):
    if not await db.scalar(select(User.id).where(User.id == student_id, User.role == Role.STUDENT)):
        raise APIError(404, "student_not_found", "Student not found")
    if kind == "tests":
        query = select(TestAssignment.id, Test.id.label("test_id"), Test.title,
                       Test.teacher_id, User.name.label("teacher_name"), Test.total_marks,
                       Test.status, TestAssignment.assigned_at).select_from(TestAssignment).join(
                           Test, Test.id == TestAssignment.test_id).join(User, User.id == Test.teacher_id).where(
                               TestAssignment.student_id == student_id).order_by(TestAssignment.assigned_at.desc(), TestAssignment.id)
    else:
        query = select(Attempt.id, Test.id.label("test_id"), Test.title, Test.teacher_id,
                       User.name.label("teacher_name"), Attempt.status, Attempt.submitted_at,
                       Result.status.label("result_status"), Result.awarded_total, Result.max_total,
                       Result.published_at, Result.overall_comment).select_from(Attempt).join(
                           Test, Test.id == Attempt.test_id).join(User, User.id == Test.teacher_id).outerjoin(
                               Result, Result.attempt_id == Attempt.id).where(Attempt.student_id == student_id,
                               Attempt.submitted_at.is_not(None)).order_by(Attempt.submitted_at.desc(), Attempt.id)
        if kind == "results":
            query = query.where(Result.status == ResultStatus.PUBLISHED)
    response.headers["Cache-Control"] = "no-store"
    return await paginated(db, query, limit, offset, resolve_range("all_time", None, None))
