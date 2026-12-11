import { Link2, Upload } from "lucide-react";

type EmptyPortfolioStateProps = {
  onImport: () => void;
  onConnect: () => void;
};

/** First-run screen: no box or icon, just the two ways to add data, on the page background. */
export function EmptyPortfolioState({ onImport, onConnect }: EmptyPortfolioStateProps) {
  return (
    <section className="flex min-h-[420px] flex-col items-center justify-center px-8 py-12 text-center">
      <h2 className="text-2xl font-semibold text-ink-900">Add your first account</h2>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-ink-500">
        Connect a bank or brokerage account securely through Plaid with Plus or Pro, or upload a
        statement: a Fidelity or Chase CSV, a Chase PDF, or a bank OFX/QFX file. Everything you add
        stays private to your account.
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
