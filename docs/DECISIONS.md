# Lotus Smart Study - Approved Decisions

Status: Approved implementation baseline  
Approved: 2026-10-31

## Product scope

- The platform supports configured curricula for **Classes 8-12** across CBSE,
  ICSE, and State Boards identified by state/curriculum code.
- Existing CBSE Class 8 Mathematics Term 1 and Term 2 content remains intact
  and is the only content shipped as generation-ready.
- All 16 PRD use cases apply to any curriculum with processed textbook content.
- AI generates draft questions and teacher reference solutions only. Teachers approve every published question and manually evaluate every student answer, including MCQs.
- No authoritative CBSE-pattern claim may be made until approved CBSE reference material is supplied.

## Approved technical decisions

| ID | Decision | Implementation consequence |
|---|---|---|
| D-001 | One Next.js/React/TypeScript frontend, one FastAPI backend, and one PostgreSQL database | Keep the architecture deployable and MVP-focused. |
| D-002 | Local teacher/student accounts | Store password hashes only; authenticate with a shared local user table. |
| D-003 | Secure HTTP-only session cookies | Persist opaque session tokens server-side; use Secure outside local development, SameSite=Lax, configurable expiry, and revoke on logout. |
| D-004 | Direct student assignment | Publish tests to selected student IDs; no class/batch assignment subsystem. |
| D-005 | No timers or scheduling | Published assigned tests remain available until submitted; do not add availability/duration fields or UI. |
| D-006 | Configurable LLM adapter with OpenAI initially | Provider/model/key/base URL/timeouts come from environment variables; provider calls stay backend-only. |
| D-007 | Private S3-compatible answer-image storage | Endpoint, region, bucket, credentials, and signed-URL expiry come from environment variables. Store opaque keys in PostgreSQL. |
| D-008 | JPEG, PNG, and WebP uploads | File-size, page-count, and pixel limits are configurable environment settings. Validate detected content type and image integrity. |
| D-009 | Teacher reference answers remain hidden from students | Student DTOs never contain reference solutions or intended correct MCQ choices, including after result publication. |
| D-010 | Correct/Partial/Wrong marks are deterministic | Correct requires full marks; Wrong requires zero; Partial requires marks strictly between zero and maximum. |
| D-011 | No result reopening | Published results are immutable in the first pilot. |
| D-012 | No Twist action | Implement initial generation and single-question regeneration only. |
| D-013 | Verified Class 8 chapter taxonomy is approved | Numbered textbook sections are selectable topics. Summary-derived or otherwise unverified subtopics remain disabled. |
| D-014 | Exact curriculum filtering | Every generation and retrieval operation is scoped to selected curriculum + subject + textbook + chapter + optional enabled topic. No fallback broadening. |
| D-015 | Immutable publication snapshots | Publishing copies complete student-facing question content and teacher-only reference content into ordered test-question snapshots. |
| D-016 | One attempt per assigned student per test | A uniqueness constraint and idempotent start/submit behavior enforce submit-once workflow. |
| D-017 | Server-backed optimistic autosave | Student answers and teacher evaluations use versioned idempotent updates; submitted answers are immutable. |
| D-018 | Super Admin manages shared textbook ingestion | Teachers retain read-only curriculum access for generation. Super Admin manages uploads, editing and source approval through the same guard on canonical and legacy routes. |
| D-019 | Versioned API and consistent errors | Use `/api/v1`, UUIDs, UTC timestamps, and `{error: {code, message, details?}}`. |
| D-020 | Forward-only migrations | Migration files are created but must not be executed by Codex. |
| D-021 | Generated case-study items default to 5 marks | The PRD defines a case-study count but no separate marks input. Five marks is an editable generation default; the teacher may change it during Draft review before approval/publication. |
| D-022 | The teacher manages student accounts inside the existing teacher workspace | Reuse local `users`, `student_profiles`, password hashing, sessions, and role authorization. Store curriculum eligibility on the profile; use activation/deactivation instead of deletion. This is not a separate Admin portal or academic-year system. |
| D-023 | New student login IDs are normalized, unique email addresses | Creation and reset issue random 16-character temporary passwords. Students must replace them with a policy-compliant password before accessing curriculum, tests, uploads, or results. Existing passwords remain valid until changed or reset. Email changes, resets, deactivation, and self-service password changes revoke active sessions. |
| D-024 | Normalize curriculum ownership without replacing historical IDs | `curricula -> subjects -> textbooks -> chapters/source chunks` is the authoritative ancestry. Existing Class 8 records are backfilled to fixed curriculum, subject, and textbook IDs; tests retain immutable scope labels. |
| D-025 | State Boards require a normalized state/curriculum identifier | A generic `state` board value is never sufficient by itself, preventing textbooks from unrelated State Boards from sharing a scope. |
| D-026 | Textbook upload and generation readiness are separate states | Admin PDF upload is private and verified. Generation is enabled only after approved extraction/indexing marks the book Ready and produces exact-book chapter chunks; no automatic chapter invention is allowed. |
| D-027 | Question patterns are per generation batch | Counts and marks for supported types are stored with each batch instead of enforcing one syllabus-wide distribution. Style is framing only unless an approved pattern corpus exists. |
| D-028 | PDF chapter detection requires Super Admin approval | Each uploaded PDF is verified and processed independently. Chapter candidates come only from extracted PDF content, never filenames. Super Admin may correct numbers, titles, and page ranges before a transaction creates chapters/source chunks. Checksum, source lineage, and scoped uniqueness make retries idempotent. A Ready source index is replaceable only while none of its chapters has been used for generation or configured with topics; academic records are never rewritten. |
| D-029 | Academic history is permanent and assignments are additive | Attempts, submitted answers, evaluations, marks, and published results remain in PostgreSQL unless an explicit future deletion policy is approved. Assigning an existing test adds eligible students without removing prior assignments or changing history. |
| D-030 | School details are optional profile metadata | School name and location may be added or edited without changing the student's identity, login credentials, curriculum history, assignments, attempts, or results. Existing profiles remain valid with null values. |
| D-031 | Historical assignments and attempts provide roster evidence | LSS-01 records a single evidenced teacher as active, multiple evidenced teachers as pending review, and zero evidenced teachers as unassigned. Roster records confer no account-management authority in this release. |
| D-032 | Each student has one active roster owner at most | LSS-03 requires reviewed legacy mappings before enforcing one row per student. Only Super Admin may confirm or transfer ownership. Teacher academic reads and writes require the current active roster link and ownership of the test. Students retain their own submitted history and published results. |
| D-033 | Public teacher registration is opt-in and activates immediately | The feature starts disabled. When enabled, it creates an active teacher and profile with an empty roster. The existing login flow issues sessions. Registration does not verify email ownership. |

