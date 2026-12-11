import { ArrowLeft, ShieldCheck } from "lucide-react";
import { SiteFooter } from "./SiteFooter";
import { usePageMeta } from "../lib/pageMeta";

const sections = [
  ["Purpose and scope", "This policy describes the safeguards and operating procedures Emerald Workspace uses to protect the hosted web application, API, databases, private storage, authentication systems, development environments, code repositories, and deployment systems. Emerald is a personal-finance organization and insights product; it does not make lending decisions, provide a credit score, or move money for users."],
  ["Access control and authentication", "Sign-in is handled by Amazon Cognito at Emerald's own address, auth.emeraldworkspace.com, and always requires multi-factor verification: a password plus a one-time code emailed to the account's verified address whenever the sign-in comes from a device Cognito does not remember, or a passkey such as Face ID or Touch ID with user verification. Codes are delivered through Resend by a Cognito custom email sender, are encrypted with a dedicated KMS key until delivery, and are never logged; remembered devices are confirmed through Cognito device tracking. Biometric data stays on the user's device; only a public-key credential is stored. Optional Google sign-in is federated through Cognito and is linked only to an existing account with the same verified email address. Hosted financial API routes require a valid Cognito/OIDC identity token and fail closed when authentication is missing or invalid. User data access is scoped to the authenticated owner. Administrative analytics access is restricted to configured administrator email addresses. Production secrets are resolved from protected server configuration or AWS Secrets Manager and are not sent to the frontend. Production access is intended to use individual accounts, least privilege, and MFA where supported; access reviews and removal are documented operational responsibilities."],
  ["Data protection and privacy", "Financial records, uploaded statements, provider tokens, and personal identifiers are treated as confidential. Client-to-gateway and gateway-to-origin production traffic use HTTPS/TLS 1.2 or better. TLS terminates at the Elastic Beanstalk load balancer before traffic is forwarded to the private application listener. RDS storage is encrypted and private, and uploaded imports use private owner-scoped storage in production. In the browser, sign-in tokens are kept only in session storage, and the installed app caches only Emerald's own app files, never financial data or tokens."],
  ["Vulnerability and change management", "Authentication, authorization, financial-data, integration, infrastructure, and deployment changes are tested before production release. The repository includes automated backend/frontend tests, dependency-audit checks, and secret-scanning workflow configuration. Production releases use the approved deployment workflow and live health checks. Sensitive endpoints are rate-limited, uploads and sign-in inputs are validated, and plan limits are enforced by the server rather than the browser. The repository may still contain unrelated historical lint findings; a passing targeted check does not constitute a security certification."],
  ["Incident response", "Suspected unauthorized access, credential exposure, data loss, malware, service compromise, accidental disclosure, or material control failure should be reported privately to the Emerald Workspace administrator. The response process is to record facts, contain the issue, preserve relevant evidence, assess impact and notification obligations, recover safely, and document corrective actions."],
  ["Backups, availability, and recovery", "The production database is Amazon RDS PostgreSQL with encryption, private networking, a single-Availability-Zone deployment (Multi-AZ failover is planned once user volume justifies it), deletion protection, and automated backups. Current automated-backup retention is 1 day because the AWS Free Tier restriction rejected a longer retention setting. An encrypted manual snapshot is also taken before every backend release; a daily job deletes these after 30 days while always keeping the five most recent. Restore testing, backup-failure alert ownership, and recovery objectives remain operational responsibilities and are not claimed here as completed certifications."],
  ["Monitoring and third parties", "The API emits redacted request records with correlation IDs and provides health/readiness endpoints. AWS, Cognito, Google (sign-in only), Plaid, Stripe, OpenAI, market-data providers, and related providers are used only for documented features and the permissions required for those features. Vendor review, access-review sign-off, security training, incident contacts, and annual policy approval require human completion."],
  ["Policy status", "Effective November 6, 2026; last revised December 11, 2026. This is an information-security policy baseline, not a SOC 2, ISO 27001, PCI, legal, or regulatory certification. Controls and infrastructure can change; the policy is reviewed at least annually and after material security, infrastructure, or product changes."],
] as const;

export function SecurityPolicyPage() {
  usePageMeta("Information Security Policy", "/security");
  return (
    <div className="legal-page security-policy-page">
      <header className="legal-header">
        <a className="public-brand" href="/"><ShieldCheck size={20} aria-hidden="true" /><span>Emerald</span></a>
        <a href="/"><ArrowLeft size={15} aria-hidden="true" /> Back to Emerald</a>
      </header>
      <main className="legal-content">
        <p className="public-eyebrow">Emerald Workspace · Public policy</p>
        <h1>Information Security Policy</h1>
        <p className="legal-meta">Effective date: November 6, 2026 · Last revised: November 18, 2026</p>
        <p className="legal-draft-notice">This public summary is intended to describe the current security posture accurately. It does not promise that every planned operational control is already complete and does not replace applicable contracts, privacy notices, or law.</p>
        {sections.map(([heading, body]) => <section key={heading}><h2>{heading}</h2><p>{body}</p></section>)}
      </main>
      <SiteFooter className="legal-footer" />
    </div>
  );
}
