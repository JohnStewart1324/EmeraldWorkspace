type LegalPageKind = "terms" | "privacy" | "cookies";

type RetentionRow = { dataType: string; retention: string };
type LegalSection = { heading: string; body?: string; bullets?: string[]; retention?: RetentionRow[] };
type LegalPage = { title: string; sections: LegalSection[] };

const BUSINESS_NAME = "John Stewart";
const OPERATING_NAME = "Emerald Workspace";
const BUSINESS_ADDRESS = "851 Corporate Center Dr, appt 480A, Pomona, California 94947, United States";
const CONTACT_EMAIL = "emeraldworkspacehelp@gmail.com";
const EFFECTIVE_DATE = "November 6, 2026";

const retentionSchedule: RetentionRow[] = [
  { dataType: "User account/profile data", retention: "Active application data is deleted during account deletion; billing records are retained separately." },
  { dataType: "Plaid access tokens", retention: "Local encrypted token is deleted when disconnected; Plaid revocation is attempted first." },
  { dataType: "Transactions, holdings, balances", retention: "Deleted during account deletion; no longer available through Emerald afterward." },
  { dataType: "Uploaded statements/files", retention: "Deleted during account deletion when stored in the owner-scoped object store; legacy shared objects require operator cleanup." },
  { dataType: "Billing and subscription records", retention: "Local entitlement identifiers are retained for billing and dispute handling; Stripe’s retention policy also applies." },
  { dataType: "Security and fraud logs", retention: "No separate 24-month security-log retention system is currently configured." },
  { dataType: "General application logs", retention: "API Gateway access logs are configured for 7 days; other application-log retention is not yet centrally configured." },
  { dataType: "Account-deletion/request records", retention: "No separate request-record store is currently configured; the deletion event is handled by the authenticated endpoint." },
  { dataType: "Encrypted backups", retention: "Current AWS RDS automated-backup retention is 1 day. S3 versioning is enabled; a 30-day backup-expiration policy has not been activated." },
  { dataType: "Emerald AI prompts and responses", retention: "Emerald does not intentionally persist prompt or response content in its application database. Provider-side retention must be confirmed against the active OpenAI account settings." },
];

const vendorList = [
  "Amazon Web Services (AWS), including Cognito, Amplify, API Gateway, Elastic Beanstalk, RDS, S3, and SES: hosting, authentication, storage, database, delivery, and email services.",
  "Plaid: authorized financial-account connection and financial-data retrieval when enabled by the account holder.",
  "Stripe: subscription billing, payment processing, invoices, and billing-portal services.",
  "OpenAI: Emerald AI processing of limited portfolio facts and user prompts to produce general educational responses.",
  "Yahoo Finance: market-data retrieval for supported securities and historical pricing.",
];

