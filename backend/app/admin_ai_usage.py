"""Super Admin usage aggregates over recorded provider attempts only."""
from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Response
from sqlalchemy import Date, cast, func, select, text

from .admin_dashboard import DashboardPeriod, resolve_range
from .dependencies import DB, SuperAdmin
from .models import AIUsageAttempt as Usage, GenerationBatch, Question, User

router = APIRouter(prefix="/ai-usage", tags=["admin"])


def aggregates():
    return (
        func.count().label("requests"),
        func.count().filter(Usage.status == "succeeded").label("successful_requests"),
        func.count().filter(Usage.status == "failed").label("failed_requests"),
        func.count().filter(Usage.status == "pending").label("pending_requests"),
        func.count(func.distinct(Usage.operation_id)).label("operations"),
        func.count().filter(Usage.kind == "regeneration").label("regeneration_requests"),
        func.sum(Usage.input_tokens).label("input_tokens"),
        func.sum(Usage.output_tokens).label("output_tokens"),
        func.sum(Usage.total_tokens).label("total_tokens"),
        func.sum(Usage.estimated_cost_usd).label("estimated_cost_usd"),
        func.count().filter(Usage.input_tokens.is_not(None), Usage.output_tokens.is_not(None), Usage.total_tokens.is_not(None)).label("tokens_known_requests"),
        func.count(Usage.estimated_cost_usd).label("cost_known_requests"),
        func.sum(Usage.duration_ms).label("duration_ms"),
    )


@router.get("")
async def ai_usage(
    db: DB, _: SuperAdmin, response: Response,
    period: DashboardPeriod = "last_30_days", start_date: date | None = None, end_date: date | None = None,
    teacher_id: UUID | None = None, granularity: Literal["day", "week", "month"] = "day",
):
    scope = resolve_range(period, start_date, end_date)
    conditions = list(scope.predicates(Usage.started_at))
    if teacher_id is not None:
        conditions.append(Usage.teacher_id == teacher_id)
    summary = dict((await db.execute(select(*aggregates()).select_from(Usage).where(*conditions))).mappings().one())
    questions = select(func.count()).select_from(Question).join(GenerationBatch, GenerationBatch.id == Question.batch_id).where(*scope.predicates(Question.created_at))
    if teacher_id is not None:
        questions = questions.where(GenerationBatch.teacher_id == teacher_id)
    summary["generated_questions"] = await db.scalar(questions)
    bucket = cast(func.date_trunc(granularity, func.timezone(text("INTERVAL '+05:30'"), Usage.started_at)), Date)
    trends = (await db.execute(select(bucket.label("date"), *aggregates()).select_from(Usage)
                              .where(*conditions).group_by(bucket).order_by(bucket.desc()).limit(367))).mappings().all()
    top = (await db.execute(select(Usage.teacher_id, User.name, *aggregates()).select_from(Usage)
                           .join(User, User.id == Usage.teacher_id).where(*conditions)
                           .group_by(Usage.teacher_id, User.name)
                           .order_by(func.sum(Usage.total_tokens).desc().nullslast(), func.count().desc(), Usage.teacher_id)
                           .limit(10))).mappings().all()
    models = (await db.execute(select(Usage.provider, Usage.model, *aggregates()).select_from(Usage)
                              .where(*conditions).group_by(Usage.provider, Usage.model)
                              .order_by(Usage.provider, Usage.model))).mappings().all()
    response.headers["Cache-Control"] = "no-store"
    return {
        "range": {**scope.payload(), "granularity": granularity}, "summary": summary,
        "trends": [dict(row) for row in reversed(trends[:366])], "trends_truncated": len(trends) > 366,
        "top_teachers": [dict(row) for row in top],
        "models": [dict(row) for row in models], "historical_usage_available": False,
        "coverage_note": "Recorded provider attempts only. Pre-tracking usage and telemetry-write failures are unavailable. Token/cost sums cover known values only; estimates are USD, not invoices. Pending requests may have been interrupted.",
    }
