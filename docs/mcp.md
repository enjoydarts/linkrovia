# Model Context Protocol

Linkrovia exposes link management, redirect rules, UTM settings, QR codes, and reports to MCP clients over Streamable HTTP. See the [REST API guide](api.md) for HTTP endpoints and request examples.

1. As the owner, enable MCP under **MCP** in the admin console. Copy the endpoint from this page. It ends in `/mcp` and uses the instance's management hostname.
2. In **API keys**, create a dedicated key for the client. Select `mcp:connect` and the scopes for the tools you need. Start with `links:read` to read links. Add `analytics:read` for reports, `links:write` for link and UTM changes, or `conversions:manage` to manage conversion goals.
3. Open the matching client example on the **MCP** page and merge it into your existing client settings. The file examples use environment variables or a password prompt to keep the key out of your settings. Set each environment variable on the host where the client runs and restart it so it picks up the value.
4. Confirm the client discovers Linkrovia's tools and try a read-only tool such as `list_links` if your key includes `links:read`.

Revoke a client's key under **API keys** to disconnect it, or disable MCP to disconnect all clients.

## Client configuration

In the table, `LINKROVIA_MCP_TOKEN` holds the issued key with no prefix. The admin console fills in your instance's endpoint in every file example.

| Client                   | Where to configure it                                                                           | How to supply the key                                                                                                                                                                                                                                                                                  |
| ------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Codex                    | `~/.codex/config.toml`                                                                          | Set `bearer_token_env_var = "LINKROVIA_MCP_TOKEN"`. [Codex MCP configuration](https://developers.openai.com/codex/mcp)                                                                                                                                                                                 |
| Claude Code              | Project `.mcp.json`                                                                             | Set a Streamable HTTP server with `"type": "http"` and `"Authorization": "Bearer ${LINKROVIA_MCP_TOKEN}"` in `headers`. Approve the project server when prompted. [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp)                                                                 |
| GitHub Copilot           | `~/.copilot/mcp-config.json` under `mcpServers`. If you set `COPILOT_HOME`, use that directory. | Use `"type": "http"`, `"tools": ["*"]` and `"Authorization": "Bearer ${LINKROVIA_MCP_TOKEN}"` in `headers`. The key's scopes determine which tools Linkrovia exposes. [Copilot configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration#_portable-configuration) |
| VS Code (editor-managed) | `.vscode/mcp.json` or **MCP: Open User Configuration**                                          | Use the `servers` and `inputs` example on the MCP page. VS Code prompts for the key using a password input. [VS Code MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)                                                                               |
| Cursor                   | `~/.cursor/mcp.json` or `.cursor/mcp.json`                                                      | Set `"Authorization": "Bearer ${env:LINKROVIA_MCP_TOKEN}"` in `headers`. [Cursor MCP configuration](https://cursor.com/docs/mcp)                                                                                                                                                                       |
| Gemini CLI               | `~/.gemini/settings.json`                                                                       | Set `httpUrl` to the endpoint and `"Authorization": "Bearer ${LINKROVIA_MCP_TOKEN}"` in `headers`. [Gemini CLI MCP configuration](https://geminicli.com/docs/tools/mcp-server/) and [environment-variable references](https://geminicli.com/docs/reference/configuration/)                             |

## Claude web, Desktop and Cowork

If your Claude account shows **Request headers** in the custom connector dialog, add a custom Web connector under **Customize → Connectors**. Enter the Linkrovia MCP endpoint, select **No sign-in**, and set the required `Authorization` header to `Bearer YOUR_LINKROVIA_API_KEY` with the issued key. Claude sends the header from its cloud, so the endpoint must be reachable from the internet on HTTPS port 443. Request header authentication is in limited beta. For organization-wide connectors, all members who can use the connector share the key's permissions. [Claude custom connector documentation](https://claude.com/docs/connectors/custom/add-unlisted#authenticate-with-request-headers)

Claude Desktop can also launch a local stdio bridge. This path works from the desktop's network and uses [mcp-remote 0.16.6](https://github.com/punkpeye/mcp-remote/releases/tag/v0.16.6), a third-party package:

1. Install Node.js and the pinned bridge with `npm install --global mcp-remote@0.16.6`.
2. Launch Claude Desktop with `LINKROVIA_MCP_AUTHORIZATION` set in the environment it inherits. The value is `Bearer`, one space and the issued key. Keep the value in your local secret store and have your launcher supply it to the process.
3. Open **Settings → Developer → Edit Config** in Claude Desktop and merge the stdio example shown on Linkrovia's MCP page. If the app cannot locate `mcp-remote`, set `command` to the full path of the installed executable. Fully quit and relaunch Claude Desktop after changing the configuration. [Bridge configuration reference](https://github.com/punkpeye/mcp-remote/tree/v0.16.6#custom-headers)

## Other MCP clients

The endpoint accepts stateless Streamable HTTP and requires the `Authorization: Bearer` header on every request. [MCP transport specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)

ChatGPT custom plugins require OAuth for authenticated MCP connections. Linkrovia's endpoint uses a scoped API key, so direct connection through ChatGPT's custom plugin setup is unavailable. [ChatGPT MCP authentication](https://developers.openai.com/plugins/build/auth)

## Tools and permissions

Every key needs `mcp:connect`. Tool discovery lists the operations available to that key's scopes and role. A read-only reporting client can use `mcp:connect` and `analytics:read`.

| Additional scope     | Tools                                                                                                                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `links:read`         | `list_links`, `get_link`, `list_link_rules`, `get_link_health`, `get_link_qr`, `download_link_qr_png`, `simulate_redirect`, `validate_routing_rule`, `simulate_routing_rule`, `list_domains`, `list_utm_templates`, `get_utm_template`, `preview_utm` |
| `links:write`        | `create_link`, `update_link`, `disable_link`, `delete_link`, `set_link_rules`, `create_link_qr`, `set_link_protection`, `create_utm_template`, `update_utm_template`, `delete_utm_template`, `set_link_utm`                                           |
| `analytics:read`     | `get_link_analytics`, `get_analytics_overview`, `get_analytics_summary`, `list_anomalies`, `get_link_conversion_tracking`, `list_conversion_goals`, `get_conversion_goal`, `get_conversion_analytics`                                                 |
| `conversions:manage` | `create_conversion_goal`, `update_conversion_goal`, `delete_conversion_goal`, `set_link_conversion_tracking` (owner-issued key only)                                                                                                                  |

The MCP endpoint rate-limits each key, accepts request bodies up to 256 KiB, and checks the origin when a client supplies an `Origin` header. Tools apply the same validation and permissions as the corresponding REST operations. Linkrovia's MCP audit entry records the user, key ID, and tool name. Tool arguments and key secrets stay out of that entry. Manage DNS, API keys, and backups through their dedicated interfaces. Conversion event intake remains a separate REST integration, and visitors redeem one-time links through the redirect flow.

## Manage links

Use `list_links` or `get_link` to find a link ID and its current `updatedAt` version. Supply that version to update, disable, delete, or change link settings. If a write reports `stale_link`, read the current state and review any changes before retrying. Use `get_link_health` to check the saved link's routing and DNS health.

For route management, start with `list_link_rules`. `set_link_rules` replaces the whole rule list using the link version returned by that read. Keep the ID of each rule you want to retain, so references and rule-specific UTM settings stay attached. Omit the ID or supply null for a new rule. An empty array removes all saved rules. Run `simulate_redirect` with a hypothetical visitor to test the saved routing. Updating the rules turns off conversion tracking for the link. Review the new destinations before enabling it again.

Use `get_link_qr` to check if a QR code exists. If `qr` is null, `create_link_qr` creates the default QR code. The QR result includes the public redirect URL and relative REST download paths for SVG and PNG. Resolve those paths against the management origin and use a key with `links:read` to download them. `download_link_qr_png` returns an MCP image content block containing base64 PNG data so clients with image support can display it directly.

`set_link_protection` accepts `none`, `password`, `one_time`, or `password_one_time` with the current link version. If you supply a password, the MCP client receives it as a tool argument and may store it in transcripts or logs. Enter passwords in the admin console or submit them directly via REST when the client retains arguments.

## Apply UTM values

Use `preview_utm` to inspect a destination URL with UTM values. Read a template with `get_utm_template` before updating or deleting it so you have its current `updatedAt` version. To apply UTM values, call `set_link_utm` with the link ID and current link version. Omit `ruleId` for the default destination or use an ID returned by `list_link_rules` for a rule destination. Supply a `templateId` to copy the template's current values and use `values` to override individual fields. Template edits leave values already applied to links intact. Omit both `templateId` and `values` to clear the selected destination's UTM settings.

## Read reports and manage conversions

Use `get_analytics_overview` for instance-wide click analytics and `get_link_analytics` for a single link. `get_analytics_summary` compares the two most recent completed seven-day periods in UTC. `list_anomalies` returns large changes from that comparison. Both use aggregate analytics and can run with Linkrovia AI disabled.

Use `get_link_conversion_tracking` to check whether tracking is enabled and whether the link is eligible. With an owner-issued key that includes `conversions:manage`, use `set_link_conversion_tracking` and the current link version to opt a link in or out. Opt-in requires a 302 or 307 redirect. Conversion goals can apply across the instance or to one link. The goal's event name and link assignment are set at creation. `delete_conversion_goal` archives the goal and retains its event history. `get_conversion_analytics` reads conversion summaries for a date range of up to 30 days.

## Draft routing

Use `validate_routing_rule` with a `rule` object to check and normalize one unsaved rule. Provide its `destinationUrl`, integer `priority`, and one to five `conditions` with `type`, `operator`, and `value`. The optional `isActive` defaults to true. A valid result includes `valid: true` and the normalized `rule`. If the arguments match the input schema but the rule fails validation, the result includes `valid: false` and `fieldErrors`.

Use `simulate_routing_rule` with the same `rule`, a top-level `destinationUrl` for the fallback, and an optional `visitor` with `os`, `device`, `country`, `region`, or `language`. The result includes the selected `destinationUrl`, `fallbackUsed`, and `reasonCodes`. The `matchedRuleId` is `draft` when the rule matches and null when the fallback applies.

Both tools accept public HTTP or HTTPS destinations and run without contacting those URLs or invoking Linkrovia AI. Use `simulate_redirect` with a saved link ID to include its current configuration.
