import { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, Link2, RefreshCw, ShieldCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { usePlaidLink } from "react-plaid-link";
import {
  createFidelityLinkToken,
  exchangeFidelityPublicToken,
  getErrorMessage,
  syncFidelity
} from "../lib/api";
import type { SyncSummary } from "../types/portfolio";

type FidelityAccessPanelProps = {
  onSynced: () => Promise<void>;
};

export function FidelityAccessPanel({ onSynced }: FidelityAccessPanelProps) {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Fidelity Access");
  const [summary, setSummary] = useState<SyncSummary | null>(null);

  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess: async (publicToken) => {
      setBusy(true);
      try {
        await exchangeFidelityPublicToken(publicToken);
        const syncSummary = await syncFidelity();
        setSummary(syncSummary);
        setMessage("Connected and synced");
        await onSynced();
      } catch (error) {
        setMessage(getErrorMessage(error));
      } finally {
        setBusy(false);
      }
    },
    onExit: () => {
      setBusy(false);
      setAutoOpen(false);
    }
  });

  useEffect(() => {
    if (autoOpen && ready) {
      open();
      setAutoOpen(false);
    }
  }, [autoOpen, open, ready]);

  async function handleConnect() {
    setBusy(true);
    setMessage("Preparing secure link");
    try {
      const token = await createFidelityLinkToken();
      setLinkToken(token.link_token);
      setAutoOpen(true);
      setMessage("Ready to authorize");
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleSync() {
    setBusy(true);
    setMessage("Syncing Fidelity data");
    try {
      const syncSummary = await syncFidelity();
      setSummary(syncSummary);
      setMessage("Sync complete");
      await onSynced();
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck size={20} className="text-primary-700" aria-hidden="true" />
            <h2 className="text-base font-semibold text-ink-900">Fidelity Access</h2>
          </div>
          <p className="mt-1 truncate text-sm text-ink-500">{message}</p>
        </div>
        <div className="flex gap-2">
          <button className="secondary-button" onClick={handleSync} disabled={busy} title="Sync">
            <RefreshCw size={17} aria-hidden="true" />
            Sync
          </button>
          <button className="command-button" onClick={handleConnect} disabled={busy} title="Connect Fidelity">
            <Link2 size={17} aria-hidden="true" />
            Connect
          </button>
        </div>
      </div>
      <div className="mt-5 grid grid-cols-3 gap-3">
        <StatusPill icon={KeyRound} label="Credentials" value={linkToken ? "Link ready" : "Provider"} />
        <StatusPill icon={CheckCircle2} label="Accounts" value={summary ? String(summary.accounts) : "Pending"} />
        <StatusPill icon={RefreshCw} label="Holdings" value={summary ? String(summary.holdings) : "Pending"} />
      </div>
    </section>
  );
}

type StatusPillProps = {
  icon: LucideIcon;
  label: string;
  value: string;
};

function StatusPill({ icon: Icon, label, value }: StatusPillProps) {
  return (
    <div className="border border-ink-200 bg-ink-50 px-3 py-3" >
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
        <Icon size={14} aria-hidden="true" />
        {label}
      </div>
      <div className="mt-1 truncate text-sm font-semibold text-ink-900">{value}</div>
    </div>
  );
}