## Approved lifecycle rules

- Generation batch: `queued -> generating -> completed|failed`.
- Question: `draft -> approved|rejected`; regeneration creates a replacement draft and preserves lineage.
- Test: `draft -> published`; published test content is immutable.
- Attempt: `in_progress -> submitted -> evaluation_in_progress -> evaluated -> result_published`.
- Image: `uploading -> ready|failed`; only ready images permit submission.
- Result: `draft -> published`; published results cannot be reopened.

## Curriculum boundary

- Class: 8, 9, 10, 11, or 12 in a configured curriculum.
- Board: CBSE, ICSE, or State Board with a required state/curriculum identifier.
- Subject, textbook, syllabus grouping, chapter, and optional topic come from
  normalized backend records and exact processed source ownership.
- Existing Class 8 Mathematics chapters and numbered sections remain those
  verified in `docs/IMPLEMENTATION_PLAN.md`.
- Unverified subtopics must be stored as disabled or omitted from selectable curriculum responses.
- Empty curricula may be configured, but cannot generate until real processed
  textbook content is supplied.

## Explicit exclusions

Do not implement a separate Admin portal, academic-year engine, class/batch
assignment, timers, scheduling, reusable question bank/search, Twist action,
result reopening, AI evaluation, automatic MCQ scoring, student-facing
reference answers, parent portal, payments/subscriptions, notifications,
adaptive learning, AI tutor, recommendations, predictive/advanced analytics,
native apps, or PDF paper generation/printing.

