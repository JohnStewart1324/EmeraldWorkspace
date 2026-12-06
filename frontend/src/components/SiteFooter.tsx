import { Mail, Phone } from "lucide-react";
import { EmeraldMark } from "./EmeraldMark";
import { OPERATOR_NAME, SUPPORT_EMAIL, SUPPORT_PHONE } from "../lib/contact";
import { openPrivacyChoices } from "../lib/adTracking";
import { seoPages } from "../lib/seoPages";

/** The footer at the bottom of every page: links plus how to contact Emerald. */
export function SiteFooter({ className = "" }: { className?: string }) {
  return (
    <footer className={`public-footer site-footer ${className}`.trim()}>
      <div className="site-footer-brand">
        <a className="public-brand" href="/"><EmeraldMark compact /><span>Emerald</span></a>
        <p>See The Whole Picture</p>
      </div>
      <nav aria-label="Guides and comparisons" className="site-footer-guides">
        {seoPages.map((page) => <a key={page.path} href={page.path}>{page.linkLabel}</a>)}
      </nav>
      <nav aria-label="Legal">
        <a href="/security">Information Security</a>
        <a href="/terms">Terms</a>
        <a href="/privacy">Privacy</a>
        <a href="/cookies">Cookies</a>
        <a href="/delete-account">Delete Account</a>
        <a
          href="/privacy"
          onClick={(event) => {
            event.preventDefault();
            openPrivacyChoices();
          }}
        >
          Do Not Sell or Share My Personal Information
        </a>
        <a href="/legal/emerald-workspace-data-retention-and-disposal-policy.pdf">Data Retention</a>
        <a href={`mailto:${SUPPORT_EMAIL}`}>Support</a>
      </nav>
      <address className="site-footer-contact" aria-label="Contact Emerald">
        <a href={`mailto:${SUPPORT_EMAIL}`}><Mail size={13} aria-hidden="true" />{SUPPORT_EMAIL}</a>
        {SUPPORT_PHONE ? (
          <a href={`tel:${SUPPORT_PHONE.replace(/[^\d+]/g, "")}`}><Phone size={13} aria-hidden="true" />{SUPPORT_PHONE}</a>
        ) : null}
        <small>© 2026 Emerald Workspace · Operated by {OPERATOR_NAME}</small>
      </address>
    </footer>
  );
}
