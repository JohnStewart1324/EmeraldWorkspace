import { AlertTriangle, BrainCircuit, CheckCircle2, LockKeyhole, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import type { PortfolioAIAnalysis } from "../types/portfolio";
import { analyzePortfolio, getErrorMessage } from "../lib/api";

type Props = {
  accountId: string | null;
  disabled?: boolean;
};

export function PortfolioAIAnalysisPanel({ accountId, disabled = false }: Props) {
  const [analysis, setAnalysis] = useState<PortfolioAIAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [premiumRequired, setPremiumRequired] = useState(false);

  async function handleAnalyze() {
    setLoading(true);
    setError(null);
    try {
      setAnalysis(await analyzePortfolio(accountId));
    } catch (requestError: any) {
      if (requestError?.response?.status === 402) {
        setPremiumRequired(true);
        setAnalysis(null);
      } else {
        setError(getErrorMessage(requestError));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="portfolio-ai-panel surface p-5" aria-labelledby="portfolio-ai-title">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="mb-2 flex items-center gap-2 text-primary-700">
            <BrainCircuit size={18} aria-hidden="true" />
            <span className="text-[10px] font-bold uppercase tracking-[.18em]">Emerald intelligence</span>
          </div>
          <h2 id="portfolio-ai-title" className="font-serif text-2xl font-semibold text-ink-900">
            AI portfolio breakdown
          </h2>
        </div>
        <Sparkles size={18} className="text-primary-500" aria-hidden="true" />
      </div>

      {analysis ? (
        <div className="mt-4 space-y-4 text-sm text-ink-700">
          <div>
            <h3 className="font-semibold text-ink-900">{analysis.headline}</h3>
            <p className="mt-2 leading-6">{analysis.summary}</p>
          </div>
          <AnalysisList icon={<CheckCircle2 size={15} />} title="What stands out" items={analysis.highlights} />
          <AnalysisList icon={<AlertTriangle size={15} />} title="Worth watching" items={analysis.watchouts} warning />
          <AnalysisList icon={<Sparkles size={15} />} title="Ideas to explore" items={analysis.next_steps} />
          <p className="border-t border-ink-200 pt-3 text-xs leading-5 text-ink-500">{analysis.disclaimer}</p>
        </div>
      ) : premiumRequired ? (
        <div className="mt-5 rounded border border-primary-500/30 bg-primary-50/40 p-4">
          <LockKeyhole size={20} className="text-primary-600" aria-hidden="true" />
          <h3 className="mt-3 font-semibold text-ink-900">Your free breakdown is complete</h3>
          <p className="mt-2 text-sm leading-6 text-ink-700">
            Unlock Emerald Premium for continued portfolio explanations and deeper analysis.
          </p>
          <button className="command-button mt-4 w-full justify-center" type="button" disabled>
            Emerald Premium — coming soon
          </button>
        </div>
      ) : (
        <>
          <p className="mt-3 text-sm leading-6 text-ink-600">
            Get one plain-language explanation of your allocation, concentration, gains, and portfolio watchouts.
          </p>
          {error ? <p className="mt-3 text-sm text-red-700">{error}</p> : null}
          <button
            className="command-button mt-5 w-full justify-center"
            type="button"
            onClick={() => void handleAnalyze()}
            disabled={disabled || loading}
          >
            <BrainCircuit size={16} aria-hidden="true" />
            {loading ? "Preparing your breakdown…" : "Use my free breakdown"}
          </button>
          <p className="mt-3 text-center text-[11px] text-ink-500">1 free breakdown per account</p>
        </>
      )}
    </section>
  );
}

function AnalysisList({
  icon,
  title,
  items,
  warning = false
}: {
  icon: ReactNode;
  title: string;
  items: string[];
  warning?: boolean;
}) {
  if (!items.length) return null;
  return (
    <div>
      <h3 className={`flex items-center gap-2 font-semibold ${warning ? "text-amber-700" : "text-ink-900"}`}>
        {icon}
        {title}
      </h3>
      <ul className="mt-2 space-y-2 pl-5 leading-5">
        {items.map((item, index) => <li key={`${title}-${index}`} className="list-disc">{item}</li>)}
      </ul>
    </div>
  );
}