## Missing configuration and material

These do not block source implementation, but must be supplied before the relevant manual setup or live workflow:

- PostgreSQL connection URL.
- Session secret and cookie security settings.
- OpenAI API key and approved model; optional compatible base URL.
- S3-compatible endpoint, region, bucket, access key, secret key, and CORS policy.
- Concrete upload limits if defaults are not accepted.
- Pilot teacher/student account credentials or password hashes.
- Approved CBSE reference material. Until supplied, generation is labelled syllabus-grounded, not authoritatively CBSE-pattern-grounded.
- Actual licensed/approved textbooks and chapter boundaries for every intended
  Class 9-12, ICSE, and State Board curriculum. None are fabricated or shipped
  by this change, so those selections cannot generate yet.
- Teacher review of automatically detected chapter numbers, titles, and page
  ranges for every uploaded PDF. Detection is deliberately not treated as
  authoritative; only approval creates indexed chapter/source records.

## LSS-10 / LSS-11 teacher reporting

- Super Admin teacher reporting is read-only and reuses existing teacher endpoints.
- Registration filters and activity reporting use inclusive Asia/Kolkata calendar dates, matching the platform dashboard. Current roster counts remain independent of activity dates.
- Latest login is derived from the newest retained session creation timestamp. It may be unavailable if session records have been removed. Last activity is unavailable because requests are not tracked; this change does not introduce tracking or invent timestamps.
- Academic history is attributed to the teacher who owns the test, preserving historical attribution after any administrative student ownership change. Current student lists use existing roster relationships.
- No new schema, activation controls, transfers, or academic mutations are introduced.

## Default operational values

### LSS-14 / LSS-15 reporting boundaries

- Academic monitoring is Super Admin-only and read-only. It reads frozen test
  questions, submitted answers, teacher evaluations and results without
  granting Super Admin teacher mutation permissions.
- AI usage records individual provider attempts, including retries and
  regeneration. An operation identifier groups attempts without adding a
  second charge/count for the enclosing operation.
- Historical provider/model metadata cannot reconstruct historical token
  consumption, durations or costs. No synthetic usage backfill is performed.
- Costs are estimates in USD from operator-configured per-model prices; they
  are not billing records. Unconfigured pricing or absent provider token data
  remains unavailable, with coverage reported alongside known totals.
- Existing student/teacher dashboards, tenant ownership and academic grading
  remain unchanged. No billing, payment or usage-limiting behavior is added.

LSS-12/LSS-13 uses existing user status and audit events without schema changes.
Status transitions revoke sessions on both activation and deactivation. Generation
claims and final saves serialize with account changes, without holding an account
lock during provider calls. External provider work already sent cannot be cancelled
by this change; inactive-teacher output is rejected before persistence. Teacher
deactivation leaves ownership links intact so student access continues. Global
unassigned counts include pending/inactive relationships, but not active links to
deactivated teachers. Ownership transfers retain existing historical attribution.

Defaults are environment-configurable and documented in `.env.example`:

- Session lifetime: 8 hours.
- Short-answer maximum: 4,000 characters.
- Image maximum: 10 MiB per file, 10 pages per answer, 20 megapixels per image; accepted images are metadata-stripped and normalized to a configurable 3,000-pixel longest edge at configurable quality.
- Signed object URL lifetime: 15 minutes.
- Generation retry count: 2.
- Text autosave debounce: 750 ms.

These defaults do not alter academic rules and can be changed without schema changes.

LSS-17: user-chosen teacher registration and student replacement passwords use
a 7-character minimum and the existing 256-character maximum and complexity
rules. Super Admin provisioning retains its 16-character minimum. Temporary
student passwords remain securely generated at 16 characters. Existing hashes
and login/current-password length acceptance are preserved.
