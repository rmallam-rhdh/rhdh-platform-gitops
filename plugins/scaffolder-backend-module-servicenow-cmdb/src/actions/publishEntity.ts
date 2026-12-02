import { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import { createTemplateAction } from '@backstage/plugin-scaffolder-node';
import { JsonObject } from '@backstage/types';

export interface CreateServiceNowCmdbPublishActionOptions {
  config: Config;
  fetchFn?: typeof fetch;
}

interface CachedToken {
  value: string;
  expiresAtMs: number;
}

const DEFAULT_TOKEN_CANDIDATES = [
  'access_token',
  'result.access_token',
  'result.token',
  'data.access_token',
  'data.token',
  'token',
];

const DEFAULT_ENTITY_ID_CANDIDATES = [
  'result.sys_id',
  'result.u_backstage_entity_id',
  'result.entity_id',
  'result.id',
  'sys_id',
  'entity_id',
  'id',
];

function joinUrl(baseUrl: string, pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const trimmedBase = baseUrl.replace(/\/+$/, '');
  const normalizedPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${trimmedBase}${normalizedPath}`;
}

function getByDotPath(obj: unknown, dotPath: string): unknown {
  if (!obj || typeof obj !== 'object') {
    return undefined;
  }
  return dotPath.split('.').reduce<unknown>((acc, segment) => {
    if (acc && typeof acc === 'object' && segment in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[segment];
    }
    return undefined;
  }, obj);
}

function readOptionalNonEmptyString(
  config: Config | undefined,
  key: string,
): string | undefined {
  const raw = config?.getOptional(key);
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function readOptionalRawString(
  config: Config | undefined,
  key: string,
): string | undefined {
  const raw = config?.getOptional(key);
  return typeof raw === 'string' ? raw : undefined;
}

function readOptionalStringMap(
  config: Config | undefined,
  key: string,
): Record<string, string> {
  const sub = config?.getOptionalConfig(key);
  if (!sub) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const k of sub.keys()) {
    const val = readOptionalRawString(sub, k);
    if (val !== undefined && val !== '') {
      result[k] = val;
    }
  }
  return result;
}

export function createServiceNowCmdbPublishAction(
  options: CreateServiceNowCmdbPublishActionOptions,
) {
  const { config, fetchFn = globalThis.fetch } = options;
  let tokenCache: CachedToken | undefined;

  return createTemplateAction({
    id: 'servicenow:cmdb:publish',
    description:
      'Acquires a short-lived ServiceNow API token using server-side credentials (Step 1) and publishes an entity payload to a custom ServiceNow CMDB endpoint (Step 2) without exposing credentials or tokens in Scaffolder task outputs.',
    supportsDryRun: true,
    schema: {
      input: z =>
        z.object({
          payload: z
            .record(z.any())
            .describe('JSON body payload sent to the custom ServiceNow publish endpoint'),
          publishPath: z
            .string()
            .optional()
            .describe(
              'Optional override for servicenowCmdb.publish.path (relative to servicenowCmdb.baseUrl)',
            ),
          method: z
            .enum(['POST', 'PUT', 'PATCH'])
            .optional()
            .describe('HTTP method for Step 2 publish call (defaults to config or POST)'),
          headers: z
            .record(z.string())
            .optional()
            .describe('Optional non-sensitive headers merged onto the Step 2 publish request'),
          authHeaderName: z
            .string()
            .optional()
            .describe(
              'Optional override for header carrying the Step 1 token (defaults to config or Authorization)',
            ),
          authHeaderPrefix: z
            .string()
            .optional()
            .describe(
              "Optional override for prefix before token value (defaults to config or 'Bearer '; pass '' for raw token)",
            ),
          entityIdField: z
            .string()
            .optional()
            .describe(
              'Optional dot-path to extract the entity/CI identifier from Step 2 JSON response (e.g. result.sys_id)',
            ),
          fallbackEntityId: z
            .string()
            .optional()
            .describe(
              'Fallback entity ID (e.g. component:default/<name>) returned when Step 2 response omits an ID or during dry-run',
            ),
          timeoutMs: z
            .number()
            .int()
            .positive()
            .optional()
            .describe('Optional per-request timeout in milliseconds'),
        }),
      output: z =>
        z.object({
          statusCode: z
            .number()
            .describe('HTTP status code returned by the ServiceNow publish endpoint'),
          entityId: z
            .string()
            .optional()
            .describe(
              'Correlation identifier for servicenow.com/entity-id extracted from Step 2 response or fallbackEntityId',
            ),
          response: z
            .record(z.any())
            .optional()
            .describe('Parsed JSON response body from the Step 2 publish endpoint'),
          dryRun: z
            .boolean()
            .optional()
            .describe('True when executed in Scaffolder template dry-run mode'),
        }),
    },

    async handler(ctx) {
      if (ctx.isDryRun) {
        ctx.logger.info(
          'Dry-run mode enabled: skipping live ServiceNow token exchange and CMDB publish calls.',
        );
        ctx.output('statusCode', 200);
        ctx.output(
          'entityId',
          ctx.input.fallbackEntityId ?? 'dry-run-servicenow-entity-id',
        );
        ctx.output('dryRun', true);
        return;
      }

      const rootCfg = config.getOptionalConfig('servicenowCmdb');
      if (!rootCfg) {
        throw new InputError(
          "Missing 'servicenowCmdb' configuration block in app-config.yaml.",
        );
      }

      const baseUrl = rootCfg.getString('baseUrl');
      const timeoutMs =
        ctx.input.timeoutMs ?? rootCfg.getOptionalNumber('timeoutMs') ?? 30000;

      // ── Step 1: Acquire short-lived ServiceNow API token in memory ──────────
      const tokenCfg = rootCfg.getOptionalConfig('token');
      const cacheEnabled = tokenCfg?.getOptionalBoolean('cacheToken') ?? false;
      const nowMs = Date.now();

      let apiToken: string | undefined;
      if (cacheEnabled && tokenCache && tokenCache.expiresAtMs > nowMs) {
        ctx.logger.info('Reusing cached ServiceNow API token.');
        apiToken = tokenCache.value;
      } else {
        const explicitTokenUrl = readOptionalNonEmptyString(tokenCfg, 'url');
        const tokenUrl = explicitTokenUrl
          ? explicitTokenUrl
          : joinUrl(
              baseUrl,
              readOptionalNonEmptyString(tokenCfg, 'path') ?? '/oauth_token.do',
            );
        const tokenMethod = (
          readOptionalNonEmptyString(tokenCfg, 'method') ?? 'POST'
        ).toUpperCase();
        const authMode =
          readOptionalNonEmptyString(tokenCfg, 'authMode') ?? 'oauth-password';
        const defaultContentType =
          authMode === 'oauth-password' || authMode === 'client-credentials'
            ? 'form'
            : 'json';
        const contentTypeMode =
          readOptionalNonEmptyString(tokenCfg, 'contentType') ??
          defaultContentType;

        const clientId = readOptionalNonEmptyString(tokenCfg, 'clientId');
        const clientSecret = readOptionalNonEmptyString(
          tokenCfg,
          'clientSecret',
        );
        const username = readOptionalNonEmptyString(tokenCfg, 'username');
        const password = readOptionalNonEmptyString(tokenCfg, 'password');
        const scope = readOptionalNonEmptyString(tokenCfg, 'scope');

        const step1Headers: Record<string, string> = {
          Accept: 'application/json',
          ...readOptionalStringMap(tokenCfg, 'headers'),
        };
        const customBodyFields = readOptionalStringMap(tokenCfg, 'body');
        const bodyParams: Record<string, string> = {};

        if (authMode === 'oauth-password') {
          bodyParams.grant_type = 'password';
          if (clientId) bodyParams.client_id = clientId;
          if (clientSecret) bodyParams.client_secret = clientSecret;
          if (username) bodyParams.username = username;
          if (password) bodyParams.password = password;
          if (scope) bodyParams.scope = scope;
          Object.assign(bodyParams, customBodyFields);
        } else if (authMode === 'client-credentials') {
          bodyParams.grant_type = 'client_credentials';
          if (clientId) bodyParams.client_id = clientId;
          if (clientSecret) bodyParams.client_secret = clientSecret;
          if (scope) bodyParams.scope = scope;
          Object.assign(bodyParams, customBodyFields);
        } else if (authMode === 'basic') {
          if (!username || !password) {
            throw new InputError(
              "servicenowCmdb.token.authMode='basic' requires both 'username' and 'password'.",
            );
          }
          const encoded = Buffer.from(`${username}:${password}`, 'utf8').toString(
            'base64',
          );
          step1Headers.Authorization = `Basic ${encoded}`;
          Object.assign(bodyParams, customBodyFields);
        } else if (authMode === 'custom') {
          Object.assign(bodyParams, customBodyFields);
        } else {
          throw new InputError(
            `Unsupported servicenowCmdb.token.authMode '${authMode}'. Expected 'oauth-password', 'client-credentials', 'basic', or 'custom'.`,
          );
        }

        let step1Body: string | undefined;
        if (
          tokenMethod !== 'GET' &&
          contentTypeMode !== 'none' &&
          Object.keys(bodyParams).length > 0
        ) {
          if (contentTypeMode === 'form') {
            step1Headers['Content-Type'] =
              step1Headers['Content-Type'] ??
              'application/x-www-form-urlencoded';
            step1Body = new URLSearchParams(bodyParams).toString();
          } else if (contentTypeMode === 'json') {
            step1Headers['Content-Type'] =
              step1Headers['Content-Type'] ?? 'application/json';
            step1Body = JSON.stringify(bodyParams);
          } else {
            throw new InputError(
              `Unsupported servicenowCmdb.token.contentType '${contentTypeMode}'. Expected 'form', 'json', or 'none'.`,
            );
          }
        }

        ctx.logger.info(
          `Requesting short-lived ServiceNow API token (${tokenMethod} ${new URL(tokenUrl).pathname})`,
        );

        const tokenRes = await fetchFn(tokenUrl, {
          method: tokenMethod,
          headers: step1Headers,
          body: step1Body,
          signal: AbortSignal.timeout(timeoutMs),
        });

        const rawTokenBody = await tokenRes.text();
        if (!tokenRes.ok) {
          throw new Error(
            `ServiceNow token endpoint returned HTTP ${tokenRes.status} (${tokenRes.statusText}). Verify servicenowCmdb.token configuration and rhdh-secrets.`,
          );
        }

        const configuredTokenField = readOptionalNonEmptyString(
          tokenCfg,
          'tokenField',
        );
        if (configuredTokenField === '$raw') {
          apiToken = rawTokenBody.trim();
        } else {
          let parsedTokenJson: unknown;
          try {
            parsedTokenJson = JSON.parse(rawTokenBody);
          } catch {
            throw new Error(
              'ServiceNow token endpoint did not return valid JSON. Set servicenowCmdb.token.tokenField="$raw" if the endpoint returns a plain-text token.',
            );
          }

          const candidates = configuredTokenField
            ? [configuredTokenField]
            : DEFAULT_TOKEN_CANDIDATES;

          for (const candidate of candidates) {
            const candidateVal = getByDotPath(parsedTokenJson, candidate);
            if (typeof candidateVal === 'string' && candidateVal.trim().length > 0) {
              apiToken = candidateVal.trim();
              break;
            }
          }

          if (apiToken && cacheEnabled) {
            const expiryField =
              readOptionalNonEmptyString(tokenCfg, 'expiryField') ??
              'expires_in';
            const rawExpiry = getByDotPath(parsedTokenJson, expiryField);
            const ttlSeconds =
              typeof rawExpiry === 'number'
                ? rawExpiry
                : typeof rawExpiry === 'string'
                  ? Number(rawExpiry)
                  : NaN;
            if (Number.isFinite(ttlSeconds) && ttlSeconds > 60) {
              tokenCache = {
                value: apiToken,
                expiresAtMs: Date.now() + (ttlSeconds - 30) * 1000,
              };
            }
          }
        }

        if (!apiToken) {
          throw new Error(
            `ServiceNow token response succeeded (HTTP ${tokenRes.status}) but no token string was found at ${configuredTokenField ? `'${configuredTokenField}'` : `any of [${DEFAULT_TOKEN_CANDIDATES.join(', ')}]`}.`,
          );
        }
      }

      // ── Step 2: Publish entity payload to custom ServiceNow endpoint ────────
      const publishCfg = rootCfg.getOptionalConfig('publish');
      const publishTarget =
        ctx.input.publishPath ??
        readOptionalNonEmptyString(publishCfg, 'url') ??
        readOptionalNonEmptyString(publishCfg, 'path');

      if (!publishTarget) {
        throw new InputError(
          "Missing ServiceNow publish endpoint: set 'servicenowCmdb.publish.path' in app-config.yaml or 'input.publishPath' in the template step.",
        );
      }

      const publishUrl = joinUrl(baseUrl, publishTarget);
      const publishMethod = (
        ctx.input.method ??
        readOptionalNonEmptyString(publishCfg, 'method') ??
        'POST'
      ).toUpperCase();

      const authHeaderName =
        ctx.input.authHeaderName ??
        readOptionalNonEmptyString(publishCfg, 'authHeaderName') ??
        'Authorization';
      const rawCfgPrefix = readOptionalRawString(publishCfg, 'authHeaderPrefix');
      const rawPrefix = ctx.input.authHeaderPrefix ?? rawCfgPrefix ?? 'Bearer ';
      const authHeaderPrefix = rawPrefix === 'none' ? '' : rawPrefix;

      const step2Headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...readOptionalStringMap(publishCfg, 'headers'),
        ...(ctx.input.headers ?? {}),
        [authHeaderName]: `${authHeaderPrefix}${apiToken}`,
      };

      ctx.logger.info(
        `Publishing entity to ServiceNow CMDB (${publishMethod} ${new URL(publishUrl).pathname})`,
      );

      const publishRes = await fetchFn(publishUrl, {
        method: publishMethod,
        headers: step2Headers,
        body: JSON.stringify(ctx.input.payload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rawPublishBody = await publishRes.text();
      if (!publishRes.ok) {
        // Truncate error details safely; never include request headers or Step 1 token
        const safeSnippet = rawPublishBody.slice(0, 300);
        throw new Error(
          `ServiceNow publish endpoint returned HTTP ${publishRes.status} (${publishRes.statusText}): ${safeSnippet}`,
        );
      }

      let parsedPublishBody: JsonObject | undefined;
      if (rawPublishBody.trim().length > 0) {
        try {
          const parsed = JSON.parse(rawPublishBody);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            parsedPublishBody = parsed as JsonObject;
          }
        } catch {
          ctx.logger.warn(
            'ServiceNow publish endpoint returned a non-JSON body; skipping JSON output parsing.',
          );
        }
      }

      const configuredEntityIdField =
        ctx.input.entityIdField ??
        readOptionalNonEmptyString(publishCfg, 'entityIdField');

      let resolvedEntityId: string | undefined;
      if (parsedPublishBody) {
        const idCandidates = configuredEntityIdField
          ? [configuredEntityIdField]
          : DEFAULT_ENTITY_ID_CANDIDATES;
        for (const candidate of idCandidates) {
          const val = getByDotPath(parsedPublishBody, candidate);
          if (typeof val === 'string' && val.trim().length > 0) {
            resolvedEntityId = val.trim();
            break;
          }
        }
      }

      resolvedEntityId = resolvedEntityId ?? ctx.input.fallbackEntityId;

      ctx.output('statusCode', publishRes.status);
      if (resolvedEntityId) {
        ctx.output('entityId', resolvedEntityId);
      }
      if (parsedPublishBody) {
        ctx.output('response', parsedPublishBody);
      }
    },
  });
}
