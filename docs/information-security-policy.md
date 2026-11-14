# Emerald Workspace Information Security Policy

**Owner:** Emerald Workspace
**Policy owner:** John Stewart
**Effective date:** 2026-11-06
**Review cycle:** At least annually and after a material security, infrastructure, or product change
**Classification:** Internal

## 1. Purpose and scope

This policy establishes the safeguards and operating procedures used to protect Emerald Workspace, its users, and the sensitive financial information processed by the service. It applies to the hosted web application, API, databases, storage, authentication systems, development environments, code repositories, deployment systems, and any team member or service provider with access to them.

Emerald Workspace is a personal-finance organization and insights product. It does not make lending decisions, provide a credit score, or move money on a user's behalf.

## 2. Security responsibilities

The policy owner is responsible for approving this policy, assigning remediation work, reviewing security events, and ensuring the annual review occurs.

Team members and contractors must:

- Use only their own credentials and keep authentication factors confidential.
- Use least-privilege access and request removal of access that is no longer needed.
- Avoid storing financial data, credentials, tokens, or secrets in source control, logs, screenshots, or unsecured personal storage.
- Report suspected security incidents, unauthorized access, lost devices, exposed credentials, or suspicious messages immediately.
- Complete security and privacy training appropriate to their responsibilities before receiving production access.

Vendors and integration providers must be approved before processing production data and must be limited to the data and permissions required for the documented feature.

## 3. Access control and authentication

- Production access requires an individual account; shared accounts are prohibited.
- Access is granted according to job responsibility and least privilege.
- Administrative and production access must use strong authentication and, where supported, multi-factor authentication.
- Financial API routes require a valid authenticated token and fail closed when authentication is missing or invalid.
- User data access is scoped to the authenticated owner. Administrative access is restricted to authorized administrators and is reviewed at least quarterly.
- Access is removed promptly when a team member changes role or leaves the project.
- Credentials, signing keys, API keys, database passwords, and deployment secrets must be stored in an approved secret manager or protected environment configuration, never in Git.

## 4. Data protection and privacy

- Financial records, uploaded statements, provider tokens, and personal identifiers are treated as confidential.
- Client-to-gateway and gateway-to-origin production traffic use HTTPS/TLS 1.2 or better. TLS terminates at the Elastic Beanstalk load balancer before traffic is forwarded to the private application listener. Production storage and databases must use encryption at rest provided by the hosting platform or an approved encryption mechanism.
- Provider credentials and access tokens must be encrypted before persistence and must never be returned to the frontend.
- Logs must exclude access tokens, full account numbers, statement contents, and other unnecessary financial details. The current API emits redacted request records with correlation IDs; AWS alert ownership and retention are maintained separately as operational evidence.
- Uploaded source statements and exported financial data must remain private and must not be published as website assets.
- Data is collected and retained only for documented product functions, legal obligations, security, support, and user-requested exports.
- Users may request export or deletion of their data through the supported account controls. Deletion must include associated financial records and stored source files, subject to documented backup-retention limits.

## 5. Vulnerability and change management

- Dependencies, base images, runtimes, and deployment platforms are reviewed regularly and updated according to risk.
- Critical and high-severity vulnerabilities affecting production are triaged promptly, with remediation or a documented compensating control.
- Changes to authentication, authorization, financial-data handling, integrations, infrastructure, or deployment scripts require code review and automated tests before release.
- Production changes must be deployed through the approved deployment workflow and verified using health checks and a live smoke test.
- Security-sensitive changes must include a rollback plan and must not bypass database backup or migration safeguards.
- A dependency, infrastructure, and security review is performed at least quarterly and after a material incident.

## 6. Incident response

Security incidents include suspected unauthorized access, credential exposure, data loss, malware, service compromise, accidental public disclosure, or a material security control failure.

The response procedure is:

1. Record the time, reporter, affected systems, observed facts, and immediate risk.
2. Contain the incident by revoking credentials, disabling affected access, isolating resources, or stopping the affected deployment as appropriate.
3. Preserve relevant logs, deployment records, and other evidence without unnecessarily copying sensitive financial data.
4. Assess affected users, records, vendors, and legal or contractual notification requirements.
5. Notify affected parties and authorities when required by applicable law or agreement.
6. Eradicate the cause, restore from a known-good state, and verify system integrity.
7. Document root cause, impact, actions, and preventive improvements in a post-incident review.

The policy owner is the incident coordinator unless another coordinator is explicitly assigned. Suspected incidents should be reported through the project's designated private support or administrative channel.

## 7. Backups, availability, and recovery

- Production databases and durable financial-data storage must have automated backups enabled.
- Backups must be access-controlled, encrypted, monitored, and stored separately from the primary runtime where practical.
- Backup and restore jobs must be monitored for failure.
- Restore testing must occur at least annually and after a material change to the database or storage design.
- Recovery objectives must be documented for the hosted service. Until formally measured, the target is to restore critical service and preserve user financial data before noncritical features.
- Database migrations must be backward-aware where practical and must be tested before production deployment.
- No deployment may knowingly replace or discard a persistent database without a verified backup and a documented recovery path.

## 8. Monitoring and risk review

- Authentication failures, administrative actions, deployment events, service health, database health, backup failures, and security-relevant errors must be monitored at an appropriate level of detail.
- Monitoring data must not contain unnecessary sensitive financial information.
- Alerts must have an owner and a documented response expectation.
- The policy owner reviews security risks, access lists, open vulnerabilities, backup status, incidents, and vendor/integration changes at least quarterly.
- Material risks are tracked with an owner, severity, due date, mitigation, and current status.

## 9. Third-party and integration security

- Plaid, AWS, payment providers, email providers, and other vendors are used only for documented features and approved environments.
- Requested integration products and permissions must be limited to the application's stated use case.
- Vendor access, security notices, product changes, and incidents are reviewed when they could affect user data or availability.
- Production integration credentials are separate from development and sandbox credentials.

## 10. Exceptions and enforcement

Exceptions require written approval from the policy owner, a reason, affected systems, compensating controls, an expiration date, and a remediation owner.

Violations may result in access suspension, credential rotation, removal of production access, vendor review, or other corrective action. This policy does not replace applicable law, contracts, privacy notices, or incident-notification obligations.

## 11. Operationalization checklist

This document is the policy baseline. The following evidence must be maintained for it to be truthfully described as operationalized:

- [x] Current production access list and quarterly access review record — see `docs/security-evidence/access-review-2026-11-06.md`; all accounts are preserved pending the next review.
- [x] Secret inventory and confirmation that secrets are not committed to Git — see `docs/security-evidence/secret-inventory-2026-11-06.md` and CI secret scanning.
- [x] Dependency and vulnerability review record — see `docs/security-evidence/dependency-review-2026-11-06.md`.
- [x] Backup configuration and risk decision — see `docs/security-evidence/backup-review-2026-11-06.md`; 1-day retention and the untested restore risk are explicitly accepted for the current review period.
- [x] Incident log and incident-response contact/channel — see `docs/security-evidence/incidents.md`; policy owner email is the designated private contact.
- [x] Monitoring and alert ownership list — see `docs/security-evidence/monitoring.md`.
- [x] Vendor/integration inventory and technical review — contractual/retention review remains open in `docs/security-evidence/vendors.md`.
- [x] Annual policy review approval — approved by John Stewart in `docs/security-evidence/policy-review-2026-11-06.md`.

The policy owner must not claim that a control is operationalized until the corresponding procedure exists and evidence of execution is available.

