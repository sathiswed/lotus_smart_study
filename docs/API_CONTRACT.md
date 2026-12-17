# Lotus Smart Study - Shared API Contract

Status: Approved multi-curriculum implementation  
Base path: `/api/v1`

## Conventions

- JSON uses `snake_case` to match FastAPI models. UUIDs and ISO-8601 UTC timestamps are strings.
- Cookie authentication uses an opaque `lotus_session` cookie. Browser requests include credentials.
- Successful deletes/actions may return `204`; other mutations return the updated resource.
- Errors use `{ "error": { "code": "stable_code", "message": "Readable message", "details": {} } }`.
- `401` means no valid session, `403` means wrong role, and ownership-scoped missing records return `404`.
- Versioned autosaves require `version`; a stale version returns `409 version_conflict` with the current version.

## Core enums

- Role: `teacher | student | super_admin`
- Board: `cbse | state | icse`; State Board also requires `state_code`.
- Class level: integer 8 through 12.
- Syllabus-group/term code: normalized string (existing values remain `term_1` and `term_2`).
- Question type: `mcq | one_mark | two_mark | three_mark | five_mark | case_study`
- Difficulty: `easy | medium | hard | mixed`
- Style: `standard | cbse_style | challenging` (style is a framing request, not a claim of an approved CBSE corpus)
- Question status: `draft | approved | rejected`
- Test status: `draft | published`
- Attempt status: `in_progress | submitted | evaluation_in_progress | evaluated | result_published`
- Evaluation status: `correct | wrong | partial`

## Authentication

- `POST /auth/login` `{login_identifier, password}` -> `{user}` and session cookie.
- `GET /auth/register/teacher` is public and returns `{enabled, classes, subjects}`.
  Subjects are deduplicated names from the configured catalog and the response
  includes no account or private textbook data.
- `POST /auth/register/teacher` is public when enabled. It accepts
  `{full_name, email, mobile, teacher_type, institution_name?, location, classes_handled, subjects_handled, password, password_confirmation}`.
  Teacher types are `school_teacher`, `tuition_teacher`, and
  `independent_tutor`. Institution is required for the first two types.
  Passwords require 12–256 characters with uppercase and lowercase letters,
  a digit, and a symbol, with no whitespace. A successful request creates an
  active teacher and profile and returns `201 {message}`. The existing login
  endpoint issues the session afterward. Closed registration returns 403,
  an unavailable email returns a generic 409, and an exceeded attempt budget
  returns 429 with `details.retry_after_seconds`.
- Repeated failed login attempts for the same normalized identifier return `429 login_rate_limited`; counters are shared through PostgreSQL and store only an HMAC-derived key.
- `POST /auth/logout` -> `204` and revoked/cleared cookie.
- `GET /auth/me` -> `{user: {id, name, login_identifier, role, must_change_password}}`.
- `GET /admin/me` returns the same user shape for an active Super Admin
  session. Missing, expired, revoked, or inactive sessions receive 401.
  Teacher and student sessions receive 403.
- `POST /auth/change-password` accepts
  `{current_password, new_password, confirm_password}` for an authenticated
  student, revokes all of that student's active sessions, creates one fresh
  session for the caller, and clears `must_change_password`. Permanent
  passwords are 10-256 characters with no whitespace and at least one
  lowercase letter, uppercase letter, number, and symbol.

Students whose `must_change_password` value is true may call only the basic
authentication endpoints needed to inspect the session, change the password,
or log out. All curriculum, test, answer, upload, and result APIs return
`403 password_change_required` until the password is changed.

## Curriculum and textbooks

- `GET /curriculum/options` returns supported board/class selectors and configured curricula.
- `GET /curriculum/subjects?board=&class_level=&state_code=` returns the exact curriculum and its subjects; State Board requires `state_code`.
- `GET /curriculum/subjects/{subject_id}/textbooks` returns processing and indexed-content availability.
- `GET /curriculum/textbooks/{textbook_id}/chapters` returns owned chapters with syllabus-group labels and availability.
- `GET /curriculum/chapters/{chapter_id}/topics` returns enabled topics only.
- Legacy term/chapter endpoints remain available for backward compatibility.
All management routes require Super Admin, including compatibility aliases
under `/teacher/textbooks`. Teachers use read-only `/curriculum/*` routes.
Persisted management changes write an audit event in the same transaction.

