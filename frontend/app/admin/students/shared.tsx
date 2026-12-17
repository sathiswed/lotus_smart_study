"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Notice, Spinner } from "@/components/Ui";
import { Pagination, PAGE_SIZE } from "../teachers/shared";
import type { Page, Teacher } from "../teachers/shared";

export type Student = {
  id: string; name: string; login_identifier: string; status: string; created_at: string;
  profile: { email: string | null; mobile: string | null; class_level: number; school_name: string | null; school_location: string | null } | null;
  ownership: { teacher_id: string; teacher_name: string | null; teacher_status: string; status: string; linked_at: string; provenance: string } | null;
};
export function Owner({ student }: { student: Student }) {
  return student.ownership ? <><Link href={`/admin/teachers/${student.ownership.teacher_id}`}>{student.ownership.teacher_name || "Teacher"}</Link><br /><small>{student.ownership.status} relationship · {student.ownership.teacher_status} account</small></> : <>Unassigned</>;
}
export function TeacherPicker({ value, onChange, activeOnly = false }: { value: string; onChange: (id: string) => void; activeOnly?: boolean }) {
  const [search, setSearch] = useState(""); const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Page<Teacher>>(); const [error, setError] = useState("");
  const [loading, setLoading] = useState(true); const [retry, setRetry] = useState(0);
  const [selectedName, setSelectedName] = useState("");
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError("");
    const query = new URLSearchParams({ search, limit: String(PAGE_SIZE), offset: String(offset) });
    if (activeOnly) query.set("status", "active");
    const timer = setTimeout(() => {
      api<Page<Teacher>>(`/admin/teachers?${query}`, { signal: request.signal }).then(d => { if (!request.signal.aborted) setData(d); })
        .catch(e => { if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Could not load teachers."); })
        .finally(() => { if (!request.signal.aborted) setLoading(false); });
    }, 200);
    return () => { clearTimeout(timer); request.abort(); };
  }, [search, offset, activeOnly, retry]);
  return <fieldset><legend>{activeOnly ? "Choose an active teacher" : "Filter by teacher"}</legend>
    <label>Find teacher<input type="search" maxLength={200} value={search} onChange={e => { setSearch(e.target.value); setOffset(0); }} /></label>
    {value && <p>Selected: {selectedName || "Teacher selected"} <button type="button" className="secondary" onClick={() => { onChange(""); setSelectedName(""); }}>Clear</button></p>}
    {loading ? <Spinner /> : error ? <><Notice kind="error">{error}</Notice><button type="button" onClick={() => setRetry(v => v + 1)}>Retry</button></> : data && <>
      <label>Teacher<select value={data.items.some(t => t.id === value) ? value : ""} onChange={e => { onChange(e.target.value); setSelectedName(data.items.find(t => t.id === e.target.value)?.name || ""); }}>
        <option value="">{data.items.length ? "Choose teacher" : "No matching teachers"}</option>
        {data.items.map(t => <option key={t.id} value={t.id}>{t.name} ({t.login_identifier})</option>)}
      </select></label><Pagination total={data.total} offset={offset} onChange={setOffset} />
    </>}
  </fieldset>;
}
