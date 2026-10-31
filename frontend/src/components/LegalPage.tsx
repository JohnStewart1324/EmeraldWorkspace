type LegalPageKind = "terms" | "privacy" | "cookies";

const pageCopy: Record<LegalPageKind, { title: string; eyebrow: string; sections: Array<{ heading: string; body: string }> }> = {
  terms: {
    title: "Terms of Service",
    eyebrow: "Emerald · Draft for legal review",
    sections: [
      { heading: "1. About Emerald", body: "Emerald is a portfolio-tracking and financial-information organization tool. By using the service, you agree to these Terms and any policies linked from them." },
      { heading: "2. Not financial advice", body: "Emerald is not a registered investment adviser, broker-dealer, financial planner, tax adviser, or fiduciary. Information, calculations, market data, and Emerald AI responses are educational and may be incomplete or inaccurate. You are responsible for your financial decisions." },
      { heading: "3. Accounts and security", body: "You must provide accurate account information, protect your credentials, and promptly notify us of unauthorized access. You may not misuse the service, upload unlawful material, or attempt to access another user’s data." },
      { heading: "4. Imports and user data", body: "You retain ownership of the financial files and information you provide. You authorize Emerald to process that information to provide importing, organization, reporting, export, and requested educational features." },
      { heading: "5. Plans and billing", body: "Basic is free. Paid plans are billed according to the plan and billing interval shown at checkout. Paid features are subject to successful payment, applicable taxes, cancellation rules, and the payment provider’s terms." },
      { heading: "6. Deletion and termination", body: "You may request account deletion through the service where available. Deletion may be subject to legally required retention, fraud prevention, accounting, backup, and security records. We may suspend misuse or security threats." },
      { heading: "7. Changes and contact", body: "We may update the service and these Terms. Material changes will be communicated as required. Before launch, this draft must be completed with the legal entity, address, support contact, governing law, warranty language, and dispute provisions." }
    ]
  },
  privacy: {
    title: "Privacy Policy",
    eyebrow: "Emerald · Draft for legal review",
    sections: [
      { heading: "1. Information we collect", body: "We may collect account identifiers such as email address; imported financial information such as holdings, balances, transactions, and statement files; usage and diagnostic information; billing identifiers from our payment provider; and communications you send to support." },
      { heading: "2. How we use information", body: "We use information to authenticate users, import and organize financial records, provide reports and exports, operate requested AI features, process subscriptions, prevent abuse, provide support, and improve reliability." },
      { heading: "3. Service providers", body: "Depending on the features you use, information may be processed by hosting, authentication, storage, payment, market-data, email, analytics, and AI providers. The final policy will identify the providers in use and explain their roles and retention practices." },
      { heading: "4. Financial information", body: "Imported financial information is sensitive. We do not sell financial information for advertising. Access is restricted by account, and production controls will include encryption, private storage, retention rules, backups, and incident response procedures." },
      { heading: "5. Your choices and rights", body: "You may access, export, correct, or delete information through available account controls or by contacting support. Depending on where you live, additional privacy rights may apply, including rights to know, delete, correct, opt out, or limit certain processing." },
      { heading: "6. Retention and security", body: "We retain information for as long as needed to provide the service, meet legal and accounting obligations, resolve disputes, enforce agreements, and protect the service. No security measure eliminates all risk; report suspected incidents to support." },
      { heading: "7. Policy details to complete", body: "Before launch, this draft needs the legal entity name, business address, effective date, support and privacy contacts, state and international rights procedures, children’s privacy position, breach-notice process, cookie details, and definitive vendor list." }
    ]
  },
  cookies: {
    title: "Cookie Notice",
    eyebrow: "Emerald · Draft for legal review",
    sections: [
      { heading: "1. What cookies are", body: "Cookies are small text files stored by a website. Similar technologies may include local storage and session storage." },
      { heading: "2. Essential technologies", body: "Emerald may use essential browser storage and authentication-provider technologies to keep a session secure, complete sign-in, remember preferences, and protect the service. These technologies are required for core functionality." },
      { heading: "3. Optional analytics", body: "We will not activate non-essential analytics, advertising, or behavioral tracking until the final vendors, purposes, retention periods, and consent controls are documented. If introduced, users will be able to manage non-essential choices where required." },
      { heading: "4. Third-party services", body: "Hosted authentication, billing, support, analytics, or embedded content may set their own technologies. The final notice will identify those services and link to their policies." },
      { heading: "5. Your choices", body: "You can control storage through browser settings, although disabling essential technologies may prevent sign-in or other features from working. Before launch, Emerald will add the required consent and preference experience for the regions it serves." }
    ]
  }
};

export function LegalPage({ kind }: { kind: LegalPageKind }) {
  const page = pageCopy[kind];
  return <div className="legal-page"><header className="legal-header"><a className="public-brand" href="/"><span className="legal-mark">✦</span><span>Emerald</span></a><a href="/">Back to Emerald</a></header><main className="legal-content"><p className="public-eyebrow">{page.eyebrow}</p><h1>{page.title}</h1><p className="legal-draft-notice">This is a working draft for product and legal review. It is not final legal advice and should not be published as-is.</p>{page.sections.map((section) => <section key={section.heading}><h2>{section.heading}</h2><p>{section.body}</p></section>)}</main><footer className="public-footer legal-footer"><small>© 2026 Emerald · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/cookies">Cookies</a></small></footer></div>;
}
