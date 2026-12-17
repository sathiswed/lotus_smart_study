"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import { Notice, Pill, Spinner } from "@/components/Ui";
import { dateLabel } from "../../../../teachers/shared";
import { QuestionView } from "../../../shared";
import type { Question } from "../../../shared";
import styles from "../../../../teachers/teachers.module.css";

type Sheet = { attempt_id: string; status: string; submitted_at: string; test: { id: string; title: string; total_marks: number }; student: { id: string; name: string }; result: { status: string; awarded_total: string | number; max_total: string | number; percentage: string | number; published_at: string | null; overall_comment: string | null } | null; questions: Question[] };
export default function SubmissionPage() {
  const { id, attemptId } = useParams<{ id: string; attemptId: string }>();
  const [data, setData] = useState<Sheet>(); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError("");
    api<Sheet>(`/admin/tests/${id}/submissions/${attemptId}`, { signal: request.signal }).then(value => { if (!request.signal.aborted) setData(value); }).catch(e => { if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Submission could not be loaded."); }).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [id, attemptId, retry]);
  return <div className={styles.stack}><header><Link href={`/admin/tests/${id}`}>Back to test</Link><h1>Submission &amp; evaluation</h1><p className="muted">Read-only student answers and teacher marking.</p></header>
    {loading ? <Spinner /> : error ? <><Notice kind="error">{error}</Notice><button onClick={() => setRetry(v => v + 1)}>Retry</button></> : data && <>
      <section className="card"><h2>{data.test.title}</h2><p><Link href={`/admin/students/${data.student.id}`}>{data.student.name}</Link> · {dateLabel(data.submitted_at)}</p><Pill>{data.status}</Pill>
        {data.result ? <><h3>Result</h3><Pill>{data.result.status}</Pill><p>{data.result.awarded_total} / {data.result.max_total} marks · {data.result.percentage}%</p><p>Published {dateLabel(data.result.published_at)}</p><p style={{ whiteSpace: "pre-wrap" }}>{data.result.overall_comment || "No overall feedback."}</p></> : <p>Result not finalized.</p>}
      </section>
      {data.questions.map(question => <QuestionView key={question.id} question={question} submission />)}
      <button className="secondary" onClick={() => setRetry(v => v + 1)}>Refresh records and image links</button>
    </>}
  </div>;
}
