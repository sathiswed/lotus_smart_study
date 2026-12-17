"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { FormEvent } from "react";
import { Empty, Notice, Pill, Spinner } from "@/components/Ui";
import { api, ApiError } from "@/lib/api";
import styles from "./admin.module.css";

const periods = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["last_7_days", "Last 7 Days"],
  ["last_30_days", "Last 30 Days"],
  ["all_time", "All Time"],
  ["custom", "Custom Date Range"],
] as const;
type Period = (typeof periods)[number][0];
type Granularity = "day" | "month";
type Filter = { period: Period; startDate?: string; endDate?: string };

const accountMetrics = [
  ["total_teachers", "Registered teachers"],
  ["active_teachers", "Active teachers"],
  ["inactive_teachers", "Inactive teachers"],
  ["total_students", "Registered students"],
  ["active_students", "Active students"],
  ["inactive_students", "Inactive students"],
] as const;
const activityMetrics = [
  ["new_teachers", "New teachers"],
  ["questions_generated", "Questions generated"],
  ["tests_created", "Tests created"],
  ["tests_published", "Tests published"],
  ["assignments", "Test assignments"],
  ["submissions", "Student submissions"],
  ["pending_evaluations", "Pending evaluations"],
  ["awaiting_result_publication", "Evaluated, awaiting publication"],
  ["results_published", "Results published"],
] as const;
const registrationSeries = [
  { key: "teachers_registered", label: "Teachers", tone: "blue" },
  { key: "students_registered", label: "Students", tone: "teal" },
] as const;
const testSeries = [
  { key: "tests_created", label: "Tests created", tone: "blue" },
  { key: "tests_published", label: "Tests published", tone: "teal" },
  { key: "submissions", label: "Submissions", tone: "violet" },
  { key: "results_published", label: "Results published", tone: "amber" },
] as const;

type MetricKey<T extends ReadonlyArray<readonly [string, string]>> = T[number][0];
type Series = (typeof registrationSeries)[number] | (typeof testSeries)[number];
type Trend = { date: string } & Record<Series["key"], number>;
type RankedTeacher = { id: string; name: string; count: number };
type RecentTeacher = {
  id: string;
  name: string;
  login_identifier: string;
  status: "active" | "inactive";
  created_at: string;
  teacher_type: string | null;
  school_name: string | null;
};
type Dashboard = {
  range: { period: Period; start_date: string | null; end_date: string | null; timezone: string; granularity: Granularity };
  accounts: Record<MetricKey<typeof accountMetrics>, number>;
  activity: Record<MetricKey<typeof activityMetrics>, number>;
  trends: Trend[];
  top_teachers_by_students: RankedTeacher[];
  top_teachers_by_tests: RankedTeacher[];
  recent_teachers: RecentTeacher[];
};

