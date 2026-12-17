"""Super Admin teacher reporting and audited account status control."""

from datetime import UTC, date, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_, select, update

from .admin_dashboard import DashboardPeriod, ReportingRange, resolve_range
from .dependencies import DB, SuperAdmin
from .enums import AttemptStatus, ResultStatus, Role, TestStatus, UserStatus
from .errors import APIError
from .models import (
    AdminAuditEvent, Attempt, Curriculum, GenerationBatch, Question, Result, Session, StudentProfile,
    Subject, TeacherProfile, TeacherStudent, Test, TestAssignment, User,
)

router = APIRouter(prefix="/teachers", tags=["admin"])
TeacherType = Literal["school_teacher", "tuition_teacher", "independent_tutor"]


class TeacherStatusIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: UserStatus
    expected_status: UserStatus
    reason: str | None = Field(default=None, max_length=500)


@router.put("/{teacher_id}/status")
async def change_teacher_status(
    teacher_id: UUID, payload: TeacherStatusIn, db: DB, admin: SuperAdmin, response: Response,
):
    reason = (payload.reason or "").strip()
    if payload.status == UserStatus.INACTIVE and not reason:
        raise APIError(422, "reason_required", "A reason is required to deactivate a teacher")
    teacher = await db.scalar(select(User).where(
        User.id == teacher_id, User.role == Role.TEACHER,
    ).with_for_update().execution_options(populate_existing=True))
    if teacher is None:
        raise APIError(404, "teacher_not_found", "Teacher not found")
    if teacher.status != payload.expected_status:
        raise APIError(409, "teacher_status_changed", "The teacher status changed. Reload before retrying.")
    response.headers["Cache-Control"] = "no-store"
    if teacher.status == payload.status:
        return {"teacher_id": teacher.id, "status": teacher.status}
    previous_status = teacher.status
    teacher.status = payload.status
    now = datetime.now(UTC)
    # Revoke on both transitions so reactivation always requires a fresh login.
    await db.execute(update(Session).where(
        Session.user_id == teacher.id, Session.revoked_at.is_(None),
    ).values(revoked_at=now))
    db.add(AdminAuditEvent(
        actor_id=admin.id, action="teacher_status_changed", target_id=teacher.id,
        reason=reason or None,
        event_metadata={"previous_status": previous_status.value, "status": payload.status.value},
    ))
    await db.commit()
    return {"teacher_id": teacher_id, "status": payload.status}


def teacher_query():
    students = (select(TeacherStudent.teacher_id, func.count().label("student_count"))
                .join(User, User.id == TeacherStudent.student_id)
                .where(TeacherStudent.status == "active", User.role == Role.STUDENT)
                .group_by(TeacherStudent.teacher_id).subquery())
    tests = (select(Test.teacher_id, func.count().label("test_count"))
             .group_by(Test.teacher_id).subquery())
    logins = (select(Session.user_id, func.max(Session.created_at).label("last_login"))
              .group_by(Session.user_id).subquery())
    return (select(User, TeacherProfile, func.coalesce(students.c.student_count, 0).label("student_count"),
                   func.coalesce(tests.c.test_count, 0).label("test_count"), logins.c.last_login)
            .outerjoin(TeacherProfile, TeacherProfile.user_id == User.id)
            .outerjoin(students, students.c.teacher_id == User.id)
            .outerjoin(tests, tests.c.teacher_id == User.id)
            .outerjoin(logins, logins.c.user_id == User.id)
            .where(User.role == Role.TEACHER))


def teacher_out(row):
    user, profile, student_count, test_count, last_login = row
    return {
        "id": user.id, "name": user.name, "login_identifier": user.login_identifier,
        "status": user.status, "created_at": user.created_at,
        "profile": None if profile is None else {key: getattr(profile, key) for key in (
            "mobile", "teacher_type", "school_name", "location", "classes_handled", "subjects_handled",
        )},
        "student_count": student_count, "test_count": test_count,
        # Sessions may have been purged; this is the latest retained login only.
        "last_login": last_login, "last_activity": None,
    }


async def require_teacher(db, teacher_id):
    if not await db.scalar(select(User.id).where(User.id == teacher_id, User.role == Role.TEACHER)):
        raise APIError(404, "teacher_not_found", "Teacher not found")


async def paginated(db, statement, limit, offset, scope, serialize=None):
    total = await db.scalar(select(func.count()).select_from(statement.order_by(None).subquery()))
    result = await db.execute(statement.limit(limit).offset(offset))
    items = [serialize(row) for row in result.all()] if serialize else [dict(row) for row in result.mappings().all()]
    return {"items": items, "total": total, "limit": limit, "offset": offset, "range": scope.payload()}