- `GET /admin/textbooks` lists managed textbook status.
- `POST /admin/textbooks/upload-url` accepts board/state/class, subject identifier/title, textbook title, year/edition, and PDF metadata; it returns a private raw-byte PUT grant.
- `POST /admin/textbooks/{textbook_id}/complete` verifies the private PDF and moves it to `uploaded`. Approved extraction/indexing must move it through `processing` to `ready`.
- `POST /admin/textbooks/catalog` creates or returns textbook metadata for a normalized board, state (when applicable), class, and subject without fabricating curriculum content.
- `POST /admin/textbooks/{textbook_id}/terms` creates or returns a normalized subject term/syllabus group.
- `GET /admin/textbooks/{textbook_id}/files?term_id=` lists independently tracked private PDFs and their `uploading | review_required | indexing | ready | failed` status.
- `POST /admin/textbooks/{textbook_id}/files/upload-url` accepts `{term_id, file_name, content_type: "application/pdf", byte_size}` and returns a presigned raw-byte `PUT` grant plus a file record.
- `POST /admin/textbooks/{textbook_id}/files/{file_id}/complete` verifies the R2 object, extracts PDF text, and detects one or more chapter boundaries from content. It never derives chapter metadata from the filename.
- `POST /admin/textbooks/{textbook_id}/files/{file_id}/detect` retries verification and content-based detection without creating chapters or chunks. For a Ready file, it may replace the source index only when none of its chapters has been used by generation or configured with topics; otherwise it returns `409 textbook_file_index_in_use` without changing academic records.
- `POST /admin/textbooks/{textbook_id}/files/{file_id}/finalize` accepts Super Admin-reviewed `{chapters: [{code, title, page_start, page_end}]}`. It transactionally creates exact-textbook chapters, source documents, and page chunks and marks the file/book Ready.
- `DELETE /admin/textbooks/{textbook_id}/files/{file_id}` removes only a non-finalized file with no indexed source. Private object cleanup follows the database commit.
- `PATCH /admin/textbooks/{textbook_id}` edits title, edition, and optional
  academic year while retaining curriculum and source identity.
- `GET /admin/textbooks/{textbook_id}/chapters/{chapter_id}/topics` lists
  configured topics and their indexed-source availability.
- `PATCH /admin/textbooks/{textbook_id}/chapters/{chapter_id}/topics/{topic_id}`
  sets `is_enabled`. Enabling requires indexed topic content. Disabling is
  blocked when a generation batch or question references the topic.

Duplicate PDF checks use the verified checksum within textbook + term. Chapter
codes are unique within textbook + term, page ranges cannot overlap, and an
idempotent repeat of an already finalized payload does not re-index content.

## Generation and review

- `POST /generation-batches` accepts:
  `{textbook_id, chapter_id, topic_id?, counts: {mcq, one_mark, two_mark, three_mark, five_mark, case_study}, marks: {mcq, one_mark, two_mark, three_mark, five_mark, case_study}, difficulty, style}`.
  Counts are non-negative integers with a positive sum, at most 10 per type and
  at most 20 in one batch. Total marks are calculated server-side.
- `GET /generation-batches/{batch_id}` returns configuration, lifecycle status/failure, and teacher question DTOs.
- `GET /generation-batches` returns the authenticated teacher's 10 most recent batches for recovery/navigation.
- `POST /generation-batches/{batch_id}/generate` atomically claims a queued or
  failed batch, returns its Generating state immediately, and runs the slow
  provider work in a background database session. It is idempotent while an
  active generation is running or completed, and safely reclaims an interrupted
  Generating batch after the configured provider-attempt time budget.
- `PATCH /questions/{question_id}` accepts editable text, marks, options/correct option, and reference solution; teacher ownership required.
- `POST /questions/{question_id}/regenerate` creates/returns one replacement Draft with the same scope/type/marks.
- `POST /questions/{question_id}/approve` and `/reject` update status.

Teacher question DTO includes `reference_answer`, `correct_option_id`, scope/provenance, and validation flags. No student endpoint uses this DTO.

## Tests and publication

- `POST /tests` `{generation_batch_id, title, instructions, question_ids, student_ids}` -> Draft test.
- `GET /tests` lists every teacher-owned Draft/Published test with curriculum,
  assignment count, and attempt count.
