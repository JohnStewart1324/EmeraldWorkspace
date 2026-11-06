import { AlertTriangle, BrainCircuit, CheckCircle2, LockKeyhole, RefreshCw, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { PortfolioAIAnalysis } from "../types/portfolio";
import { analyzePortfolio, getErrorMessage } from "../lib/api";

type Props = {
  accountId: string | null;
  disabled?: boolean;
  analysis?: PortfolioAIAnalysis | null;
  onAnalyze?: () => Promise<PortfolioAIAnalysis>;
};

export function PortfolioAIAnalysisPanel({
  accountId,
  disabled = false,
  analysis: externalAnalysis = null,
  onAnalyze
}: Props) {
  const [internalAnalysis, setInternalAnalysis] = useState<PortfolioAIAnalysis | null>(externalAnalysis);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [premiumRequired, setPremiumRequired] = useState(false);

  useEffect(() => {
    if (externalAnalysis) {
      setInternalAnalysis(externalAnalysis);
    }
  }, [externalAnalysis]);

  const activeAnalysis = externalAnalysis ?? internalAnalysis;

  async function handleAnalyze() {
    setLoading(true);
    setError(null);
    try {
      if (onAnalyze) {
        const result = await onAnalyze();
        setInternalAnalysis(result);
      } else {
        const result = await analyzePortfolio(accountId);
        setInternalAnalysis(result);
      }
    } catch (requestError: any) {
      if (requestError?.response?.status === 402) {
        setPremiumRequired(true);
        setInternalAnalysis(null);
      } else {
        setError(getErrorMessage(requestError));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="portfolio-ai-panel surface flex flex-col justify-between p-5" aria-labelledby="portfolio-ai-title">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="mb-1 flex items-center gap-2 text-primary-400">
              <BrainCircuit size={16} aria-hidden="true" />
              <span className="text-[10px] font-bold uppercase tracking-[.18em]">Emerald intelligence</span>
            </div>
            <h2 id="portfolio-ai-title" className="font-serif text-xl font-semibold text-ink-900 sm:text-2xl">
              AI portfolio breakdown
            </h2>
          </div>
          <Sparkles size={18} className="text-primary-400" aria-hidden="true" />
        </div>

        {activeAnalysis ? (
          <div className="mt-4 space-y-4 text-sm text-ink-700">
            <div>
              <h3 className="font-semibold text-ink-900">{activeAnalysis.headline}</h3>
              <p className="mt-2 text-xs leading-5 text-ink-600 sm:text-sm sm:leading-6">
                {activeAnalysis.summary}
              </p>
            </div>
            <AnalysisList icon={<CheckCircle2 size={15} className="text-primary-400" />} title="What stands out" items={activeAnalysis.highlights} />
            <AnalysisList icon={<AlertTriangle size={15} className="text-amber-400" />} title="Worth watching" items={activeAnalysis.watchouts} warning />
            <AnalysisList icon={<Sparkles size={15} className="text-primary-400" />} title="Ideas to explore" items={activeAnalysis.next_steps} />
            <p className="border-t border-ink-200/50 pt-3 text-[11px] leading-4 text-ink-500">{activeAnalysis.disclaimer}</p>
          </div>
        ) : premiumRequired ? (
          <div className="mt-5 rounded border border-primary-500/30 bg-primary-50/40 p-4">
            <LockKeyhole size={20} className="text-primary-400" aria-hidden="true" />
            <h3 className="mt-3 font-semibold text-ink-900">Your free breakdown is complete</h3>
            <p className="mt-2 text-xs leading-5 text-ink-700 sm:text-sm sm:leading-6">
              Unlock Emerald Premium for unlimited portfolio explanations and deeper analysis.
            </p>
            <button className="command-button mt-4 w-full justify-center text-xs" type="button" disabled>
              Emerald Premium — coming soon
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-4">
            <p className="text-xs leading-5 text-ink-500 sm:text-sm sm:leading-6">
              Get an instant plain-language explanation of your asset allocation, diversification, unrealized gains, and potential portfolio risks.
            </p>
            {error ? (
              <div className="rounded border border-red-500/30 bg-red-500/10 p-3 text-xs text-rose-300">
                {error}
              </div>
            ) : null}
            <button
              className="command-button w-full justify-center"
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={disabled || loading}
            >
              {loading ? (
                <RefreshCw size={15} className="animate-spin" aria-hidden="true" />
              ) : (
                <BrainCircuit size={16} aria-hidden="true" />
              )}
              <span>{loading ? "Analyzing your portfolio…" : "Generate AI breakdown"}</span>
            </button>
            <p className="text-center text-[11px] text-ink-500">1 free educational breakdown per account</p>
          </div>
        )}
      </div>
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
      <h3 className={`flex items-center gap-2 text-xs font-semibold sm:text-sm ${warning ? "text-amber-400" : "text-ink-900"}`}>
        {icon}
        {title}
      </h3>
      <ul className="mt-1.5 space-y-1.5 pl-5 text-xs text-ink-700 sm:text-sm leading-5">
        {items.map((item, index) => (
          <li key={`${title}-${index}`} className="list-disc">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
