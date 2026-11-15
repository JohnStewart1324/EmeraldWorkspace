import { useEffect, useRef, useState } from "react";
import { FileUp, Link2, RefreshCw, ShieldCheck, Upload, X } from "lucide-react";
import { usePlaidLink } from "react-plaid-link";
import type { PlaidLinkOnExit, PlaidLinkOnSuccess } from "react-plaid-link";
import {
  createFidelityLinkToken,
  createFidelityUpdateLinkToken,
  exchangeFidelityPublicToken,
  getFidelitySyncStatus,
  getErrorMessage,
  syncFidelity
} from "../lib/api";
import type { SyncSummary } from "../types/portfolio";
import { plaidExitMessage } from "../lib/plaidExit";

type FidelityAccessPanelProps = {
  onSynced: () => Promise<void>;
  onClose?: () => void;
  onManualImport?: () => void;
  plaidAccessEnabled: boolean;
  plaidAccountCount: number;
  plaidAccountLimit: number | null;
  onUpgrade: () => void;
  initialConsentConnections?: SyncSummary["consent_required_connections"];
};

type PlaidLinkLauncherProps = {
  token: string | null;
  autoOpen: boolean;
  onOpened: () => void;
  onSuccess: PlaidLinkOnSuccess;
  onExit: PlaidLinkOnExit;
};

function PlaidLinkLauncher({ token, autoOpen, onOpened, onSuccess, onExit }: PlaidLinkLauncherProps) {
  const { open, ready } = usePlaidLink({ token, onSuccess, onExit });

  useEffect(() => {
    if (autoOpen && ready && token) {
      onOpened();
      open();
    }
  }, [autoOpen, onOpened, open, ready, token]);

  return null;
}

export function shouldKeepLinkPanelOpen(
  summary: Pick<SyncSummary, "consent_required_connections">
): boolean {
  return summary.consent_required_connections.length > 0;
}

type UpdateAccessAction = {
  key: string;
  connection: SyncSummary["consent_required_connections"][number];
};

export function updateAccessActions(
  connections: SyncSummary["consent_required_connections"]
): UpdateAccessAction[] {
  // One Link update can grant consent for every account in the same Plaid
  // Item, so keep one action per connection and list all of its masks.
  return connections.map((connection) => ({
    key: connection.connection_id,
    connection
  }));
}

export function updateAccessLabel(masks: string[]): string {
  const uniqueMasks = [...new Set(masks.filter(Boolean))];
  if (uniqueMasks.length === 1) {
    return `Update access for account ••••${uniqueMasks[0]}`;
  }
  if (uniqueMasks.length > 1) {
    return `Update access for accounts ${uniqueMasks.map((mask) => `••••${mask}`).join(", ")}`;
  }
  // Do not guess an institution name or fabricate an account number when a
  // legacy record is missing Plaid's masked account suffix.
  return "Update access for account number (unavailable)";
}

async function waitForBackgroundSync(jobId: string): Promise<SyncSummary> {
  // Poll our durable job record, not Plaid's product endpoints. The UI only
  // refreshes portfolio data after the database says the import committed.
  for (let attempt = 0; attempt < 36; attempt += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 5000));
    const summary = await getFidelitySyncStatus(jobId);
    if (summary.status === "completed" || summary.status === "failed") {
      return summary;
    }
  }
  return {
    accounts: 0,
    securities: 0,
    holdings: 0,
    transactions: 0,
    warning: "The brokerage import is still running. Please check again shortly.",
    refresh_requested: false,
    consent_required_connections: [],
    job_id: jobId,
    status: "running"
  };
}

