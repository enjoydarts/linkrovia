# REST API

Use the REST API to manage links and campaigns, read reports, and record conversions. Send requests to `https://<management-host>/api/v1`, on the same hostname you use to sign in to Linkrovia.

## Authentication

Create a dedicated credential under **API keys** in the admin console. Send it as `Authorization: Bearer <key>` over HTTPS. Select each scope your client needs, including read scopes for any resources it needs to retrieve before writing. Keep keys in a secret store or server environment and revoke them in the admin console when they are no longer needed. See [MCP client setup](mcp.md) for MCP authentication.

For the examples below, set `LINKROVIA_API_KEY` in your shell environment and replace the example management hostname with yours. The examples use `jq` to read response fields and build request bodies.

```sh
API='https://manage.example.com/api/v1'
lr() {
  curl --silent --show-error --fail-with-body \
    -H "Authorization: Bearer ${LINKROVIA_API_KEY}" "$@"
}
```

## Responses, pagination, and editing

JSON requests use `Content-Type: application/json`. Most JSON bodies are limited to 256 KiB. CSV import and conversion events have their own limits.

API errors use `application/problem+json`. Use the HTTP status and machine-readable `code` for branching. `fieldErrors` maps fields to arrays of validation messages.

```json
{
  "type": "about:blank",
  "title": "Conflict",
  "status": 409,
  "detail": "The link changed. Get its latest updatedAt value and retry.",
  "code": "stale_link",
  "requestId": "67148c1d-7e29-4fb1-a25d-5b7e37611163",
  "fieldErrors": {}
}
```

| Status    | Handling                                                                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 400       | Check `code` and `fieldErrors`, then correct the request.                                                                                                                |
| 401       | Check that the bearer key is present, active, and valid.                                                                                                                 |
| 403       | Check the required scope or owner role.                                                                                                                                  |
| 404       | Check the resource ID and whether it is available for the operation.                                                                                                     |
| 409       | Read `code`. For `stale_link`, reload the link, reconcile the changes, and retry with the current version. For `slug_conflict`, choose an available slug for the domain. |
| 413 / 415 | Check the payload size or content type.                                                                                                                                  |
| 429       | Wait according to `Retry-After`.                                                                                                                                         |

Read a link or its settings before editing. Link `PATCH`, rules, UTM, protection, and conversion tracking take the current integer `updatedAt` in the JSON body. Link `DELETE` takes it in the query string. Treat this value as a version returned by the server. Use the latest response version for the next update, or reload after a successful `204 No Content`.

`GET /links` returns `{ "data": [...], "nextCursor": "...", "hasMore": true }`. It accepts `q`, `domain` (a domain ID), `tag`, `status` (`active` or `inactive`), and `limit` (1–100). On later pages, pass the opaque `nextCursor` as `cursor` with the same filters. Stop when `nextCursor` is `null`.

```sh
PAGE=$(lr -G "$API/links" --data-urlencode 'status=active' --data-urlencode 'limit=25')
CURSOR=$(printf '%s' "$PAGE" | jq -r '.nextCursor // empty')
if [ -n "$CURSOR" ]; then
  lr -G "$API/links" --data-urlencode 'status=active' \
    --data-urlencode 'limit=25' --data-urlencode "cursor=$CURSOR"
fi
```

## Manage a link

### Create and inspect

List domains and choose the ID of an active domain. Creating a link requires a domain ID and an eligible HTTP or HTTPS destination. Omit `slug` to have one generated.

```sh
lr "$API/domains" | jq '.data'
DOMAIN_ID='<active-domain-id>'

LINK=$(jq -n --arg domainId "$DOMAIN_ID" \
  '{domainId: $domainId, destinationUrl: "https://example.com/launch", title: "Launch", redirectType: 302}' |
  lr -H 'Content-Type: application/json' --data-binary @- "$API/links")
LINK_ID=$(printf '%s' "$LINK" | jq -er '.id')
printf '%s\n' "$LINK" | jq '{id, shortUrl, updatedAt}'
```

`PATCH /links/{id}` updates supplied fields such as `title`, `tags`, `isActive`, or `expiresAt`. To disable a link while keeping its configuration, set `isActive` to `false`. For link protection, use `PUT /links/{id}/protection` with `updatedAt` and a `mode` of `none`, `password`, `one_time`, or `password_one_time`. Protected links require a 302 or 307 redirect. Supply `password` when enabling a password mode for a link that has no password, or when changing the existing password. See [Cloudflare plan considerations](cloudflare-plans.md) for password-protection CPU usage.