- `GET /tests/{test_id}` -> teacher-owned Draft/Published test with ordered teacher snapshots.
- `PATCH /tests/{test_id}` edits title/instructions/question order/student assignments only while Draft.
- `POST /tests/{test_id}/assignments` adds active, curriculum-eligible students
  to either a Draft or Published test. It is idempotent and never removes or
  replaces existing assignments or attempts.
- `GET /students?curriculum_id=` -> active students in the authenticated
  teacher's active roster and selected curriculum.
- `POST /tests/{test_id}/publish` validates non-empty Approved questions and assignments, freezes snapshots, calculates total marks, and returns Published test. Repeated calls return the same Published resource.

## Student management

All endpoints below require a teacher session. Student DTOs contain
`{id, name, login_identifier, email, mobile, school_name, school_location, curriculum_id, board, state_code, class_level, status, created_at, updated_at}`
and never contain a password hash.

Teachers can list, search, and manage students in their active roster only.
Direct requests for other students return 404. Student creation atomically
adds an active ownership link. An unavailable email returns a generic 409
without account or owner details.

- `GET /teacher/students?search=&status=&limit=&offset=` returns
  `{items, total, limit, offset}`. Search covers name and login ID; status is
  `active` or `inactive` when supplied.
- `POST /teacher/students` accepts `{name, email, mobile?, school_name?, school_location?, curriculum_id, class_level}` and
  returns `{student, temporary_password}`. Email is normalized to lowercase,
  is unique case-insensitively, and becomes the student's login ID. The initial
  password is cryptographically random and 16 characters long. It is marked temporary,
  returned only in this response, and only its hash is persisted.
- `GET /teacher/students/{student_id}` returns `{student}`.
- `PATCH /teacher/students/{student_id}` accepts a partial update containing
  only name, email, mobile, optional school details, and curriculum profile data; email cannot be cleared.
  A legacy record must include email on its next edit. Changing email atomically
  changes the login ID and revokes active sessions without changing academic
  record IDs. Role, password hash, and status are not editable through this
  payload.
- `POST /teacher/students/{student_id}/activate` and `/deactivate` return
  `{student}` after updating account status without deleting assignments or
  academic history.
- `POST /teacher/students/{student_id}/reset-password` returns
  `{student, temporary_password}` once, revokes existing sessions, and sets
  `must_change_password`. Each reset generates a new random temporary password.

Responses containing a temporary password use `Cache-Control: no-store`; the
password is never available from subsequent detail or list requests.

Deactivation atomically revokes active sessions. Inactive users are rejected at
login and by the shared authentication dependency on every protected request.
The existing `GET /students` assignment picker remains active-only.

Legacy students retain their existing login identifier and password after the
migration. A teacher must provide a unique email the next time a legacy record
is edited; that save converts the account to email login without replacing its
password or history.

## Dashboards

Teacher submission counts and academic history require ownership of the test
and an active roster link for the student. Test assignment responses and
counts exclude out-of-roster records. Student history retains previous records;
`can_continue` indicates whether assigned or in-progress work is actionable.

- `GET /teacher/dashboard` -> `{total_tests, published_tests, submitted_attempts, pending_evaluation, recent_tests}` scoped to teacher ownership.
- `GET /student/dashboard` -> `{available_tests, submitted_tests, completed_tests}` scoped to the session student. Completed items expose result links only after publication.
- `GET /teacher/test-history?student_id=&limit=&offset=` returns
  scoped attempt history, counts, marks and an optional student profile.
- `GET /student/test-history` returns the student's published assignments and
  their assigned/in-progress/submitted/evaluated/published state. Marks are
  included only for Published results.

### Super Admin platform dashboard

`GET /admin/dashboard` requires an active Super Admin session. It supports
`period=today|yesterday|last_7_days|last_30_days|all_time|custom`.
The default is `last_30_days`. Custom ranges require inclusive ISO dates
`start_date` and `end_date`. Reporting days follow Asia/Kolkata.

- `range` gives the selected period, date bounds, time zone and chart
  granularity (`day` or `month`).
- `accounts` gives current teacher and student account totals and active and
  inactive counts. These counts do not use the selected dates.