const pages: Record<LegalPageKind, LegalPage> = {
  terms: {
    title: "Terms of Service",
    sections: [
      { heading: "1. Provider and effective date", body: `${BUSINESS_NAME}, a sole proprietor operating Emerald Workspace ("Emerald"), provides this service from the United States. The business mailing address is ${BUSINESS_ADDRESS}. These Terms are effective ${EFFECTIVE_DATE}. Legal notices may be sent to ${CONTACT_EMAIL}.` },
      { heading: "2. Eligibility", body: "Emerald is available only to individuals who are at least 18 years old. By using Emerald, the account holder confirms eligibility and authority to accept these Terms." },
      { heading: "3. Service description", body: "Emerald is a portfolio and financial-information organization service for United States users. It supports United States-dollar billing and United States checking, savings, and brokerage accounts. It consolidates imported statements, linked financial-account data, holdings, balances, transactions, reports, and educational explanations in one workspace." },
      { heading: "4. Not financial, legal, or tax advice", body: "Emerald is not a registered investment adviser, broker-dealer, financial planner, tax adviser, or fiduciary. Emerald AI provides general educational information only and does not provide individualized investment advice or recommendations to buy, sell, or hold securities. Market data and calculations may be delayed, incomplete, or inaccurate. Account holders remain responsible for decisions and should consult qualified professionals." },
      { heading: "5. Account security and acceptable use", body: "Account holders must provide accurate information, protect authentication credentials, use only authorized financial connections, and promptly report suspected unauthorized access. The service may not be used to upload unlawful material, access another person’s data, bypass controls, or interfere with service operation." },
      { heading: "6. Imports and linked accounts", body: "Account holders retain ownership of submitted financial information. Emerald processes it to provide importing, synchronization, organization, reporting, export, and requested educational features. Plaid access is controlled by the account holder and may be revoked through Plaid or Emerald account controls. Linked-account data may be unavailable, delayed, or limited by the financial institution or provider." },
      { heading: "7. Plans, renewals, and cancellation", body: "Basic is free. Plus is $9.99 per month and Pro is $19.99 per month, with any annual options and applicable taxes shown at checkout. Paid subscriptions automatically renew at the selected monthly or annual interval unless canceled before the next billing date. Cancellation stops future renewals, and paid features continue through the end of the current paid period. Cancellation is available online through account billing controls without requiring support contact." },
      { heading: "8. Refunds and failed payments", body: "Eligible requests may receive a full refund within seven days of the first subscription payment. Renewal payments and unused portions of a billing period are generally nonrefundable, except for duplicate charges, billing errors, unauthorized charges, extended service outages, an approved exception, or applicable law. Refunds return to the original payment method. Stripe may retry failed payments; Emerald may keep paid access available for up to seven days while payment is corrected, then downgrade the account to Basic without deleting financial data." },
      { heading: "9. Deletion and termination", body: `Account holders may request deletion through available account controls or by contacting ${CONTACT_EMAIL}. Emerald may retain information listed in the Privacy Policy when necessary for legal, accounting, fraud-prevention, security, dispute-resolution, backup, or deletion-record purposes. Emerald may suspend or terminate access for misuse, security threats, unlawful activity, or nonpayment, subject to applicable law.` },
      { heading: "10. Governing law and disputes", body: "The governing state and county have not yet been supplied and must be inserted before publication. The final clause should identify the applicable state law, court location and venue, small-claims and emergency-relief exceptions, and any legally permitted arbitration terms. Nothing limits consumer rights or remedies that cannot legally be waived." },
      { heading: "11. Warranty and liability terms", body: "The final Terms require attorney review and completion of warranty disclaimers, liability limitations, indemnity language, dispute procedures, and any required consumer disclosures before publication." },
      { heading: "12. Changes and contact", body: `Material changes will be communicated as required. Questions and legal notices may be sent to ${CONTACT_EMAIL}.` },
    ],
  },
  privacy: {
    title: "Privacy Policy",
    sections: [
      { heading: "1. Provider, scope, and effective date", body: `${BUSINESS_NAME}, a sole proprietor operating ${OPERATING_NAME}, is the service provider. The business mailing address is ${BUSINESS_ADDRESS}. This Policy applies to United States users, United States-dollar billing, and United States checking, savings, and brokerage accounts. It is effective ${EFFECTIVE_DATE}. Privacy questions and requests may be sent to ${CONTACT_EMAIL}.` },
      { heading: "2. Information collected", body: "Emerald may collect account identifiers such as email address; imported statements and files; linked-account identifiers, balances, holdings, transactions, and access tokens; usage and diagnostic information; billing and subscription identifiers; AI prompts and responses; and communications sent to support." },
      { heading: "3. How information is used", body: "Information is used to authenticate account holders, connect and synchronize authorized financial accounts, import and organize records, calculate portfolio views, provide reports and exports, operate Emerald AI, process subscriptions, prevent abuse and fraud, provide support, maintain security, and improve reliability." },
      { heading: "4. Service providers", bullets: vendorList },
      { heading: "5. Sale, advertising, and tracking", body: "Emerald does not sell personal information or financial information, and does not track information for sale to advertisers. Emerald uses essential authentication and application storage required to operate the service. Optional analytics or advertising technologies will not be activated without updating this notice and adding any consent or preference controls required for the regions served." },
      { heading: "6. Financial information and AI", body: "Imported financial information is sensitive and is intended to remain separated by account. Emerald AI receives limited portfolio facts and the submitted prompt needed to produce a response. Emerald AI provides general educational information only, not individualized investment advice. Account holders should avoid submitting credentials, full account numbers, or other information not needed for the requested feature." },
      { heading: "7. Retention schedule", body: "The following reflects the current application and infrastructure where verified. It is subject to legally required retention, fraud prevention, security, disputes, and provider backup-cycle limitations. Items identified as pending are not represented as active guarantees.", retention: retentionSchedule },
      { heading: "8. Rights and requests", body: `Depending on applicable law, account holders may request access, correction, export, deletion, or information about processing. Requests may be sent to ${CONTACT_EMAIL}. Emerald may verify the request before responding and may retain a limited record of the request to document compliance, security, or dispute handling.` },
      { heading: "9. Security and incidents", body: "Emerald uses authentication, access controls, encrypted connections, private storage controls, and other safeguards appropriate to the service. No safeguard eliminates all risk. Suspected security or privacy incidents should be reported promptly to the privacy contact above. The final policy must include the incident-notice process and legally required notification timelines." },
      { heading: "10. Children and international users", body: "Emerald is intended for individuals age 18 and older and is not directed to children. Only United States users are currently supported. The service does not currently accept international users, non-USD billing, or non-United States checking, savings, or brokerage accounts." },
      { heading: "11. Changes", body: "Material changes will be communicated as required. The final Policy must identify the governing jurisdiction, request process, vendor links, and any state-specific notices that apply." },
    ],
  },
  cookies: {
    title: "Cookie Notice",
    sections: [
      { heading: "1. Provider and effective date", body: `${BUSINESS_NAME}, a sole proprietor operating ${OPERATING_NAME}, provides this Notice for United States users. The business mailing address is ${BUSINESS_ADDRESS}. It is effective ${EFFECTIVE_DATE}. Questions may be sent to ${CONTACT_EMAIL}.` },
      { heading: "2. Essential technologies", body: "Emerald uses essential browser storage and authentication-provider technologies to complete sign-in, maintain secure session state, preserve required preferences, and protect the service. These technologies are required for core functionality." },
      { heading: "3. No sale-related tracking", body: "Emerald does not sell personal information and does not use cookies or similar technologies to track information for sale to advertisers. No optional analytics or advertising technologies are described as active in this Notice." },
      { heading: "4. Third-party services", bullets: ["Cognito may process authentication and hosted sign-in interactions.", "Plaid may provide a secure account-linking interface when account linking is enabled.", "Stripe may provide checkout and billing-portal interactions.", "AWS, OpenAI, Yahoo Finance, and SES support service operation but may have their own policies and technical storage practices."] },
      { heading: "5. Choices", body: "Browser controls can clear or block storage, but disabling essential technologies may prevent sign-in or core features from working. If optional technologies are introduced, Emerald will update this Notice and provide the consent or preference controls required for the regions served." },
    ],
  },
};

