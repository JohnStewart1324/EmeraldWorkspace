import { AlertTriangle, CheckCircle2, Clock3, Database } from "lucide-react";
import type { PortfolioDashboard } from "../types/portfolio";
import { formatDate } from "../lib/format";

type Props = { dashboard: PortfolioDashboard; loading?: boolean };

function freshness(lastUpdatedAt: string | null) {
  if (!lastUpdatedAt) return { tone: "warning", label: "No snapshot yet", detail: "Import a statement to establish a portfolio snapshot." } as const;
  const ageDays = Math.max(0, (Date.now() - new Date(lastUpdatedAt).getTime()) / 86_400_000);
  if (ageDays <= 2) return { tone: "good", label: "Data is current", detail: `Updated ${formatDate(lastUpdatedAt)}.` } as const;
  if (ageDays <= 30) return { tone: "review", label: "Review data freshness", detail: `Last snapshot: ${formatDate(lastUpdatedAt)}.` } as const;
  return { tone: "warning", label: "Data may be stale", detail: `Last snapshot: ${formatDate(lastUpdatedAt)}. Import a newer statement when available.` } as const;
}

export function DataFreshnessBanner({ dashboard, loading = false }: Props) {
  const state = freshness(dashboard.last_updated_at);
  const Icon = state.tone === "good" ? CheckCircle2 : state.tone === "warning" ? AlertTriangle : Clock3;
  return (
    <section className={`data-freshness data-freshness-${state.tone}`} aria-label="Portfolio data health">
      <Icon size={17} aria-hidden="true" />
      <div className="min-w-0"><strong>{loading ? "Refreshing portfolio data…" : state.label}</strong><span>{state.detail}</span></div>
      <span className="data-freshness-source"><Database size={13} aria-hidden="true" />{dashboard.data_source === "import" ? "Imported data" : "Account data"}</span>
    </section>
  );
}
