import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Check, Copy, Eye, EyeOff, KeyRound, Loader2, ScanFace } from "lucide-react";
import { isMobileDevice } from "../lib/installApp";
import { biometricLabel, deviceAuthenticatorAvailable, forgetPasskeyEmail, rememberedPasskeyEmail } from "../lib/passkeys";
import { EmeraldMark } from "./EmeraldMark";
import { GoogleLogo } from "./GoogleLogo";
import { SiteFooter } from "./SiteFooter";
import { googleSignInEnabled, loginWithGoogle } from "../lib/auth";
import {
  friendlyAuthError,
  passwordRules,
  PASSWORD_MAX_LENGTH,
  validateCode,
  validateEmail,
  validateNewPassword,
  validateSignInPassword
} from "../lib/authValidation";
import type { AuthStep } from "../lib/passwordAuth";
import { trackAnalyticsEvent } from "../lib/analytics";

export type AuthMode = "signIn" | "signUp";

type Screen =
  | "signIn"
  | "signUp"
  | "confirmSignUp"
  | "totp"
  | "totpSetup"
  | "newPassword"
  | "forgot"
  | "reset";

type Props = {
  initialMode: AuthMode;
  /** A sign-in problem to show on arrival, such as a Google sign-in that was refused. */
  initialError?: string | null;
  /** newAccount: this sign-in finished creating a new account (used for ad conversion reporting). */
  onSignedIn: (details: { newAccount: boolean }) => void;
  /** Leaves sign-in for the landing page; omitted in the installed app, which has none. */
  onExit?: () => void;
};

const passwordAuth = () => import("../lib/passwordAuth");

