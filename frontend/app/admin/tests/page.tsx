"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Empty, Notice, Pill, Spinner } from "@/components/Ui";
import { DateFilters, dateQuery, PAGE_SIZE, Pagination } from "../teachers/shared";
import type { DateFilter, Page } from "../teachers/shared";
import { TeacherPicker } from "../students/shared";
import type { TestSummary } from "./shared";
import styles from "../teachers/teachers.module.css";

const metrics = [["questions_generated", "Questions generated"], ["tests_created", "Tests created"], ["tests_published", "Published tests"], ["assignments", "Assignments"], ["submissions", "Submissions"], ["pending_evaluations", "Pending evaluations"], ["results_published", "Published results"]] as const;
type Listing = Page<TestSummary> & { kpis: Record<(typeof metrics)[number][0], number>; subjects: { id: string; title: string; class_level: number; board: string }[] };
export default function TestsPage() {
  const [dates, setDates] = useState<DateFilter>({ period: "all_time" });
  const [search, setSearch] = useState(""); const [teacher, setTeacher] = useState(""); const [level, setLevel] = useState(""); const [subject, setSubject] = useState(""); const [status, setStatus] = useState("");
  const [offset, setOffset] = useState(0); const [data, setData] = useState<Listing>(); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError("");
    const query = dateQuery(dates); query.set("search", search); query.set("limit", String(PAGE_SIZE)); query.set("offset", String(offset));
    if (teacher) query.set("teacher_id", teacher); if (level) query.set("class_level", level); if (subject) query.set("subject_id", subject); if (status) query.set("status", status);
    const timer = setTimeout(() => { api<Listing>(`/admin/tests?${query}`, { signal: request.signal })
      .then(value => { if (!request.signal.aborted) setData(value); }).catch(e => { if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Tests could not be loaded."); }).finally(() => { if (!request.signal.aborted) setLoading(false); }); }, 200);
    return () => { clearTimeout(timer); request.abort(); };
  }, [dates, search, teacher, level, subject, status, offset, retry]);
  return <div className={styles.stack}>
    <header className="page-header"><div><p className="eyebrow">Super Admin</p><h1>Tests &amp; Results</h1><p className="muted">Read-only academic monitoring across teachers.</p></div></header>
    <section className={`card ${styles.stack}`}><div className={styles.filters}>
      <label>Search tests<input type="search" maxLength={200} value={search} onChange={e => { setSearch(e.target.value); setOffset(0); }} /></label>
      <label>Class<select value={level} onChange={e => { setLevel(e.target.value); setSubject(""); setOffset(0); }}><option value="">All classes</option>{[8,9,10,11,12].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
      <label>Subject<select value={subject} onChange={e => { setSubject(e.target.value); setOffset(0); }}><option value="">All subjects</option>{data?.subjects.filter(s => !level || s.class_level === Number(level)).map(s => <option value={s.id} key={s.id}>{s.title} · {s.board.toUpperCase()} · Class {s.class_level}</option>)}</select></label>
      <label>Status<select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); }}><option value="">All statuses</option><option value="draft">Draft</option><option value="published">Published</option></select></label>
    </div><DateFilters value={dates} onChange={value => { setDates(value); setOffset(0); }} /><TeacherPicker value={teacher} onChange={value => { setTeacher(value); setOffset(0); }} /></section>
    {loading ? <Spinner label="Loading academic monitoring…" /> : error ? <><Notice kind="error">{error}</Notice><button onClick={() => setRetry(v => v + 1)}>Retry</button></> : data && <>
      <dl className={styles.metrics}>{metrics.map(([key,label]) => <div className="card" key={key}><dt>{label}</dt><dd>{data.kpis[key]}</dd></div>)}</dl>
      <p className="muted">Activity uses each event’s date. The directory uses test creation dates. Questions use teacher, class, subject and dates; test name and publication status do not apply to generated questions. Pending evaluations reflect the current state of submissions made in this period.</p>
      <section className="card">{data.items.length ? <div className="table-wrap"><table className={styles.table}><thead><tr>{["Test", "Teacher", "Class / subject", "Chapter", "Marks", "Assigned", "Completed", "Status"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{data.items.map(test => <tr key={test.id}>
        <td><Link href={`/admin/tests/${test.id}`}>{test.title}</Link></td><td><Link href={`/admin/teachers/${test.teacher_id}`}>{test.teacher_name}</Link></td><td>Class {test.class_level}<br />{test.subject}</td><td>{test.chapter}</td><td>{test.total_marks}</td><td>{test.assigned_count}</td><td>{test.completed_count}</td><td><Pill>{test.status}</Pill></td>
      </tr>)}</tbody></table></div> : <Empty>No tests match these filters.</Empty>}<Pagination total={data.total} offset={offset} onChange={setOffset} /><p className="muted">Assigned/completed counts cover the test’s entire history. Completed means a student submitted their attempt.</p></section>
    </>}
  </div>;
}
