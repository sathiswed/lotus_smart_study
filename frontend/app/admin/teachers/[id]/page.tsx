"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import { Empty, Notice, Pill, Spinner } from "@/components/Ui";
import { DateFilters, dateLabel, dateQuery, PAGE_SIZE, Pagination, typeNames } from "../shared";
import type { DateFilter, Page, Teacher } from "../shared";
import styles from "../teachers.module.css";
import { StatusControl } from "../StatusControl";

const metrics = [
  ["questions_generated", "Questions generated"], ["tests_created", "Tests created"], ["tests_published", "Tests published"],
  ["assignments", "Student assignments"], ["submissions", "Student submissions"], ["pending_evaluations", "Pending evaluations"], ["results_published", "Results published"],
] as const;
const studentMetrics = [["total_students", "Total students"], ["active_students", "Active students"], ["inactive_students", "Inactive students"]] as const;
type Metric = (typeof metrics)[number][0] | (typeof studentMetrics)[number][0];
type Detail = { teacher: Teacher; kpis: Record<Metric, number>; range: { start_date: string | null; end_date: string | null; timezone: string } };
type Tab = "overview" | "students" | "tests" | "submissions" | "results";
type Student = { id: string; name: string; login_identifier: string; status: string; created_at: string;
  profile: { email: string | null; mobile: string | null; school_name: string | null; school_location: string | null; class_level: number } | null;
  ownership: { status: string; linked_at: string } | null };
type Test = { id: string; title: string; status: string; total_marks: number; created_at: string; published_at: string | null;
  board: string; class_level: number; subject: string; assignment_count: number; submission_count: number };
type Submission = { id: string; test_id: string; test_title: string; student_id: string; student_name: string; status: string;
  submitted_at: string; result_id: string | null; result_status: string | null; awarded_total: number | string | null;
  max_total: number | string | null; percentage: number | string | null; published_at: string | null; overall_comment: string | null };
type Rows = Page<Student | Test | Submission>;
const tabs: Tab[] = ["overview", "students", "tests", "submissions", "results"];
const tabLabel = (tab: Tab) => tab[0].toUpperCase() + tab.slice(1);