- `activity` gives new teachers by user creation date, generated questions
  by question creation date, tests by creation and publication dates,
  retained assignment rows by assignment date, submissions by submission
  date, and published results by result publication date. Stored replacement
  questions count as generated questions. Registration counts include
  manually provisioned accounts.
- Pending evaluations and results awaiting publication use the current
  attempt statuses within the selected submission-date cohort. Pending
  includes submitted and evaluation-in-progress attempts. Awaiting
  publication includes evaluated attempts.
- `trends` gives date buckets for teacher and student registrations, tests
  created and published, student submissions, and results published.
- `top_teachers_by_students` ranks the current active roster links.
  `top_teachers_by_tests` ranks test creations within the selected dates.
  Each ranking returns up to 10 teachers with an ID, name, and count.
- `recent_teachers` returns up to 10 teachers created in the selected dates,
  newest first, with ID, name, login identifier, status, creation timestamp,
  and optional school and teacher type.

## Super Admin ownership

### Teacher controls and global students (LSS-12 / LSS-13)

- `PUT /admin/teachers/{teacher_id}/status` accepts `{status, expected_status,
  reason}`. Status is `active` or `inactive`; deactivation requires a nonblank
  reason (up to 500 characters). A stale expected status returns 409. Returns
  `{teacher_id, status}`. Both status transitions revoke retained sessions and
  write `teacher_status_changed` to `admin_audit_events` atomically. Matching
  no-op requests do not create audit events. Only teacher-role targets allowed.
- `GET /admin/students` extends the existing endpoint with `search`,
  `teacher_id`, `class_level` (8–12), `status`, `unassigned`, `limit` and `offset`.
  Search includes name, login/email, mobile, school and school location.
  Response adds `total` and global `kpis` with `total_students`, `active_students`,
  `inactive_students`, `unassigned_students`. KPIs do not use list filters.
  Unassigned/unresolved means no ownership row or a non-active relationship;
  an inactive teacher with an active link is still an assigned owner.
- Student list and detail ownership include `teacher_name` and `teacher_status`.
- `GET /admin/students/{student_id}/history/{kind}`, where kind is `tests`,
  `submissions` or `results`, returns `{items,total,limit,offset,range}` using
  all-time historical records, including records from prior teachers. Tests
  includes assignments; submissions includes submitted attempts and available
  result totals; results includes published results only. Rows include test
  title, teacher ID/name, status, relevant timestamps and available marks.
- Existing `PUT /admin/students/{student_id}/ownership` is reused by the
  confirmation UI with reason and expected previous owner. The target active
  teacher is locked while assigning; existing conflict and audit safeguards
  remain in place. Profiles and academic records are read-only in this module.

All these endpoints require active Super Admin authentication and return
`Cache-Control: no-store`. Generation checks account status before claiming,
before provider attempts and under an account lock before saving output.
Deactivation does not modify student accounts, roster links or academic records.
Students retain access to existing work under the existing ownership rules.
Reactivation requires a new teacher login. An already-running provider request
may finish externally, but its output cannot commit while the teacher is inactive.

### Teacher directory and read-only detail (LSS-10 / LSS-11)

All routes below use `/api/v1`, require an active Super Admin session, and
return `Cache-Control: no-store`. No credentials or session identifiers are returned.

- `GET /admin/teachers` extends the existing list with `search` across name,
  email/login ID, mobile, institution and location; `status=active|inactive`;
  `teacher_type=school_teacher|tuition_teacher|independent_tutor`; and
  `sort=registration_date|student_count|test_count`, `order=asc|desc`.
  Registration dates use dashboard `period`, `start_date`, `end_date` rules
  (default `all_time`, inclusive Asia/Kolkata dates).
- Pagination uses `limit` (1–100) and `offset` (zero-based). Responses include
  `items`, `total`, `limit`, `offset` and `range`. Teacher items retain identity
  and profile fields and add `student_count`, `test_count`, `last_login` and
  `last_activity`. Counts on the directory are current/all-time counts.
- `GET /admin/teachers/{teacher_id}` retains `teacher` and adds `kpis` and
  `range`. Supports the same reporting periods (default all time). KPIs are
  `total_students`, `active_students`, `inactive_students`,
  `questions_generated`, `tests_created`, `tests_published`, `assignments`,
  `submissions`, `pending_evaluations`, `results_published`.
