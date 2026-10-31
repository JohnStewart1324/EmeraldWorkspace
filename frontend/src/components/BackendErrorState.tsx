import { RefreshCw, ServerCrash } from "lucide-react";
import { supportsFolderImports } from "../lib/workspaceMode";

type BackendErrorStateProps = {
  message: string;
  onRetry: () => void;
};

export function BackendErrorState({ message, onRetry }: BackendErrorStateProps) {
  return (
    <section className="surface flex min-h-[420px] flex-col items-center justify-center px-8 py-12 text-center">
      <div
        className="flex h-14 w-14 items-center justify-center rounded-lg border border-primary-500/25 bg-primary-50 text-primary-500"
        
      >
        <ServerCrash size={26} aria-hidden="true" />
      </div>
      <h2 className="mt-5 text-2xl font-semibold text-ink-900">Could not load portfolio data</h2>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-ink-500">{message}</p>
      {supportsFolderImports() ? <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-500">
        Start the local backend with{" "}
        <code className="rounded bg-ink-100 px-1.5 py-0.5 text-xs text-ink-800">
          uvicorn app.main:app --reload
        </code>{" "}
        from the <code className="rounded bg-ink-100 px-1.5 py-0.5 text-xs text-ink-800">backend</code>{" "}
        folder.
      </p> : <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-500">
        We could not check your saved data. This does not mean your portfolio is empty.
      </p>}
      <button className="command-button mt-6" onClick={onRetry}>
        <RefreshCw size={17} aria-hidden="true" />
        Retry
      </button>
    </section>
  );
}
