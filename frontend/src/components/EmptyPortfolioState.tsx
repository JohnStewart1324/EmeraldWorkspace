import { Database, Upload } from "lucide-react";

type EmptyPortfolioStateProps = {
  onImport: () => void;
};

export function EmptyPortfolioState({ onImport }: EmptyPortfolioStateProps) {
  return (
    <section className="surface flex min-h-[420px] flex-col items-center justify-center px-8 py-12 text-center">
      <div
        className="flex h-14 w-14 items-center justify-center bg-primary-50 text-primary-700"
        
      >
        <Database size={26} aria-hidden="true" />
      </div>
      <h2 className="mt-5 text-2xl font-semibold text-ink-900">No imported accounts yet</h2>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-ink-500">
        This project only displays real imported or synced accounts. Import Fidelity or Chase CSV
        files to populate the dashboard and activity views.
      </p>
      <button className="command-button mt-6" onClick={onImport}>
        <Upload size={17} aria-hidden="true" />
        Import Real Data
      </button>
    </section>
  );
}
