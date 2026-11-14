# Dependency and vulnerability review — 2026-11-06

- Backend tests: **101 passed, 6 skipped**.
- Frontend tests: **68 passed**.
- Frontend production TypeScript build: **passed**.
- Targeted Ruff check for changed backend security/Plaid files: **passed**.
- Repository security workflow: dependency audit and Gitleaks secret scan are
  configured for pull requests and pushes to `main`.
- Full historical repository Ruff output contains unrelated pre-existing lint
  findings; this is tracked as technical debt and is not represented as a clean
  repository-wide lint certification.

**Review result:** Release checks are active; repository-wide lint cleanup remains
open and is not a security blocker for the verified changes above.
