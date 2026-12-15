<picture>
  <source media="(prefers-color-scheme: dark)" srcset="static/brand/logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="static/brand/logo-light.svg" />
  <img src="static/brand/logo-light.svg" width="370" height="76" alt="Linkrovia" />
</picture>

# Linkrovia

**Your links. Your rules.**

Linkrovia is an open-source URL shortener you deploy to your own Cloudflare account, starting on the free Workers plan. Create branded short links, route visitors with smart redirects, and measure clicks and conversions.

Password-protected links may exceed the Workers Free CPU limit. [See plan limits and optional paid features](docs/cloudflare-plans.md).

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fenjoydarts%2Flinkrovia)
[![CI](https://github.com/enjoydarts/linkrovia/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/enjoydarts/linkrovia/actions/workflows/ci.yml)

[Official website](https://linkrovia.com/) · [Live demo](https://demo.linkrovia.com/) · [Deployment guide](docs/deployment.md) · [Latest release](https://github.com/enjoydarts/linkrovia/releases/latest) · [Changelog](CHANGELOG.md)

Try the live demo with no account. Create and edit shared short links, explore sample reports, and test redirect rules. Settings are available in read-only mode.

## Quick start

1. Select **Deploy to Cloudflare**, sign in to Cloudflare, and connect GitHub.
2. Name your GitHub copy, Worker, and new D1 database. Cloudflare creates and binds the database. When prompted, generate and save a private random `SETUP_TOKEN` of 32–512 characters.
3. Open the published HTTPS address, enter the same token, and choose where to open your dashboard. Keep the default `workers.dev` address or connect a hostname you control.
4. Register your owner passkey and create your first short link.

See the [deployment guide](docs/deployment.md) for existing databases, analytics setup, and troubleshooting.

## Why Linkrovia?

- **Your account, your data.** Run Linkrovia in your Cloudflare account and serve short links from a hostname you control.
- **Preview smart redirects.** Route by device, operating system, country, region, or language. Use the simulator to see which destination a sample visitor would reach.
- **Set up the dashboard with a passkey.** Register an owner passkey during setup and invite other administrators to register their own. [Domain and sign-in guide](docs/domains.md) · [Administrator invitations](docs/operations.md#invite-another-administrator)
- **Measure conversions.** Set up goals and send events from your server to measure outcomes and attribute eligible conversions to short-link clicks. [Analytics and conversions](docs/analytics.md)
- **Connect an MCP client.** With a scoped key, clients can look up and manage links, preview routing, and read analytics. [MCP client setup](docs/mcp.md)
- **Use and adapt the source.** Linkrovia is available under the [MIT License](LICENSE).

### How is this different from Sink?

Linkrovia and [Sink](https://github.com/miantiao-me/Sink) are self-hosted URL shorteners for Cloudflare. This comparison covers [Linkrovia v1.4.0](https://github.com/enjoydarts/linkrovia/releases/tag/v1.4.0) and [Sink v0.3.5](https://github.com/miantiao-me/Sink/releases/tag/v0.3.5), checked on December 6, 2026.

| Feature            | Linkrovia v1.4.0                                                                                                                                                                                                                                                          | Sink v0.3.5                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| License            | [MIT](LICENSE)                                                                                                                                                                                                                                                            | [AGPL-3.0-only](https://github.com/miantiao-me/Sink/blob/v0.3.5/LICENSE)                                                               |
| Cloudflare storage | [D1](docs/deployment.md)                                                                                                                                                                                                                                                  | [D1 and KV](https://github.com/miantiao-me/Sink/blob/v0.3.5/docs/deployment/workers.md)                                                |
| Admin sign-in      | [Owner and invited-admin passkeys](docs/operations.md#invite-another-administrator)                                                                                                                                                                                       | [Site token, with optional Cloudflare Access](https://github.com/miantiao-me/Sink/blob/v0.3.5/docs/configuration/cloudflare-access.md) |
| Redirect routing   | [Device, OS, country, region, and language](https://github.com/enjoydarts/linkrovia/blob/v1.4.0/src/lib/server/targeting/index.ts#L5-L25) · [Rule simulator](https://github.com/enjoydarts/linkrovia/blob/v1.4.0/src/routes/admin/links/%5Bid%5D/simulate/%2Bpage.svelte) | [Country and iOS/Android routing](https://github.com/miantiao-me/Sink/blob/v0.3.5/docs/features/links.md#smart-routing)                |
| Measurement        | [Click analytics and server-side conversion attribution](docs/analytics.md#conversion-setup)                                                                                                                                                                              | [Click analytics with filters](https://github.com/miantiao-me/Sink/blob/v0.3.5/docs/features/analytics.md)                             |

## Screenshots

![Links workspace with top navigation, search, and separate columns for short URLs, slugs, destinations, and status](docs/screenshots/links.webp)

### Destination Screenshots

Capture the default destination of an eligible saved link and review the image privately. These examples show the owner settings and a saved link preview. [Set up Destination Screenshots](docs/deployment.md#destination-screenshots-optional-profile)

<a href="docs/screenshots/destination-screenshots-settings.webp"><img src="docs/screenshots/destination-screenshots-settings.webp" width="38%" alt="Owner settings for enabling destination screenshots and setting daily and monthly limits" /></a>
<a href="docs/screenshots/destination-screenshots-preview.webp"><img src="docs/screenshots/destination-screenshots-preview.webp" width="58%" alt="The screenshot of a saved link's destination with its capture time and Retake button" /></a>

<details>
<summary>Open the full screenshot tour</summary>

The tour uses sample data and illustrative destination icons. Select a thumbnail to open it at full size.

<a href="docs/screenshots/setup.webp"><img src="docs/screenshots/setup.webp" width="48%" alt="Setup wizard for the owner account" /></a>
<a href="docs/screenshots/domains.webp"><img src="docs/screenshots/domains.webp" width="48%" alt="Domains page with an active short-link hostname and connection drafts" /></a>

<a href="docs/screenshots/create-link.webp"><img src="docs/screenshots/create-link.webp" width="48%" alt="New link form with destination and short URL options" /></a>
<a href="docs/screenshots/redirect-rules.webp"><img src="docs/screenshots/redirect-rules.webp" width="48%" alt="Redirect rules on a saved link" /></a>

<a href="docs/screenshots/analytics.webp"><img src="docs/screenshots/analytics.webp" width="48%" alt="Instance-wide analytics charts showing daily clicks and a traffic breakdown" /></a>
<a href="docs/screenshots/per-link-analytics.webp"><img src="docs/screenshots/per-link-analytics.webp" width="48%" alt="Analytics for one saved short link, with its click chart and filters" /></a>

<a href="docs/screenshots/guardian.webp"><img src="docs/screenshots/guardian.webp" width="48%" alt="Guardian check result for an inactive sample link" /></a>
<a href="docs/screenshots/ai-settings.webp"><img src="docs/screenshots/ai-settings.webp" width="48%" alt="AI settings with the instance budget and daily cost chart" /></a>

<a href="docs/screenshots/dashboard.webp"><img src="docs/screenshots/dashboard.webp" width="48%" alt="Overview dashboard with click activity and popular links" /></a>
<a href="docs/screenshots/integrations.webp"><img src="docs/screenshots/integrations.webp" width="48%" alt="MCP settings with setup examples for supported clients" /></a>

</details>

## Features

- **Manage and share links.** Pick an automatic or custom slug, add short-link hostnames, apply UTM templates, and share QR codes. Set a schedule, password, or single redemption when a link needs it. [Domain guide](docs/domains.md)
- **Preview saved destinations.** Owners can enable optional screenshots, capture a link's default destination on demand, and view the image in the link details. The setup may require Workers Paid depending on usage. [Setup guide](docs/deployment.md#destination-screenshots-optional-profile)
- **Review performance and link health.** Explore click trends and breakdowns for your instance or individual links, export CSV reports, and compare two completed weeks in Insights. Guardian checks saved redirect chains and public DNS. [Analytics guide](docs/analytics.md)
- **Opt in to AI assistance.** Set a budget for Workers AI link suggestions, Insights explanations, and optional weekly reports. Link suggestions can use a public HTTPS page’s title and description when page information retrieval is enabled. [AI settings](docs/analytics.md#enable-ai-assistance)
- **Operate and integrate.** Import links from CSV, export portable configuration backups, and use scoped API keys for REST or MCP. The dashboard supports 10 languages, light and dark themes, and user-selectable time zones. [Operations guide](docs/operations.md) · [MCP client setup](docs/mcp.md)

## Cloudflare plans and costs

Workers Free includes **100,000 Worker requests per day per account**. Short-link redirects, dashboard and API requests, and other Workers on the same account can all use that allowance. D1 and Analytics Engine have separate limits.

Passkeys are the standard sign-in method. Existing password sign-ins and password-protected links use scrypt and can hit the Free plan's CPU limit. Consider Workers Paid if you need those features and hit that limit. Workers AI has its own free allocation and charges may apply on Workers Paid.

See [Cloudflare plans and costs](docs/cloudflare-plans.md) for current allowances, setup conditions, and links to Cloudflare's pricing.

## Architecture and documentation

One Cloudflare Worker serves the dashboard, handles redirects, and runs scheduled jobs. D1 stores links and settings. Analytics Engine collects clicks when enabled. Each installation uses its own hostnames and can customize its app name, logos, favicon, and primary color. [Brand guide](docs/BRAND.md)

| Task                                        | Guide                                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Install, connect hostnames, and upgrade     | [Deployment](docs/deployment.md) · [Domains](docs/domains.md) · [Upgrades](docs/upgrading.md)                 |
| Explore reports and set up conversion goals | [Analytics and conversions](docs/analytics.md)                                                                |
| Administer and back up an instance          | [Operations](docs/operations.md) · [Backup and restore](docs/backup.md)                                       |
| Integrate with REST or MCP                  | [REST API guide](docs/api.md) · [OpenAPI 3.1 contract](static/openapi.yaml) · [MCP client setup](docs/mcp.md) |
| Run locally, test, and translate            | [Development](docs/development.md) · [Translation](docs/translation.md)                                       |

## Project and contributions

Ask questions, share ideas, and show how you use Linkrovia in [GitHub Discussions](https://github.com/enjoydarts/linkrovia/discussions). Report bugs in [GitHub Issues](https://github.com/enjoydarts/linkrovia/issues).

See the [roadmap](ROADMAP.md) for current priorities and the [development](docs/development.md) and [translation](docs/translation.md) guides to contribute.

For vulnerability reports, follow the [security policy](SECURITY.md). Linkrovia is released under the [MIT License](LICENSE).

## Support

If you find this project useful, consider
supporting its continued development.

- [GitHub Sponsors](https://github.com/sponsors/enjoydarts)
- [Buy Me a Coffee](https://buymeacoffee.com/enjoydarts)
