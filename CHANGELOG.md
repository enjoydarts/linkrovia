# Changelog

This changelog records Linkrovia releases. See the [deployment guide](docs/deployment.md) for verified deployment paths.

## v1.5.1 - 2026-12-15

- Enable Destination Screenshots with Browser Run Quick Actions when the optional Browser Run, R2, and Queue bindings are configured and the owner turns capture on. The settings page explains when Workers Paid may be needed. [Setup guide](docs/deployment.md#destination-screenshots-optional-profile)

This release adds no D1 migrations. Deployments upgrading from before v1.5.0 apply the existing additive screenshot migration. [Upgrade guide](docs/upgrading.md)

## v1.5.0 - 2026-12-15

- Expand scoped REST and MCP operations for redirect rules, link health, QR codes, UTM settings, and conversion tracking. See the [REST API guide](docs/api.md) and [MCP guide](docs/mcp.md).
- Add owner controls and per-link status for Destination Screenshots, with an optional Browser Run, private R2, and Queue deployment profile. The standard profile adds no screenshot resources and keeps capture disabled.
- Add the additive D1 migration `0017_destination_screenshots.sql` for screenshot references, jobs, usage, and cleanup state. Existing links and settings are preserved without backfilling captures.
- Keep live Browser Run capture gated until outbound network isolation is verified against SSRF risks.

The optional profile may require Workers Paid depending on usage. See the [deployment guide](docs/deployment.md#destination-screenshots-optional-profile), [cost guidance](docs/cloudflare-plans.md#optional-destination-screenshots-costs), and [upgrade guide](docs/upgrading.md).

## v1.4.0 - 2026-12-06

- Search or enter your own country, region, language, and user agent in the rule simulator.
- Retrieve a public HTTPS destination's Open Graph title and description when generating link suggestions. The application Worker handles retrieval, and entered text takes priority.
- Edit shared links and campaign parameters, create and download QR codes, and try link protection on a personal test link in the hosted demo. Personal test links expire after one hour.

This release adds no D1 migrations. Page information retrieval uses standard Workers limits. Link suggestions remain an optional Workers AI feature with a configurable budget. [Upgrade guide](docs/upgrading.md) · [Page information guide](docs/analytics.md#retrieve-page-information-automatically)

## v1.3.1 - 2026-12-06

- Let owners enable destination icons from Favicon.im in **Settings**. Links to the same hostname share an image URL and use the browser cache.
- Show destination icons in the link list, dashboard, link details, destination previews, and redirect simulation results when enabled.
- Update the README screenshot tour and enable destination icons in the hosted demo.

[Destination icon setup](docs/deployment.md#enable-destination-icons) · [Upgrade guide](docs/upgrading.md)

## v1.3.0 - 2026-12-06

- Use **Your links. Your rules.** as the official Linkrovia tagline.
- Rebuild the admin workspace around top navigation, with a responsive menu for management tools and a flat layout across forms, reports, settings, and sign-in.
- Show slugs in their own column alongside short URLs, destinations, tags, status, and update dates. Keep slugs visible on mobile and make active filters easy to remove individually.
- Show destination favicons when the optional page metadata companion is connected, with a fallback icon when an image is unavailable.
- Add a hosted demo and an isolated read-only local demo with fictional data, sample analytics, and rule simulation.
- Refresh the README screenshot tour. Add GitHub Discussions and private vulnerability reporting guidance.

This release adds no D1 migrations. Existing installations can keep their Worker, database, and domain configuration. [Upgrade guide](docs/upgrading.md)

## v1.2.0 - 2026-11-26

- Compare two completed weeks of traffic in Insights and access the same aggregates through read-only MCP tools.
- Opt in to budget-capped Workers AI for link suggestions, Insights explanations, and weekly reports. Review the daily cost chart and model usage in **AI settings**.
- Generate link titles, slugs, and tags from the destination address. Connect the optional private metadata service to include the page’s Open Graph title and description in the same action.
- Check saved redirect chains and public DNS on demand in **Guardian**.
- Validate and simulate draft redirect rules through MCP.
- Walk through setup, link management, analytics, and integrations with 11 screenshots in the README and updated operator guides.

Upgrades apply two D1 migrations for AI settings, usage, and weekly reports. AI assistance starts disabled for installations that have yet to configure it. [Upgrade guide](docs/upgrading.md) · [AI settings](docs/analytics.md#enable-ai-assistance)

## v1.1.0 - 2026-11-24

- Add German, Korean, and Portuguese to the public pages, setup, admin interface, and CSV exports.
- Resolve both `pt-BR` and `pt-PT` browser preferences to the Portuguese catalog.
- Keep each language’s translations in one JSON file.

## v1.0.0 - 2026-11-24

First stable release.

- Complete setup on Cloudflare accounts that have not enabled Analytics Engine yet, then enable click analytics on the same Worker.
- Verify the published HTTPS route after a deployment and direct first-time Cloudflare accounts through `workers.dev` onboarding when needed.
- Configure `workers.dev` with the available Workers Builds credentials, open setup from the published address, and explain missing database or setup token configuration on the setup page.
- Integrate saved-link navigation into the page header and match its active state to analytics navigation.
- Keep analytics tables open when they are expanded while the page loads.

The database migrations are unchanged from v0.1.0. Preserve your Worker name, D1 database ID, and hostname settings when updating. [Upgrade guide](docs/upgrading.md)

## v0.1.0 - 2026-11-24

First public release.

- Reworked the public and owner setup screens and redesigned the admin workspace, including link configuration, reports, provisioning, and instance settings.
- Consolidated administration into a single sidebar. Saved links use navigation inside the link header, with a disclosure when space is limited.
- Added breadcrumbs and an account menu to the administration toolbar, and aligned headers, forms, and panels to shared content edges.
- Stacked instance settings in one column and standardized panel, heading, and form-action styles across administration screens.
- Put routine search, link creation, and saved-link actions first and made detailed filters and scheduling options available on demand.
- Added an owner-only operations health screen for D1, Analytics SQL, click archive gaps, conversion backlog, and the deployed Worker version.
- Extended long-range click reports with retained Analytics Engine data after the last saved UTC day.
- Fixed Cloudflare Analytics SQL errors when loading click breakdowns.
- Made redirect rules scannable with a summary and an editor for each rule.
- Generate six-character alphanumeric short paths when the slug is left blank.
- Unified administration headings, forms, actions, and tabs and aligned link search controls in a single responsive toolbar.
- Show schedule choices only when a local time occurs twice, with the UTC time for each occurrence.
- Fixed Turnstile validation on Cloudflare Workers.
- Improved custom-domain setup by giving Cloudflare assignment its own deadline and checking the live mapping when the response is inconclusive.
- Fixed domain verification on Cloudflare Workers and added separate messages for DNS, HTTPS, and server errors.
- Added owner-controlled administration on verified custom domains, with sign-in using existing passkeys.
- Fixed Cloudflare Custom Domain assignment for hostnames with existing MX or TXT records.
- Added link-list sorting by creation date in either direction and by most recently updated, with stable pagination that preserves filters.
- Added a per-link redirect-rule simulator for sample visitor context. Simulation does not redirect a visitor or record a click.
- Added per-link redirect-rule editing and reordering by drag or keyboard, with stable rule IDs for saved campaign parameters.
- Added per-destination UTM settings, template snapshots, and safe URL previews in the link detail view.
- Added permanent-redirect cache guidance and live UTC previews for link schedules.
- Added a comparison with the preceding 14 days and breakdowns by country or region, referrer, operating system, and applied rule to the dashboard.
- Added per-link reporting for shared conversion goals and localized admin CSV column headers.
- Added owner-managed administrator invitations with one-time passkey registration, invitation revocation, and administrator deactivation.
- Added owner-requested recovery for missing daily click history while source events remain available, alongside scheduled rollups and reconciliation.
- Added operational and translation-maintenance guides.
- Documented the Deploy to Cloudflare and Workers Builds installation paths.
- Documented the scoped, stateless Streamable HTTP MCP endpoint and its bearer-key requirements.
