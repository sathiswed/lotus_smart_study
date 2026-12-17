"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Empty, Notice, Spinner } from "@/components/Ui";
import { DateFilters, dateQuery } from "../teachers/shared";
import type { DateFilter } from "../teachers/shared";
import { TeacherPicker } from "../students/shared";
import shared from "../teachers/teachers.module.css";
import styles from "./usage.module.css";

type Amount = number | string | null;
type Counts = {
  requests: number; successful_requests: number; failed_requests: number; pending_requests: number;
  operations: number; regeneration_requests: number; input_tokens: Amount; output_tokens: Amount;
  total_tokens: Amount; estimated_cost_usd: Amount; tokens_known_requests: number; cost_known_requests: number;
  duration_ms: Amount;
};
type Trend = Counts & { date: string };
type Usage = {
  range: { start_date: string | null; end_date: string | null; timezone: string; granularity: string };
  summary: Counts & { generated_questions: number };
  trends: Trend[]; trends_truncated: boolean; top_teachers: (Counts & { teacher_id: string; name: string })[];
  models: (Counts & { provider: string; model: string })[];
  coverage_note: string; historical_usage_available: boolean;
};
const number = (value: Amount) => value === null ? "Unavailable" : new Intl.NumberFormat("en-IN").format(Number(value));
const cost = (value: Amount) => value === null ? "Unavailable" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 8 }).format(Number(value));
const duration = (value: Amount) => value === null ? "Unavailable" : `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number(value) / 1000)} s`;

function TrendChart({ rows, field, title }: { rows: Trend[]; field: "total_tokens" | "estimated_cost_usd"; title: string }) {
  const known = rows.filter(row => row[field] !== null);
  const maximum = Math.max(0, ...known.map(row => Number(row[field])));
  const format = field === "total_tokens" ? number : cost;
  return <section className="card"><h2>{title}</h2>
    {!known.length ? <Empty>No recorded {field === "total_tokens" ? "token" : "cost"} values in this period.</Empty> : <>
      <div className={styles.chart} role="img" aria-label={`${title}. Exact values and coverage are available in the data table below.`}>
        {rows.map(row => <div className={styles.bucket} key={row.date}>
          <div className={styles.plot}>
            {row[field] === null ? <span className="muted">?</span> : <span className={styles.bar} style={{ height: `${maximum ? Number(row[field]) / maximum * 100 : 0}%` }} title={`${row.date}: ${format(row[field])}`} />}
          </div><small>{row.date}</small>
        </div>)}
      </div>
      <details><summary>View trend data and coverage</summary><div className="table-wrap"><table><thead><tr><th scope="col">Period start</th><th scope="col">Known total</th><th scope="col">Covered requests</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.date}><th scope="row">{row.date}</th><td>{format(row[field])}</td><td>{field === "total_tokens" ? row.tokens_known_requests : row.cost_known_requests} / {row.requests}</td></tr>)}</tbody>
      </table></div></details>
    </>}
  </section>;
}

