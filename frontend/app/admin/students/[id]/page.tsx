"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api, json } from "@/lib/api";
import { Empty, Notice, Pill, Spinner } from "@/components/Ui";
import { dateLabel, PAGE_SIZE, Pagination } from "../../teachers/shared";
import type { Page } from "../../teachers/shared";
import { Owner, TeacherPicker } from "../shared";
import type { Student } from "../shared";
import styles from "../../teachers/teachers.module.css";

type Kind = "tests" | "submissions" | "results";
type History = { id: string; title: string; teacher_id: string; teacher_name: string; status: string;
  total_marks?: number; assigned_at?: string; submitted_at?: string; published_at?: string | null;
  awarded_total?: number | string | null; max_total?: number | string | null; overall_comment?: string | null };
export default function StudentDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const [student, setStudent] = useState<Student>(); const [loading, setLoading] = useState(true);
  const [error, setError] = useState(""); const [retry, setRetry] = useState(0); const [success, setSuccess] = useState("");
  const [kind, setKind] = useState<Kind>("tests"); const [offset, setOffset] = useState(0);
  const [history, setHistory] = useState<Page<History>>(); const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState(""); const [historyRetry, setHistoryRetry] = useState(0);
  const [teacher, setTeacher] = useState(""); const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false); const [saveError, setSaveError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError("");
    api<{ student: Student }>(`/admin/students/${id}`, { signal: request.signal }).then(d => { if (!request.signal.aborted) setStudent(d.student); })
      .catch(e => { if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Student could not be loaded."); }).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [id, retry]);
  useEffect(() => {
    const request = new AbortController(); setHistoryLoading(true); setHistoryError("");
    api<Page<History>>(`/admin/students/${id}/history/${kind}?limit=${PAGE_SIZE}&offset=${offset}`, { signal: request.signal })
      .then(d => { if (!request.signal.aborted) setHistory(d); }).catch(e => { if (!request.signal.aborted) setHistoryError(e instanceof Error ? e.message : "History could not be loaded."); }).finally(() => { if (!request.signal.aborted) setHistoryLoading(false); });
    return () => request.abort();
  }, [id, kind, offset, historyRetry]);
  return <div className={styles.stack}>
    <header><Link href="/admin/students">All students</Link><h1>Student details</h1></header>
    {success && <Notice kind="success">{success}</Notice>}
    {loading ? <Spinner /> : error ? <><Notice kind="error">{error}</Notice><button onClick={() => setRetry(v => v + 1)}>Retry</button></> : student && <>
      <section className="card"><h2>{student.name}</h2><Pill>{student.status}</Pill><dl className={styles.profile}>
        {[["Email", student.profile?.email], ["Login ID", student.login_identifier], ["Mobile", student.profile?.mobile], ["Class", student.profile?.class_level], ["School", student.profile?.school_name], ["Location", student.profile?.school_location], ["Registered", dateLabel(student.created_at)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? "Not provided"}</dd></div>)}
      </dl></section>
      <section className="card"><h2>Teacher ownership</h2><Owner student={student} />
        {student.ownership && <p className="muted">Linked {dateLabel(student.ownership.linked_at)} · {student.ownership.provenance}</p>}
        <p>Profile and academic records are read-only. Ownership changes preserve history. Existing work remains attributed to its original teacher; a transfer changes which teacher can manage the student and their ongoing work.</p>
        <button onClick={() => { setTeacher(""); setReason(""); setSaveError(""); dialog.current?.showModal(); }}>{student.ownership ? "Transfer / resolve ownership" : "Assign teacher"}</button>
      </section>
      <dialog ref={dialog} aria-label="Confirm student ownership" onCancel={e => { if (saving) e.preventDefault(); }}>
        <form className="stack" onSubmit={async e => {
          e.preventDefault(); setSaving(true); setSaveError("");
          try { await api(`/admin/students/${id}/ownership`, { method: "PUT", body: json({ teacher_id: teacher, expected_teacher_id: student.ownership?.teacher_id ?? null, reason }) });
            dialog.current?.close(); setSuccess("Student ownership updated and recorded in the audit log."); setRetry(v => v + 1);
          } catch (caught) { setSaveError(caught instanceof Error ? caught.message : "Ownership could not be changed."); } finally { setSaving(false); }
        }}>
          <h2>Change ownership for {student.name}?</h2><p>Current owner: <Owner student={student} /></p>
          <TeacherPicker value={teacher} onChange={setTeacher} activeOnly />
          <label>Reason<textarea required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
          {saveError && <Notice kind="error">{saveError}</Notice>}
          <button disabled={saving || !teacher || !reason.trim()}>{saving ? "Saving…" : "Confirm ownership change"}</button>
          <button type="button" className="secondary" disabled={saving} onClick={() => dialog.current?.close()}>Cancel</button>
        </form>
      </dialog>
      <nav className={styles.tabs} aria-label="Student academic history">{(["tests", "submissions", "results"] as const).map(k => <button type="button" className="secondary" aria-pressed={kind === k} key={k} onClick={() => { if (kind === k) return; setHistory(undefined); setHistoryLoading(true); setKind(k); setOffset(0); }}>{k === "tests" ? "Assigned tests" : k === "results" ? "Published results" : "Submissions"}</button>)}</nav>
      <section className="card" aria-busy={historyLoading}>{historyLoading ? <Spinner /> : historyError ? <><Notice kind="error">{historyError}</Notice><button onClick={() => setHistoryRetry(v => v + 1)}>Retry</button></> : history && <>
        {history.items.length ? <div className="table-wrap"><table className={styles.table}><thead><tr>{["Test", "Teacher", "Status", "Date", "Marks", "Feedback"].map(x => <th scope="col" key={x}>{x}</th>)}</tr></thead><tbody>{history.items.map(h => <tr key={h.id}>
          <td>{h.title}</td><td><Link href={`/admin/teachers/${h.teacher_id}`}>{h.teacher_name}</Link></td><td><Pill>{h.status}</Pill></td><td>{dateLabel(kind === "tests" ? h.assigned_at : kind === "results" ? h.published_at : h.submitted_at)}</td>
          <td>{kind === "tests" ? h.total_marks : h.awarded_total != null ? `${h.awarded_total} / ${h.max_total}` : "Not finalized"}</td><td className={styles.feedback}>{h.overall_comment || "—"}</td>
        </tr>)}</tbody></table></div> : <Empty>No {kind} found.</Empty>}<Pagination total={history.total} offset={offset} onChange={setOffset} />
      </>}</section>
    </>}
  </div>;
}