const number = new Intl.NumberFormat("en-IN");
const longDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const month = new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
const calendarDate = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00Z`);
const initialFilter: Filter = { period: "last_30_days" };

function MetricGrid<K extends string>({
  definitions, values,
}: {
  definitions: ReadonlyArray<readonly [K, string]>;
  values: Record<K, number>;
}) {
  return (
    <dl className={styles.metrics}>
      {definitions.map(([key, label]) => (
        <div className="card" key={key}>
          <dt>{label}</dt>
          <dd>{number.format(values[key])}</dd>
        </div>
      ))}
    </dl>
  );
}

function TrendChart({ title, rows, series, granularity }: {
  title: string; rows: Trend[]; series: readonly Series[]; granularity: Granularity;
}) {
  let maximum = 0;
  for (const row of rows) {
    for (const item of series) maximum = Math.max(maximum, row[item.key]);
  }
  if (!maximum) {
    return (
      <section className="card">
        <h2>{title}</h2>
        <Empty>No activity in this period.</Empty>
      </section>
    );
  }
  const ceiling = Math.ceil(maximum / 2) * 2;
  const dateFormat = granularity === "month" ? month : shortDate;

  return (
    <section className="card">
      <h2>{title}</h2>
      <ul className={styles.legend}>
        {series.map(item => <li key={item.key}><span className={styles[item.tone]} aria-hidden="true" />{item.label}</li>)}
      </ul>
      <div className={styles.chartScroll} aria-hidden="true">
        <div className={styles.chart} style={{ minWidth: `${3 + rows.length * (series.length > 2 ? 3.6 : 2.8)}rem` }}>
          <div className={styles.axis}>
            <span>{number.format(ceiling)}</span>
            <span>{number.format(ceiling / 2)}</span>
            <span>0</span>
          </div>
          <div className={styles.buckets}>
            {rows.map(row => (
              <div className={styles.bucket} key={row.date}>
                <div className={styles.barGroup}>
                  {series.map(item => <span
                    key={item.key}
                    className={styles[item.tone]}
                    style={{ height: `${row[item.key] / ceiling * 100}%` }}
                    title={`${dateFormat.format(calendarDate(row.date))} · ${item.label}: ${number.format(row[item.key])}`}
                  />)}
                </div>
                <span className={styles.bucketLabel}>{dateFormat.format(calendarDate(row.date))}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <details className={styles.chartDetails}>
        <summary>View {title.toLowerCase()} data</summary>
        <div className="table-wrap">
          <table aria-label={`${title} data`}>
            <thead><tr><th scope="col">{granularity === "month" ? "Month" : "Date"}</th>{series.map(item => <th scope="col" key={item.key}>{item.label}</th>)}</tr></thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.date}>
                  <th scope="row">{granularity === "month" ? month.format(calendarDate(row.date)) : longDate.format(calendarDate(row.date))}</th>
                  {series.map(item => <td key={item.key}>{number.format(row[item.key])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function Leaderboard({ title, description, rows }: { title: string; description: string; rows: RankedTeacher[] }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      <p className="muted">{description}</p>
      {rows.length ? (
        <ol className={styles.leaderboard}>
          {rows.map(row => <li key={row.id}><Link href={`/admin/teachers/${row.id}`}>{row.name}</Link><strong>{number.format(row.count)}</strong></li>)}
        </ol>
      ) : <Empty>No teachers to rank.</Empty>}
    </section>
  );
}

const teacherTypeNames: Record<string, string> = {
  school_teacher: "School Teacher",
  tuition_teacher: "Tuition Teacher",
  independent_tutor: "Independent Tutor",
};

function RecentTeachers({ rows, timezone }: { rows: RecentTeacher[]; timezone: string }) {
  const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: timezone });
  return (
    <section className="card">
      <h2>Recent teacher registrations</h2>
      {rows.length ? (
        <div className="table-wrap">
          <table aria-label="Recent teacher registrations">
            <thead><tr><th scope="col">Teacher</th><th scope="col">Type</th><th scope="col">Institution</th><th scope="col">Status</th><th scope="col">Registered</th></tr></thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id}>
                  <td><Link href={`/admin/teachers/${row.id}`}><strong>{row.name}</strong></Link><br /><span className="muted">{row.login_identifier}</span></td>
                  <td>{row.teacher_type ? teacherTypeNames[row.teacher_type] ?? row.teacher_type : "—"}</td>
                  <td>{row.school_name || "—"}</td>
                  <td><Pill>{row.status}</Pill></td>
                  <td><time dateTime={row.created_at}>{date.format(new Date(row.created_at))}</time></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>No teachers registered in this period.</Empty>}
    </section>
  );
}

export default function AdminDashboardPage() {
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [period, setPeriod] = useState<Period>(initialFilter.period);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [filterError, setFilterError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [data, setData] = useState<Dashboard>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const request = new AbortController();
    const query = new URLSearchParams({ period: filter.period });
    if (filter.startDate && filter.endDate) {
      query.set("start_date", filter.startDate);
      query.set("end_date", filter.endDate);
    }

    api<Dashboard>(`/admin/dashboard?${query}`, { signal: request.signal })
      .then(result => { if (!request.signal.aborted) setData(result); })
      .catch(caught => {
        if (!request.signal.aborted) {
          setLoadError(caught instanceof ApiError ? caught.message : "The dashboard could not be loaded.");
        }
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [filter]);

  function load(next: Filter) {
    setLoading(true);
    setLoadError("");
    setFilter({ ...next });
  }

  function applyCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!startDate || !endDate || startDate > endDate) {
      setFilterError("Choose a start date on or before the end date.");
      return;
    }
    setFilterError("");
    load({ period: "custom", startDate, endDate });
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">Super Admin</p>
          <h1>Platform dashboard</h1>
          <p className="muted">Track account growth and assessment activity across Lotus Smart Study.</p>
        </div>
      </header>
      <form className={`card ${styles.filters}`} onSubmit={applyCustom} aria-label="Dashboard date filter">
        <label>Activity period
          <select value={period} onChange={event => {
            const next = event.target.value as Period;
            setPeriod(next);
            setFilterError("");
            if (next !== "custom") load({ period: next });
          }}>
            {periods.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        {period === "custom" && <>
          <label>Start date<input type="date" required value={startDate} onChange={event => setStartDate(event.target.value)} /></label>
          <label>End date<input type="date" required value={endDate} onChange={event => setEndDate(event.target.value)} /></label>
          <button type="submit" disabled={loading}>Apply dates</button>
        </>}
      </form>
      {filterError && <Notice kind="error">{filterError}</Notice>}
      <div className={styles.dashboard} aria-busy={loading}>
        {loading ? <Spinner label="Loading platform dashboard…" /> : loadError ? (
          <div>
            <Notice kind="error">{loadError}</Notice>
            <button type="button" className="secondary" onClick={() => load(filter)}>Retry</button>
          </div>
        ) : data && (
          <>
            <section aria-labelledby="account-totals">
              <h2 id="account-totals">Current account totals</h2>
              <p className="muted">All registered accounts by their current status.</p>
              <MetricGrid definitions={accountMetrics} values={data.accounts} />
            </section>
            <section aria-labelledby="activity-totals">
              <h2 id="activity-totals">Activity in selected period</h2>
              <p className="muted">
                {data.range.start_date && data.range.end_date
                  ? `${longDate.format(calendarDate(data.range.start_date))} – ${longDate.format(calendarDate(data.range.end_date))}`
                  : "All time"}
                {" · "}{data.range.timezone}
              </p>
              <MetricGrid definitions={activityMetrics} values={data.activity} />
              <p className={`muted ${styles.metricNote}`}>Evaluation counts show the current status of submissions made during this period.</p>
            </section>
            <div className={styles.paired}>
              <TrendChart title="Account registrations" rows={data.trends} series={registrationSeries} granularity={data.range.granularity} />
              <TrendChart title="Test activity" rows={data.trends} series={testSeries} granularity={data.range.granularity} />
            </div>
            <div className={styles.paired}>
              <Leaderboard title="Top 10 teachers by students" description="Current active roster links across all dates." rows={data.top_teachers_by_students} />
              <Leaderboard title="Top 10 teachers by tests" description="Tests created in the selected period." rows={data.top_teachers_by_tests} />
            </div>
            <RecentTeachers rows={data.recent_teachers} timezone={data.range.timezone} />
          </>
        )}
      </div>
    </>
  );
}
