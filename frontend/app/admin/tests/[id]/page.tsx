"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import { Empty, Notice, Pill, Spinner } from "@/components/Ui";
import { dateLabel, PAGE_SIZE, Pagination } from "../../teachers/shared";
import type { Page } from "../../teachers/shared";
import { QuestionView } from "../shared";
import type { Question, TestSummary } from "../shared";
import styles from "../../teachers/teachers.module.css";

type Detail = { test: TestSummary; questions: Question[] };
type Submission = { id: string; student_id: string; student_name: string; status: string; submitted_at: string; result_status: string | null; awarded_total: string | number | null; max_total: string | number | null; published_at: string | null };
export default function TestDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Detail>(); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [retry, setRetry] = useState(0);
  const [submissions, setSubmissions] = useState<Page<Submission>>(); const [rowsLoading, setRowsLoading] = useState(true); const [rowsError, setRowsError] = useState(""); const [rowsRetry, setRowsRetry] = useState(0); const [offset, setOffset] = useState(0);
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError("");
    api<Detail>(`/admin/tests/${id}`, { signal: request.signal }).then(value => { if (!request.signal.aborted) setData(value); }).catch(e => { if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Test could not be loaded."); }).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [id, retry]);
  useEffect(() => {
    const request = new AbortController(); setRowsLoading(true); setRowsError("");
    api<Page<Submission>>(`/admin/tests/${id}/submissions?limit=${PAGE_SIZE}&offset=${offset}`, { signal: request.signal }).then(value => { if (!request.signal.aborted) setSubmissions(value); }).catch(e => { if (!request.signal.aborted) setRowsError(e instanceof Error ? e.message : "Submissions could not be loaded."); }).finally(() => { if (!request.signal.aborted) setRowsLoading(false); });
    return () => request.abort();
  }, [id, offset, rowsRetry]);
  return <div className={styles.stack}>
    <header><Link href="/admin/tests">All tests</Link><h1>Test details</h1><p className="muted">Questions, submissions, evaluations and results are read-only.</p></header>
    {loading ? <Spinner /> : error ? <><Notice kind="error">{error}</Notice><button onClick={() => setRetry(v => v + 1)}>Retry</button></> : data && <>
      <section className="card"><h2>{data.test.title}</h2><Pill>{data.test.status}</Pill><p><Link href={`/admin/teachers/${data.test.teacher_id}`}>{data.test.teacher_name}</Link> · Class {data.test.class_level} · {data.test.subject} · {data.test.chapter}</p>
        <p>{data.test.total_marks} marks · {data.test.assigned_count} assigned · {data.test.completed_count} submitted</p><p className="muted">Created {dateLabel(data.test.created_at)} · Published {dateLabel(data.test.published_at)}</p><p style={{ whiteSpace: "pre-wrap" }}>{data.test.instructions}</p>
      </section>
      <section className="card"><h2>Student submissions</h2>{rowsLoading ? <Spinner /> : rowsError ? <><Notice kind="error">{rowsError}</Notice><button onClick={() => setRowsRetry(v => v + 1)}>Retry</button></> : submissions && <>
        {submissions.items.length ? <div className="table-wrap"><table className={styles.table}><thead><tr>{["Student", "Submitted", "Status", "Marks", "Result", "Details"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{submissions.items.map(row => <tr key={row.id}>
          <td><Link href={`/admin/students/${row.student_id}`}>{row.student_name}</Link></td><td>{dateLabel(row.submitted_at)}</td><td><Pill>{row.status}</Pill></td><td>{row.awarded_total === null ? "Not finalized" : `${row.awarded_total} / ${row.max_total}`}</td><td>{row.result_status ? <><Pill>{row.result_status}</Pill><br />{dateLabel(row.published_at)}</> : "Not finalized"}</td><td><Link href={`/admin/tests/${id}/submissions/${row.id}`}>View answers &amp; evaluation</Link></td>
        </tr>)}</tbody></table></div> : <Empty>No submitted attempts yet.</Empty>}<Pagination total={submissions.total} offset={offset} onChange={setOffset} />
      </>}</section>
      <section className={styles.stack}><h2>Test questions</h2>{data.questions.length ? data.questions.map(question => <QuestionView key={question.id} question={question} />) : <Empty>No questions in this test.</Empty>}</section>
    </>}
  </div>;
}
