import { LoaderCircle } from "lucide-react";

type LoadingPanelProps = {
  message?: string;
};

export function LoadingPanel({ message = "Loading portfolio data..." }: LoadingPanelProps) {
  return (
    <div
      className="flex min-h-[420px] flex-col items-center justify-center border border-dashed border-ink-200 bg-panel px-6 py-16 text-center "
      
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <LoaderCircle size={40} className="animate-spin text-primary-700" aria-hidden="true" />
      <p className="mt-4 text-sm font-semibold text-ink-900">{message}</p>
      <p className="mt-2 max-w-md text-sm text-ink-500">
        Fetching account snapshots and live market prices from Yahoo Finance.
      </p>
    </div>
  );
}
