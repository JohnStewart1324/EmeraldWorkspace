import { useEffect, useState } from "react";
import { ArrowLeft, RefreshCw, ShieldCheck } from "lucide-react";
import { fetchAnalyticsSummary, getErrorMessage, type AnalyticsSummary } from "../lib/api";
import { ONBOARDING_QUESTIONS, onboardingLabel } from "../lib/onboardingQuestions";

type Props = { onBack: () => void };
const format = (value: number | null | undefined) => new Intl.NumberFormat("en-US").format(value ?? 0);
const currency = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
const date = (value: string | null) => value ? new Date(value).toLocaleDateString() : "—";
const PACIFIC = "America/Los_Angeles";
/** Last login: mm/dd/yy with the Pacific time underneath. */
const lastLogin = (value: string | null | undefined) => {
  if (!value) return <span className="admin-muted">Never</span>;
  const when = new Date(value);
  const day = when.toLocaleDateString("en-US", { timeZone: PACIFIC, month: "2-digit", day: "2-digit", year: "2-digit" });
  const time = when.toLocaleTimeString("en-US", { timeZone: PACIFIC, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return <span className="admin-last-login"><span>{day}</span><small>{time}</small></span>;
};
const shortDate = (value: string | undefined) => value
  ? new Date(value).toLocaleDateString("en-US", { timeZone: PACIFIC, month: "2-digit", day: "2-digit", year: "2-digit" })
  : "";

export function AdminAnalyticsPage({ onBack }: Props) {
  const [period, setPeriod] = useState<AnalyticsSummary["period"]>("30d");
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = async () => { setLoading(true); setError(null); try { setData(await fetchAnalyticsSummary(period)); } catch (requestError) { setError(getErrorMessage(requestError)); } finally { setLoading(false); } };
  useEffect(() => { void load(); }, [period]);
  const metrics = data ? [
    ["All-time visitors", data.metrics.all_time_visitors, `People who have viewed the site since ${shortDate(data.visitor_count_start)}`], ["Unique visitors", data.metrics.unique_ips, "Different people in this period, bots excluded"],
    ["Logins today", data.metrics.logins_today, "Users who signed in today (Pacific)"], ["Visits", data.metrics.visitors, "Browsing sessions"],
    ["Sign-ups", data.metrics.signups, "Accounts created in this period"], ["Sign-ins", data.metrics.signins, "Times users signed in"],
    ["Active users", data.metrics.active_users, "Users who opened the app"],
    ["Imports", data.metrics.imports, "Statements imported"], ["Exports", data.metrics.exports, "Downloads and emailed reports"],
    ["Created users", data.user_count, "Unique email addresses"],
  ] : [];
  return <main className="admin-analytics-page"><div className="admin-analytics-layout">
    <aside className="admin-analytics-sidebar"><button type="button" className="admin-back-link" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /> Back to workspace</button><div className="admin-brand"><div className="admin-brand-mark"><ShieldCheck size={18} aria-hidden="true" /></div><div><strong>Emerald</strong><span>Workspace</span></div></div><p className="admin-sidebar-label">Private admin</p><nav className="admin-sidebar-nav" aria-label="Admin navigation"><span className="admin-sidebar-active"><span className="admin-sidebar-dot" />Analytics</span></nav><div className="admin-sidebar-footer">Admin access only</div></aside>
    <section className="admin-analytics-content"><header className="admin-analytics-header"><div><p className="admin-eyebrow">Private admin</p><h1>Analytics overview</h1><p className="admin-header-copy">Product usage, subscriptions, and registered users.</p></div><div className="admin-toolbar"><label className="admin-period-label">Period<select value={period} onChange={(event) => setPeriod(event.target.value as AnalyticsSummary["period"])}><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option></select></label><button type="button" className="admin-refresh-button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "animate-spin" : undefined} aria-hidden="true" /> Refresh</button></div></header>
    {error ? <div className="admin-alert" role="alert">{error}</div> : null}{loading && !data ? <p className="admin-loading">Loading analytics…</p> : null}
    {data ? <><section className="admin-section admin-summary-section"><div className="admin-section-heading"><div><p className="admin-panel-kicker">Product activity</p><h2>Usage summary</h2></div><span className="admin-panel-meta">{period === "7d" ? "7 days" : period === "30d" ? "30 days" : "90 days"}</span></div><div className="admin-kpi-grid">{metrics.map(([label, value, description]) => <div className="admin-kpi" key={label}><span>{label}</span><strong>{format(value as number)}</strong><small>{description}</small></div>)}</div></section><section className="admin-section admin-sources-section"><div className="admin-section-heading"><div><p className="admin-panel-kicker">Acquisition</p><h2>Traffic sources</h2><p className="admin-panel-description">Where visitors came from: a link's ?ref= tag (for example ?ref=reddit) or the site that linked to Emerald. Counts only visitors who allowed Analytics cookies.</p></div><span className="admin-count-pill">{data.traffic_sources.length} sources</span></div>{data.traffic_sources.length ? <div className="admin-table-scroll"><table className="admin-table admin-sources-table"><thead><tr><th>Source</th><th>Visitors</th><th>Visits</th><th title="Visits that opened the live demo">Opened demo</th><th>Sign-ups started</th><th>Sign-ups</th><th>Sign-up rate</th></tr></thead><tbody>{data.traffic_sources.map((row) => <tr key={row.source}><td className="admin-table-primary">{row.source}</td><td>{format(row.visitors)}</td><td>{format(row.visits)}</td><td>{row.opened_demo === undefined ? "—" : format(row.opened_demo)}</td><td>{format(row.sign_ups_started)}</td><td>{format(row.sign_ups)}</td><td>{row.visitors ? `${Math.round((row.sign_ups / row.visitors) * 100)}%` : "—"}</td></tr>)}</tbody></table></div> : <p className="admin-panel-description">No visits recorded in this period yet.</p>}</section>{data.sign_up_funnel ? <SignUpFunnel rows={data.sign_up_funnel} /> : null}{data.onboarding ? <section className="admin-section admin-onboarding-section"><div className="admin-section-heading"><div><p className="admin-panel-kicker">New users</p><h2>Welcome questions</h2><p className="admin-panel-description">Answers from people who signed in during this period. Choose-all questions can add up to more than the number of answers.</p></div><span className="admin-count-pill">{format(data.onboarding.completed)} answered · {format(data.onboarding.skipped)} skipped</span></div>{data.onboarding.completed ? <div className="admin-onboarding-grid">{data.onboarding.questions.map((q) => { const top = Math.max(1, ...q.answers.map((a) => a.count)); return <div className="admin-onboarding-question" key={q.question}><h3>{ONBOARDING_QUESTIONS.find((item) => item.id === q.question)?.title ?? q.question}<small>{format(q.answered)} answered</small></h3>{q.answers.map((a) => <div className="admin-onboarding-row" key={a.answer}><div className="admin-onboarding-bar"><i style={{ width: `${(a.count / top) * 100}%` }} /><span>{onboardingLabel(q.question, a.answer)}</span></div><strong>{format(a.count)}</strong></div>)}</div>; })}</div> : <p className="admin-panel-description">No answers in this period yet.</p>}</section> : null}<section className="admin-section admin-billing-section"><div className="admin-section-heading"><div><p className="admin-panel-kicker">Subscriptions</p><h2>Revenue summary</h2><p className="admin-panel-description">Current active subscriptions and normalized recurring revenue.</p></div><span className="admin-count-pill">{currency(data.revenue.monthly_recurring)} MRR</span></div><div className="admin-table-scroll"><table className="admin-table admin-billing-table"><thead><tr><th>Plan</th><th>Active users</th><th>Monthly run rate</th><th>Annualized run rate</th></tr></thead><tbody><tr><td className="admin-table-primary">Plus</td><td>{format(data.subscriptions.plus)}</td><td>{currency(data.revenue.by_plan.plus)}</td><td>{currency(data.revenue.by_plan.plus * 12)}</td></tr><tr><td className="admin-table-primary admin-pro-label">Pro</td><td>{format(data.subscriptions.pro)}</td><td>{currency(data.revenue.by_plan.pro)}</td><td>{currency(data.revenue.by_plan.pro * 12)}</td></tr><tr className="admin-table-total"><td>Total</td><td>{format(data.subscriptions.plus + data.subscriptions.pro)}</td><td>{currency(data.revenue.monthly_recurring)}</td><td>{currency(data.revenue.annualized)}</td></tr></tbody></table></div><p className="admin-revenue-note">{data.revenue.basis}</p>{data.trials ? <p className="admin-revenue-note">Free trials in progress: {format(data.trials.plus)} Plus · {format(data.trials.pro)} Pro</p> : null}</section><section className="admin-section admin-users-section"><div className="admin-section-heading"><div><p className="admin-panel-kicker">Directory</p><h2>Created users</h2><p className="admin-panel-description">Unique email addresses in the Emerald user pool.</p></div><span className="admin-count-pill">{data.user_count} total</span></div><div className="admin-table-scroll"><table className="admin-table"><thead><tr><th>Email</th><th>Status</th><th>Enabled</th><th>Created</th><th>Last login</th></tr></thead><tbody>{data.users.map((user) => <tr key={user.sub ?? user.username}><td className="admin-user-email">{user.email ?? user.username ?? "—"}</td><td>{user.status ?? "—"}</td><td><span className={`admin-status ${user.enabled ? "is-enabled" : ""}`}>{user.enabled ? "Enabled" : "Disabled"}</span></td><td>{date(user.created_at)}</td><td title={user.login_count ? `${user.login_count} login${user.login_count === 1 ? "" : "s"} recorded` : undefined}>{lastLogin(user.last_login_at)}</td></tr>)}</tbody></table></div></section></> : null}
    </section></div></main>;
}

type FunnelRow = NonNullable<AnalyticsSummary["sign_up_funnel"]>[number];

const FUNNEL_COLUMNS: Array<[keyof Omit<FunnelRow, "source">, string, string]> = [
  ["started", "Opened form", "Opened the sign-up screen"],
  ["google_started", "Chose Google", "Pressed Continue with Google"],
  ["submitted", "Pressed create", "Pressed Create account with an email and password"],
  ["rejected", "Got an error", "Saw an error on the form, such as a password rule or an email already in use"],
  ["email_confirmed", "Confirmed email", "Entered the code from their email"],
  ["mfa_setup_shown", "Got sign-in code", "Was asked for the emailed sign-in code"],
  ["completed", "Finished", "Signed in to their new account for the first time"],
];

/** Where people stop inside sign-up, by traffic source. */
function SignUpFunnel({ rows }: { rows: FunnelRow[] }) {
  const total = FUNNEL_COLUMNS.reduce(
    (sum, [key]) => ({ ...sum, [key]: rows.reduce((count, row) => count + row[key], 0) }),
    { source: "Total" } as FunnelRow
  );
  return (
    <section className="admin-section admin-sources-section">
      <div className="admin-section-heading">
        <div>
          <p className="admin-panel-kicker">Acquisition</p>
          <h2>Sign-up steps</h2>
          <p className="admin-panel-description">
            Visitors reaching each step of sign-up, in order. A big drop between two columns shows where people give up. Google
            sign-ups skip the email and sign-in code columns. Counts only visitors who allowed Analytics cookies.
          </p>
        </div>
      </div>
      {rows.length ? (
        <div className="admin-table-scroll">
          <table className="admin-table admin-sources-table">
            <thead>
              <tr>
                <th>Source</th>
                {FUNNEL_COLUMNS.map(([key, label, hint]) => <th key={key} title={hint}>{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.source}>
                  <td className="admin-table-primary">{row.source}</td>
                  {FUNNEL_COLUMNS.map(([key]) => <td key={key}>{format(row[key])}</td>)}
                </tr>
              ))}
              {rows.length > 1 ? (
                <tr className="admin-table-total">
                  <td>Total</td>
                  {FUNNEL_COLUMNS.map(([key]) => <td key={key}>{format(total[key])}</td>)}
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="admin-panel-description">No sign-up activity in this period yet.</p>
      )}
    </section>
  );
}
