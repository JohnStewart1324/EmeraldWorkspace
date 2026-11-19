import { useCallback, useEffect, useState } from "react";
import { Fingerprint, ScanFace, Trash2 } from "lucide-react";
import {
  biometricLabel,
  deletePasskey,
  deviceAuthenticatorAvailable,
  forgetPasskeyEmail,
  listPasskeys,
  registerPasskey,
  type Passkey
} from "../lib/passkeys";

/** Account settings: turn on Face ID sign-in (passkeys) and manage devices. */
export function PasskeySettings({ email }: { email: string | null }) {
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const label = biometricLabel();
  const Icon = label === "Face ID" ? ScanFace : Fingerprint;

  const refresh = useCallback(async () => {
    try {
      setPasskeys(await listPasskeys());
    } catch {
      setPasskeys([]);
    }
  }, []);

  useEffect(() => {
    void deviceAuthenticatorAvailable().then(setAvailable);
    void refresh();
  }, [refresh]);

  const add = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await registerPasskey(email);
      setMessage({ tone: "ok", text: `${label} sign-in is on for this device.` });
      await refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "The passkey couldn't be saved." });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (passkey: Passkey) => {
    if (!window.confirm(`Remove "${passkey.name}"? That device will need your password to sign in.`)) return;
    setBusy(true);
    setMessage(null);
    try {
      await deletePasskey(passkey.id);
      const remaining = (passkeys ?? []).filter((item) => item.id !== passkey.id);
      if (!remaining.length) forgetPasskeyEmail();
      setMessage({ tone: "ok", text: "Passkey removed." });
      await refresh();
    } catch {
      setMessage({ tone: "error", text: "That passkey couldn't be removed. Try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="passkey-settings">
      <div className="account-detail-row">
        <span>{label === "a passkey" ? "Passkeys" : `${label} sign-in`}</span>
        <small>
          {available
            ? `Sign in with ${label} instead of your password and code. Your face or fingerprint never leaves this device.`
            : "This device or browser doesn't support passkeys. Use Safari on iPhone or a recent Chrome, Edge or Firefox."}
        </small>
        {available ? (
          <button type="button" className="secondary-button" onClick={() => void add()} disabled={busy}>
            <Icon size={15} aria-hidden="true" /> {busy ? "Waiting…" : `Set up ${label === "a passkey" ? "a passkey" : label}`}
          </button>
        ) : null}
      </div>
      {message ? <p className={`passkey-message ${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p> : null}
      {passkeys && passkeys.length ? (
        <ul className="passkey-list" aria-label="Devices with passkeys">
          {passkeys.map((passkey) => (
            <li key={passkey.id}>
              <span>
                <strong>{passkey.name}</strong>
                <small>{passkey.createdAt ? `Added ${passkey.createdAt.toLocaleDateString()}` : "Passkey"}</small>
              </span>
              <button type="button" className="passkey-remove" onClick={() => void remove(passkey)} disabled={busy} aria-label={`Remove ${passkey.name}`}>
                <Trash2 size={15} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
