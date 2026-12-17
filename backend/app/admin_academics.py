"""Read-only academic monitoring across the platform, exclusively for Super Admin."""
from datetime import date
from uuid import UUID

from fastapi import APIRouter, Query, Response
from sqlalchemy import distinct, func, select

from .admin_dashboard import DashboardPeriod, resolve_range
from .admin_teachers import paginated
from .dependencies import DB, SuperAdmin
from .enums import AttemptStatus, ImageStatus, ResultStatus, TestStatus
from .errors import APIError
from .models import (
    AnswerImage, Attempt, Curriculum, GenerationBatch, Question, QuestionEvaluation,
    Result, StudentAnswer, Subject, Test, TestAssignment, TestQuestion, User,
)
from .storage import run_storage, storage

router = APIRouter(prefix="/tests", tags=["admin"])


def test_directory():
    assigned = select(func.count()).where(TestAssignment.test_id == Test.id).correlate(Test).scalar_subquery()
    completed = select(func.count()).where(
        Attempt.test_id == Test.id, Attempt.submitted_at.is_not(None),
    ).correlate(Test).scalar_subquery()
    chapters = select(func.string_agg(distinct(TestQuestion.chapter_label), ", ")).where(
        TestQuestion.test_id == Test.id,
    ).correlate(Test).scalar_subquery()
    return (select(
        Test.id, Test.title, Test.teacher_id, User.name.label("teacher_name"),
        Curriculum.class_level, Subject.title.label("subject"), chapters.label("chapter"),
        Test.total_marks, assigned.label("assigned_count"), completed.label("completed_count"),
        Test.status, Test.created_at, Test.published_at, Test.instructions,
    ).select_from(Test).join(User, User.id == Test.teacher_id)
        .join(Curriculum, Curriculum.id == Test.curriculum_id)
        .join(Subject, Subject.id == Test.subject_id))


@router.get("")
async def list_tests(
    db: DB, _: SuperAdmin, response: Response,
    search: str = Query(default="", max_length=255), teacher_id: UUID | None = None,
    class_level: int | None = Query(default=None, ge=8, le=12),
    subject_id: UUID | None = None, status: TestStatus | None = None,
    period: DashboardPeriod = "all_time", start_date: date | None = None, end_date: date | None = None,
    limit: int = Query(default=25, ge=1, le=100), offset: int = Query(default=0, ge=0),
):
    scope = resolve_range(period, start_date, end_date)
    filters = []
    question_filters = []
    if teacher_id is not None:
        filters.append(Test.teacher_id == teacher_id)
        question_filters.append(GenerationBatch.teacher_id == teacher_id)
    if class_level is not None:
        curricula = select(Curriculum.id).where(Curriculum.class_level == class_level)
        filters.append(Test.curriculum_id.in_(curricula))
        question_filters.append(GenerationBatch.curriculum_id.in_(curricula))
    if subject_id is not None:
        filters.append(Test.subject_id == subject_id)
        question_filters.append(GenerationBatch.subject_id == subject_id)
    if status is not None:
        filters.append(Test.status == status)
    if search.strip():
        filters.append(Test.title.icontains(search.strip(), autoescape=True))
    test_ids = select(Test.id).where(*filters)
    # Event timestamps match the platform dashboard; directory dates use creation.
    aggregates = {
        "questions_generated": select(func.count()).select_from(Question).join(
            GenerationBatch, GenerationBatch.id == Question.batch_id,
        ).where(*question_filters, *scope.predicates(Question.created_at)),
        "tests_created": select(func.count()).select_from(Test).where(*filters, *scope.predicates(Test.created_at)),
        "tests_published": select(func.count()).select_from(Test).where(
            *filters, Test.status == TestStatus.PUBLISHED, *scope.predicates(Test.published_at)),
        "assignments": select(func.count()).select_from(TestAssignment).where(
            TestAssignment.test_id.in_(test_ids), *scope.predicates(TestAssignment.assigned_at)),
        "submissions": select(func.count()).select_from(Attempt).where(
            Attempt.test_id.in_(test_ids), *scope.predicates(Attempt.submitted_at)),
        "pending_evaluations": select(func.count()).select_from(Attempt).where(
            Attempt.test_id.in_(test_ids), *scope.predicates(Attempt.submitted_at),
            Attempt.status.in_((AttemptStatus.SUBMITTED, AttemptStatus.EVALUATION_IN_PROGRESS))),
        "results_published": select(func.count()).select_from(Result).join(
            Attempt, Attempt.id == Result.attempt_id,
        ).where(Attempt.test_id.in_(test_ids), Result.status == ResultStatus.PUBLISHED,
                *scope.predicates(Result.published_at)),
    }
    kpis = (await db.execute(select(*(
        query.scalar_subquery().label(key) for key, query in aggregates.items()
    )))).mappings().one()
    statement = test_directory().where(*filters, *scope.predicates(Test.created_at)).order_by(Test.created_at.desc(), Test.id)
    payload = await paginated(db, statement, limit, offset, scope)
    subjects = (await db.execute(select(
        Subject.id, Subject.title, Curriculum.class_level, Curriculum.board,
    ).join(Curriculum, Curriculum.id == Subject.curriculum_id)
        .order_by(Subject.title, Curriculum.class_level, Subject.id))).mappings().all()
    response.headers["Cache-Control"] = "no-store"
    return {**payload, "kpis": dict(kpis), "subjects": [dict(row) for row in subjects]}


