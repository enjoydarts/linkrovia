import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { loadTrafficInsights } from '../analytics/insights';
import type { ApiKeyScope, authorizeApiKey } from '../auth/api-keys';
import { uuidV7 } from '../auth/crypto';
import { parseRule, type FieldErrors } from '../links/api-input';
import { parseSimulationInput, simulateTarget } from '../links/simulation';
import { listDomains } from '../links/store';
import { parseDestinationUrl } from '../security/url-policy';
import { deviceTypes, operatingSystems } from '../targeting/visitor';
import { utmKeys } from '../utm';
import { listUtmTemplates } from '../utm/templates';
import {
  GET as listLinks,
  POST as createLink,
} from '../../../routes/api/v1/links/+server';
import {
  GET as getLink,
  PATCH as updateLink,
} from '../../../routes/api/v1/links/[id]/+server';
import { GET as getLinkAnalytics } from '../../../routes/api/v1/links/[id]/analytics/+server';
import { POST as simulateRedirect } from '../../../routes/api/v1/links/[id]/simulate/+server';
import { POST as createUtmTemplate } from '../../../routes/api/v1/utm/templates/+server';

type Principal = NonNullable<Awaited<ReturnType<typeof authorizeApiKey>>>;
type Result = Record<string, unknown>;
type Params = Record<string, string>;
type RouteId = NonNullable<RequestEvent['route']['id']>;

export const mcpToolScopes = {
  list_links: 'links:read',
  get_link: 'links:read',
  create_link: 'links:write',
  update_link: 'links:write',
  disable_link: 'links:write',
  delete_link: 'links:write',
  list_link_rules: 'links:read',
  set_link_rules: 'links:write',
  get_link_health: 'links:read',
  get_link_qr: 'links:read',
  create_link_qr: 'links:write',
  download_link_qr_png: 'links:read',
  set_link_protection: 'links:write',
  get_link_conversion_tracking: 'analytics:read',
  set_link_conversion_tracking: 'conversions:manage',
  simulate_redirect: 'links:read',
  validate_routing_rule: 'links:read',
  simulate_routing_rule: 'links:read',
  get_link_analytics: 'analytics:read',
  get_analytics_overview: 'analytics:read',
  get_analytics_summary: 'analytics:read',
  list_anomalies: 'analytics:read',
  list_domains: 'links:read',
  list_utm_templates: 'links:read',
  get_utm_template: 'links:read',
  create_utm_template: 'links:write',
  update_utm_template: 'links:write',
  delete_utm_template: 'links:write',
  preview_utm: 'links:read',
  set_link_utm: 'links:write',
  list_conversion_goals: 'analytics:read',
  get_conversion_goal: 'analytics:read',
  create_conversion_goal: 'conversions:manage',
  update_conversion_goal: 'conversions:manage',
  delete_conversion_goal: 'conversions:manage',
  get_conversion_analytics: 'analytics:read',
} as const satisfies Record<string, ApiKeyScope>;

