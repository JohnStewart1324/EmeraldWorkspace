import { SUPPORT_EMAIL } from "../lib/contact";
import { usePageMeta } from "../lib/pageMeta";
import { SiteFooter } from "./SiteFooter";

export const DELETE_ACCOUNT_PATH = "/delete-account";

/** Public instructions for deleting an Emerald account (linked from Google Play's Data safety section). */
export function DeleteAccountPage() {
  usePageMeta(
    "Delete Your Emerald Account",
    DELETE_ACCOUNT_PATH,
    "How to delete your Emerald Workspace account and data, what is deleted, and what is kept and for how long."
  );
  return (
    <div className="legal-page">
      <header className="legal-header">
        <a className="public-brand" href="/"><span className="legal-mark">✦</span><span>Emerald</span></a>
        <a href="/">Back to Emerald</a>
      </header>
      <main className="legal-content delete-account-content">
        <p className="public-eyebrow">Emerald Workspace · Account deletion</p>
        <h1>Delete Your Emerald Account</h1>
        <p className="legal-meta">
          This applies to Emerald Workspace on the web and the Emerald app on Google Play. Both use the same account.
        </p>

        <section>
          <h2>Delete your account in Emerald</h2>
          <ol>
            <li>Sign in at <a href="/">emeraldworkspace.com</a> or open the Emerald app.</li>
            <li>If you pay for Plus or Pro, cancel it first under Settings → Manage Subscription.</li>
            <li>Open Settings (the gear icon at the top right), then choose Account Details.</li>
            <li>Under Danger Zone, choose Delete.</li>
            <li>Type DELETE and choose Permanently delete.</li>
          </ol>
          <p>Your data and your sign-in account are deleted straight away. This cannot be undone.</p>
        </section>

        <section>
          <h2>Can't sign in?</h2>
          <p>
            Email <a href={`mailto:${SUPPORT_EMAIL}?subject=Delete%20my%20Emerald%20account`}>{SUPPORT_EMAIL}</a> from
            the email address on your account and ask for your account to be deleted. We confirm the request comes from
            you, then delete the account and its data and reply when it is done.
          </p>
        </section>

        <section>
          <h2>What is deleted</h2>
          <ul>
            <li>Your sign-in account: email address, linked Google sign-in, passkeys and remembered sign-in devices.</li>
            <li>Accounts, holdings, balances and transactions.</li>
            <li>Imported statements and files.</li>
            <li>Savings goals, settings and plan usage counts.</li>
            <li>Linked bank connections. Emerald asks Plaid to disconnect them first.</li>
          </ul>
        </section>

        <section>
          <h2>What is kept, and for how long</h2>
          <ul>
            <li>Encrypted database backups: deleted automatically as newer backups replace them, normally within 30 days.</li>
            <li>Billing and subscription records: kept for accounting and disputes. Stripe's own retention also applies.</li>
            <li>Privacy request records: up to 5 years.</li>
            <li>Support emails: up to 2 years after the request is resolved.</li>
            <li>Server logs: up to 7 days for API access logs.</li>
          </ul>
        </section>

        <section>
          <h2>Delete some data but keep your account</h2>
          <p>
            To remove one account, open it in Emerald and choose Remove account at the bottom of its page. To ask
            for other data to be deleted, send a "Delete my data" request under Settings → Account Details → Privacy
            requests. Your sign-in account stays open.
          </p>
          <p>Full details are in the <a href="/privacy">Privacy Policy</a>.</p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