function AcademicTable({ tab, rows }: { tab: Exclude<Tab, "overview">; rows: Rows["items"] }) {
  if (!rows.length) return <Empty>No {tab} in this period.</Empty>;
  if (tab === "students") return <div className="table-wrap"><table className={styles.table} aria-label="Teacher students">
    <thead><tr>{["Student", "Class", "Mobile", "School", "Status", "Relationship", "Registered"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{(rows as Student[]).map(row => <tr key={row.id}>
      <td>{row.name}<br /><span className="muted">{row.login_identifier}</span></td><td>{row.profile?.class_level ?? "—"}</td><td>{row.profile?.mobile || "—"}</td>
      <td>{row.profile?.school_name || "—"}<br /><span className="muted">{row.profile?.school_location}</span></td><td><Pill>{row.status}</Pill></td>
      <td>{row.ownership?.status || "—"}</td><td>{dateLabel(row.created_at)}</td>
    </tr>)}</tbody>
  </table></div>;
  if (tab === "tests") return <div className="table-wrap"><table className={styles.table} aria-label="Teacher test history">
    <thead><tr>{["Test", "Curriculum", "Status", "Marks", "Assignments", "Submissions", "Created", "Published"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{(rows as Test[]).map(row => <tr key={row.id}>
      <td>{row.title}</td><td>{row.board?.toUpperCase()} · Class {row.class_level}<br />{row.subject}</td><td><Pill>{row.status}</Pill></td>
      <td>{row.total_marks}</td><td>{row.assignment_count}</td><td>{row.submission_count}</td><td>{dateLabel(row.created_at)}</td><td>{dateLabel(row.published_at)}</td>
    </tr>)}</tbody>
  </table></div>;
  return <div className="table-wrap"><table className={styles.table} aria-label={`Teacher ${tab}`}>
    <thead><tr>{["Student", "Test", "Status", "Submitted", "Marks", "Result", "Published", "Feedback"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{(rows as Submission[]).map(row => <tr key={row.id}>
      <td>{row.student_name}</td><td>{row.test_title}</td><td><Pill>{row.status}</Pill></td><td>{dateLabel(row.submitted_at)}</td>
      <td>{row.awarded_total !== null ? <>{row.awarded_total} / {row.max_total}{row.percentage !== null && <><br />{row.percentage}%</>}</> : "—"}</td>
      <td>{row.result_status ? <Pill>{row.result_status}</Pill> : "Not finalized"}</td><td>{dateLabel(row.published_at)}</td><td className={styles.feedback}>{row.overall_comment || "—"}</td>
    </tr>)}</tbody>
  </table></div>;
}

export default function TeacherDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const [dates, setDates] = useState<DateFilter>({ period: "all_time" });
  const [tab, setTab] = useState<Tab>("overview");
  const [offset, setOffset] = useState(0);
  const [detail, setDetail] = useState<Detail>();
  const [rows, setRows] = useState<Rows>();
  const [loading, setLoading] = useState(true);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [error, setError] = useState("");
  const [rowsError, setRowsError] = useState("");
  const [retry, setRetry] = useState(0);
  const [success, setSuccess] = useState("");
  const [rowsRetry, setRowsRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError("");
    api<Detail>(`/admin/teachers/${id}?${dateQuery(dates)}`, { signal: request.signal })
      .then(value => { if (!request.signal.aborted) setDetail(value); })
      .catch(caught => { if (!request.signal.aborted) setError(caught instanceof Error ? caught.message : "Teacher details could not be loaded."); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [id, dates, retry]);
  useEffect(() => {
    if (tab === "overview") return;
    const request = new AbortController(); setRowsLoading(true); setRowsError("");
    const query = dateQuery(dates); query.set("limit", String(PAGE_SIZE)); query.set("offset", String(offset));
    api<Rows>(`/admin/teachers/${id}/${tab}?${query}`, { signal: request.signal })
      .then(value => { if (!request.signal.aborted) setRows(value); })
      .catch(caught => { if (!request.signal.aborted) setRowsError(caught instanceof Error ? caught.message : "Records could not be loaded."); })
      .finally(() => { if (!request.signal.aborted) setRowsLoading(false); });
    return () => request.abort();
  }, [id, dates, tab, offset, rowsRetry]);
  return <div className={styles.stack}>
    {success && <Notice kind="success">{success}</Notice>}
    <header className="page-header"><div><Link href="/admin/teachers">← All teachers</Link><h1>Teacher details</h1><p className="muted">Read-only account and academic records.</p></div></header>
    <section className="card"><DateFilters value={dates} onChange={value => { setDates(value); setOffset(0); }} /></section>
    {loading ? <Spinner label="Loading teacher details…" /> : error ? <><Notice kind="error">{error}</Notice><button className="secondary" onClick={() => setRetry(value => value + 1)}>Retry</button></> : detail && <>
      <section className="card"><h2>{detail.teacher.name}</h2><p>{detail.teacher.login_identifier} <Pill>{detail.teacher.status}</Pill></p>
        <StatusControl teacher={detail.teacher} onSaved={() => { setSuccess("Teacher status updated."); setRetry(v => v + 1); }} />
        <p className="muted">{detail.range.start_date && detail.range.end_date ? `${detail.range.start_date} – ${detail.range.end_date}` : "All time"} · {detail.range.timezone}</p>
      </section>
      <nav className={styles.tabs} aria-label="Teacher detail sections">{tabs.map(value => <button type="button" key={value} className="secondary" aria-pressed={tab === value} onClick={() => { if (tab === value) return; setRows(undefined); setRowsLoading(value !== "overview"); setTab(value); setOffset(0); }}>{tabLabel(value)}</button>)}</nav>
      {tab === "overview" ? <>
        <section className="card"><h2>Profile information</h2><dl className={styles.profile}>
          {[
            ["Mobile", detail.teacher.profile?.mobile], ["Teacher type", typeNames[detail.teacher.profile?.teacher_type ?? ""] ?? detail.teacher.profile?.teacher_type],
            ["Institution", detail.teacher.profile?.school_name], ["Location", detail.teacher.profile?.location],
            ["Classes handled", detail.teacher.profile?.classes_handled?.join(", ")], ["Subjects handled", detail.teacher.profile?.subjects_handled?.join(", ")],
            ["Registered", dateLabel(detail.teacher.created_at)], ["Last login", dateLabel(detail.teacher.last_login)], ["Last activity", dateLabel(detail.teacher.last_activity)],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "Not provided"}</dd></div>)}
        </dl><p className="muted">Last login reflects retained session records. Last activity is not tracked by the current application.</p></section>
        <section><h2>Current student roster</h2><p className="muted">Current ownership totals across all dates.</p><dl className={styles.metrics}>{studentMetrics.map(([key, label]) => <div className="card" key={key}><dt>{label}</dt><dd>{detail.kpis[key]}</dd></div>)}</dl></section>
        <section><h2>Activity in selected period</h2><dl className={styles.metrics}>{metrics.map(([key, label]) => <div className="card" key={key}><dt>{label}</dt><dd>{detail.kpis[key]}</dd></div>)}</dl><p className="muted">Pending evaluations reflect the current status of submissions made during the selected period.</p></section>
      </> : <section className="card" aria-busy={rowsLoading}>
        <h2>{tabLabel(tab)}</h2><p className="muted">{tab === "students" ? "Current teacher roster, filtered by student registration date." : tab === "tests" ? "Teacher-owned test history, filtered by test creation date." : tab === "submissions" ? "Submissions to teacher-owned tests, filtered by submission date." : "Published results for teacher-owned tests, filtered by publication date."}</p>
        {rowsLoading ? <Spinner label={`Loading ${tab}…`} /> : rowsError ? <><Notice kind="error">{rowsError}</Notice><button className="secondary" onClick={() => setRowsRetry(value => value + 1)}>Retry</button></> : rows && <><AcademicTable tab={tab} rows={rows.items} /><Pagination total={rows.total} offset={offset} onChange={setOffset} /></>}
      </section>}
    </>}
  </div>;
}
