"""Durable per-attempt metering; stores no prompts, answers or credentials."""
import logging
from contextvars import ContextVar
from decimal import Decimal
from time import perf_counter
from uuid import uuid4

from sqlalchemy import update

from ..config import get_settings
from ..database import SessionLocal
from ..models import AIUsageAttempt

logger = logging.getLogger(__name__)
_usage: ContextVar[dict | None] = ContextVar("provider_usage", default=None)


def capture_usage(payload):
    target = _usage.get()
    if target is None or not isinstance(payload, dict):
        return
    usage = payload.get("usage")
    if not isinstance(usage, dict):
        return
    for key in ("input_tokens", "output_tokens", "total_tokens"):
        value = usage.get(key)
        if type(value) is int and 0 <= value <= 2_147_483_647:
            target[key] = value
    details = usage.get("input_tokens_details")
    cached = details.get("cached_tokens") if isinstance(details, dict) else None
    if type(cached) is int and 0 <= cached <= target.get("input_tokens", -1):
        target["cached_input_tokens"] = cached


def estimate_cost(provider, model, usage):
    pricing = get_settings().ai_model_pricing.get(f"{provider}:{model}")
    if pricing is None or "input_tokens" not in usage or "output_tokens" not in usage:
        return None, None
    # Without cache breakdown/rate use the configured standard input rate as
    # an explicit estimate, not an assertion of the provider invoice.
    cached = usage.get("cached_input_tokens", 0)
    cached_rate = pricing.cached_input if pricing.cached_input is not None else pricing.input
    cost = (Decimal(usage["input_tokens"] - cached) * pricing.input + Decimal(cached) * cached_rate
            + Decimal(usage["output_tokens"]) * pricing.output) / Decimal(1_000_000)
    return cost, pricing.model_dump(mode="json")


async def generate_metered(provider, request, teacher_id, batch_id, operation_id, attempt_number):
    attempt_id = uuid4()
    try:
        async with SessionLocal() as db:
            db.add(AIUsageAttempt(id=attempt_id, operation_id=operation_id, attempt_number=attempt_number,
                teacher_id=teacher_id, batch_id=batch_id, kind="regeneration" if request.regeneration_source else "batch",
                provider=provider.provider_name, model=provider.model_name, status="pending"))
            await db.commit()
    except Exception as exc:
        logger.error("AI usage start could not be persisted: exception_type=%s", type(exc).__name__)
        return await provider.generate(request), None
    usage = {}
    token = _usage.set(usage)
    started = perf_counter()
    # A parsed provider response is still pending until application validation.
    status, failure = "pending", None
    try:
        generated = await provider.generate(request)
        return generated, attempt_id
    except BaseException as exc:
        status, failure = "failed", type(exc).__name__[:80]
        raise
    finally:
        _usage.reset(token)
        duration = min(2_147_483_647, max(0, round((perf_counter() - started) * 1000)))
        try:
            cost, pricing = estimate_cost(provider.provider_name, provider.model_name, usage)
        except Exception as exc:
            cost, pricing = None, None
            logger.error("AI usage cost could not be estimated: exception_type=%s", type(exc).__name__)
        try:
            async with SessionLocal() as db:
                await db.execute(update(AIUsageAttempt).where(AIUsageAttempt.id == attempt_id).values(
                    status=status, failure_type=failure, duration_ms=duration, **usage,
                    estimated_cost_usd=cost, pricing=pricing))
                await db.commit()
        except Exception:
            # Pending rows expose incomplete recording; never invent zero usage.
            logger.error("AI usage completion could not be persisted: attempt_id=%s", attempt_id)


async def validation_failed(attempt_id):
    await record_validation(attempt_id, succeeded=False)


async def validation_succeeded(attempt_id):
    await record_validation(attempt_id, succeeded=True)


async def record_validation(attempt_id, *, succeeded):
    if attempt_id is None:
        return
    try:
        async with SessionLocal() as db:
            await db.execute(update(AIUsageAttempt).where(AIUsageAttempt.id == attempt_id).values(
                status="succeeded" if succeeded else "failed",
                failure_type=None if succeeded else "GenerationValidationError"))
            await db.commit()
    except Exception as exc:
        logger.error("AI usage validation status could not be persisted: exception_type=%s", type(exc).__name__)