### Configure and simulate redirect rules

Read and submit the complete rule set with the current link version. Rules with lower `priority` values are evaluated first. Keep the IDs of existing rules to retain their UTM configuration. Use `null` or omit the ID for each new rule. Omitted existing rules are removed with their rule-specific UTM settings. Send an empty array to clear all rules. A successful rule update turns off conversion tracking for the link. Review the new destinations before enabling it again.

```sh
RULES=$(lr "$API/links/$LINK_ID/rules")
printf '%s' "$RULES" | jq '{
  updatedAt,
  rules: (.rules + [{
    id: null,
    conditions: [{type: "country", operator: "eq", value: "JP"}],
    destinationUrl: "https://example.com/ja/launch",
    priority: 10,
    isActive: true
  }])
}' | lr -X PUT -H 'Content-Type: application/json' --data-binary @- \
  "$API/links/$LINK_ID/rules"

lr -H 'Content-Type: application/json' --data '{"country":"JP","language":"ja"}' \
  "$API/links/$LINK_ID/simulate"
```

The simulation evaluates the saved configuration without visiting the destination. It accepts optional `country`, `region`, `language`, `os`, `device`, `referrer`, and an epoch-second `at` value. The health endpoint follows a saved link through locally known redirects and can check public DNS for the terminal hostname.

### Apply UTM parameters

Create or select a template. `GET /utm/templates` returns an unpaginated `{"data":[...]}`. Use the item endpoint to retrieve one template. For template updates pass its current `updatedAt` in the PATCH body. For deletion pass it as a query parameter. On `409 stale_template`, reload the template before retrying.

```sh
TEMPLATE_ID=$(lr -H 'Content-Type: application/json' \
  --data '{"name":"Product launch","values":{"source":"newsletter","medium":"email"}}' \
  "$API/utm/templates" | jq -er '.id')

CURRENT=$(lr "$API/links/$LINK_ID")
printf '%s' "$CURRENT" | jq --arg templateId "$TEMPLATE_ID" '{
  updatedAt, templateId: $templateId, values: {campaign: "launch"}
}' | lr -X PUT -H 'Content-Type: application/json' --data-binary @- \
  "$API/links/$LINK_ID/utm"
```

Omit `ruleId` or send `null` to target the default destination. Pass an existing rule ID to target that rule. Each request replaces the UTM settings for the selected destination. Template values are saved as a snapshot, and manual values override matching template keys. Sending only `updatedAt` and, for a rule, `ruleId` clears the selected destination. The response includes the link's new `updatedAt` and `utmConfig`. Use `POST /utm/preview` with `destinationUrl` and `values` to preview parameters without saving.

### Generate and download a QR code

`GET /links/{id}/qr` returns the saved QR metadata or `"qr": null`. `POST` creates the QR code if needed and returns the existing metadata on later requests. `qr.url` is the public QR redirect URL. Resolve `svgUrl` and `pngUrl` against the management origin, and authenticate the downloads.

```sh
QR=$(lr -X POST "$API/links/$LINK_ID/qr")
PNG_PATH=$(printf '%s' "$QR" | jq -er '.qr.pngUrl')
lr --output launch-qr.png "${API%/api/v1}$PNG_PATH"
```

## Read reports and record conversions

Read click totals and breakdowns as JSON, or download per-link CSV. For explicit dates use `from` and `to` in YYYY-MM-DD format and a `tz` time zone. See the [analytics guide](analytics.md) for report and archive behavior.

```sh
lr "$API/analytics/overview"
lr "$API/links/$LINK_ID/analytics?tz=UTC"
lr --output clicks.csv "$API/links/$LINK_ID/analytics.csv?tz=UTC"
```

For attributed conversions, use an owner-issued API key with `conversions:manage` to enable tracking on an eligible 302 or 307 link. Create a conversion goal, then record events from your backend using a separate key with `conversions:write`. Pass the `cl_ref` query parameter received by your destination as the optional `clickRef` to associate an event with a click. Send a stable `Idempotency-Key` (1–128 printable ASCII characters excluding spaces) per event and reuse it for retries. Use the actual event time in epoch seconds.