/** Emerald's own sign-in, sign-up, MFA and password reset screens (Cognito behind them). */
export function AuthScreen({ initialMode, initialError = null, onSignedIn, onExit }: Props) {
  const [screen, setScreen] = useState<Screen>(initialMode);
  const [email, setEmail] = useState("");
  // Set once this screen creates or confirms a new account, so ad conversions count sign-ups only.
  const registered = useRef(false);
  // The last email that signed in on this device, used by the Face ID button.
  const [rememberedEmail, setRememberedEmail] = useState<string | null>(() => rememberedPasskeyEmail());
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState("");
  const [totpQr, setTotpQr] = useState("");
  const [totpUri, setTotpUri] = useState("");
  const [onMobile] = useState(isMobileDevice);
  const [copied, setCopied] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [passkeyReady, setPasskeyReady] = useState(false);

  useEffect(() => {
    void deviceAuthenticatorAvailable().then(setPasskeyReady);
  }, []);

  // Never keep secrets around longer than needed.
  useEffect(() => () => { setPassword(""); setConfirmPassword(""); setCode(""); setTotpSecret(""); setTotpUri(""); }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, [screen]);

  function go(next: Screen, message: string | null = null) {
    setScreen(next);
    setError(null);
    setNotice(message);
    setCode("");
    if (next !== "reset" && next !== "newPassword") setConfirmPassword("");
  }

  async function handleStep(step: AuthStep) {
    switch (step.kind) {
      case "done":
        setPassword("");
        onSignedIn({ newAccount: registered.current });
        return;
      case "totp":
        go("totp");
        return;
      case "totpSetup": {
        // Only accounts without two-step yet get here, which in practice means new sign-ups.
        trackAnalyticsEvent("sign_up_mfa_setup_shown");
        const { toDataURL } = await import("qrcode");
        setTotpSecret(step.secret);
        setTotpUri(step.uri);
        setTotpQr(await toDataURL(step.uri, { margin: 1, width: 196, color: { dark: "#12372a", light: "#ffffff" } }));
        go("totpSetup");
        return;
      }
      case "confirmSignUp":
        go("confirmSignUp", step.destination ? `We sent a 6-digit code to ${step.destination}.` : "We sent a 6-digit code to your email.");
        return;
      case "newPassword":
        setPassword("");
        go("newPassword", "Choose a new password to finish signing in.");
        return;
      case "resetRequired":
        go("forgot", "Your password needs to be reset. We'll email you a code.");
        return;
      case "signInNeeded":
        setPassword("");
        go("signIn", "Your email is confirmed. Sign in to continue.");
        return;
      case "passkeyUnavailable":
        go("signIn", "Sign in with your password, then turn on Face ID in Account settings.");
    }
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(friendlyAuthError(caught));
    } finally {
      setBusy(false);
    }
  }

  function requireEmail(): string | null {
    const result = validateEmail(email);
    if (result.error) {
      setError(result.error);
      return null;
    }
    setEmail(result.value);
    return result.value;
  }

  function requireCode(): string | null {
    const result = validateCode(code);
    if (result.error) {
      setError(result.error);
      return null;
    }
    return result.value;
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    if (screen === "signIn") {
      const cleanEmail = requireEmail();
      const problem = validateSignInPassword(password);
      if (!cleanEmail) return;
      if (problem) return setError(problem);
      void run(async () => handleStep(await (await passwordAuth()).signInWithPassword(cleanEmail, password)));
    } else if (screen === "signUp") {
      // Sign-up steps are counted (no email or other details) to see where people stop.
      trackAnalyticsEvent("sign_up_submitted");
      const cleanEmail = requireEmail();
      const problem = validateNewPassword(password, confirmPassword);
      if (!cleanEmail || problem) trackAnalyticsEvent("sign_up_rejected");
      if (!cleanEmail) return;
      if (problem) return setError(problem);
      void run(async () => {
        let step: AuthStep;
        try {
          step = await (await passwordAuth()).registerAccount(cleanEmail, password);
        } catch (caught) {
          trackAnalyticsEvent("sign_up_rejected");
          throw caught;
        }
        registered.current = true;
        await handleStep(step);
      });
    } else if (screen === "confirmSignUp") {
      const clean = requireCode();
      if (!clean) return;
      void run(async () => {
        const step = await (await passwordAuth()).confirmRegistration(email, clean);
        trackAnalyticsEvent("sign_up_email_confirmed");
        registered.current = true;
        await handleStep(step);
      });
    } else if (screen === "totp" || screen === "totpSetup") {
      const clean = requireCode();
      if (!clean) return;
      void run(async () => handleStep(await (await passwordAuth()).submitMfaCode(clean)));
    } else if (screen === "newPassword") {
      const problem = validateNewPassword(password, confirmPassword);
      if (problem) return setError(problem);
      void run(async () => handleStep(await (await passwordAuth()).submitNewPassword(password)));
    } else if (screen === "forgot") {
      const cleanEmail = requireEmail();
      if (!cleanEmail) return;
      void run(async () => {
        const destination = await (await passwordAuth()).requestPasswordReset(cleanEmail);
        setPassword("");
        go("reset", destination ? `If an account exists, we sent a code to ${destination}.` : "If an account exists for that email, we sent a code.");
      });
    } else if (screen === "reset") {
      const clean = requireCode();
      const problem = validateNewPassword(password, confirmPassword);
      if (!clean) return;
      if (problem) return setError(problem);
      void run(async () => {
        await (await passwordAuth()).confirmPasswordReset(email, clean, password);
        setPassword("");
        go("signIn", "Your password was reset. Sign in with your new password.");
      });
    }
  };

  // Face ID needs to know whose passkey to ask for: the typed email, or the one
  // that set up Face ID on this device.
  const signInWithFaceId = () => {
    setNotice(null);
    const typed = email.trim();
    const remembered = rememberedEmail;
    if (!typed && !remembered) {
      setError(`Enter your email address, then choose ${biometricLabel()}.`);
      return;
    }
    const checked = validateEmail(typed || remembered || "");
    if (checked.error) return setError(checked.error);
    setEmail(checked.value);
    void run(async () => {
      const step = await (await passwordAuth()).signInWithPasskey(checked.value);
      if (step.kind === "passkeyUnavailable") {
        setNotice(`${biometricLabel()} isn't set up for this account on this device. Sign in with your password, then turn it on in Account settings.`);
        return;
      }
      await handleStep(step);
    });
  };

  const resend = () =>
    void run(async () => {
      const destination = await (await passwordAuth()).resendRegistrationCode(email);
      setNotice(destination ? `We sent a new code to ${destination}.` : "We sent a new code.");
    });

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(totpSecret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const titles: Record<Screen, string> = {
    signIn: "Sign in",
    signUp: "Create your account",
    confirmSignUp: "Check your email",
    totp: "Two-step verification",
    totpSetup: "Set up two-step verification",
    newPassword: "Choose a new password",
    forgot: "Reset your password",
    reset: "Reset your password"
  };
  const buttonLabels: Record<Screen, string> = {
    signIn: "Sign in",
    signUp: "Create account",
    confirmSignUp: "Verify email",
    totp: "Verify",
    totpSetup: "Verify and finish",
    newPassword: "Save password",
    forgot: "Send reset code",
    reset: "Reset password"
  };
  const showGoogle = (screen === "signIn" || screen === "signUp") && googleSignInEnabled();
  const needsEmail = screen === "signIn" || screen === "signUp" || screen === "forgot";
  const needsPassword = screen === "signIn" || screen === "signUp" || screen === "newPassword" || screen === "reset";
  const newPassword = screen !== "signIn";
  const needsCode = screen === "confirmSignUp" || screen === "totp" || screen === "totpSetup" || screen === "reset";

  return (
    <div className="auth-page">
      <div className="auth-card">
        {screen === "signIn" || screen === "signUp" ? (
          onExit ? (
            <button type="button" className="auth-back" onClick={onExit}>
              <ArrowLeft size={16} aria-hidden="true" /> Home
            </button>
          ) : null
        ) : (
          <button type="button" className="auth-back" onClick={() => go("signIn")}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to sign in
          </button>
        )}
        <div className="auth-brand">
          <EmeraldMark compact />
          <span><strong>Emerald</strong><small>Your portfolio workspace</small></span>
        </div>
        <h1 ref={headingRef} tabIndex={-1}>{titles[screen]}</h1>

        {screen === "signIn" && passkeyReady ? (
          <button type="button" className="auth-google auth-passkey" onClick={signInWithFaceId} disabled={busy}>
            <ScanFace size={19} aria-hidden="true" /> Sign in with {biometricLabel()}
          </button>
        ) : null}
        {screen === "signIn" && passkeyReady && rememberedEmail ? (
          <p className="auth-remembered">
            Signing in as <strong>{rememberedEmail}</strong>{" "}
            <button
              type="button"
              className="auth-link"
              onClick={() => {
                forgetPasskeyEmail();
                setRememberedEmail(null);
              }}
            >
              Not you?
            </button>
          </p>
        ) : null}
        {showGoogle ? (
          <button type="button" className="auth-google" onClick={() => {
            if (screen === "signUp") trackAnalyticsEvent("sign_up_google_started");
            void loginWithGoogle();
          }} disabled={busy}>
            <GoogleLogo /> Continue with Google
          </button>
        ) : null}
        {showGoogle || (screen === "signIn" && passkeyReady) ? (
          <div className="auth-divider" role="separator"><span>or</span></div>
        ) : null}

        {screen === "totp" ? <p className="auth-copy">Enter the 6-digit code from your authenticator app.</p> : null}
        {screen === "totpSetup" ? (
          <div className="auth-totp">
            {onMobile && totpUri ? (
              <>
                <p className="auth-copy">Emerald requires an authenticator app (such as Google Authenticator, Microsoft Authenticator, or 1Password). Tap below to add Emerald to it, then come back here and enter the 6-digit code it shows.</p>
                <a className="auth-submit auth-totp-link" href={totpUri}>
                  <KeyRound size={18} aria-hidden="true" /> Add to authenticator app
                </a>
                <p className="auth-secret-label">Nothing happened? Install an authenticator app first, or scan this code from another device:</p>
              </>
            ) : (
              <p className="auth-copy">Emerald requires an authenticator app (such as Google Authenticator, Microsoft Authenticator, or 1Password). Scan this code, then enter the 6-digit code it shows.</p>
            )}
            {totpQr ? <img src={totpQr} alt="QR code for your authenticator app" width={196} height={196} /> : null}
            <p className="auth-secret-label">Can't scan it? Enter this key instead:</p>
            <div className="auth-secret">
              <code>{totpSecret.replace(/(.{4})/g, "$1 ").trim()}</code>
              <button type="button" onClick={() => void copySecret()} aria-label="Copy setup key">
                {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              </button>
            </div>
          </div>
        ) : null}

        {notice ? <p className="auth-notice" role="status">{notice}</p> : null}

        <form onSubmit={submit} noValidate>
          {needsEmail ? (
            <Field label="Email address">
              {(id) => (
                <input
                  id={id}
                  type="email"
                  name="username"
                  autoComplete="username"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  aria-invalid={Boolean(error)}
                  required
                />
              )}
            </Field>
          ) : null}

          {needsCode ? (
            <Field label={screen === "totp" || screen === "totpSetup" ? "Authenticator code" : "Verification code"}>
              {(id) => (
                <input
                  id={id}
                  name="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={9}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/[^\d\s-]/g, ""))}
                  aria-invalid={Boolean(error)}
                  required
                />
              )}
            </Field>
          ) : null}

          {needsPassword ? (
            <>
              <Field label={newPassword ? "New password" : "Password"} aside={screen === "signIn" ? (
                <button type="button" className="auth-link" onClick={() => go("forgot")}>Forgot password?</button>
              ) : null}>
                {(id) => (
                  <div className="auth-password">
                    <input
                      id={id}
                      type={showPassword ? "text" : "password"}
                      name={newPassword ? "new-password" : "password"}
                      autoComplete={newPassword ? "new-password" : "current-password"}
                      maxLength={PASSWORD_MAX_LENGTH}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      aria-invalid={Boolean(error)}
                      required
                    />
                    <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "Hide password" : "Show password"}>
                      {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                    </button>
                  </div>
                )}
              </Field>
              {newPassword ? (
                <>
                  <ul className="auth-rules" aria-label="Password requirements">
                    {passwordRules(password).map((rule) => (
                      <li key={rule.id} className={rule.met ? "met" : undefined}>
                        <Check size={13} aria-hidden="true" /> {rule.label}
                      </li>
                    ))}
                  </ul>
                  <Field label="Confirm password">
                    {(id) => (
                      <input
                        id={id}
                        type={showPassword ? "text" : "password"}
                        name="confirm-password"
                        autoComplete="new-password"
                        maxLength={PASSWORD_MAX_LENGTH}
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        required
                      />
                    )}
                  </Field>
                </>
              ) : null}
            </>
          ) : null}

          {error ? <p className="auth-error" role="alert">{error}</p> : null}

          <button type="submit" className="auth-submit" disabled={busy}>
            {busy ? <Loader2 size={17} className="auth-spinner" aria-hidden="true" /> : null}
            {buttonLabels[screen]}
          </button>
        </form>

        {screen === "signIn" ? (
          <p className="auth-footer">New to Emerald? <button type="button" className="auth-link" onClick={() => go("signUp")}>Create an account</button></p>
        ) : null}
        {screen === "signUp" ? (
          <p className="auth-footer">Already have an account? <button type="button" className="auth-link" onClick={() => go("signIn")}>Sign in</button></p>
        ) : null}
        {screen === "confirmSignUp" ? (
          <p className="auth-footer">Didn't get it? <button type="button" className="auth-link" onClick={resend} disabled={busy}>Send a new code</button></p>
        ) : null}
        {screen === "reset" ? (
          <p className="auth-footer"><button type="button" className="auth-link" onClick={() => go("forgot")}>Send a new code</button></p>
        ) : null}
      </div>
      <p className="auth-legal">
        Emerald is for adults 18 and older. By continuing you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.
      </p>
      <SiteFooter className="auth-site-footer" />
    </div>
  );
}

function Field({ label, aside, children }: { label: string; aside?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="auth-field">
      <div className="auth-field-label">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      {children(id)}
    </div>
  );
}
