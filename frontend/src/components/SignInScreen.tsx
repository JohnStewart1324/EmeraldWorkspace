import { useState } from "react";
import { ArrowRight, ChartNoAxesCombined, FileText, LockKeyhole, ShieldCheck } from "lucide-react";
import { loginWithCognito, signupWithCognito } from "../lib/auth";
import { EmeraldMark } from "./EmeraldMark";

type SignInScreenProps = {
  error?: string | null;
  busy?: boolean;
};

export function SignInScreen({ error = null, busy = false }: SignInScreenProps) {
  const [starting, setStarting] = useState<"signin" | "signup" | null>(null);

  function start(mode: "signin" | "signup") {
    setStarting(mode);
    if (mode === "signup") void signupWithCognito();
    else void loginWithCognito();
  }

  const disabled = busy || starting !== null;

  return (
    <div className="sign-in-screen relative flex min-h-screen items-center justify-center px-6 py-16">
      <main className="midas-entry">
        <section className="midas-introduction" aria-labelledby="emerald-title">
          <EmeraldMark />
          <p className="midas-eyebrow mt-7">A clearer perspective</p>
          <h1 id="emerald-title" className="midas-wordmark">Emerald</h1>
          <p className="midas-tagline">Your wealth.{" "}<br />Seen with clarity.</p>
          <p className="midas-description">
            A clearer view of what you own, what you spend, and where you stand.
          </p>
          <div className="midas-features">
            <span><ChartNoAxesCombined size={17} aria-hidden="true" /> Portfolio insights</span>
            <span><FileText size={17} aria-hidden="true" /> Statement imports</span>
            <span><LockKeyhole size={17} aria-hidden="true" /> Private by account</span>
          </div>
        </section>

        <section className="midas-auth-card surface" aria-labelledby="signin-title">
          <div className="midas-card-ornament" aria-hidden="true">✦</div>
          <p className="midas-eyebrow">Your personal portfolio workspace</p>
          <h2 id="signin-title" className="midas-auth-title">Welcome to Emerald</h2>
          <p className="mt-3 text-sm leading-6 text-ink-600">
            Sign in to explore your portfolio and bring your financial picture together.
          </p>

          <div className="mt-6 space-y-3">
            <button
              type="button"
              className="command-button w-full justify-center"
              disabled={disabled}
              onClick={() => start("signin")}
            >
              {starting === "signin" || busy ? "Opening secure sign-in…" : "Sign in to your account"}
              {!disabled ? <ArrowRight size={16} aria-hidden="true" /> : null}
            </button>
            <button
              type="button"
              className="secondary-button w-full justify-center"
              disabled={disabled}
              onClick={() => start("signup")}
            >
              {starting === "signup" ? "Opening registration…" : "Create an account"}
            </button>
          </div>

          {error ? (
            <p className="mt-4 border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300" role="alert">
              {error}
            </p>
          ) : null}
          <div className="midas-security-note">
            <ShieldCheck size={19} className="shrink-0" aria-hidden="true" />
            <p>Your portfolio belongs to you. Holdings and imported statements are kept separate for each account.</p>
          </div>
          <p className="midas-auth-provider">
            Secure sign-in via Amazon Cognito.<br />You’ll return here after authenticating.
          </p>
        </section>
        <p className="midas-entry-footer">See the whole picture.</p>
      </main>
    </div>
  );
}
