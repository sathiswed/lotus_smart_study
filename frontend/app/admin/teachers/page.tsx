"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Empty, Notice, Pill, Spinner } from "@/components/Ui";
import { DateFilters, dateLabel, dateQuery, PAGE_SIZE, Pagination, typeNames } from "./shared";
import type { DateFilter, Page, Teacher } from "./shared";
import styles from "./teachers.module.css";
import { StatusControl } from "./StatusControl";

export default function TeachersPage() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [teacherType, setTeacherType] = useState("");
  const [sort, setSort] = useState("registration_date");
  const [order, setOrder] = useState("desc");
  const [dates, setDates] = useState<DateFilter>({ period: "all_time" });
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Page<Teacher>>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [success, setSuccess] = useState("");
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError("");
    const query = dateQuery(dates);
    query.set("limit", String(PAGE_SIZE)); query.set("offset", String(offset)); query.set("sort", sort); query.set("order", order);
    if (search) query.set("search", search);
    if (status) query.set("status", status);
    if (teacherType) query.set("teacher_type", teacherType);
    api<Page<Teacher>>(`/admin/teachers?${query}`, { signal: request.signal })
      .then(value => { if (!request.signal.aborted) setData(value); })
      .catch(caught => { if (!request.signal.aborted) setError(caught instanceof Error ? caught.message : "Teachers could not be loaded."); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [search, status, teacherType, sort, order, dates, offset, retry]);
  function submitSearch(event: FormEvent) { event.preventDefault(); setSearch(searchInput.trim()); setOffset(0); }
  return <div className={styles.stack}>
    {success && <Notice kind="success">{success}</Notice>}
    <header className="page-header"><div><p className="eyebrow">Super Admin</p><h1>Teachers</h1><p className="muted">Find teachers and review their profiles, students and academic activity.</p></div></header>
    <section className={`card ${styles.stack}`} aria-label="Teacher filters">
      <form className={styles.filters} onSubmit={submitSearch}>
        <label>Search teachers<input type="search" maxLength={200} value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="Name, email, mobile, institution or location" /></label>
        <button type="submit">Search</button>
      </form>
      <div className={styles.filters}>
        <label>Status<select value={status} onChange={event => { setStatus(event.target.value); setOffset(0); }}><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        <label>Teacher type<select value={teacherType} onChange={event => { setTeacherType(event.target.value); setOffset(0); }}><option value="">All types</option>{Object.entries(typeNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Sort by<select value={sort} onChange={event => { setSort(event.target.value); setOffset(0); }}><option value="registration_date">Registration date</option><option value="student_count">Student count</option><option value="test_count">Test count</option></select></label>
        <label>Order<select value={order} onChange={event => { setOrder(event.target.value); setOffset(0); }}><option value="desc">Descending</option><option value="asc">Ascending</option></select></label>
      </div>
      <DateFilters label="Registration period" value={dates} onChange={value => { setDates(value); setOffset(0); }} />
    </section>
    <section className="card" aria-busy={loading}>
      {loading ? <Spinner label="Loading teachers…" /> : error ? <><Notice kind="error">{error}</Notice><button className="secondary" onClick={() => setRetry(value => value + 1)}>Retry</button></> : data && <>
        {data.items.length ? <div className="table-wrap"><table className={styles.table} aria-label="Teachers">
          <thead><tr>{["Teacher", "Mobile", "Institution", "Students", "Tests", "Registered", "Last login", "Status", "Actions"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{data.items.map(teacher => <tr key={teacher.id}>
            <td><Link href={`/admin/teachers/${teacher.id}`}>{teacher.name}</Link><br /><span className="muted">{teacher.login_identifier}</span></td>
            <td>{teacher.profile?.mobile || "—"}</td><td>{teacher.profile?.school_name || "—"}</td>
            <td>{teacher.student_count ?? 0}</td><td>{teacher.test_count ?? 0}</td><td>{dateLabel(teacher.created_at)}</td><td>{dateLabel(teacher.last_login)}</td><td><Pill>{teacher.status}</Pill></td>
            <td><StatusControl teacher={teacher} onSaved={() => { setSuccess("Teacher status updated."); setRetry(v => v + 1); }} /></td>
          </tr>)}</tbody>
        </table></div> : <Empty>No teachers match these filters.</Empty>}
        <Pagination total={data.total} offset={offset} onChange={setOffset} />
        <p className="muted">Student and test counts are current all-time totals. Last login uses retained session records and may be unavailable after session cleanup.</p>
      </>}
    </section>
  </div>;
}