- `GET /admin/teachers/{teacher_id}/students`, `/tests`, `/submissions`,
  `/results` return paginated read-only collections using the same reporting
  period parameters. A missing or non-teacher ID returns 404.

Student list dates filter student registration, tests filter creation,
submissions filter submission, and results filter publication. Test rows
include curriculum labels, marks, status and all-time assignment/submission
counts. Submission rows include student/test identity, status and available
result totals; results include published results only. Student profiles include
school and class information. All collections have stable ID tie-break sorting.

Roster totals use current active teacher/student links and student account
status, independent of dates. Activity uses question creation, test creation
or publication, assignment, submission, and result publication timestamps.
Pending evaluations count submitted/evaluation-in-progress attempts submitted
in the selected period. Historical academic records are attributed through
test ownership even if the student's current owner has changed.

`last_login` is the latest retained session creation time, or null if absent;
`last_activity` is null because request activity is not recorded. These values
do not expose session credentials or imply a currently online teacher.

### Existing ownership endpoints

- `GET /admin/teachers` and `GET /admin/teachers/{teacher_id}` return teacher
  identities and profiles. The list supports bounded `limit` and `offset`.
- `GET /admin/students` and `GET /admin/students/{student_id}` return student
  identities, profiles, and current link data, including unassigned students.
  The list supports `teacher_id`, `limit`, and `offset`.
- `PUT /admin/students/{student_id}/ownership` accepts
  `{teacher_id, expected_teacher_id, reason}`. Supply a null
  `expected_teacher_id` for an unassigned student. A stale expected owner
  returns 409. The target must be an active teacher. An actual assignment,
  confirmation, or transfer is written with its audit event in one transaction.
  Credentials and academic records are preserved.

## Student test and autosave

New attempts and changes to unfinished work require an active roster link to
the test owner in addition to the existing published assignment.

- `GET /student/tests/{test_id}` -> assigned Published test using student-safe snapshots. It never includes reference answers or correct options.
- `POST /student/tests/{test_id}/attempts` -> existing or new single attempt.
- `GET /student/attempts/{attempt_id}` -> attempt, student-safe questions, saved answers, ready images, unanswered count, and the configured `short_answer_max_chars` limit.
- `PUT /student/attempts/{attempt_id}/answers/{test_question_id}` accepts exactly one of `selected_option_id` or `text_answer`, plus `answer_type` and `version`. Empty text is allowed.
- `POST /student/attempts/{attempt_id}/submit` validates no uploading images, then idempotently locks the attempt and returns Submitted status/unanswered count.

## Images

The backend validates attempt ownership/status, JPEG/PNG/WebP content, byte/pixel/page limits, and key scope. On completion it strips metadata, normalizes the longest edge/quality using environment settings, overwrites the private object, and records a server-computed checksum and final dimensions.

- `POST /student/answers/{answer_id}/images/upload-url` `{file_name, content_type, byte_size}` -> `{image_id, object_key, upload_url, upload_method: "PUT", required_headers: {"Content-Type": content_type}, expires_at}`. The browser sends the raw image bytes with PUT using the exact signed headers. Completion performs the authoritative size, type, pixel, and content validation.
- `POST /student/answers/{answer_id}/images/{image_id}/complete` validates the uploaded object and marks it Ready.
- `GET /student/answers/{answer_id}/images` returns ordered image metadata and short-lived preview URLs.
- `PUT /student/answers/{answer_id}/images/order` `{image_ids: [...]}` reorders Ready images.
- `DELETE /student/answers/{answer_id}/images/{image_id}` is allowed only before submission.

## Evaluation and results

- `GET /teacher/evaluations` lists submitted/evaluation-in-progress attempts for owned tests.
- `GET /teacher/attempts/{attempt_id}` returns immutable submitted answers, ordered signed image URLs, maximum marks, and teacher-only reference solutions.
- `PUT /teacher/attempts/{attempt_id}/evaluations/{test_question_id}` accepts `{status, awarded_marks, feedback?, version}`.
  - Correct requires `awarded_marks == max_marks`.
  - Wrong requires `awarded_marks == 0`.
  - Partial requires `0 < awarded_marks < max_marks`.