const id = z.string().regex(/^[a-z0-9_-]{1,100}$/i);
const epochSecond = z.int().min(-8_640_000_000_000).max(8_640_000_000_000);
const version = epochSecond.min(0);
const destination = z.string().max(8192);
const pageSize = z.int().min(1).max(30).default(20);
const page = z.strictObject({
  limit: pageSize,
  offset: z.int().min(0).max(100_000).default(0),
});
const utmValues = z.partialRecord(
  z.enum([...utmKeys, 'source', 'medium', 'campaign', 'term', 'content']),
  z.string().max(256),
);
const conditionType = z.enum(['os', 'device', 'country', 'region', 'language']);
const condition = z.strictObject({
  type: conditionType,
  operator: z.enum(['eq', 'base_language']),
  value: z.string().max(128),
});
const ruleProperties = {
  priority: z.int(),
  destinationUrl: destination,
  isActive: z.boolean().optional(),
};
const rule = z.union([
  z.strictObject({
    ...ruleProperties,
    conditions: z.array(condition).min(1).max(5),
  }),
  z.strictObject({
    ...ruleProperties,
    ...condition.shape,
    operator: condition.shape.operator.optional(),
  }),
]);
const visitorFields = {
  os: z.enum(operatingSystems).optional(),
  device: z.enum(deviceTypes).optional(),
  country: z.string().max(7).optional(),
  region: z.string().max(16).optional(),
  language: z.string().max(128).optional(),
};
const invalidRule = ['Enter valid conditions, priority and destination.'];
const linkFields = {
  domainId: id,
  destinationUrl: destination,
  slug: z.string().max(64).nullable().optional(),
  title: z.string().max(200).nullable().optional(),
  redirectType: z.literal([301, 302, 307, 308]).optional(),
  isActive: z.boolean().optional(),
  startsAt: epochSecond.nullable().optional(),
  expiresAt: epochSecond.nullable().optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  rules: z.array(rule).max(20).optional(),
  utmConfig: z
    .strictObject({
      default: utmValues.optional(),
      rules: z.record(z.string().max(64), utmValues).optional(),
    })
    .nullable()
    .optional(),
};
const linkUpdate = z
  .strictObject(linkFields)
  .partial()
  .extend({ id, updatedAt: version });

const linkVersion = z.strictObject({ id, updatedAt: version });
const savedRuleId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i);
const savedRule = z.union([
  rule.options[0].extend({ id: savedRuleId.nullable().optional() }),
  rule.options[1].extend({ id: savedRuleId.nullable().optional() }),
]);
const template = z.strictObject({
  name: z.string().min(1).max(80),
  description: z.string().max(256).nullable().optional(),
  values: utmValues,
});
const conversionGoal = z.strictObject({
  name: z.string().min(1).max(120),
  eventName: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  linkId: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,95}$/i)
    .nullable()
    .optional(),
  attributionWindowHours: z.int().min(1).max(720).optional(),
  isActive: z.boolean().optional(),
});
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const reportDates = {
  from: date.optional(),
  to: date.optional(),
  tz: z.string().max(100).optional(),
};
const analyticsFilters = {
  ...reportDates,
  range: z.enum(['24h', '7d', '30d', '90d', '1y', 'all']).optional(),
  granularity: z.enum(['hour', 'day', 'week', 'month']).optional(),
  ruleId: id.optional(),
  source: z.enum(['link', 'qr']).optional(),
  dimension: z
    .enum([
      'country',
      'region',
      'referrer',
      'device',
      'os',
      'browser',
      'rule',
      'source',
      'traffic',
      'link',
    ])
    .optional(),
  filter: z.string().max(32).optional(),
  key: z.string().max(255).optional(),
};

type Operation = 'read' | 'create' | 'change';

function toolError(
  message: string,
  structuredContent?: Result,
): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    structuredContent,
  };
}

function toolResult(value: Result): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