export function LegalPage({ kind }: { kind: LegalPageKind }) {
  const page = pages[kind];
  return (
    <div className="legal-page">
      <header className="legal-header">
        <a className="public-brand" href="/"><span className="legal-mark">✦</span><span>Emerald</span></a>
        <a href="/">Back to Emerald</a>
      </header>
      <main className="legal-content">
        <p className="public-eyebrow">Emerald Workspace · Legal draft</p>
        <h1>{page.title}</h1>
        <p className="legal-meta">Effective date: {EFFECTIVE_DATE} · Provider: {BUSINESS_NAME} · Contact: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></p>
        <p className="legal-draft-notice">Working draft for product and attorney review. This page must not be treated as final legal advice or published as final until the remaining jurisdiction, entity, vendor, and enforcement details are confirmed.</p>
        {page.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.body ? <p>{section.body}</p> : null}
            {section.bullets ? <ul>{section.bullets.map((item) => <li key={item}>{item}</li>)}</ul> : null}
            {section.retention ? (
              <div className="legal-table-wrap">
                <table className="legal-table">
                  <thead><tr><th scope="col">Data type</th><th scope="col">Retention</th></tr></thead>
                  <tbody>{section.retention.map((row) => <tr key={row.dataType}><td>{row.dataType}</td><td>{row.retention}</td></tr>)}</tbody>
                </table>
              </div>
            ) : null}
          </section>
        ))}
      </main>
      <footer className="public-footer legal-footer"><small>© 2026 {BUSINESS_NAME} · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/cookies">Cookies</a></small></footer>
    </div>
  );
}
