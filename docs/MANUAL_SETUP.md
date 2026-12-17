# Lotus Smart Study - Manual Setup and Validation

All commands in this document are for the project owner to run. Codex did not
execute them.

## 1. Required services and credentials

- PostgreSQL database and credentials.
- OpenAI API key and an approved Responses API model.
- Private S3-compatible bucket with access credentials.
- HTTPS in production so the HTTP-only session cookie is also Secure.

The existing CBSE Class 8 Mathematics corpus is the only preloaded content.
Other boards/classes are available for curriculum setup but require real,
approved textbook content before generation. Until separate pattern references
are supplied, describe output as textbook-grounded rather than authoritatively
board-pattern-grounded.

## 2. Backend configuration

1. Create a Python virtual environment.
2. Install `backend/requirements.txt`.
3. Copy `backend/.env.example` to `backend/.env`.
4. Set at least:
   - `DATABASE_URL`
   - a strong random `SESSION_SECRET`
   - `FRONTEND_ORIGIN`
   - `OPENAI_API_KEY` and `OPENAI_MODEL`
   - `S3_ENDPOINT_URL`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and
     `S3_SECRET_ACCESS_KEY`
   - review `LOGIN_MAX_FAILURES` and `LOGIN_FAILURE_WINDOW_SECONDS` for the
     pilot account policy
5. For production set `ENVIRONMENT=production` and `COOKIE_SECURE=true`.

`OPENAI_BASE_URL` is an origin without `/v1`. The adapter appends
`/v1/responses`.

## 3. Database and curriculum

From `backend/`, after creating the empty database:

1. Apply the migration manually with `alembic upgrade head`.
2. Ingest the verified textbooks with:
   `python -m app.generation.cli --source-root ../docs/resources/textbooks`
3. Create the initial teacher with the seed script. Example:
   `python scripts/seed_pilot.py --teacher-login teacher --teacher-password <password> --teacher-name "Pilot Teacher"`
4. After startup, create every new student through the teacher's Students page
   so mandatory email login and temporary-password change rules are applied.
   Existing student rows from earlier migrations remain untouched.

The migration chain includes `0002_shared_login_throttling`, which stores only
HMAC-derived login throttle keys and counters so limits are shared by all API
workers, and `0003_student_management`, which adds optional contact fields and
backfills any missing Class 8 student profiles. It also includes
`0004_student_email_auth`, which adds the temporary-password flag, widens login
IDs for email addresses, and adds a case-insensitive unique index for non-null
student emails. Existing login identifiers and password hashes are not changed.
Codex created but did not execute these migrations.

The chain also includes `0005_multi_curriculum`, implemented in
`0005_multi_curriculum_platform.py`. It creates curriculum, subject, and
textbook ownership; permits Classes 8-12; converts term codes to flexible
normalized strings; and backfills all existing records to the preserved CBSE
Class 8 Mathematics textbook. Review a backup before applying it.

Migration `0006_bulk_textbook_ingestion`, implemented in
`0006_bulk_textbook_ingestion.py`, adds independent PDF upload records and
source-file lineage, and changes chapter-code uniqueness from term-wide to
textbook + term. Apply it only after `0005`; it preserves all existing Class 8
textbooks, chapters, chunks, tests, attempts, and results.

Migration `0007_student_school_fields`, implemented in
`0007_student_school_fields.py`, adds nullable school name and school location
columns only. Existing student records require no backfill and all login and
academic-history identifiers remain unchanged.

### LSS-01 migration and roster review

Take a database backup and use the backend environment configured for the
intended database. From `backend/`, check `alembic current` and use
`alembic upgrade 0008_multi_teacher_foundation`. This revision follows
`0007_student_school_fields` and uses PostgreSQL 12+ transactional enum
addition. The new database enum label is `SUPER_ADMIN`; it becomes usable
after commit. The migration creates zero Super Admin accounts.

Run the read-only query below against the database before or immediately after
the migration to identify students requiring review. It returns only IDs and
relationship evidence. Use the same data snapshot for review and migration if
assignments may be changing.

