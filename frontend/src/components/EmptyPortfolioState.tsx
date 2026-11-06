import { Database, Link2, Upload } from "lucide-react";

type EmptyPortfolioStateProps = {
  onImport: () => void;
  onConnect: () => void;
};

export function EmptyPortfolioState({ onImport, onConnect }: EmptyPortfolioStateProps) {
  return (
    <section className="surface flex min-h-[420px] flex-col items-center justify-center px-8 py-12 text-center">
      <div
        className="flex h-14 w-14 items-center justify-center bg-primary-50 text-primary-700"
        
      >
        <Database size={26} aria-hidden="true" />
      </div>
      <h2 className="mt-5 text-2xl font-semibold text-ink-900">Start with your first statement</h2>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-ink-500">
        You haven’t uploaded any data yet. Upload a Fidelity CSV, Chase CSV/PDF statement,
        or banking OFX/QFX file, or securely connect an eligible account through Plaid.
        Your imported and connected data stays private to your account.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button className="command-button" onClick={onConnect}>
          <Link2 size={17} aria-hidden="true" />
          Connect an account
        </button>
        <button className="secondary-button" onClick={onImport}>
          <Upload size={17} aria-hidden="true" />
          Upload a statement
        </button>
      </div>
    </section>
  );
}