export function FidelityAccessPanel({
  onSynced,
  onClose,
  onManualImport,
  plaidAccessEnabled,
  plaidAccountCount,
  plaidAccountLimit,
  onUpgrade,
  initialConsentConnections = []
}: FidelityAccessPanelProps) {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [consentConnections, setConsentConnections] = useState<SyncSummary["consent_required_connections"]>(initialConsentConnections);

  useEffect(() => {
    if (initialConsentConnections.length > 0) {
      setConsentConnections(initialConsentConnections);
    }
  }, [initialConsentConnections]);
  const updatingConnectionRef = useRef<SyncSummary["consent_required_connections"][number] | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const [preparingConnectionId, setPreparingConnectionId] = useState<string | null>(null);
  const [consentRetryReady, setConsentRetryReady] = useState(false);

  const handlePlaidSuccess: PlaidLinkOnSuccess = async (publicToken, metadata) => {
      setBusy(true);
      try {
        if (updatingConnectionRef.current) {
          updatingConnectionRef.current = null;
          setMessage("Access updated. Syncing linked accounts…");
          let summary = await syncFidelity(false, true);
          if (summary.job_id && summary.status !== "completed") {
            setMessage("Brokerage import is running; waiting for activity to finish importing…");
            summary = await waitForBackgroundSync(summary.job_id);
          }
          setConsentConnections(summary.consent_required_connections);
          if (summary.status === "failed") {
            setMessage(summary.warning || "Brokerage activity could not be imported.");
            return;
          }
          setMessage(summary.warning || (summary.transactions === 0
            ? "Access updated and synced."
            : `Sync complete; ${summary.transactions} transaction${summary.transactions === 1 ? "" : "s"} updated.`));
          if (summary.status === "completed") await onSynced();
          return;
        }
        await exchangeFidelityPublicToken(publicToken, metadata?.institution?.name);
        setMessage("Account connected. Syncing data…");
        let summary = await syncFidelity(false, true);
        if (summary.job_id && summary.status !== "completed") {
          setMessage("Brokerage import is running; waiting for activity to finish importing…");
          summary = await waitForBackgroundSync(summary.job_id);
        }
        setConsentConnections(summary.consent_required_connections);
        if (summary.status === "failed") {
          setMessage(summary.warning || "Brokerage activity could not be imported.");
          return;
        }
        setMessage(summary.warning || (summary.transactions === 0
          ? "Connected and synced"
          : `Connected and synced; ${summary.transactions} transaction${summary.transactions === 1 ? "" : "s"} updated.`));
        if (summary.status === "completed") await onSynced();
      } catch (error) {
        setMessage(getErrorMessage(error));
      } finally {
        setBusy(false);
      }
    };

  const handlePlaidExit: PlaidLinkOnExit = (error, metadata) => {
      setBusy(false);
      setAutoOpen(false);
      updatingConnectionRef.current = null;
      setMessage(plaidExitMessage(error, metadata?.institution?.name));
    };

  useEffect(() => () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
    }
  }, []);

  async function handleConnect() {
    if (!plaidAccessEnabled) {
      onUpgrade();
      return;
    }
    if (plaidAccountLimit !== null && plaidAccountCount >= plaidAccountLimit) {
      setMessage(`Your plan allows up to ${plaidAccountLimit} Plaid accounts.`);
      return;
    }
    setBusy(true);
    setMessage("Preparing secure link");
    try {
      const token = await createFidelityLinkToken();
      setLinkToken(token.link_token);
      setAutoOpen(true);
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleSync(requestRefresh = false) {
    if (!plaidAccessEnabled) {
      onUpgrade();
      return;
    }
    setBusy(true);
    setMessage("Syncing Fidelity data");
    setConsentRetryReady(false);
    try {
      // Manual Sync is a repairable, idempotent full backfill. This restores
      // rows missing from the database even when Plaid's saved cursor is at
      // the end of the Item's change stream.
      let summary = await syncFidelity(requestRefresh, !requestRefresh);
      if (summary.job_id && summary.status !== "completed") {
        setMessage("Brokerage import is running; waiting for activity to finish importing…");
        summary = await waitForBackgroundSync(summary.job_id);
      }
      setConsentConnections(summary.consent_required_connections);
      if (summary.status === "failed") {
        setMessage(summary.warning || "Brokerage activity could not be imported.");
        return;
      }
      if (shouldKeepLinkPanelOpen(summary)) {
        setMessage("Plaid needs an access update before this linked account can refresh.");
        return;
      }
      setMessage(summary.warning || (summary.refresh_requested
        ? "Plaid is checking for your latest holdings. This can take up to two minutes…"
        : summary.transactions === 0
        ? "Sync finished; Plaid returned no new transactions."
        : `Sync complete; ${summary.transactions} transaction${summary.transactions === 1 ? "" : "s"} updated.`));
      await onSynced();
      if (summary.refresh_requested) setMessage(summary.warning || "Latest holdings loaded from Plaid.");
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleConsentRetry() {
    setConsentRetryReady(false);
    // After consent, fetch the newly available products directly. The
    // on-demand refresh endpoint only queues work and intentionally returns
    // before holdings/transactions are ready.
    await handleSync(false);
  }

  async function handleUpdateConsent(connection: SyncSummary["consent_required_connections"][number]) {
    setPreparingConnectionId(connection.connection_id);
    setBusy(true);
    setMessage("Preparing account access update");
    try {
      updatingConnectionRef.current = connection;
      const token = await createFidelityUpdateLinkToken(connection.connection_id);
      // Force react-plaid-link to tear down the previous update-mode handler;
      // otherwise a second consent button can retain a completed session and
      // never open Plaid again.
      setAutoOpen(false);
      setLinkToken(null);
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
      }
      openTimerRef.current = window.setTimeout(() => {
        setLinkToken(token.link_token);
        setAutoOpen(true);
      }, 0);
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setPreparingConnectionId(null);
      setBusy(false);
    }
  }

  return (
    <>
      <PlaidLinkLauncher
        key={linkToken ?? "empty"}
        token={linkToken}
        autoOpen={autoOpen}
        onOpened={() => setAutoOpen(false)}
        onSuccess={handlePlaidSuccess}
        onExit={handlePlaidExit}
      />
      <section className="account-linking-panel">
      <div className="account-linking-header">
        <div className="account-linking-heading">
          <div className="account-linking-icon"><ShieldCheck size={21} aria-hidden="true" /></div>
          <div>
            <p className="account-modal-eyebrow">Account connections</p>
            <h2>Connect a financial account</h2>
            <p>Choose a secure connection or import statement files manually.</p>
          </div>
        </div>
        {onClose ? (
          <button className="icon-button" onClick={onClose} disabled={busy} title="Close" aria-label="Close account linking">
            <X size={17} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="account-linking-options">
        <article className="account-linking-option account-linking-option-featured">
          <div className="account-linking-option-icon"><Link2 size={19} aria-hidden="true" /></div>
          <div className="account-linking-option-copy">
            <div className="account-linking-option-title-row">
              <h3>Link with Plaid</h3>
              <span className="account-linking-badge">Secure connection</span>
            </div>
            <p>Connect checking, savings, credit, and investment accounts. Emerald never receives bank credentials.</p>
            <p className="account-linking-privacy">Access can be revoked through account settings or Plaid. <a href="/privacy">Privacy details</a></p>
            <p className="account-linking-limit-note">
              {plaidAccessEnabled && plaidAccountLimit !== null
                ? `${plaidAccountCount} of ${plaidAccountLimit} Plaid accounts used on this plan.`
                : "Plaid linking is available on Plus and Pro plans."}
            </p>
            <div className="account-linking-actions">
              <button
                className="command-button"
                onClick={handleConnect}
                disabled={busy || (plaidAccessEnabled && plaidAccountLimit !== null && plaidAccountCount >= plaidAccountLimit)}
                title="Connect with Plaid"
              >
                <Link2 size={16} aria-hidden="true" />
                Connect with Plaid
              </button>
              <button className="secondary-button" onClick={() => void handleSync(true)} disabled={busy} title="Refresh values from Plaid">
                <RefreshCw size={16} aria-hidden="true" />
                Refresh from Plaid
              </button>
              <button className="secondary-button" onClick={() => void handleSync(false)} disabled={busy} title="Sync the full available investment history from Plaid">
                <RefreshCw size={16} aria-hidden="true" />
                Sync full history
              </button>
            </div>
          </div>
        </article>

        <article className="account-linking-option">
          <div className="account-linking-option-icon"><FileUp size={19} aria-hidden="true" /></div>
          <div className="account-linking-option-copy">
            <h3>Import statements manually</h3>
            <p>Upload CSV, PDF, OFX, or QFX statements from supported financial institutions. Imported data remains available in the workspace.</p>
            <button className="secondary-button" onClick={onManualImport} disabled={busy} title="Upload statement files">
              <Upload size={16} aria-hidden="true" />
              Upload statement files
            </button>
          </div>
        </article>
      </div>

      {consentConnections.length > 0 ? (
        <div className="account-linking-status" role="status" aria-live="polite">
          <p>Plaid needs your permission to refresh these linked accounts.</p>
          {updateAccessActions(consentConnections).map(({ key, connection }) => (
            <button
              key={key}
              className="secondary-button"
              type="button"
              onClick={() => void handleUpdateConsent(connection)}
              disabled={preparingConnectionId === connection.connection_id}
            >
              {updateAccessLabel(connection.account_masks)}
            </button>
          ))}
          {consentRetryReady ? (
            <button
              className="secondary-button"
              type="button"
              onClick={() => void handleConsentRetry()}
              disabled={busy}
            >
              Retry sync
            </button>
          ) : null}
        </div>
      ) : null}

      {busy || message ? (
        <p className="account-linking-status" role="status" aria-live="polite">
          {busy ? "Working…" : message}
        </p>
      ) : null}
      </section>
    </>
  );
}
