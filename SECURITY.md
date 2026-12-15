# Security policy

## Supported versions

Use the [latest stable release](https://github.com/enjoydarts/linkrovia/releases/latest) as the reference for security reports. If you run an older version, check whether the issue also affects the latest stable release when possible. See the [upgrade guide](docs/upgrading.md).

## Report a vulnerability

Submit your report through GitHub's [private vulnerability reporting form](https://github.com/enjoydarts/linkrovia/security/advisories/new). Keep vulnerability details out of public issues, pull requests, and discussions.

Include the affected Linkrovia version or commit, the relevant deployment settings, the conditions and steps to reproduce the issue, and its impact. Include only sanitized logs or screenshots. Omit tokens, API keys, passkey material, and personal data.

## Destination Screenshots

Images use private R2 and a same-origin admin session endpoint with `private, no-store`. Link targets can still contain sensitive values in a URL path. Capture policy rejects credentials, query strings, fragments and some secret-like paths. Detection is heuristic. A capture would disclose the saved URL to Browser Run and make a request to the destination. Cloudflare's Browser Run history can record the URL. Keep the resulting images for authorized management use and respect the site's access controls and image rights.

Production Browser Run capture is gated until connection-time enforcement is demonstrated for Chromium's navigation, redirects, subresources and other outbound requests. The app's Worker fetch policy covers the Worker's own requests. Browser Run Quick Actions do not offer hostname guardrails, and the published Browser Sessions controls do not establish the required HTTPS and DNS boundary. [Browser Run guardrails](https://developers.cloudflare.com/browser-run/features/guardrails/) · [Outbound Workers](https://developers.cloudflare.com/browser-run/features/outbound-workers/)
