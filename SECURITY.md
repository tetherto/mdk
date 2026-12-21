# Security policy

## Supported versions

The [support table](docs/reference/releases.md#support-table) lists which releases receive security fixes.

## Reporting a vulnerability

Please do **not** open public GitHub issues for security vulnerabilities.

Instead, report security issues privately via:

- GitHub Security Advisories: [Report a vulnerability](https://github.com/tetherto/mdk/security/advisories/new)

Include as much detail as possible:

- Affected components and version/commit
- Steps to reproduce
- Impact assessment
- Any proof-of-concept or logs (if safe to share)
- Suggested mitigation, if known

## Disclosure process

After receiving a report, maintainers aim to:

1. Acknowledge receipt within 3 business days.
2. Confirm whether the issue is valid and in scope, and decide its severity within 5 business days of the acknowledgment.
3. Release a fix within the [security fix targets](docs/reference/releases.md#security-fixes) for its severity.
4. Coordinate disclosure timing with the reporter when appropriate.

The [release and deprecation policy](docs/reference/releases.md#security-fixes) defines the severity bands and the fix targets. If
this page and the policy differ, the policy applies.

## Scope notes

Security issues in first-party code under this repository are in scope.

Reports that depend exclusively on unsupported runtimes, modified third-party deployments, or issues already fixed on `main` may be considered out of scope.