- `POST /teacher/attempts/{attempt_id}/results/publish` requires every question evaluated, computes the total, persists an immutable Published result, and returns it idempotently.
- `GET /student/results/{attempt_id}` returns only the session student's Published result with total/max/percentage, question-wise status, the student's submitted text/choice/private image links, awarded marks, maximum marks, and teacher feedback. It never includes reference answers or correct choices.

## LSS-14 / LSS-15 Super Admin monitoring

All endpoints below use `/api/v1`, require an active Super Admin session, return
`Cache-Control: no-store`, and provide read-only access. Teacher/student roles
cannot access them. No grading or publication mutations are introduced.

- `GET /admin/tests`: `search` (test title), `teacher_id`, `class_level` (8–12),
  `subject_id`, `status=draft|published`, `period`, `start_date`, `end_date`,
  `limit` (1–100, default 25), `offset`. Default period is `all_time`.
  Returns `{items,total,limit,offset,range,kpis,subjects}`. Items include test
  ID/title, teacher ID/name, class, subject, snapshot chapter labels, marks,
  assigned and completed counts, status and timestamps. Completed means
  submitted, including evaluated/result-published attempts. Per-test counts
  cover all history; directory dates filter test creation.
- Academic `kpis` are questions generated, tests created/published,
  assignments, submissions, pending evaluations and results published. Each
  uses its event timestamp as in the platform dashboard. Pending counts the
  current state of submissions made during the selected period. Test filters
  apply to academic records; generated questions use only teacher/class/
  subject/date filters, since test title/status do not identify unassigned drafts.
- `GET /admin/tests/{test_id}` returns `{test,questions}` with frozen question
  snapshots and teacher reference solutions, visible only to Super Admin.
- `GET /admin/tests/{test_id}/submissions` accepts bounded `limit`/`offset`
  and returns paginated submitted attempts with student identities and marks.
- `GET /admin/tests/{test_id}/submissions/{attempt_id}` returns read-only
  answers, ordered private image preview URLs, manual evaluations and available
  result details. The attempt must belong to the requested test and be submitted.
- `GET /admin/ai-usage`: `period` (default `last_30_days`), `start_date`,
  `end_date`, optional `teacher_id`, and `granularity=day|week|month` (default day).
  Period options reuse Today, Yesterday, Last 7/30 Days, All Time and Custom.
  Inclusive Asia/Kolkata calendar dates are converted to half-open UTC bounds;
  weekly trend buckets start Monday. Filters can select partial weeks/months.
  Returns `{range,summary,trends,trends_truncated,top_teachers,models,
  historical_usage_available,coverage_note}`. Trends contain up to the latest
  366 nonempty buckets, with explicit truncation; summary always covers the
  full selected range. Top teachers ranks known tokens, then request count.
- Usage aggregates include requests, successful/failed/pending requests,
  distinct operations, regeneration requests, input/output/total tokens,
  known-token and known-cost request counts, total known duration in ms, and
  estimated USD. Models group by provider/model; top teachers include ID/name.
  Summary also counts actual persisted generated questions for the selected
  teacher/date range independently of the newer attempt ledger.

One request means one provider attempt, including each retry. An operation
groups retries for a batch or regeneration and does not add another charge.
Succeeded means the response passed application generation validation;
provider/shape/grounding failures count as failed. Persistence can subsequently
fail or be denied after deactivation, so accepted attempts and stored questions
are different metrics. Pending can mean active or interrupted recording.
Token/cost/duration fields are nullable and sums cover only known values.
No historical tokens/costs are backfilled. Pricing is operator-configured in USD
per million tokens through `AI_MODEL_PRICING`; missing prices remain unavailable.
Telemetry uses independent transactions, so recorded consumption survives a
question rollback. Recording failures are logged without prompts or credentials
and do not prevent generation, so this is not guaranteed complete billing data.

## Cross-cutting invariants

- All teacher records are scoped by `teacher_id`; all student records by the session `student_id` and assignment/attempt ownership.
- All generation scope IDs must share exact Curriculum -> Subject -> Textbook -> Chapter -> optional enabled Topic ancestry and Ready source chunks.
- Published snapshots, submitted answers, and Published results are immutable.
- No endpoint performs AI marking or automatic MCQ scoring.
- No timer, schedule, Twist, result-reopen, or student reference-answer contract exists.
