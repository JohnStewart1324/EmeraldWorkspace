import { LoaderCircle } from "lucide-react";
import { EmeraldMark } from "./EmeraldMark";

type LoadingPanelProps = {
  message?: string;
};

export function LoadingPanel({ message = "Loading portfolio data..." }: LoadingPanelProps) {
  return (
    <section
      className="loading-screen"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="loading-card">
        <div className="loading-brand-mark"><EmeraldMark compact /></div>
        <p className="loading-eyebrow">Emerald workspace</p>
        <h2>Preparing the portfolio workspace</h2>
        <p className="loading-description">
          Securely loading account snapshots, holdings, and current market data.
        </p>
        <div className="loading-status">
          <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
          <span>{message}</span>
        </div>
      </div>
    </section>
  );
}