export default function AIUsagePage() {
  const [dates, setDates] = useState<DateFilter>({ period: "last_30_days" });
  const [teacher, setTeacher] = useState("");
  const [granularity, setGranularity] = useState("day");
  const [data, setData] = useState<Usage>(); const [loading, setLoading] = useState(true);
  const [error, setError] = useState(""); const [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError("");
    const query = dateQuery(dates); query.set("granularity", granularity); if (teacher) query.set("teacher_id", teacher);
    api<Usage>(`/admin/ai-usage?${query}`, { signal: request.signal })
      .then(value => { if (!request.signal.aborted) setData(value); })
      .catch(e => { if (!request.signal.aborted) setError(e instanceof Error ? e.message : "AI usage could not be loaded."); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [dates, teacher, granularity, retry]);
  const summary = data?.summary;
  return <div className={shared.stack}>
    <header className="page-header"><div><p className="eyebrow">Super Admin</p><h1>AI Usage</h1><p className="muted">Recorded generation attempts, token consumption and estimated API cost.</p></div></header>
    <section className={`card ${shared.stack}`}>
      <DateFilters value={dates} onChange={setDates} />
      <label>Trend grouping<select value={granularity} onChange={e => setGranularity(e.target.value)}><option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option></select></label>
      <TeacherPicker value={teacher} onChange={setTeacher} />
    </section>
    {loading ? <Spinner label="Loading AI usage…" /> : error ? <><Notice kind="error">{error}</Notice><button onClick={() => setRetry(v => v + 1)}>Retry</button></> : data && summary && <>
      <p>{teacher ? "Selected teacher" : "Platform-wide"} · {data.range.start_date && data.range.end_date ? `${data.range.start_date} – ${data.range.end_date}` : "All time"} · {data.range.timezone}</p>
      <Notice>{data.coverage_note}</Notice>
      <dl className={shared.metrics}>{[
        ["Provider attempts", number(summary.requests)], ["Successful attempts", number(summary.successful_requests)],
        ["Failed attempts", number(summary.failed_requests)], ["Pending / interrupted", number(summary.pending_requests)],
        ["Generation operations", number(summary.operations)], ["Regeneration attempts", number(summary.regeneration_requests)],
        ["Questions stored", number(summary.generated_questions)], ["Input tokens (known)", number(summary.input_tokens)],
        ["Output tokens (known)", number(summary.output_tokens)], ["Total tokens (known)", number(summary.total_tokens)],
        ["Provider duration (known)", duration(summary.duration_ms)], ["Estimated cost (known, USD)", cost(summary.estimated_cost_usd)],
      ].map(([label, value]) => <div className="card" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <p className="muted">Token coverage: {summary.tokens_known_requests} / {summary.requests} recorded attempts. Cost coverage: {summary.cost_known_requests} / {summary.requests}. Retries count as individual attempts within an operation. Successful attempts passed generation validation; questions stored counts persisted questions, including historical questions whose usage was not recorded.</p>
      {!summary.requests && <Empty>No AI attempts were recorded for this selection. Historical usage remains unavailable.</Empty>}
      {data.trends_truncated && <Notice>Trends show the latest 366 periods with recorded activity. Choose weekly/monthly grouping or a shorter date range to view a broader history. Summary totals still cover the entire selected range.</Notice>}
      <div className={styles.charts}><TrendChart title="Token usage trend" rows={data.trends} field="total_tokens" /><TrendChart title="Estimated cost trend (USD)" rows={data.trends} field="estimated_cost_usd" /></div>
      <section className="card"><h2>Request activity</h2><p className="muted">Only periods with recorded attempts are listed. Weekly periods start on Monday. A date filter may include only part of a weekly or monthly bucket.</p>
        {data.trends.length ? <div className="table-wrap"><table><thead><tr>{["Period start", "Attempts", "Succeeded", "Failed", "Pending", "Regenerations", "Duration"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{data.trends.map(row => <tr key={row.date}><th scope="row">{row.date}</th><td>{row.requests}</td><td>{row.successful_requests}</td><td>{row.failed_requests}</td><td>{row.pending_requests}</td><td>{row.regeneration_requests}</td><td>{duration(row.duration_ms)}</td></tr>)}</tbody></table></div> : <Empty>No recorded activity.</Empty>}
      </section>
      <section className="card"><h2>Provider and model usage</h2>{data.models.length ? <div className="table-wrap"><table><thead><tr>{["Provider / model", "Attempts", "Input tokens", "Output tokens", "Total tokens", "Estimated USD", "Token / cost coverage"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{data.models.map(row => <tr key={`${row.provider}:${row.model}`}><th scope="row">{row.provider} / {row.model}</th><td>{row.requests}</td><td>{number(row.input_tokens)}</td><td>{number(row.output_tokens)}</td><td>{number(row.total_tokens)}</td><td>{cost(row.estimated_cost_usd)}</td><td>{row.tokens_known_requests} / {row.requests} · {row.cost_known_requests} / {row.requests}</td></tr>)}</tbody></table></div> : <Empty>No provider/model usage recorded.</Empty>}</section>
      <section className="card"><h2>Top 10 teachers by recorded tokens</h2><p className="muted">Ranked by known total tokens, then request count. Missing usage can affect ranking. Select any teacher above to view their totals.</p>
        {data.top_teachers.length ? <div className="table-wrap"><table><thead><tr>{["Teacher", "Attempts", "Tokens (known)", "Estimated USD", "Token / cost coverage"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{data.top_teachers.map(row => <tr key={row.teacher_id}><th scope="row"><Link href={`/admin/teachers/${row.teacher_id}`}>{row.name}</Link></th><td>{row.requests}</td><td>{number(row.total_tokens)}</td><td>{cost(row.estimated_cost_usd)}</td><td>{row.tokens_known_requests} / {row.requests} · {row.cost_known_requests} / {row.requests}</td></tr>)}</tbody></table></div> : <Empty>No teachers with recorded usage.</Empty>}
      </section>
      <button className="secondary" onClick={() => setRetry(v => v + 1)}>Refresh usage</button>
    </>}
  </div>;
}