```sql
WITH evidence AS (
    SELECT t.teacher_id, a.student_id
    FROM test_assignments AS a JOIN tests AS t ON t.id = a.test_id
    UNION
    SELECT t.teacher_id, a.student_id
    FROM attempts AS a JOIN tests AS t ON t.id = a.test_id
), valid_pairs AS (
    SELECT e.teacher_id, e.student_id
    FROM evidence AS e
    JOIN users AS teacher ON teacher.id = e.teacher_id AND teacher.role = 'TEACHER'
    JOIN users AS student ON student.id = e.student_id AND student.role = 'STUDENT'
)
SELECT s.id AS student_id,
       CASE WHEN count(p.teacher_id) = 0 THEN 'unassigned'
            ELSE 'ambiguous' END AS review_reason,
       count(p.teacher_id) AS teacher_count,
       coalesce(array_agg(p.teacher_id ORDER BY p.teacher_id)
                FILTER (WHERE p.teacher_id IS NOT NULL), ARRAY[]::uuid[]) AS teacher_ids
FROM users AS s
LEFT JOIN valid_pairs AS p ON p.student_id = s.id
WHERE s.role = 'STUDENT'
GROUP BY s.id
HAVING count(p.teacher_id) <> 1
ORDER BY review_reason, s.id;
```

One evidenced teacher produces an active roster row. Multiple evidenced
teachers produce one pending row per pair, which requires review before
activation. Zero evidenced teachers produce no row. Provenance records whether
the evidence came from an assignment, an attempt, or both. `linked_at` records
when the link row was created. Existing rows are preserved if the backfill SQL
is rerun. These statuses describe roster data only and confer no new
permissions in this release. Verify the revision with `alembic current` after
the upgrade.

### LSS-02 Super Admin provisioning

After revision `0008_multi_teacher_foundation` has committed, open an
interactive terminal in `backend/` with the intended database environment
configured and run:

```shell
python -m scripts.create_super_admin
```

Enter the name and email when prompted. Set and confirm a unique password
of 16–256 characters at the hidden prompts. The account is created active.
Sign in on the standard login page to reach `/admin`. A teacher or student
opening `/admin` is redirected to their own landing page. The
`GET /api/v1/admin/me` endpoint returns 401 for missing or invalid sessions
and 403 for signed-in teachers and students.

### LSS-03 single-teacher ownership migration

Back up the database and pause application writes during roster reconciliation
and the upgrade. From `backend/`, run `alembic current` and, if needed, bring the
database to `0008_multi_teacher_foundation` first.

Run this read-only report before applying `0009`. It includes every student
and shows active, pending, and inactive links without personal details.

```sql
SELECT s.id AS student_id,
       CASE
           WHEN count(r.teacher_id) = 0 THEN 'unassigned'
           WHEN count(r.teacher_id) > 1 THEN 'ambiguous'
           ELSE max(r.status)
       END AS review_status,
       coalesce(jsonb_agg(
           jsonb_build_object('teacher_id', r.teacher_id, 'status', r.status,
                              'linked_at', r.linked_at, 'provenance', r.provenance)
           ORDER BY r.teacher_id
       ) FILTER (WHERE r.teacher_id IS NOT NULL), '[]'::jsonb) AS roster_links
FROM users AS s
LEFT JOIN teacher_students AS r ON r.student_id = s.id
WHERE s.role = 'STUDENT'
GROUP BY s.id
ORDER BY review_status, s.id;
```

1. For each ambiguous student, export the original roster rows and record the
   reviewed decision. In an operator transaction, retain only the explicitly
   approved pair, or leave the student unassigned if no owner is confirmed.
   Remove only the specifically reviewed obsolete rows from `teacher_students`.
   Do not change tests, assignments, attempts, results, or users. A retained
   pending or inactive link remains inaccessible to teachers until confirmed.
2. Apply `alembic upgrade 0009_single_teacher_ownership` and verify with
   `alembic current`. The migration refuses all duplicate roster rows,
   including conflicts involving pending or inactive links, and never picks a
   winner. Unassigned students and single pending/inactive links can remain
   unresolved without blocking the upgrade.
3. Use the Super Admin ownership endpoint to assign an unassigned student,
   confirm a retained link, or transfer ownership. An existing link requires
   its current teacher UUID in `expected_teacher_id`; send null when there is
   no link. Document the decision in `reason` without including secrets.

After transfer, unfinished work under the previous teacher is archived in
student history. Students retain their own submitted attempts and published
results. Former teachers lose roster and student academic access. The new
teacher cannot evaluate tests owned by the previous teacher. Previously issued
signed image URLs remain usable until expiry.

