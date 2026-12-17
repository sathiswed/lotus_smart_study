"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Notice, Spinner, Empty, Pill } from "@/components/Ui";
import { dateLabel, PAGE_SIZE, Pagination } from "../teachers/shared";
import type { Page } from "../teachers/shared";
import { Owner, TeacherPicker } from "./shared";
import type { Student } from "./shared";
import styles from "../teachers/teachers.module.css";

type Listing = Page<Student> & { kpis: Record<"total_students" | "active_students" | "inactive_students" | "unassigned_students", number> };
const metrics = [["total_students", "Total students"], ["active_students", "Active students"], ["inactive_students", "Inactive students"], ["unassigned_students", "Unassigned / unresolved"]] as const;
export default function StudentsPage() {
  const [search, setSearch] = useState(""); const [status, setStatus] = useState(""); const [level, setLevel] = useState("");
  const [teacher, setTeacher] = useState(""); const [unassigned, setUnassigned] = useState(false);
  const [offset, setOffset] = useState(0); const [data, setData] = useState<Listing>();
  const [error, setError] = useState(""); const [loading, setLoading] = useState(true); const [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError("");
    const query = new URLSearchParams({ search, limit: String(PAGE_SIZE), offset: String(offset) });
    if (status) query.set("status", status); if (level) query.set("class_level", level); if (teacher) query.set("teacher_id", teacher); if (unassigned) query.set("unassigned", "true");
    const timer = setTimeout(() => { api<Listing>(`/admin/students?${query}`, { signal: request.signal })
      .then(d => { if (!request.signal.aborted) setData(d); }).catch(e => { if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Students could not be loaded."); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); }); }, 200);
    return () => { clearTimeout(timer); request.abort(); };
  }, [search, status, level, teacher, unassigned, offset, retry]);
  return <div className={styles.stack}>
    <header className="page-header"><div><p className="eyebrow">Super Admin</p><h1>Students</h1><p>Global student profiles and ownership.</p></div></header>
    {data && <><dl className={styles.metrics}>{metrics.map(([key, label]) => <div className="card" key={key}><dt>{label}</dt><dd>{data.kpis[key]}</dd></div>)}</dl><p className="muted">Platform-wide current totals, independent of filters. Unresolved includes pending or inactive ownership links.</p></>}
    <section className={`card ${styles.stack}`}><div className={styles.filters}>
      <label>Search<input type="search" maxLength={200} value={search} placeholder="Name, email, mobile or school" onChange={e => { setSearch(e.target.value); setOffset(0); }} /></label>
      <label>Class<select value={level} onChange={e => { setLevel(e.target.value); setOffset(0); }}><option value="">All classes</option>{[8,9,10,11,12].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
      <label>Status<select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); }}><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
      <label><input type="checkbox" checked={unassigned} onChange={e => { setUnassigned(e.target.checked); setOffset(0); }} />Unassigned / unresolved only</label>
    </div><TeacherPicker value={teacher} onChange={id => { setTeacher(id); setOffset(0); }} /></section>
    <section className="card" aria-busy={loading}>{loading ? <Spinner /> : error ? <><Notice kind="error">{error}</Notice><button onClick={() => setRetry(v => v + 1)}>Retry</button></> : data && <>
      {data.items.length ? <div className="table-wrap"><table className={styles.table}><thead><tr>{["Student / email", "Mobile", "Class", "School", "Teacher", "Registered", "Status"].map(x => <th key={x} scope="col">{x}</th>)}</tr></thead><tbody>{data.items.map(s => <tr key={s.id}>
        <td><Link href={`/admin/students/${s.id}`}>{s.name}</Link><br />{s.profile?.email || "Email not supplied"}</td><td>{s.profile?.mobile || "—"}</td><td>{s.profile?.class_level ?? "—"}</td><td>{s.profile?.school_name || "—"}<br />{s.profile?.school_location}</td><td><Owner student={s} /></td><td>{dateLabel(s.created_at)}</td><td><Pill>{s.status}</Pill></td>
      </tr>)}</tbody></table></div> : <Empty>No matching students.</Empty>}<Pagination total={data.total} offset={offset} onChange={setOffset} />
    </>}</section>
  </div>;
}
