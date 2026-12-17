from datetime import UTC, date, datetime
from uuid import UUID

from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import aliased

from .admin_dashboard import DashboardPeriod, load_dashboard, resolve_range
from .admin_teachers import router as teachers_router
from .admin_students import router as students_router
from .admin_academics import router as academics_router
from .admin_ai_usage import router as ai_usage_router
from .dependencies import DB, SuperAdmin
from .enums import Role, UserStatus
from .errors import APIError
from .models import AdminAuditEvent, StudentProfile, TeacherProfile, TeacherStudent, User
from .schemas import UserOut

router = APIRouter(prefix="/admin", tags=["admin"])
router.include_router(teachers_router)
router.include_router(students_router)
router.include_router(academics_router)
router.include_router(ai_usage_router)


@router.get("/me")
async def admin_identity(user: SuperAdmin, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return {"user": UserOut.model_validate(user)}


@router.get("/dashboard")
async def admin_dashboard(
    db: DB, _: SuperAdmin, response: Response,
    period: DashboardPeriod = "last_30_days",
    start_date: date | None = None,
    end_date: date | None = None,
):
    scope = resolve_range(period, start_date, end_date)
    response.headers["Cache-Control"] = "no-store"
    return await load_dashboard(db, scope)


def account_out(user, profile, ownership=None, teacher=None):
    data = {
        "id": user.id,
        "name": user.name,
        "login_identifier": user.login_identifier,
        "status": user.status,
        "created_at": user.created_at,
    }
    if isinstance(profile, TeacherProfile):
        data["profile"] = {
            "mobile": profile.mobile,
            "teacher_type": profile.teacher_type,
            "school_name": profile.school_name,
            "location": profile.location,
            "classes_handled": profile.classes_handled,
            "subjects_handled": profile.subjects_handled,
        }
    elif isinstance(profile, StudentProfile):
        data["profile"] = {
            "email": profile.email,
            "mobile": profile.mobile,
            "school_name": profile.school_name,
            "school_location": profile.school_location,
            "class_level": profile.class_level,
            "curriculum_id": profile.curriculum_id,
        }
    else:
        data["profile"] = None
    if user.role == Role.STUDENT:
        data["ownership"] = None if ownership is None else {
            "teacher_id": ownership.teacher_id,
            "status": ownership.status,
            "linked_at": ownership.linked_at,
            "provenance": ownership.provenance,
            "teacher_name": teacher.name if teacher is not None else None,
            "teacher_status": teacher.status if teacher is not None else None,
        }
    return data


def student_accounts():
    teacher = aliased(User)
    return (
        select(User, StudentProfile, TeacherStudent, teacher)
        .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
        .outerjoin(TeacherStudent, TeacherStudent.student_id == User.id)
        .outerjoin(teacher, teacher.id == TeacherStudent.teacher_id)
        .where(User.role == Role.STUDENT)
    )


@router.get("/students")
async def list_students(
    db: DB, _: SuperAdmin, response: Response,
    teacher_id: UUID | None = None,
    search: str = Query(default="", max_length=255),
    class_level: int | None = Query(default=None, ge=8, le=12),
    status: UserStatus | None = None,
    unassigned: bool | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
):
    statement = student_accounts()
    if teacher_id is not None:
        statement = statement.where(TeacherStudent.teacher_id == teacher_id)
    if search.strip():
        statement = statement.where(or_(*(column.icontains(search.strip(), autoescape=True) for column in (
            User.name, User.login_identifier, StudentProfile.email, StudentProfile.mobile,
            StudentProfile.school_name, StudentProfile.school_location,
        ))))
    if class_level is not None:
        statement = statement.where(StudentProfile.class_level == class_level)
    if status is not None:
        statement = statement.where(User.status == status)
    unresolved = or_(TeacherStudent.student_id.is_(None), TeacherStudent.status != "active")
    if unassigned is not None:
        statement = statement.where(unresolved if unassigned else ~unresolved)
    total = await db.scalar(select(func.count()).select_from(statement.subquery()))
    kpis = (await db.execute(select(
        func.count().label("total_students"),
        func.count().filter(User.status == UserStatus.ACTIVE).label("active_students"),
        func.count().filter(User.status == UserStatus.INACTIVE).label("inactive_students"),
        func.count().filter(unresolved).label("unassigned_students"),
    ).select_from(User).outerjoin(TeacherStudent, TeacherStudent.student_id == User.id)
        .where(User.role == Role.STUDENT))).mappings().one()
    rows = (await db.execute(statement.order_by(User.name, User.id).limit(limit).offset(offset))).all()
    response.headers["Cache-Control"] = "no-store"
    return {"items": [account_out(*row) for row in rows], "total": total,
            "limit": limit, "offset": offset, "kpis": dict(kpis)}


@router.get("/students/{student_id}")
async def get_student(student_id: UUID, db: DB, _: SuperAdmin, response: Response):
    row = (await db.execute(student_accounts().where(User.id == student_id))).one_or_none()
    if row is None:
        raise APIError(404, "student_not_found", "Student not found")
    response.headers["Cache-Control"] = "no-store"
    return {"student": account_out(*row)}


class StudentOwnershipIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    teacher_id: UUID
    expected_teacher_id: UUID | None
    reason: str = Field(min_length=1, max_length=500)

@router.put("/students/{student_id}/ownership")
async def set_student_owner(
    student_id: UUID, payload: StudentOwnershipIn, db: DB, admin: SuperAdmin, response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    reason = payload.reason.strip()
    if not reason:
        raise APIError(422, "reason_required", "A reason is required")
    student = await db.scalar(select(User.id).where(User.id == student_id, User.role == Role.STUDENT))
    if student is None:
        raise APIError(404, "student_not_found", "Student not found")
    target = await db.scalar(select(User.id).where(
        User.id == payload.teacher_id, User.role == Role.TEACHER, User.status == UserStatus.ACTIVE,
    ).with_for_update(read=True))
    if target is None:
        raise APIError(404, "teacher_not_found", "Active teacher not found")

    link = await db.scalar(
        select(TeacherStudent).where(TeacherStudent.student_id == student_id).with_for_update()
    )
    previous = link.teacher_id if link else None
    if previous != payload.expected_teacher_id:
        raise APIError(409, "ownership_changed", "Reload the student ownership before retrying")
    if link and previous == target and link.status == "active":
        return {"student_id": student_id, "teacher_id": target, "status": "active"}

    previous_status = link.status if link else None
    now = datetime.now(UTC)
    if link is None:
        created = await db.scalar(insert(TeacherStudent).values(
            teacher_id=target,
            student_id=student_id,
            status="active",
            linked_at=now,
            provenance="admin_assigned",
        ).on_conflict_do_nothing(index_elements=[TeacherStudent.student_id]).returning(TeacherStudent.student_id))
        if created is None:
            raise APIError(409, "ownership_changed", "Reload the student ownership before retrying")
    else:
        link.teacher_id = target
        link.status = "active"
        link.linked_at = now
        link.provenance = "admin_confirmed" if previous == target else "admin_transferred"

    db.add(AdminAuditEvent(
        actor_id=admin.id,
        action="student_ownership_changed",
        target_id=student_id,
        reason=reason,
        event_metadata={
            "previous_teacher_id": str(previous) if previous else None,
            "previous_status": previous_status,
            "teacher_id": str(target),
        },
    ))
    await db.commit()
    return {"student_id": student_id, "teacher_id": target, "status": "active"}