export function registerMcpTools(
  server: McpServer,
  event: RequestEvent,
  db: D1Database,
  principal: Principal,
) {
  function register<Args extends object>(
    name: keyof typeof mcpToolScopes,
    description: string,
    inputSchema: z.ZodType<Args>,
    run: (args: Args, signal: AbortSignal) => Promise<CallToolResult>,
    {
      operation = 'read',
      openWorld = false,
      ownerOnly = false,
    }: {
      operation?: Operation;
      openWorld?: boolean;
      ownerOnly?: boolean;
    } = {},
  ) {
    const scope = mcpToolScopes[name];
    if (
      !principal.scopes.includes(scope) ||
      (ownerOnly && principal.role !== 'owner')
    )
      return;
    server.registerTool(
      name,
      {
        description,
        inputSchema,
        annotations: {
          readOnlyHint: operation === 'read',
          destructiveHint: operation === 'change',
          openWorldHint: openWorld,
        },
      },
      async (args, ctx) => {
        const signal = AbortSignal.any([
          event.request.signal,
          ctx.mcpReq.signal,
        ]);
        if (signal.aborted) return toolError('Request cancelled.');
        try {
          await db
            .prepare(
              `INSERT INTO audit_events (id, user_id, action, entity_type, entity_id, metadata_json)
               VALUES (?, ?, 'mcp.tool_called', 'mcp_tool', ?, ?)`,
            )
            .bind(
              uuidV7(),
              principal.userId,
              name,
              JSON.stringify({ apiKeyId: principal.id }),
            )
            .run();
          if (signal.aborted) return toolError('Request cancelled.');
          return await run(args, signal);
        } catch {
          return toolError('Linkrovia could not complete the tool request.');
        }
      },
    );
  }

  async function rest<P extends Params, Route extends RouteId>(
    handler: RequestHandler<P, Route> | Promise<RequestHandler<P, Route>>,
    route: Route,
    params: P,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    signal: AbortSignal,
    {
      query,
      body,
      png,
    }: {
      query?: Record<string, string | number | undefined>;
      body?: object;
      png?: true;
    } = {},
  ): Promise<CallToolResult> {
    const path = route.replace('[id]', () => encodeURIComponent(params.id));
    const url = new URL(path, event.url);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers = new Headers();
    headers.set('authorization', event.request.headers.get('authorization')!);
    if (body) headers.set('content-type', 'application/json');
    const request = new Request(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    const response = await (
      await handler
    )({
      ...event,
      locals: { ...event.locals, session: null },
      params,
      request,
      route: { id: route },
      url,
    });
    if (response.status >= 500)
      return toolError('Linkrovia could not complete the tool request.');
    if (!response.ok) {
      const result = await response.json<Result>();
      return toolError('Linkrovia rejected the tool request.', {
        status: response.status,
        code: result.code,
        fieldErrors: result.fieldErrors,
      });
    }
    if (response.status === 204) return toolResult({ success: true });
    if (png) {
      const mimeType = 'image/png';
      if (response.headers.get('content-type') !== mimeType)
        return toolError('Linkrovia did not return a PNG image.');
      return {
        content: [
          {
            type: 'image',
            mimeType,
            data: Buffer.from(await response.arrayBuffer()).toString('base64'),
          },
        ],
      };
    }
    return toolResult(await response.json<Result>());
  }

  register(
    'list_links',
    'List links with filters and a page cursor.',
    z.strictObject({
      q: z.string().min(1).max(200).optional(),
      domain: id.optional(),
      tag: z.string().min(1).max(50).optional(),
      status: z.enum(['active', 'inactive']).optional(),
      cursor: z
        .string()
        .regex(/^\d{1,12}:[0-9a-f-]{36}$/)
        .optional(),
      limit: pageSize,
    }),
    (query, signal) =>
      rest(listLinks, '/api/v1/links', {}, 'GET', signal, { query }),
  );
  register(
    'get_link',
    'Get a link and its redirect rules by ID.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(getLink, '/api/v1/links/[id]', params, 'GET', signal),
  );
  register(
    'create_link',
    'Create a new short link.',
    z.strictObject(linkFields),
    (body, signal) =>
      rest(createLink, '/api/v1/links', {}, 'POST', signal, { body }),
    { operation: 'create' },
  );
  register(
    'update_link',
    'Update an existing link using its current updatedAt value.',
    linkUpdate,
    ({ id, ...body }, signal) =>
      rest(updateLink, '/api/v1/links/[id]', { id }, 'PATCH', signal, { body }),
    { operation: 'change' },
  );
  register(
    'disable_link',
    'Deactivate an existing link using its current updatedAt value.',
    linkVersion,
    ({ id, updatedAt }, signal) =>
      rest(updateLink, '/api/v1/links/[id]', { id }, 'PATCH', signal, {
        body: { updatedAt, isActive: false },
      }),
    { operation: 'change' },
  );
  register(
    'delete_link',
    'Delete a link using its current updatedAt value.',
    linkVersion,
    ({ id, updatedAt }, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/+server').then(
          (route) => route.DELETE,
        ),
        '/api/v1/links/[id]',
        { id },
        'DELETE',
        signal,
        { query: { updatedAt } },
      ),
    { operation: 'change' },
  );
  register(
    'list_link_rules',
    'List the saved redirect rules and current link updatedAt value.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/rules/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/links/[id]/rules',
        params,
        'GET',
        signal,
      ),
  );
  register(
    'set_link_rules',
    'Replace saved redirect rules and their priorities. Keep each existing rule ID to preserve its identity. Omit the ID or use null for new rules. An empty list removes all rules.',
    linkVersion.extend({ rules: z.array(savedRule).max(20) }),
    ({ id, ...body }, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/rules/+server').then(
          (route) => route.PUT,
        ),
        '/api/v1/links/[id]/rules',
        { id },
        'PUT',
        signal,
        { body },
      ),
    { operation: 'change' },
  );
  register(
    'get_link_health',
    'Evaluate saved redirect and DNS health for a link.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/health/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/links/[id]/health',
        params,
        'GET',
        signal,
      ),
    { openWorld: true },
  );
  register(
    'get_link_qr',
    'Get the saved link QR code and its download URLs.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/qr/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/links/[id]/qr',
        params,
        'GET',
        signal,
      ),
  );
  register(
    'create_link_qr',
    'Create the default QR code for a link or return its existing QR code.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/qr/+server').then(
          (route) => route.POST,
        ),
        '/api/v1/links/[id]/qr',
        params,
        'POST',
        signal,
      ),
    { operation: 'create' },
  );
  register(
    'download_link_qr_png',
    'Download the saved link QR code as a PNG image.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/qr.png/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/links/[id]/qr.png',
        params,
        'GET',
        signal,
        { png: true },
      ),
  );
  register(
    'set_link_protection',
    'Change link protection using the current updatedAt value. Supplying a password sends it through your MCP client. Use the admin console or REST directly if your client records tool arguments.',
    linkVersion.extend({
      mode: z.enum(['none', 'password', 'one_time', 'password_one_time']),
      password: z.string().max(128).optional(),
    }),
    ({ id, ...body }, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/protection/+server').then(
          (route) => route.PUT,
        ),
        '/api/v1/links/[id]/protection',
        { id },
        'PUT',
        signal,
        { body },
      ),
    { operation: 'change' },
  );
  register(
    'get_link_conversion_tracking',
    'Get conversion tracking settings and the current updatedAt value for a link.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/conversion-tracking/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/links/[id]/conversion-tracking',
        params,
        'GET',
        signal,
      ),
  );
  register(
    'set_link_conversion_tracking',
    'Enable or disable conversion tracking for a link using its current updatedAt value.',
    linkVersion.extend({ enabled: z.boolean() }),
    ({ id, ...body }, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/conversion-tracking/+server').then(
          (route) => route.PUT,
        ),
        '/api/v1/links/[id]/conversion-tracking',
        { id },
        'PUT',
        signal,
        { body },
      ),
    { operation: 'change', ownerOnly: true },
  );
  register(
    'simulate_redirect',
    'Preview which redirect rule applies to a visitor context.',
    z.strictObject({
      id,
      ...visitorFields,
      referrer: destination.nullable().optional(),
      at: epochSecond.optional(),
    }),
    ({ id, ...body }, signal) =>
      rest(
        simulateRedirect,
        '/api/v1/links/[id]/simulate',
        { id },
        'POST',
        signal,
        { body },
      ),
  );
  register(
    'validate_routing_rule',
    'Validate and normalize an unsaved redirect rule.',
    z.strictObject({ rule }),
    async ({ rule }) => {
      const draft = parseRule(rule);
      return toolResult(
        draft
          ? { valid: true, rule: draft }
          : { valid: false, fieldErrors: { rule: invalidRule } },
      );
    },
  );
  register(
    'simulate_routing_rule',
    'Preview an unsaved redirect rule and fallback URL for a hypothetical visitor.',
    z.strictObject({
      rule,
      destinationUrl: destination.describe('Default destination URL'),
      visitor: z.strictObject(visitorFields).optional(),
    }),
    async ({ rule, destinationUrl, visitor }) => {
      const draft = parseRule(rule);
      const fallback = parseDestinationUrl(destinationUrl);
      const simulation = parseSimulationInput(visitor ?? {});
      if (!draft || !fallback || 'fieldErrors' in simulation) {
        const fieldErrors: FieldErrors = {};
        if (!draft) fieldErrors.rule = invalidRule;
        if (!fallback)
          fieldErrors.destinationUrl = ['Enter a public HTTP or HTTPS URL.'];
        if ('fieldErrors' in simulation) {
          for (const [field, errors] of Object.entries(
            simulation.fieldErrors,
          )) {
            fieldErrors[`visitor.${field}`] = errors;
          }
        }
        return toolError('Linkrovia rejected the tool request.', {
          fieldErrors,
        });
      }
      const [firstCondition] = draft.conditions;
      return toolResult(
        simulateTarget(
          {
            destinationUrl: fallback.href,
            isActive: 1,
            domainActive: 1,
            connectionStatus: 'active',
            startsAt: null,
            expiresAt: null,
            consumedAt: null,
            protectionMode: 'none',
          },
          [
            {
              id: 'draft',
              priority: draft.priority,
              isActive: Number(draft.isActive),
              conditionsJson: JSON.stringify(draft.conditions),
              ruleType: firstCondition.type,
              operator: firstCondition.operator,
              ruleValue: firstCondition.value,
              destinationUrl: draft.destinationUrl,
            },
          ],
          simulation.input,
        ),
      );
    },
  );
  register(
    'get_link_analytics',
    'Read aggregate click statistics for a link.',
    z.strictObject({ id, ...analyticsFilters }),
    ({ id, ...query }, signal) =>
      rest(
        getLinkAnalytics,
        '/api/v1/links/[id]/analytics',
        { id },
        'GET',
        signal,
        { query },
      ),
  );
  register(
    'get_analytics_overview',
    'Read the instance-wide click report with optional date and breakdown filters.',
    z.strictObject(analyticsFilters),
    (query, signal) =>
      rest(
        import('../../../routes/api/v1/analytics/overview/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/analytics/overview',
        {},
        'GET',
        signal,
        { query },
      ),
  );
  register(
    'get_analytics_summary',
    'Compare aggregate clicks in the last seven completed UTC days with the preceding seven.',
    z.strictObject({}),
    async () =>
      toolResult({ ...(await loadTrafficInsights(event.locals.env)) }),
  );
  register(
    'list_anomalies',
    'List severe instance-wide click changes across the two most recent completed seven-day UTC windows.',
    z.strictObject({}),
    async () => {
      const { status, periods, anomalies, warnings } =
        await loadTrafficInsights(event.locals.env);
      return toolResult({ status, periods, anomalies, warnings });
    },
  );
  register(
    'list_domains',
    'List registered short-link hosts.',
    page,
    async ({ limit, offset }) => {
      const domains = await listDomains(db, { limit: limit + 1, offset });
      return toolResult({
        data: domains.slice(0, limit),
        nextOffset: domains.length > limit ? offset + limit : null,
      });
    },
  );
  register(
    'list_utm_templates',
    'List stored UTM templates.',
    page,
    async (query) => toolResult(await listUtmTemplates(db, query)),
  );
  register(
    'get_utm_template',
    'Get a reusable UTM template and its current updatedAt value.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(
        import('../../../routes/api/v1/utm/templates/[id]/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/utm/templates/[id]',
        params,
        'GET',
        signal,
      ),
  );
  register(
    'create_utm_template',
    'Create a reusable set of UTM values.',
    template,
    (body, signal) =>
      rest(createUtmTemplate, '/api/v1/utm/templates', {}, 'POST', signal, {
        body,
      }),
    { operation: 'create' },
  );
  register(
    'update_utm_template',
    'Update a UTM template using its current updatedAt value.',
    template.partial().extend(linkVersion.shape),
    ({ id, ...body }, signal) =>
      rest(
        import('../../../routes/api/v1/utm/templates/[id]/+server').then(
          (route) => route.PATCH,
        ),
        '/api/v1/utm/templates/[id]',
        { id },
        'PATCH',
        signal,
        { body },
      ),
    { operation: 'change' },
  );
  register(
    'delete_utm_template',
    'Delete a UTM template using its current updatedAt value.',
    linkVersion,
    ({ id, updatedAt }, signal) =>
      rest(
        import('../../../routes/api/v1/utm/templates/[id]/+server').then(
          (route) => route.DELETE,
        ),
        '/api/v1/utm/templates/[id]',
        { id },
        'DELETE',
        signal,
        { query: { updatedAt } },
      ),
    { operation: 'change' },
  );
  register(
    'preview_utm',
    'Preview a destination URL with UTM values without saving any changes or contacting the destination.',
    z.strictObject({ destinationUrl: destination, values: utmValues }),
    (body, signal) =>
      rest(
        import('../../../routes/api/v1/utm/preview/+server').then(
          (route) => route.POST,
        ),
        '/api/v1/utm/preview',
        {},
        'POST',
        signal,
        { body },
      ),
  );
  register(
    'set_link_utm',
    'Set UTM values for a link or a saved rule using the current updatedAt value. Supply templateId to copy template values and values to override individual fields. Omit both to clear the destination UTM settings. A missing ruleId targets the default destination.',
    linkVersion.extend({
      ruleId: savedRuleId.optional(),
      templateId: savedRuleId.optional(),
      values: utmValues.optional(),
    }),
    ({ id, ...body }, signal) =>
      rest(
        import('../../../routes/api/v1/links/[id]/utm/+server').then(
          (route) => route.PUT,
        ),
        '/api/v1/links/[id]/utm',
        { id },
        'PUT',
        signal,
        { body },
      ),
    { operation: 'change' },
  );
  register(
    'list_conversion_goals',
    'List conversion goals configured for the instance.',
    z.strictObject({}),
    (_args, signal) =>
      rest(
        import('../../../routes/api/v1/conversion-goals/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/conversion-goals',
        {},
        'GET',
        signal,
      ),
  );
  register(
    'get_conversion_goal',
    'Read a conversion goal by ID.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(
        import('../../../routes/api/v1/conversion-goals/[id]/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/conversion-goals/[id]',
        params,
        'GET',
        signal,
      ),
  );
  register(
    'create_conversion_goal',
    'Create a conversion goal for an existing link or the whole instance.',
    conversionGoal,
    (body, signal) =>
      rest(
        import('../../../routes/api/v1/conversion-goals/+server').then(
          (route) => route.POST,
        ),
        '/api/v1/conversion-goals',
        {},
        'POST',
        signal,
        { body },
      ),
    { operation: 'create' },
  );
  register(
    'update_conversion_goal',
    'Update a conversion goal name, attribution window, or active state.',
    conversionGoal
      .pick({ name: true, attributionWindowHours: true, isActive: true })
      .partial()
      .extend({ id }),
    ({ id, ...body }, signal) =>
      rest(
        import('../../../routes/api/v1/conversion-goals/[id]/+server').then(
          (route) => route.PATCH,
        ),
        '/api/v1/conversion-goals/[id]',
        { id },
        'PATCH',
        signal,
        { body },
      ),
    { operation: 'change' },
  );
  register(
    'delete_conversion_goal',
    'Archive a conversion goal while preserving its event history.',
    z.strictObject({ id }),
    (params, signal) =>
      rest(
        import('../../../routes/api/v1/conversion-goals/[id]/+server').then(
          (route) => route.DELETE,
        ),
        '/api/v1/conversion-goals/[id]',
        params,
        'DELETE',
        signal,
      ),
    { operation: 'change' },
  );
  register(
    'get_conversion_analytics',
    'Read conversion summaries for a date range of up to 30 days.',
    z.strictObject(reportDates),
    (query, signal) =>
      rest(
        import('../../../routes/api/v1/conversions/analytics/+server').then(
          (route) => route.GET,
        ),
        '/api/v1/conversions/analytics',
        {},
        'GET',
        signal,
        { query },
      ),
  );
}
