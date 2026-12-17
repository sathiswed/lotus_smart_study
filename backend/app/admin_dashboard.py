"""Read-only, platform-wide reporting for the Super Admin dashboard."""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta, timezone
from typing import Literal

from sqlalchemy import Date, cast, func, literal, select, text, union_all
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from .enums import AttemptStatus, ResultStatus, Role, TestStatus, UserStatus
from .errors import APIError
from .models import Attempt, Question, Result, TeacherProfile, TeacherStudent, Test, TestAssignment, User

DashboardPeriod = Literal["today", "yesterday", "last_7_days", "last_30_days", "all_time", "custom"]
REPORTING_TIMEZONE = "Asia/Kolkata"
REPORTING_OFFSET = timezone(timedelta(hours=5, minutes=30))
DAY = timedelta(days=1)

TREND_KEYS = (
    "teachers_registered",
    "students_registered",
    "tests_created",
    "tests_published",
    "submissions",
    "results_published",
)
ACTIVITY_KEYS = (
    "new_teachers",
    "questions_generated",
    "tests_created",
    "tests_published",
    "assignments",
    "submissions",
    "pending_evaluations",
    "awaiting_result_publication",
    "results_published",
)


@dataclass(frozen=True)
class ReportingRange:
    period: DashboardPeriod
    start_date: date | None
    end_date: date | None
    start_utc: datetime | None
    end_exclusive_utc: datetime | None
    granularity: Literal["day", "month"]

    def predicates(self, timestamp):
        if self.start_utc is None:
            return (timestamp.is_not(None),)
        return (timestamp >= self.start_utc, timestamp < self.end_exclusive_utc)

    def payload(self) -> dict:
        return {
            "period": self.period,
            "start_date": self.start_date,
            "end_date": self.end_date,
            "timezone": REPORTING_TIMEZONE,
            "granularity": self.granularity,
        }


def resolve_range(
    period: DashboardPeriod, start_date: date | None, end_date: date | None
) -> ReportingRange:
    if period == "all_time":
        return ReportingRange(period, None, None, None, None, "month")
    if period == "custom":
        if start_date is None or end_date is None or start_date > end_date:
            raise APIError(422, "invalid_dashboard_range", "Provide a start date on or before the end date")
        start, end = start_date, end_date
    else:
        today = datetime.now(REPORTING_OFFSET).date()
        end = today - DAY if period == "yesterday" else today
        preceding_days = {"today": 0, "yesterday": 0, "last_7_days": 6, "last_30_days": 29}
        start = end - timedelta(days=preceding_days[period])
    try:
        start_utc = datetime.combine(start, time.min, REPORTING_OFFSET).astimezone(UTC)
        end_exclusive_utc = datetime.combine(end + DAY, time.min, REPORTING_OFFSET).astimezone(UTC)
    except OverflowError:
        raise APIError(422, "invalid_dashboard_range", "The requested date range is outside supported dates") from None
    granularity = "day" if (end - start).days < 31 else "month"
    return ReportingRange(period, start, end, start_utc, end_exclusive_utc, granularity)


def _event_counts(metric: str, timestamp, scope: ReportingRange, *conditions, trend: bool = False):
    if trend:
        # Match the fixed IST offset used for filter boundaries, independent of
        # the database session timezone and the host's IANA timezone database.
        local_timestamp = func.timezone(text("INTERVAL '+05:30'"), timestamp)
        bucket = cast(func.date_trunc(scope.granularity, local_timestamp), Date)
    else:
        bucket = cast(literal(None), Date)
    query = select(literal(metric), bucket, func.count()).where(*scope.predicates(timestamp), *conditions)
    return query.group_by(bucket) if trend else query