```sh
TRACKING=$(lr "$API/links/$LINK_ID/conversion-tracking")
printf '%s' "$TRACKING" | jq '{updatedAt, enabled: true}' |
  lr -X PUT -H 'Content-Type: application/json' --data-binary @- \
    "$API/links/$LINK_ID/conversion-tracking"

GOAL_ID=$(jq -n --arg linkId "$LINK_ID" \
  '{linkId: $linkId, name: "Trial signup", eventName: "trial_signup"}' |
  lr -H 'Content-Type: application/json' --data-binary @- "$API/conversion-goals" |
  jq -er '.id')

# Set LINKROVIA_CONVERSIONS_KEY to the backend key with conversions:write.
jq -n --arg goalId "$GOAL_ID" --argjson occurredAt "$(date +%s)" \
  '{goalId: $goalId, occurredAt: $occurredAt}' |
  LINKROVIA_API_KEY="$LINKROVIA_CONVERSIONS_KEY" lr -H 'Content-Type: application/json' -H 'Idempotency-Key: signup-12345' \
    --data-binary @- "$API/conversions/events"

lr "$API/conversions/analytics?tz=UTC"
```

New events return `201`, and recognized retries return `200`. See the [analytics guide](analytics.md) for click references, attribution, and reporting.

## Endpoint and scope reference

All paths below are relative to `/api/v1`. For request and response schemas, see the [OpenAPI specification](../static/openapi.yaml), also available at `/openapi.yaml` on your management host.

| Method and path                                                                                                            | Scope                                   |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `GET /domains`                                                                                                             | `links:read`                            |
| `POST /domains`                                                                                                            | `domains:write` (create a draft)        |
| `GET /links`, `GET /links/{id}`                                                                                            | `links:read`                            |
| `POST /links`, `PATCH /links/{id}`, `DELETE /links/{id}`                                                                   | `links:write`                           |
| `GET /links/{id}/rules`                                                                                                    | `links:read`                            |
| `PUT /links/{id}/rules`, `PUT /links/{id}/protection`, `PUT /links/{id}/utm`                                               | `links:write`                           |
| `POST /links/{id}/simulate`, `GET /links/{id}/health`                                                                      | `links:read`                            |
| `GET /links/{id}/qr`, `GET /links/{id}/qr.svg`, `GET /links/{id}/qr.png`                                                   | `links:read`                            |
| `POST /links/{id}/qr`                                                                                                      | `links:write`                           |
| `POST /links/import/validate`, `POST /links/import`                                                                        | `links:write`                           |
| `GET /utm/templates`, `GET /utm/templates/{id}`, `POST /utm/preview`                                                       | `links:read`                            |
| `POST /utm/templates`, `PATCH /utm/templates/{id}`, `DELETE /utm/templates/{id}`                                           | `links:write`                           |
| `GET /analytics/overview`, `GET /links/{id}/analytics`, `GET /links/{id}/analytics.csv`                                    | `analytics:read`                        |
| `GET /conversion-goals`, `GET /conversion-goals/{id}`, `GET /conversions/analytics`, `GET /links/{id}/conversion-tracking` | `analytics:read`                        |
| `POST /conversion-goals`, `PATCH /conversion-goals/{id}`, `DELETE /conversion-goals/{id}`                                  | `conversions:manage`                    |
| `PUT /links/{id}/conversion-tracking`                                                                                      | `conversions:manage` (owner-issued key) |
| `POST /conversions/events`                                                                                                 | `conversions:write`                     |

For CSV import, send the UTF-8 file itself with `Content-Type: text/csv`. Files may contain up to 500 data rows and use up to 1 MiB. Preview at `/links/import/validate`. Submit the same file to `/links/import` to commit. Both endpoints accept `duplicate=error|skip`, `tz`, and `offset` for batches.

### Owner session endpoints

Domain connection operations and configuration backups use a signed-in owner's session on the management hostname. For POST requests include a same-origin `Origin` and the session's `X-CSRF-Token`. Use **Domains** and **Backup** in the admin console to complete these workflows.

| Method and path                                               | Purpose                             |
| ------------------------------------------------------------- | ----------------------------------- |
| `GET /domains/{id}/connection`                                | Read connection status.             |
| `POST /domains/preflight`, `POST /domains/{id}/verify`        | Check and verify a custom hostname. |
| `POST /domains/{id}/connect`, `POST /domains/{id}/disconnect` | Connect or disconnect a hostname.   |
| `GET /settings/export`, `POST /backup/export`                 | Download a configuration backup.    |
| `POST /backup/validate`, `POST /backup/restore`               | Preview and restore a backup.       |

See [custom domains](domains.md) and the [backup protocol](backup.md#owner-api) for the connection and recovery workflows.