@router.get("")
async def list_teachers(
    db: DB, _: SuperAdmin, response: Response,
    search: str = Query(default="", max_length=255), status: UserStatus | None = None,
    teacher_type: TeacherType | None = None,
    period: DashboardPeriod = "all_time", start_date: date | None = None, end_date: date | None = None,
    sort: Literal["registration_date", "student_count", "test_count"] = "registration_date",
    order: Literal["asc", "desc"] = "desc",
    limit: int = Query(default=50, ge=1, le=100), offset: int = Query(default=0, ge=0),
):
    scope = resolve_range(period, start_date, end_date)
    statement = teacher_query().where(*scope.predicates(User.created_at))
    if search.strip():
        value = search.strip()
        statement = statement.where(or_(*(column.icontains(value, autoescape=True) for column in (
            User.name, User.login_identifier, TeacherProfile.mobile, TeacherProfile.school_name, TeacherProfile.location,
        ))))
    if status is not None:
        statement = statement.where(User.status == status)
    if teacher_type is not None:
        statement = statement.where(TeacherProfile.teacher_type == teacher_type)
    key = User.created_at if sort == "registration_date" else statement.selected_columns[sort]
    statement = statement.order_by(key.asc() if order == "asc" else key.desc(), User.id)
    response.headers["Cache-Control"] = "no-store"
    return await paginated(db, statement, limit, offset, scope, teacher_out)


async def teacher_kpis(db, teacher_id: UUID, scope: ReportingRange):
    accounts = (await db.execute(select(User.status, func.count()).join(
        TeacherStudent, TeacherStudent.student_id == User.id,
    ).where(TeacherStudent.teacher_id == teacher_id, TeacherStudent.status == "active", User.role == Role.STUDENT)
        .group_by(User.status))).all()
    counts = {"total_students": 0, "active_students": 0, "inactive_students": 0}
    for status, count in accounts:
        counts[f"{status.value}_students"] = count
        counts["total_students"] += count
    # Independent scalar aggregates avoid join multiplication and use existing FK indexes.
    queries = {
        "questions_generated": select(func.count()).select_from(Question).join(GenerationBatch).where(
            GenerationBatch.teacher_id == teacher_id, *scope.predicates(Question.created_at)),
        "tests_created": select(func.count()).select_from(Test).where(
            Test.teacher_id == teacher_id, *scope.predicates(Test.created_at)),
        "tests_published": select(func.count()).select_from(Test).where(
            Test.teacher_id == teacher_id, Test.status == TestStatus.PUBLISHED, *scope.predicates(Test.published_at)),
        "assignments": select(func.count()).select_from(TestAssignment).join(Test).where(
            Test.teacher_id == teacher_id, *scope.predicates(TestAssignment.assigned_at)),
        "submissions": select(func.count()).select_from(Attempt).join(Test).where(
            Test.teacher_id == teacher_id, *scope.predicates(Attempt.submitted_at)),
        "pending_evaluations": select(func.count()).select_from(Attempt).join(Test).where(
            Test.teacher_id == teacher_id, *scope.predicates(Attempt.submitted_at),
            Attempt.status.in_((AttemptStatus.SUBMITTED, AttemptStatus.EVALUATION_IN_PROGRESS))),
        "results_published": select(func.count()).select_from(Result).join(Attempt).join(Test).where(
            Test.teacher_id == teacher_id, Result.status == ResultStatus.PUBLISHED, *scope.predicates(Result.published_at)),
    }
    row = (await db.execute(select(*(query.scalar_subquery().label(key) for key, query in queries.items())))).mappings().one()
    return {**counts, **dict(row)}


@router.get("/{teacher_id}")
async def get_teacher(
    teacher_id: UUID, db: DB, _: SuperAdmin, response: Response,
    period: DashboardPeriod = "all_time", start_date: date | None = None, end_date: date | None = None,
):
    scope = resolve_range(period, start_date, end_date)
    row = (await db.execute(teacher_query().where(User.id == teacher_id))).one_or_none()
    if row is None:
        raise APIError(404, "teacher_not_found", "Teacher not found")
    response.headers["Cache-Control"] = "no-store"
    return {"teacher": teacher_out(row), "kpis": await teacher_kpis(db, teacher_id, scope), "range": scope.payload()}