Before applying `0004`, check for duplicate non-null student emails and resolve
them deliberately if this query returns rows:

```sql
SELECT lower(email) AS normalized_email, count(*)
FROM student_profiles
WHERE email IS NOT NULL
GROUP BY lower(email)
HAVING count(*) > 1;
```

The legacy ingestion command still seeds the approved existing Class 8 Term
1/Term 2 catalog and numbered topics, then extracts those PDFs into exact-book
source chunks. It is unchanged. For additional content, open **Textbooks** in
the Super Admin workspace, select the exact curriculum and term, upload one or more PDFs,
review the chapter candidates extracted from the PDF text, correct their page
ranges if needed, and choose **Approve and index**. Do not manually mark a book
Ready without indexed content.

Previously issued textbook upload URLs remain valid until their signed expiry.
Allow that window to expire before processing prior uploads, or revoke the
signing credentials if immediate invalidation is required. If file removal
leaves a storage cleanup warning, reconcile the private object in storage.

### Public teacher registration

With the LSS-01 and LSS-03 schema in place, set
`TEACHER_REGISTRATION_ENABLED=true` in the backend environment and restart
the backend to open `/register/teacher`. The default is closed. The signup
subject list uses configured curriculum subjects, so at least one is needed.
No registration-specific migration is required.

`TEACHER_REGISTRATION_MAX_ATTEMPTS` defaults to 5 and
`TEACHER_REGISTRATION_WINDOW_SECONDS` defaults to 900. Attempts are counted
per server-resolved client IP across workers. Behind a proxy, configure the
ASGI server to trust forwarded IPs only from the controlled proxy. Without
that configuration, users may share the proxy's attempt budget. Account
creation activates immediately and does not verify control of the email.

### Super Admin dashboard verification

Open `/admin` with a Super Admin session. Confirm account totals stay the
same when the date filter changes. Compare one selected day against user
creation, attempt submission and result publication timestamps in
Asia/Kolkata. Try a one-day custom range and an empty date range, and
confirm the Textbooks link opens the existing manager. A teacher or student
session must receive 403 from `GET /api/v1/admin/dashboard`.

## 4. Private image storage

- Keep the bucket private and disable public object access.
- Permit signed `PUT` requests from the configured frontend origin for
  `image/jpeg`, `image/png`, `image/webp`, and textbook `application/pdf`, including the `Content-Type`
  request header. Keep public object access disabled.
  For local development, the R2 dashboard CORS JSON must include the exact
  browser origin (with no trailing slash):

  ```json
  [
    {
      "AllowedOrigins": ["http://localhost:3000"],
      "AllowedMethods": ["PUT", "GET", "HEAD"],
      "AllowedHeaders": ["Content-Type"],
      "ExposeHeaders": ["ETag"],
      "MaxAgeSeconds": 3600
    }
  ]
  ```
- Permit the backend credentials to put, get, head, and delete objects only in
  the configured bucket/prefix.
- Configure a lifecycle rule for abandoned/incomplete uploads.
- Review `IMAGE_MAX_BYTES`, `IMAGE_MAX_PAGES`, `IMAGE_MAX_PIXELS`,
  `IMAGE_MAX_DIMENSION`, `IMAGE_QUALITY`, and `S3_SIGNED_URL_SECONDS`.
- Follow `backend/BACKUP.md` so database rows and object versions are backed up
  and restored as one logical set.

## 5. Frontend configuration

1. Install dependencies from `frontend/package.json`.
2. Copy `frontend/.env.example` to `frontend/.env.local`.
3. Set `NEXT_PUBLIC_API_BASE_URL` to the FastAPI `/api/v1` URL.
4. Keep `NEXT_PUBLIC_TEXT_AUTOSAVE_MS=750` unless pilot observation justifies a
   change.

## 6. Owner-run build and launch

After configuration, the owner may run the backend/frontend build, lint, test,
migration, and launch commands. The FastAPI CORS origin must exactly match the
frontend origin and browser requests must include credentials.

## 7. Manual acceptance walkthrough

Verify in order:

1. Teacher and student can log in, see only their role area, and log out; repeated
   failed logins reach the configured account throttle without exposing a
   plaintext identifier in `login_throttles`.
