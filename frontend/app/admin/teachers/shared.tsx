"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Notice } from "@/components/Ui";
import styles from "./teachers.module.css";

export type Period = "today" | "yesterday" | "last_7_days" | "last_30_days" | "all_time" | "custom";
export type DateFilter = { period: Period; start_date?: string; end_date?: string };
export type Page<T> = { items: T[]; total: number; limit: number; offset: number };
export type Teacher = {
  id: string; name: string; login_identifier: string; status: string; created_at: string;
  last_login: string | null; last_activity: string | null; student_count?: number; test_count?: number;
  profile: { mobile: string | null; teacher_type: string | null; school_name: string | null;
    location: string | null; classes_handled: number[] | null; subjects_handled: string[] | null } | null;
};
export const typeNames: Record<string, string> = {
  school_teacher: "School Teacher", tuition_teacher: "Tuition Teacher", independent_tutor: "Independent Tutor",
};
export const PAGE_SIZE = 25;
export function dateLabel(value: string | null | undefined) {
  return value ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(value)) : "Not available";
}
export function dateQuery(filter: DateFilter) {
  const query = new URLSearchParams({ period: filter.period });
  if (filter.period === "custom" && filter.start_date && filter.end_date) {
    query.set("start_date", filter.start_date); query.set("end_date", filter.end_date);
  }
  return query;
}
export function DateFilters({ value, onChange, label = "Activity period" }: { value: DateFilter; onChange: (value: DateFilter) => void; label?: string }) {
  const [period, setPeriod] = useState<Period>(value.period);
  const [start, setStart] = useState(value.start_date ?? "");
  const [end, setEnd] = useState(value.end_date ?? "");
  const [error, setError] = useState("");
  function apply(event: FormEvent) {
    event.preventDefault();
    if (!start || !end || start > end) { setError("Choose a start date on or before the end date."); return; }
    setError(""); onChange({ period: "custom", start_date: start, end_date: end });
  }
  return <div><form className={styles.filters} onSubmit={apply}>
    <label>{label}<select value={period} onChange={event => {
      const next = event.target.value as Period; setPeriod(next); setError("");
      if (next !== "custom") onChange({ period: next });
    }}>
      <option value="today">Today</option><option value="yesterday">Yesterday</option>
      <option value="last_7_days">Last 7 Days</option><option value="last_30_days">Last 30 Days</option>
      <option value="all_time">All Time</option><option value="custom">Custom Date Range</option>
    </select></label>
    {period === "custom" && <><label>Start date<input type="date" required value={start} onChange={event => setStart(event.target.value)} /></label>
      <label>End date<input type="date" required value={end} onChange={event => setEnd(event.target.value)} /></label><button type="submit">Apply dates</button></>}
  </form>{error && <Notice kind="error">{error}</Notice>}<p className="muted">Calendar dates use Asia/Kolkata.</p></div>;
}
export function Pagination({ total, offset, onChange }: { total: number; offset: number; onChange: (offset: number) => void }) {
  return <nav className={styles.pagination} aria-label="Pagination">
    <span>{total === 0 ? "0 records" : offset >= total ? `No records on this page (${total} total)` : `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} of ${total}`}</span>
    <button type="button" className="secondary" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - PAGE_SIZE))}>Previous</button>
    <button type="button" className="secondary" disabled={offset + PAGE_SIZE >= total} onClick={() => onChange(offset + PAGE_SIZE)}>Next</button>
  </nav>;
}
