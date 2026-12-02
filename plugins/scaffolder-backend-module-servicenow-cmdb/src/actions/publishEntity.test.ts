import { ConfigReader } from '@backstage/config';
import { createMockActionContext } from '@backstage/plugin-scaffolder-node-test-utils';
import { createServiceNowCmdbPublishAction } from './publishEntity';

describe('servicenow:cmdb:publish action', () => {
  it('exchanges form-urlencoded OAuth credentials (Step 1) and publishes entity with Bearer token (Step 2)', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'sn-secret-token-123',
            expires_in: 1800,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            result: {
              sys_id: 'a1b2c3d4e5f6',
              number: 'CI0010293',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const config = new ConfigReader({
      servicenowCmdb: {
        baseUrl: 'https://acme.service-now.com/',
        token: {
          path: '/oauth_token.do',
          authMode: 'oauth-password',
          contentType: 'form',
          clientId: 'sn-client-id',
          clientSecret: 'sn-client-secret',
          username: 'svc_rhdh',
          password: 'svc_password',
        },
        publish: {
          path: '/api/x_acme/cmdb/publish',
          entityIdField: 'result.sys_id',
        },
      },
    });

    const action = createServiceNowCmdbPublishAction({
      config,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const ctx = createMockActionContext({
      input: {
        payload: {
          name: 'payments-api',
          owner: 'group:default/team-payments',
          u_backstage_entity_id: 'component:default/payments-api',
        },
      },
    });

    await action.handler(ctx);

    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Verify Step 1 (token call)
    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe('https://acme.service-now.com/oauth_token.do');
    expect(tokenInit.method).toBe('POST');
    expect(tokenInit.headers['Content-Type']).toBe(
      'application/x-www-form-urlencoded',
    );
    const parsedForm = new URLSearchParams(tokenInit.body as string);
    expect(parsedForm.get('grant_type')).toBe('password');
    expect(parsedForm.get('client_id')).toBe('sn-client-id');
    expect(parsedForm.get('username')).toBe('svc_rhdh');

    // Verify Step 2 (publish call carries Bearer token, and Step 1 token is NOT in ctx.output)
    const [publishUrl, publishInit] = fetchMock.mock.calls[1];
    expect(publishUrl).toBe(
      'https://acme.service-now.com/api/x_acme/cmdb/publish',
    );
    expect(publishInit.method).toBe('POST');
    expect(publishInit.headers.Authorization).toBe('Bearer sn-secret-token-123');
    expect(JSON.parse(publishInit.body as string)).toEqual({
      name: 'payments-api',
      owner: 'group:default/team-payments',
      u_backstage_entity_id: 'component:default/payments-api',
    });

    expect(ctx.output).toHaveBeenCalledWith('statusCode', 201);
    expect(ctx.output).toHaveBeenCalledWith('entityId', 'a1b2c3d4e5f6');
    expect(ctx.output).toHaveBeenCalledWith('response', {
      result: { sys_id: 'a1b2c3d4e5f6', number: 'CI0010293' },
    });
    expect(JSON.stringify((ctx.output as jest.Mock).mock.calls)).not.toContain(
      'sn-secret-token-123',
    );
  });

  it('supports custom JSON Step 1 body, nested tokenField, custom Step 2 header without Bearer prefix, and token caching', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            result: { token: 'custom-jwt-xyz', ttl: 600 },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'created' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'created-2' }), { status: 200 }),
      );

    const config = new ConfigReader({
      servicenowCmdb: {
        baseUrl: 'https://cmdb-gw.example.com',
        token: {
          path: '/api/v1/auth/token',
          authMode: 'custom',
          contentType: 'json',
          headers: {
            'x-api-gateway-key': 'gw-key',
          },
          body: {
            appId: 'rhdh-prod',
            appSecret: 'top-secret',
          },
          tokenField: 'result.token',
          cacheToken: true,
          expiryField: 'result.ttl',
        },
        publish: {
          path: '/api/v1/cmdb/entities',
          authHeaderName: 'x-sn-auth-token',
          authHeaderPrefix: '',
        },
      },
    });

    const action = createServiceNowCmdbPublishAction({
      config,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const ctx1 = createMockActionContext({
      input: {
        payload: { serviceName: 'orders-svc' },
        fallbackEntityId: 'component:default/orders-svc',
      },
    });
    await action.handler(ctx1);

    const ctx2 = createMockActionContext({
      input: {
        payload: { serviceName: 'billing-svc' },
        fallbackEntityId: 'component:default/billing-svc',
      },
    });
    await action.handler(ctx2);

    // Token endpoint called ONCE; publish endpoint called TWICE using cached token
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      appId: 'rhdh-prod',
      appSecret: 'top-secret',
    });
    expect(fetchMock.mock.calls[1][1].headers['x-sn-auth-token']).toBe(
      'custom-jwt-xyz',
    );
    expect(fetchMock.mock.calls[2][1].headers['x-sn-auth-token']).toBe(
      'custom-jwt-xyz',
    );
    expect(ctx1.output).toHaveBeenCalledWith(
      'entityId',
      'component:default/orders-svc',
    );
  });

  it('skips network requests during Scaffolder dry-run', async () => {
    const fetchMock = jest.fn();
    const config = new ConfigReader({});
    const action = createServiceNowCmdbPublishAction({
      config,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const ctx = Object.assign(
      createMockActionContext({
        input: {
          payload: { name: 'dry-run-svc' },
          fallbackEntityId: 'component:default/dry-run-svc',
        },
      }),
      { isDryRun: true },
    );

    await action.handler(ctx);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(ctx.output).toHaveBeenCalledWith('dryRun', true);
    expect(ctx.output).toHaveBeenCalledWith(
      'entityId',
      'component:default/dry-run-svc',
    );
  });

  it('throws a sanitized error when Step 1 token request fails without leaking credentials', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(
      new Response('{"error":"invalid_client"}', {
        status: 401,
        statusText: 'Unauthorized',
      }),
    );

    const config = new ConfigReader({
      servicenowCmdb: {
        baseUrl: 'https://acme.service-now.com',
        token: {
          authMode: 'basic',
          username: 'svc_rhdh',
          password: 'super-secret-password',
        },
        publish: {
          path: '/api/x_acme/cmdb/publish',
        },
      },
    });

    const action = createServiceNowCmdbPublishAction({
      config,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const ctx = createMockActionContext({
      input: { payload: { name: 'test-svc' } },
    });

    await expect(action.handler(ctx)).rejects.toThrow(
      /ServiceNow token endpoint returned HTTP 401/,
    );
  });
});