def question_out(question):
    return {key: getattr(question, key) for key in (
        "id", "order", "text", "type", "marks", "options", "correct_option_id", "reference_answer",
        "board_label", "class_level", "subject_label", "textbook_label", "term_label", "chapter_label", "topic_label",
    )}


async def require_test(db, test_id):
    test = await db.get(Test, test_id)
    if test is None:
        raise APIError(404, "test_not_found", "Test not found")
    return test


@router.get("/{test_id}")
async def get_test(test_id: UUID, db: DB, _: SuperAdmin, response: Response):
    test = (await db.execute(test_directory().where(Test.id == test_id))).mappings().one_or_none()
    if test is None:
        raise APIError(404, "test_not_found", "Test not found")
    questions = (await db.scalars(select(TestQuestion).where(
        TestQuestion.test_id == test_id,
    ).order_by(TestQuestion.order, TestQuestion.id))).all()
    response.headers["Cache-Control"] = "no-store"
    return {"test": dict(test), "questions": [question_out(question) for question in questions]}


@router.get("/{test_id}/submissions")
async def submissions(
    test_id: UUID, db: DB, _: SuperAdmin, response: Response,
    limit: int = Query(default=25, ge=1, le=100), offset: int = Query(default=0, ge=0),
):
    await require_test(db, test_id)
    statement = (select(
        Attempt.id, Attempt.student_id, User.name.label("student_name"), Attempt.status, Attempt.submitted_at,
        Result.status.label("result_status"), Result.awarded_total, Result.max_total, Result.published_at,
    ).select_from(Attempt).join(User, User.id == Attempt.student_id)
        .outerjoin(Result, Result.attempt_id == Attempt.id)
        .where(Attempt.test_id == test_id, Attempt.submitted_at.is_not(None))
        .order_by(Attempt.submitted_at.desc(), Attempt.id))
    response.headers["Cache-Control"] = "no-store"
    return await paginated(db, statement, limit, offset, resolve_range("all_time", None, None))


@router.get("/{test_id}/submissions/{attempt_id}")
async def submission_detail(test_id: UUID, attempt_id: UUID, db: DB, _: SuperAdmin, response: Response):
    test = await require_test(db, test_id)
    row = (await db.execute(select(Attempt, User).join(User, User.id == Attempt.student_id).where(
        Attempt.id == attempt_id, Attempt.test_id == test_id, Attempt.submitted_at.is_not(None),
    ))).one_or_none()
    if row is None:
        raise APIError(404, "submission_not_found", "Submission not found")
    attempt, student = row
    questions = (await db.scalars(select(TestQuestion).where(TestQuestion.test_id == test_id)
                                  .order_by(TestQuestion.order, TestQuestion.id))).all()
    answers = (await db.scalars(select(StudentAnswer).where(StudentAnswer.attempt_id == attempt_id))).all()
    evaluations = (await db.scalars(select(QuestionEvaluation).where(QuestionEvaluation.attempt_id == attempt_id))).all()
    answer_map = {answer.test_question_id: answer for answer in answers}
    evaluation_map = {evaluation.test_question_id: evaluation for evaluation in evaluations}
    image_map = {}
    if answers:
        images = (await db.scalars(select(AnswerImage).where(
            AnswerImage.answer_id.in_([answer.id for answer in answers]), AnswerImage.status == ImageStatus.READY,
        ).order_by(AnswerImage.answer_id, AnswerImage.page_order))).all()
        for image in images:
            image_map.setdefault(image.answer_id, []).append({
                "id": image.id, "page_order": image.page_order, "media_type": image.media_type,
                "preview_url": await run_storage(storage.create_read_url, image.object_key),
            })
    items = []
    for question in questions:
        answer = answer_map.get(question.id)
        evaluation = evaluation_map.get(question.id)
        items.append({**question_out(question),
                      "answer": None if answer is None else {
                          "id": answer.id, "answer_type": answer.answer_type, "selected_option_id": answer.selected_option_id,
                          "text_answer": answer.text_answer, "images": image_map.get(answer.id, []),
                      },
                      "evaluation": None if evaluation is None else {
                          "status": evaluation.status, "awarded_marks": evaluation.awarded_marks, "feedback": evaluation.feedback,
                      }})
    result = await db.scalar(select(Result).where(Result.attempt_id == attempt_id))
    response.headers["Cache-Control"] = "no-store"
    return {"attempt_id": attempt.id, "status": attempt.status, "submitted_at": attempt.submitted_at,
            "test": {"id": test.id, "title": test.title, "total_marks": test.total_marks},
            "student": {"id": student.id, "name": student.name},
            "result": None if result is None else {key: getattr(result, key) for key in (
                "status", "awarded_total", "max_total", "percentage", "published_at", "overall_comment",
            )}, "questions": items}
