import { useEffect, useState } from "react";
import { FileUp, Link2, RefreshCw, ShieldCheck, Upload, X } from "lucide-react";
import { usePlaidLink } from "react-plaid-link";
import {
  createFidelityLinkToken,
  exchangeFidelityPublicToken,
  getErrorMessage,
  syncFidelity
} from "../lib/api";

type FidelityAccessPanelProps = {
  onSynced: () => Promise<void>;
  onClose?: () => void;
  onManualImport?: () => void;
  plaidAccessEnabled: boolean;
  plaidAccountCount: number;
  plaidAccountLimit: number | null;
  onUpgrade: () => void;
};

export function FidelityAccessPanel({
  onSynced,
  onClose,
  onManualImport,
  plaidAccessEnabled,
  plaidAccountCount,
  plaidAccountLimit,
  onUpgrade
}: FidelityAccessPanelProps) {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Fidelity Access");

  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess: async (publicToken, metadata) => {
      setBusy(true);
      try {
        await exchangeFidelityPublicToken(publicToken, metadata?.institution?.name);
        await syncFidelity();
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
      setMessage("Ready to authorize");
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleSync() {
    if (!plaidAccessEnabled) {
      onUpgrade();
      return;
    }
    setBusy(true);
    setMessage("Syncing Fidelity data");
    try {
      await syncFidelity();
      setMessage("Sync complete");
      await onSynced();
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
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
              <button className="secondary-button" onClick={handleSync} disabled={busy} title="Sync Plaid data">
                <RefreshCw size={16} aria-hidden="true" />
                Sync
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

      <p className="sr-only" role="status">{message}</p>
    </section>
  );
}
