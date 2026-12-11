import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Mail, ShieldCheck, Trash2, X } from "lucide-react";
import { createPrivacyRequest, fetchPrivacyRequests, type PrivacyRequestRecord } from "../lib/api";
import {
  changeCognitoPassword,
  getSignedInUserId,
  deleteCognitoUser,
  updateCognitoEmail,
  verifyCognitoEmail
} from "../lib/auth";
import { forgetPasskeyEmail } from "../lib/passkeys";
import { PasskeySettings } from "./PasskeySettings";

type AccountDetailsPanelProps = {
  email: string | null;
  authEnabled: boolean;
  onBeforeDelete?: () => Promise<void>;
  onDeleted: () => void;
};

export function AccountDetailsPanel({ email, authEnabled, onBeforeDelete, onDeleted }: AccountDetailsPanelProps) {
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailInput, setEmailInput] = useState(email ?? "");
  const [emailCode, setEmailCode] = useState("");
  const [emailPending, setEmailPending] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [privacyRequests, setPrivacyRequests] = useState<PrivacyRequestRecord[]>([]);
  const [privacyType, setPrivacyType] = useState<PrivacyRequestRecord["request_type"]>("access");
  const [privacyDetails, setPrivacyDetails] = useState("");
  const [privacyAppealOf, setPrivacyAppealOf] = useState("");

  useEffect(() => {
    if (!authEnabled) return;
    void fetchPrivacyRequests().then(setPrivacyRequests).catch(() => undefined);
  }, [authEnabled]);

  const run = async (action: () => Promise<void>, success: string): Promise<boolean> => {
    setBusy(true);
    setNotice(null);
    try {
      await action();
      setNotice({ tone: "success", text: success });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Cognito could not complete that request.";
      const needsReauth = /scope|authorized|session/i.test(message);
      setNotice({
        tone: "error",
        text: needsReauth ? `${message} Sign out and sign in again, then retry.` : message
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submitEmail = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextEmail = emailInput.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(nextEmail)) {
      setNotice({ tone: "error", text: "Enter a valid email address." });
      return;
    }
    await run(async () => {
      const destination = await updateCognitoEmail(nextEmail);
      setEmailPending(true);
      setNotice({
        tone: "success",
        text: `Verification code sent${destination ? ` to ${destination}` : " to your new email"}.`
      });
    }, "Verification code sent. Enter it below to confirm the new email.");
  };

  const submitEmailCode = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!emailCode.trim()) {
      setNotice({ tone: "error", text: "Enter the verification code from your email." });
      return;
    }
    await run(async () => {
      await verifyCognitoEmail(emailCode.trim());
      setEmailPending(false);
      setEmailCode("");
    }, "Email verified. Sign out and sign in again to refresh your session with the new address.");
  };

  const submitPassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newPassword.length < 8) {
      setNotice({ tone: "error", text: "Choose a new password with at least 8 characters." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setNotice({ tone: "error", text: "The new password and confirmation do not match." });
      return;
    }
    await run(async () => {
      await changeCognitoPassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordOpen(false);
    }, "Password changed successfully.");
  };

  const submitDeletion = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (deleteConfirmation !== "DELETE") {
      setNotice({ tone: "error", text: "Type DELETE exactly to confirm account deletion." });
      return;
    }
    const success = await run(async () => {
      await onBeforeDelete?.();
      await deleteCognitoUser();
      forgetPasskeyEmail();
    }, "Your Emerald data and Cognito account were deleted.");
    if (success) onDeleted();
  };

  const submitPrivacyRequest = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (privacyDetails.trim().length < 10) {
      setNotice({ tone: "error", text: "Describe your request in at least 10 characters." });
      return;
    }
    await run(async () => {
      const created = await createPrivacyRequest({
        request_type: privacyType,
        details: privacyDetails.trim(),
        ...(privacyType === "appeal" && privacyAppealOf ? { appeal_of_id: privacyAppealOf } : {})
      });
      setPrivacyRequests((current) => [created, ...current]);
      setPrivacyDetails("");
      setPrivacyAppealOf("");
    }, "Privacy request recorded. Emerald will review it and respond through the privacy contact process.");
  };

  return (
    <div className="account-details-content">
      {notice ? (
        <div className={`account-action-notice ${notice.tone === "error" ? "error" : "success"}`} role="status">
          {notice.tone === "error" ? <AlertTriangle size={16} aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />}
          <span>{notice.text}</span>
          <button type="button" className="notice-dismiss" aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={16} aria-hidden="true" /></button>
        </div>
      ) : null}

      {!authEnabled ? (
        <section className="account-detail-section">
          <h3>Local workspace</h3>
          <p className="account-section-copy">This local development workspace uses local access instead of a hosted sign-in. Your portfolio data is stored by the local backend.</p>
          <div className="account-detail-row">
            <span>Authentication</span>
            <strong className="account-status-text">Local access</strong>
          </div>
        </section>
      ) : null}

      {authEnabled ? <section className="account-detail-section">
        <h3>Account Info</h3>
        <div className="account-detail-row">
          <span>Email</span>
          <strong>{email ?? "Signed-in account"}</strong>
          <button type="button" className="secondary-button" onClick={() => { setEmailOpen((open) => !open); setNotice(null); }}>
            {emailOpen ? "Cancel" : "Edit"}
          </button>
        </div>
        {emailOpen ? (
          <div className="account-inline-form">
            <form onSubmit={submitEmail}>
              <label htmlFor="account-email">New email address</label>
              <div className="account-form-row">
                <input id="account-email" className="settings-input" type="email" value={emailInput} onChange={(event) => setEmailInput(event.target.value)} disabled={busy || emailPending} autoComplete="email" />
                <button type="submit" className="command-button" disabled={busy || emailPending}>{busy ? "Sending…" : "Send code"}</button>
              </div>
            </form>
            {emailPending ? (
              <form onSubmit={submitEmailCode}>
                <label htmlFor="account-email-code">Verification code</label>
                <div className="account-form-row">
                  <input id="account-email-code" className="settings-input" type="text" inputMode="numeric" value={emailCode} onChange={(event) => setEmailCode(event.target.value)} disabled={busy} autoComplete="one-time-code" />
                  <button type="submit" className="secondary-button" disabled={busy}>{busy ? "Checking…" : "Verify email"}</button>
                </div>
              </form>
            ) : null}
            <p className="account-form-help"><Mail size={14} aria-hidden="true" /> Cognito verifies the new address before it becomes active.</p>
          </div>
        ) : null}
        <div className="account-detail-row">
          <span>Account status</span>
          <strong className="account-status-text">Active</strong>
        </div>
        <div className="account-detail-row">
          <span>Account ID</span>
          {/* First characters of the Cognito user ID: not secret, helps support find the right account. */}
          <small>{(getSignedInUserId() ?? "").slice(0, 8) || "Unavailable"}</small>
        </div>
      </section> : null}

      {authEnabled ? <section className="account-detail-section">
        <h3>Password &amp; Security</h3>
        <div className="account-detail-row">
          <span className="account-detail-stack">
            Password
            <small>Managed securely by Cognito</small>
          </span>
          <button type="button" className="secondary-button" onClick={() => { setPasswordOpen((open) => !open); setNotice(null); }}>
            {passwordOpen ? "Cancel" : "Change"}
          </button>
        </div>
        {passwordOpen ? (
          <form className="account-inline-form" onSubmit={submitPassword}>
            <div className="account-form-grid">
              <label>Current password<input className="settings-input" type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} disabled={busy} autoComplete="current-password" required /></label>
              <label>New password<input className="settings-input" type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} disabled={busy} autoComplete="new-password" required /></label>
              <label>Confirm new password<input className="settings-input" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} disabled={busy} autoComplete="new-password" required /></label>
            </div>
            <button type="submit" className="command-button" disabled={busy}>{busy ? "Saving…" : "Save new password"}</button>
          </form>
        ) : null}
        <div className="account-detail-row">
          <span>Multi-Factor Authentication</span>
          <strong className="account-status-text"><ShieldCheck size={16} aria-hidden="true" /> Enabled · Emailed code on new devices</strong>
        </div>
        <PasskeySettings email={email} />
      </section> : null}

      {authEnabled ? <section className="account-detail-section">
        <h3>Privacy requests</h3>
        <p className="account-section-copy">Submit an access, correction, export, deletion, or appeal request. Requests are logged to document verification, status, and response handling.</p>
        <form className="account-inline-form" onSubmit={submitPrivacyRequest}>
          <div className="account-form-grid">
            <label>Request type<select className="settings-input" value={privacyType} onChange={(event) => setPrivacyType(event.target.value as PrivacyRequestRecord["request_type"])} disabled={busy}><option value="access">Access my data</option><option value="correction">Correct my data</option><option value="export">Export my data</option><option value="deletion">Delete my data</option><option value="appeal">Appeal a privacy decision</option></select></label>
            {privacyType === "appeal" ? <label>Original request<select className="settings-input" value={privacyAppealOf} onChange={(event) => setPrivacyAppealOf(event.target.value)} disabled={busy} required><option value="">Select a request</option>{privacyRequests.filter((request) => request.request_type !== "appeal").map((request) => <option key={request.id} value={request.id}>{request.request_type} · {new Date(request.created_at).toLocaleDateString()}</option>)}</select></label> : null}
          </div>
          <label>Details<textarea className="settings-input" value={privacyDetails} onChange={(event) => setPrivacyDetails(event.target.value)} disabled={busy} rows={4} minLength={10} maxLength={4000} placeholder="Tell us what you need." required /></label>
          <button type="submit" className="command-button privacy-request-submit" disabled={busy}>{busy ? "Submitting…" : "Submit privacy request"}</button>
        </form>
        {privacyRequests.length ? <div className="account-request-list">{privacyRequests.map((request) => <div className="account-request-row" key={request.id}><strong>{request.request_type}</strong><span>{request.status}</span><small>{new Date(request.created_at).toLocaleDateString()}</small></div>)}</div> : <p className="account-form-help">No privacy requests have been submitted from this account.</p>}
      </section> : null}

      {authEnabled ? <section className="account-detail-section account-danger-section">
        <h3>Danger Zone</h3>
        <div className="account-detail-row">
          <span>Delete account</span>
          <small>Permanently delete the Cognito sign-in profile. This cannot be undone.</small>
          <button type="button" className="danger-button" onClick={() => { setDeleteOpen((open) => !open); setNotice(null); }}>
            <Trash2 size={15} aria-hidden="true" /> {deleteOpen ? "Cancel" : "Delete"}
          </button>
        </div>
        {deleteOpen ? (
          <form className="account-inline-form account-delete-form" onSubmit={submitDeletion}>
            <label htmlFor="delete-confirmation">Type DELETE to confirm</label>
            <div className="account-form-row">
              <input id="delete-confirmation" className="settings-input" type="text" value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} disabled={busy} autoComplete="off" />
              <button type="submit" className="danger-button" disabled={busy || deleteConfirmation !== "DELETE"}>{busy ? "Deleting…" : "Permanently delete"}</button>
            </div>
            <p className="account-form-help">Your authenticated Cognito profile will be permanently deleted. Review your data-retention requirements before continuing.</p>
          </form>
        ) : null}
      </section> : null}
    </div>
  );
}
