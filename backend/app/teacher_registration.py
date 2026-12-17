import re
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictInt
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from .config import get_settings
from .dependencies import DB
from .enums import Role, UserStatus
from .errors import APIError
from .models import LoginThrottle, StudentProfile, Subject, TeacherProfile, User
from .security import hash_password, hash_session_token, normalize_login

router = APIRouter(prefix="/auth/register", tags=["auth"])
CLASSES = tuple(range(8, 13))
EMAIL_PATTERN = re.compile(
    r"[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@"
    r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+"
    r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
)
MOBILE_PATTERN = re.compile(r"\+?[0-9]{7,15}")


class TeacherRegistrationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=1, max_length=200)
    email: str = Field(min_length=3, max_length=320)
    mobile: str = Field(min_length=7, max_length=32)
    teacher_type: Literal["school_teacher", "tuition_teacher", "independent_tutor"]
    institution_name: str | None = Field(default=None, max_length=255)
    location: str = Field(min_length=1, max_length=255)
    classes_handled: list[StrictInt] = Field(min_length=1, max_length=5)
    subjects_handled: list[Annotated[str, Field(min_length=1, max_length=160)]] = Field(min_length=1, max_length=100)
    password: str = Field(min_length=12, max_length=256, repr=False)
    password_confirmation: str = Field(min_length=12, max_length=256, repr=False)


async def registration_subjects(db: DB) -> list[str]:
    titles = (await db.scalars(select(Subject.title).distinct().order_by(Subject.title))).all()
    # A title can be shared by multiple boards or class levels.
    unique_titles: dict[str, str] = {}
    for title in titles:
        unique_titles.setdefault(title.casefold(), title)
    return sorted(unique_titles.values(), key=str.casefold)


@router.get("/teacher")
async def registration_options(db: DB, response: Response):
    enabled = get_settings().teacher_registration_enabled
    response.headers["Cache-Control"] = "no-store"
    try:
        subjects = await registration_subjects(db) if enabled else []
    except SQLAlchemyError:
        raise APIError(503, "registration_unavailable", "Teacher registration is temporarily unavailable") from None
    return {"enabled": enabled, "classes": CLASSES, "subjects": subjects}


async def reserve_registration_attempt(request: Request, db: DB) -> None:
    settings = get_settings()
    if not settings.teacher_registration_enabled:
        raise APIError(403, "registration_disabled", "Teacher registration is currently closed")

    # Use ASGI's peer address. The server, not this endpoint, decides which
    # forwarding proxies are trusted.
    host = request.client.host if request.client else "unknown"
    key = hash_session_token(f"teacher-registration:{host}")
    lock_key = int(key[:16], 16) & ((1 << 63) - 1)
    window = timedelta(seconds=settings.teacher_registration_window_seconds)
    try:
        await db.execute(select(func.pg_advisory_xact_lock(lock_key)))
        now = datetime.now(UTC)
        throttle = await db.scalar(select(LoginThrottle).where(LoginThrottle.key_hash == key).with_for_update())
        new_window = throttle is None or throttle.window_started_at + window <= now
        if new_window:
            if throttle is None:
                throttle = LoginThrottle(key_hash=key)
                db.add(throttle)
            throttle.failure_count = 1
            throttle.window_started_at = now
        else:
            if throttle.failure_count >= settings.teacher_registration_max_attempts:
                retry_after = max(1, int((throttle.window_started_at + window - now).total_seconds()) + 1)
                await db.rollback()
                raise APIError(429, "registration_rate_limited", "Too many registration attempts. Try again later.", {
                    "retry_after_seconds": retry_after,
                })
            throttle.failure_count += 1
        throttle.updated_at = now
        # Charge the request even if validation or account creation fails.
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise APIError(503, "registration_unavailable", "Teacher registration is temporarily unavailable") from None

    if new_window:
        try:
            cutoff = now - timedelta(seconds=settings.auth_throttle_retention_seconds)
            await db.execute(delete(LoginThrottle).where(LoginThrottle.updated_at < cutoff))
            await db.commit()
        except SQLAlchemyError:
            await db.rollback()


def _email_unavailable() -> APIError:
    return APIError(409, "registration_email_unavailable", "This email cannot be used. Try signing in or use a different email.")


@router.post("/teacher", status_code=201, dependencies=[Depends(reserve_registration_attempt)])
async def register_teacher(payload: TeacherRegistrationIn, db: DB, response: Response):
    name = " ".join(payload.full_name.split())
    location = " ".join(payload.location.split())
    institution = " ".join((payload.institution_name or "").split()) or None
    email = normalize_login(payload.email)
    mobile = re.sub(r"[\s().-]", "", payload.mobile)
    if not name or not location or not name.isprintable() or not location.isprintable():
        raise APIError(422, "invalid_teacher_details", "Enter your full name and location.")
    if payload.teacher_type != "independent_tutor" and institution is None:
        raise APIError(422, "institution_required", "Enter the name of your school or tuition institution.")
    if institution is not None and not institution.isprintable():
        raise APIError(422, "invalid_institution", "Enter a valid institution name.")
    if len(email) > 254 or len(email.partition("@")[0]) > 64 or EMAIL_PATTERN.fullmatch(email) is None:
        raise APIError(422, "invalid_email", "Enter a valid email address.")
    if MOBILE_PATTERN.fullmatch(mobile) is None:
        raise APIError(422, "invalid_mobile", "Enter a mobile number with 7 to 15 digits.")
    classes = sorted(set(payload.classes_handled))
    if any(level not in CLASSES for level in classes):
        raise APIError(422, "invalid_classes", "Choose classes from 8 through 12.")
    password = payload.password
    if password != payload.password_confirmation:
        raise APIError(422, "password_confirmation_mismatch", "Passwords do not match.")
    if (
        any(character.isspace() for character in password)
        or not all(re.search(pattern, password) for pattern in (r"[a-z]", r"[A-Z]", r"[0-9]", r"[^A-Za-z0-9\s]"))
        or not password.isprintable()
    ):
        raise APIError(422, "weak_password", "Use 12–256 characters with uppercase and lowercase letters, a number, a symbol, and no spaces.")

    try:
        subjects = {title.casefold(): title for title in await registration_subjects(db)}
        selected = list(dict.fromkeys(title.strip().casefold() for title in payload.subjects_handled))
        if any(title not in subjects for title in selected):
            raise APIError(422, "invalid_subjects", "Choose subjects from the available options.")
        existing_login = select(User.id).where(func.lower(User.login_identifier) == email).exists()
        existing_student_email = select(StudentProfile.user_id).where(func.lower(StudentProfile.email) == email).exists()
        if await db.scalar(select(existing_login | existing_student_email)):
            raise _email_unavailable()
        user = User(
            name=name,
            login_identifier=email,
            password_hash=await run_in_threadpool(hash_password, password),
            role=Role.TEACHER,
            status=UserStatus.ACTIVE,
            must_change_password=False,
        )
        db.add(user)
        await db.flush()
        db.add(TeacherProfile(
            user_id=user.id,
            mobile=mobile,
            teacher_type=payload.teacher_type,
            school_name=institution,
            location=location,
            classes_handled=classes,
            subjects_handled=[subjects[title] for title in selected],
        ))
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _email_unavailable() from None
    except SQLAlchemyError:
        await db.rollback()
        raise APIError(503, "registration_unavailable", "Teacher registration is temporarily unavailable") from None

    response.headers["Cache-Control"] = "no-store"
    return {"message": "Your teacher account is ready. Sign in with your email and password."}
