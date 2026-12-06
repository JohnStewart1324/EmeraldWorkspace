import { useEffect, useRef } from "react";
import { ExternalLink, X } from "lucide-react";

/**
 * Shown in the Google Play app before sending someone to pay on the website,
 * as Google Play's external content links program requires. Check the wording
 * Google asks for when enrolling (see lib/androidApp.ts).
 */
export function ExternalPaymentNotice({ planName, onCancel, onContinue }: { planName: string; onCancel: () => void; onContinue: () => void }) {
  const continueRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    continueRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="external-payment-backdrop" onClick={onCancel}>
      <div
        className="external-payment-notice"
        role="dialog"
        aria-modal="true"
        aria-labelledby="external-payment-title"
        aria-describedby="external-payment-body"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="external-payment-close" aria-label="Cancel" onClick={onCancel}><X size={18} aria-hidden="true" /></button>
        <h2 id="external-payment-title">You're leaving Google Play</h2>
        <div id="external-payment-body">
          <p>{planName} is sold by Emerald on our website, emeraldworkspace.com, and paid for through Stripe.</p>
          <p>Google Play isn't part of this purchase. Its payment methods, refunds and purchase protections don't apply. Billing questions and refunds go to Emerald.</p>
        </div>
        <div className="external-payment-actions">
          <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>
          <button type="button" className="command-button" ref={continueRef} onClick={onContinue}>
            Continue to website <ExternalLink size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