def _trend_points(grouped: dict[date, dict[str, int]], scope: ReportingRange) -> list[dict]:
    if not grouped:
        return []
    start = scope.start_date or min(grouped)
    end = scope.end_date or max(grouped)
    if scope.granularity == "month":
        start = start.replace(day=1)
        end = end.replace(day=1)
        months = (end.year - start.year) * 12 + end.month - start.month + 1
        if months <= 240:
            for offset in range(months):
                position = start.year * 12 + start.month - 1 + offset
                grouped.setdefault(date(position // 12, position % 12 + 1, 1), {})
    else:
        for offset in range((end - start).days + 1):
            grouped.setdefault(start + timedelta(days=offset), {})
    return [{"date": bucket, **{key: values.get(key, 0) for key in TREND_KEYS}} for bucket, values in sorted(grouped.items())]


async def load_dashboard(db: AsyncSession, scope: ReportingRange) -> dict:
    counts = (await db.execute(
        select(User.role, User.status, func.count())
        .where(User.role.in_((Role.TEACHER, Role.STUDENT)))
        .group_by(User.role, User.status)
    )).all()
    accounts = {f"{kind}_{role}s": 0 for role in ("teacher", "student") for kind in ("total", "active", "inactive")}
    for role, status, count in counts:
        accounts[f"{status.value}_{role.value}s"] = count
        accounts[f"total_{role.value}s"] += count

    events = union_all(
        _event_counts("teachers_registered", User.created_at, scope, User.role == Role.TEACHER, trend=True),
        _event_counts("students_registered", User.created_at, scope, User.role == Role.STUDENT, trend=True),
        _event_counts("questions_generated", Question.created_at, scope),
        _event_counts("tests_created", Test.created_at, scope, trend=True),
        _event_counts("tests_published", Test.published_at, scope, Test.status == TestStatus.PUBLISHED, trend=True),
        _event_counts("assignments", TestAssignment.assigned_at, scope),
        _event_counts("submissions", Attempt.submitted_at, scope, trend=True),
        _event_counts(
            "pending_evaluations", Attempt.submitted_at, scope,
            Attempt.status.in_((AttemptStatus.SUBMITTED, AttemptStatus.EVALUATION_IN_PROGRESS)),
        ),
        _event_counts("awaiting_result_publication", Attempt.submitted_at, scope, Attempt.status == AttemptStatus.EVALUATED),
        _event_counts("results_published", Result.published_at, scope, Result.status == ResultStatus.PUBLISHED, trend=True),
    )
    activity = dict.fromkeys(ACTIVITY_KEYS, 0)
    grouped: dict[date, dict[str, int]] = {}
    for metric, bucket, count in (await db.execute(events)).all():
        activity_key = "new_teachers" if metric == "teachers_registered" else metric
        if activity_key in activity:
            activity[activity_key] += count
        if bucket is not None:
            grouped.setdefault(bucket, {})[metric] = count

    student = aliased(User)
    student_count = func.count(TeacherStudent.student_id)
    students_by_teacher = (
        select(User.id, User.name, student_count)
        .join(TeacherStudent, TeacherStudent.teacher_id == User.id)
        .join(student, student.id == TeacherStudent.student_id)
        .where(User.role == Role.TEACHER, student.role == Role.STUDENT, TeacherStudent.status == "active")
        .group_by(User.id, User.name)
        .order_by(student_count.desc(), User.name, User.id)
        .limit(10)
    )
    test_count = func.count(Test.id)
    tests_by_teacher = (
        select(User.id, User.name, test_count)
        .join(Test, Test.teacher_id == User.id)
        .where(User.role == Role.TEACHER, *scope.predicates(Test.created_at))
        .group_by(User.id, User.name)
        .order_by(test_count.desc(), User.name, User.id)
        .limit(10)
    )
    recent = (await db.execute(
        select(
            User.id, User.name, User.login_identifier, User.status, User.created_at,
            TeacherProfile.teacher_type, TeacherProfile.school_name,
        )
        .outerjoin(TeacherProfile, TeacherProfile.user_id == User.id)
        .where(User.role == Role.TEACHER, *scope.predicates(User.created_at))
        .order_by(User.created_at.desc(), User.id)
        .limit(10)
    )).mappings().all()
    return {
        "range": scope.payload(),
        "accounts": accounts,
        "activity": activity,
        "trends": _trend_points(grouped, scope),
        "top_teachers_by_students": [
            {"id": id_, "name": name, "count": count}
            for id_, name, count in (await db.execute(students_by_teacher)).all()
        ],
        "top_teachers_by_tests": [
            {"id": id_, "name": name, "count": count}
            for id_, name, count in (await db.execute(tests_by_teacher)).all()
        ],
        "recent_teachers": [dict(row) for row in recent],
    }
