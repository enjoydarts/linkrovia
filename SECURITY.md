# Security policy

## Supported versions

Use the [latest stable release](https://github.com/enjoydarts/linkrovia/releases/latest) as the reference for security reports. If you run an older version, check whether the issue also affects the latest stable release when possible. See the [upgrade guide](docs/upgrading.md).

## Report a vulnerability

Submit your report through GitHub's [private vulnerability reporting form](https://github.com/enjoydarts/linkrovia/security/advisories/new). Keep vulnerability details out of public issues, pull requests, and discussions.

Include the affected Linkrovia version or commit, the relevant deployment settings, the conditions and steps to reproduce the issue, and its impact. Include only sanitized logs or screenshots. Omit tokens, API keys, passkey material, and personal data.

## Destination Screenshots

Images use private R2 and a same-origin admin session endpoint with `private, no-store`. Link targets can still contain sensitive values in a URL path. Capture policy rejects credentials, query strings, fragments and some secret-like paths. Detection is heuristic. A capture sends the saved URL to Cloudflare Browser Run. The browser contacts the destination and can load its redirects and page resources. Cloudflare's Browser Run history can record the URL. Keep the resulting images for authorized management use and respect the site's access controls and image rights.

Linkrovia relies on Cloudflare Browser Run for browser-side network behavior. It sends only an eligible saved destination and fixed capture options, without a Linkrovia session, cookies, or credentials. Destination URL checks apply to the saved URL. Browser Run handles subsequent navigation and resource requests. [Browser Run screenshot API](https://developers.cloudflare.com/browser-run/quick-actions/screenshot-endpoint/)
