import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { acceptConsents, fetchConsents, getErrorMessage, type ConsentStatus, type ConsentType } from "../lib/api";

const LABELS: Record<ConsentType, string> = {
  terms_of_service: "Terms of Service",
  privacy_policy: "Privacy Policy",
  plaid_data_sharing: "Plaid data sharing"
};

const LINKS: Partial<Record<ConsentType, string>> = {
  terms_of_service: "/terms",
  privacy_policy: "/privacy"
};

/**
 * Asks a signed-in user to accept the current Terms and Privacy Policy once,
 * and records the acceptance (document, version, time) on the server.
 * A failed status check never locks anyone out of their data.
 */
export function ConsentGate({ onSignOut }: { onSignOut: () => void }) {
  const [status, setStatus] = useState<ConsentStatus | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchConsents()
      .then((next) => { if (!cancelled) setStatus(next); })
      .catch(() => { /* Fail open: never block the workspace on a status check. */ });
    return () => { cancelled = true; };
  }, []);

  if (!status || status.outstanding.length === 0) return null;
  const documents = status.outstanding.filter((type) => LINKS[type]);
  if (documents.length === 0) return null;

  async function accept() {
    if (!status) return;
    setSaving(true);
    setError(null);
    try {
      setStatus(await acceptConsents(documents, status.current_versions));
    } catch (acceptError) {
      setError(getErrorMessage(acceptError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="consent-gate-backdrop" role="presentation">
      <section className="consent-gate" role="dialog" aria-modal="true" aria-labelledby="consent-gate-title">
        <div className="consent-gate-icon"><ShieldCheck size={22} aria-hidden="true" /></div>
        <h2 id="consent-gate-title">Review and accept our terms</h2>
        <p>Before you continue, please review the documents below. We keep a record of what you accepted and when.</p>
        <ul>
          {documents.map((type) => (
            <li key={type}>
              <a href={LINKS[type]} target="_blank" rel="noreferrer">{LABELS[type]}</a>
              <span>Version {status.current_versions[type]}</span>
            </li>
          ))}
        </ul>
        <label className="consent-gate-check">
          <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
          <span>I confirm I am 18 or older, and I have read and agree to the {documents.map((type) => LABELS[type]).join(" and ")}.</span>
        </label>
        {error ? <p className="consent-gate-error" role="alert">{error}</p> : null}
        <div className="consent-gate-actions">
          <button type="button" className="command-button" disabled={!agreed || saving} onClick={() => void accept()}>
            {saving ? "Saving…" : "Accept and continue"}
          </button>
          <button type="button" className="secondary-button" onClick={onSignOut}>Sign out</button>
        </div>
      </section>
    </div>
  );
}

/** Read-only list of the signed-in user's consent decisions, newest first. */
export function ConsentHistory() {
  const [status, setStatus] = useState<ConsentStatus | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetchConsents().then(setStatus).catch(() => setFailed(true));
  }, []);

  if (failed) return <small className="consent-history-empty">Consent history is unavailable right now.</small>;
  if (!status) return <small className="consent-history-empty">Loading consent history…</small>;
  if (status.history.length === 0) return <small className="consent-history-empty">No consent decisions recorded yet.</small>;
  return (
    <ul className="consent-history">
      {status.history.map((row, index) => (
        <li key={`${row.recorded_at}-${index}`}>
          <span>
            {LABELS[row.consent_type] ?? row.consent_type}
            {row.institution_name ? ` · ${row.institution_name}` : ""}
            {row.consent_type !== "plaid_data_sharing" ? ` · v${row.version}` : ""}
          </span>
          <small>
            {row.action === "granted" ? "Accepted" : "Withdrawn"}{" "}
            {new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(row.recorded_at))}
          </small>
        </li>
      ))}
    </ul>
  );
}