@router.get("/{teacher_id}/students")
async def teacher_students(
    teacher_id: UUID, db: DB, _: SuperAdmin, response: Response,
    period: DashboardPeriod = "all_time", start_date: date | None = None, end_date: date | None = None,
    limit: int = Query(default=50, ge=1, le=100), offset: int = Query(default=0, ge=0),
):
    from .admin_api import account_out

    scope = resolve_range(period, start_date, end_date)
    await require_teacher(db, teacher_id)
    statement = (select(User, StudentProfile, TeacherStudent)
                 .join(TeacherStudent, TeacherStudent.student_id == User.id)
                 .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
                 .where(User.role == Role.STUDENT, TeacherStudent.teacher_id == teacher_id,
                        TeacherStudent.status == "active", *scope.predicates(User.created_at))
                 .order_by(User.created_at.desc(), User.id))
    response.headers["Cache-Control"] = "no-store"
    return await paginated(db, statement, limit, offset, scope, lambda row: account_out(*row))


@router.get("/{teacher_id}/tests")
async def teacher_tests(
    teacher_id: UUID, db: DB, _: SuperAdmin, response: Response,
    period: DashboardPeriod = "all_time", start_date: date | None = None, end_date: date | None = None,
    limit: int = Query(default=50, ge=1, le=100), offset: int = Query(default=0, ge=0),
):
    scope = resolve_range(period, start_date, end_date)
    await require_teacher(db, teacher_id)
    assignments = select(func.count()).where(TestAssignment.test_id == Test.id).correlate(Test).scalar_subquery()
    submissions = select(func.count()).where(Attempt.test_id == Test.id, Attempt.submitted_at.is_not(None)).correlate(Test).scalar_subquery()
    statement = (select(Test.id, Test.title, Test.status, Test.total_marks, Test.created_at, Test.published_at,
                        Curriculum.board, Curriculum.class_level, Subject.title.label("subject"),
                        assignments.label("assignment_count"), submissions.label("submission_count"))
                 .join(Curriculum, Curriculum.id == Test.curriculum_id)
                 .join(Subject, Subject.id == Test.subject_id)
                 .where(Test.teacher_id == teacher_id, *scope.predicates(Test.created_at))
                 .order_by(Test.created_at.desc(), Test.id))
    response.headers["Cache-Control"] = "no-store"
    return await paginated(db, statement, limit, offset, scope)


def academic_query(teacher_id, scope, published_only):
    statement = (select(
        Attempt.id, Attempt.test_id, Test.title.label("test_title"), Attempt.student_id,
        User.name.label("student_name"), Attempt.status, Attempt.submitted_at,
        Result.id.label("result_id"), Result.status.label("result_status"),
        Result.awarded_total, Result.max_total, Result.percentage, Result.published_at, Result.overall_comment,
    ).join(Test, Test.id == Attempt.test_id).join(User, User.id == Attempt.student_id)
        .outerjoin(Result, Result.attempt_id == Attempt.id).where(Test.teacher_id == teacher_id))
    if published_only:
        return statement.where(Result.status == ResultStatus.PUBLISHED, *scope.predicates(Result.published_at)).order_by(
            Result.published_at.desc(), Attempt.id)
    return statement.where(*scope.predicates(Attempt.submitted_at)).order_by(Attempt.submitted_at.desc(), Attempt.id)


@router.get("/{teacher_id}/submissions")
async def teacher_submissions(
    teacher_id: UUID, db: DB, _: SuperAdmin, response: Response,
    period: DashboardPeriod = "all_time", start_date: date | None = None, end_date: date | None = None,
    limit: int = Query(default=50, ge=1, le=100), offset: int = Query(default=0, ge=0),
):
    scope = resolve_range(period, start_date, end_date)
    await require_teacher(db, teacher_id)
    response.headers["Cache-Control"] = "no-store"
    return await paginated(db, academic_query(teacher_id, scope, False), limit, offset, scope)


@router.get("/{teacher_id}/results")
async def teacher_results(
    teacher_id: UUID, db: DB, _: SuperAdmin, response: Response,
    period: DashboardPeriod = "all_time", start_date: date | None = None, end_date: date | None = None,
    limit: int = Query(default=50, ge=1, le=100), offset: int = Query(default=0, ge=0),
):
    scope = resolve_range(period, start_date, end_date)
    await require_teacher(db, teacher_id)
    response.headers["Cache-Control"] = "no-store"
    return await paginated(db, academic_query(teacher_id, scope, True), limit, offset, scope)