2. Teacher can create a student in a configured Class 8-12 curriculum with a unique email, and the normalized
   email is the login ID. Confirm the one-time temporary password is random
   and contains 16 characters.
3. A new/reset student can authenticate but is redirected to Change Password;
   curriculum, tests, uploads, and results reject access until a 10-256
   character password with lowercase, uppercase, number, symbol, and no
   whitespace is accepted.
4. A successful student password change invalidates other sessions and keeps
   one rotated session for the caller. Teacher reset again invalidates all
   sessions, displays a fresh random temporary password once, and restores
   the mandatory-change state.
5. Changing a student's email changes the login ID, rejects a duplicate email,
   invalidates old sessions, and preserves assignments and academic history.
   Confirm a legacy account still uses its old credentials until a teacher edit
   supplies its missing email.
6. Teacher can edit contact details, search/filter the list, and reset any
   student's password.
7. Deactivation immediately rejects an existing student session and excludes
   the student from new assignments; reactivation permits login without
   deleting historical attempts, answers, marks, or results.
8. Teacher KPIs reflect owned tests and submissions.
9. Teacher selects Board, Class, Subject, Textbook, Chapter, and optionally an
   enabled topic. Verify State Board requires a state/curriculum identifier,
   mismatched IDs are rejected, and missing/unprocessed content disables
   generation. Confirm existing CBSE Class 8 content still generates.
10. Generated questions are Draft, source-traceable, materially varied, and
   include teacher-only reference solutions.
   Confirm a queued, running, failed, or completed batch remains discoverable
   from the teacher dashboard after leaving its batch page.
11. Teacher can edit, regenerate one Draft question, approve/reject, directly
   assign students, and publish only an all-approved non-empty test.
12. Assigned students alone can start the frozen test.
13. MCQ and typed answers autosave and survive navigation/refresh without
   revealing intended answers.
14. Written questions accept ordered JPEG/PNG/WebP notebook pages with preview,
   reorder, removal/replacement, presigned raw-byte PUT upload,
   normalization, and teacher zoom.
15. Submit warns about unanswered questions, waits for saves/uploads, is
   idempotent, and locks answers.
16. Teacher sees immutable submitted answers and manually saves Correct/full,
    Wrong/zero, or Partial/intermediate marks plus optional feedback.
17. Result publication is blocked until every question is marked, calculates
    the teacher-entered total, and is idempotent.
18. Only the owning student sees the Published result and question-wise marks;
    reference answers remain hidden.

Also confirm that no timer, schedule, Twist action, result reopen flow,
automatic MCQ scoring, or AI evaluation is present.
## LSS-10 / LSS-11 manual verification

No additional migration or environment setting is required for teacher reporting.
Existing LSS-01/LSS-03 schema migrations must already be applied.

1. Sign in as Super Admin and open Teachers. Search by each supported field;
   combine status/type/registration filters, change all three sort orders and
   directions, and traverse pages. Confirm total counts match the filters.
2. Open a teacher from the directory and from both dashboard leaderboards and
   recent registrations. Check legacy teachers with nullable profiles and new
   teachers with no students/tests.
3. Compare current student totals with active roster links and account statuses.
   Check each activity KPI against that teacher's database records. Compare
   Today, Yesterday, rolling ranges and custom inclusive Asia/Kolkata dates.
4. Open all five tabs. Confirm school/class fields, tests, submitted attempts,
   published marks and comments. Students use registration dates; Tests use
   creation dates; Submissions use submission dates; Results use publication
   dates. Academic history retains test-creator attribution after transfers.
5. Confirm teachers/students cannot call any new admin endpoint, a non-teacher
   detail ID returns 404, and unauthenticated requests are rejected. Confirm
   no password hashes or session credentials appear in responses.
6. Verify mobile tables scroll within their cards, filter/pagination keyboard
   access, empty results and retry behavior. Latest login reflects retained
   session creation; last activity is explicitly unavailable.

## LSS-12 / LSS-13 manual verification

No new migration or setting is required. Existing Super Admin, teacher-profile,
single-owner and audit tables must already be installed.

1. Deactivate a teacher from both directory and detail screens. Confirm the
   dialog requires a reason, cancel leaves status unchanged, and success
   refreshes status. Inspect the audit row for actor, target, reason and old/new
   status. Try a stale expected status and confirm 409 without a new event.
