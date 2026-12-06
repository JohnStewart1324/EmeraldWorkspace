import { useState } from "react";
import { getErrorMessage, unsubscribeFromEmails } from "../lib/api";

/**
 * /unsubscribe?token=… from a plan-limit email. Works without signing in. The
 * button (a POST) does the unsubscribing, so email scanners that open links
 * can't unsubscribe anyone by accident.
 */
export function UnsubscribePage() {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [state, setState] = useState<"ready" | "working" | "done" | "error">(token ? "ready" : "error");
  const [message, setMessage] = useState(token ? "" : "This unsubscribe link is incomplete. Copy the whole link from the email and try again.");

  const confirm = async () => {
    setState("working");
    try {
      await unsubscribeFromEmails(token);
      setState("done");
    } catch (error) {
      setMessage(getErrorMessage(error));
      setState("error");
    }
  };

  return (
    <main className="unsubscribe-page">
      <section className="unsubscribe-card" aria-live="polite">
        <a className="unsubscribe-brand" href="/">Emerald</a>
        {state === "done" ? (
          <>
            <h1>You're unsubscribed</h1>
            <p>We won't email you about plan limits again. Emails you ask for, like portfolio reports and sign-in codes, still arrive.</p>
            <a className="command-button" href="/">Open Emerald</a>
          </>
        ) : state === "error" ? (
          <>
            <h1>Couldn't unsubscribe</h1>
            <p>{message}</p>
            <p>You can also reply to the email and we'll stop them for you.</p>
          </>
        ) : (
          <>
            <h1>Stop plan-limit emails?</h1>
            <p>These are the occasional emails Emerald sends when you reach a limit of your plan.</p>
            <button type="button" className="command-button" onClick={() => void confirm()} disabled={state === "working"}>
              {state === "working" ? "Unsubscribing…" : "Unsubscribe"}
            </button>
          </>
        )}
      </section>
    </main>
  );
}