2. Keep that teacher logged in in another browser. Confirm the next protected
   API request and login fail. Reactivate, verify old cookies still fail, then
   log in afresh. Confirm students, credentials and academic records remain.
3. Start generation and deactivate during the provider call. Confirm new
   attempts cannot begin and in-flight output does not persist while inactive;
   the batch reports failure. Repeat for single-question regeneration and
   verify the original question is preserved. Provider work already sent may
   still incur usage. Check deactivation racing with login and generation save.
4. As a student of the deactivated teacher, start/resume an existing assigned
   test, save/submit answers and open an existing published result. Teacher
   status must not block these student actions.
5. Open Students as Super Admin. Check all four global KPIs against the
   database, search and combine teacher/class/status filters, and paginate.
   Confirm unresolved includes missing/pending/inactive ownership links and
   does not include active links to an inactive teacher.
6. Open a student profile and each history tab, including historical work
   from previous teachers. Verify only published results appear in Results.
   Check teacher links, null profile fields, empty lists and error/retry states.
7. Assign an unresolved student and transfer an owned student using reasoned
   confirmation. Confirm active-teacher selection supports search/pagination,
   exactly one owner remains, stale ownership returns 409, and audit/history
   remain intact. Confirm inactive teachers cannot receive new ownership.
8. Directly request all new APIs as teacher/student/anonymous and verify access
   denial. Check modal keyboard focus, loading/success/error states and mobile
   tables. No passwords, hashes or session tokens should be returned.

## LSS-14 / LSS-15 setup and manual verification

The owner must apply `0010_ai_usage_attempts` after the existing `0009` head
before using AI analytics. From the configured backend environment, run
`alembic upgrade head` manually. Codex has not run it. This adds a usage ledger
only and does not backfill or rewrite existing academic records.

Set `AI_MODEL_PRICING` in the backend environment to a JSON object keyed by
the exact `provider:model`. Each entry requires nonnegative `input` and `output`
USD prices per million tokens; `cached_input` is optional. Use approved current
rates for your account. The default `{}` keeps cost unavailable. A shape example
is `{"provider:model":{"input":"RATE","output":"RATE","cached_input":"RATE"}}`;
replace RATE with numeric values before use. No prices are assumed. Rates are
snapshotted per attempt; changing configuration does not rewrite past estimates.
When cached usage or its rate is absent, the standard input rate is used for
the estimate. Restart configuration through your usual manual process.

1. As Super Admin, open Tests & Results. Combine search, teacher, class, subject,
   status and inclusive IST date filters; traverse pages and compare counts
   with the database. Completed counts submitted attempts; question KPIs ignore
   test title/status because generated drafts need not belong to any test.
2. Open a test and submitted attempt, inspect snapshots, reference answers,
   submitted text/options, ordered private image previews, manual marks and
   published results. Refresh expired image links. Check teacher/student links
   and confirm no grading or publication controls are exposed.
3. Open AI Usage before generating new content. Historical questions can be
   counted but historical request/token/cost data must remain unavailable.
   Generate one batch, trigger a retry, and regenerate one question. Verify
   each actual provider call creates one unique operation/attempt row; retries
   share an operation ID and regenerated calls have kind=regeneration.
4. Compare provider-returned token values and duration with ledger fields.
   Exercise provider/schema/semantic failures; failures must retain available
   usage, successes must pass validation and interrupted work can remain pending.
   Failed final persistence must not erase recorded provider consumption.
5. With configured prices, manually verify `(uncached_input * input_rate +
   cached_input * cached_rate + output * output_rate) / 1000000`. Verify
   unknown rates/tokens remain null and partial sums are labelled known totals.
6. Compare all-teacher/selected-teacher aggregates, model breakdown, top teachers
   and daily/weekly/monthly trends. Check midnight IST boundaries and custom
   ranges. Over 366 active buckets, confirm truncation notice and full summary.
7. Request each new endpoint with student/teacher/anonymous credentials and
   confirm denial. A mismatched test/attempt ID must return 404. Verify no
   prompts, answers or credentials are stored in usage records or diagnostic logs.
8. Verify existing generation/retry limits, deactivation guards and grading
   workflows manually. Usage-write failures are logged and do not stop generation;
   inspect backend logs if coverage is incomplete. Check loading, empty, retry,
   mobile overflow and keyboard access on both new modules.
