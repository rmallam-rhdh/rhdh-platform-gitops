export interface Config {
  servicenowCmdb?: {
    /**
     * Base URL of the ServiceNow instance or API gateway (e.g. https://acme.service-now.com).
     */
    baseUrl: string;

    /**
     * Default HTTP request timeout in milliseconds (default: 30000).
     */
    timeoutMs?: number;

    /**
     * Step 1 configuration: exchanging ServiceNow credentials for an API / OAuth token.
     */
    token?: {
      /**
       * Relative path against baseUrl (default: /oauth_token.do) or full https:// URL via `url`.
       */
      path?: string;
      url?: string;
      method?: 'POST' | 'GET';

      /**
       * Credential exchange mode:
       * - 'oauth-password': form/json with grant_type=password, client_id, client_secret, username, password
       * - 'client-credentials': form/json with grant_type=client_credentials, client_id, client_secret, scope
       * - 'basic': Authorization: Basic base64(username:password) header (+ optional body)
       * - 'custom': sends exact `headers` and `body` configured below
       */
      authMode?: 'oauth-password' | 'client-credentials' | 'basic' | 'custom';

      /**
       * Request encoding for Step 1 body: 'form' (application/x-www-form-urlencoded),
       * 'json' (application/json), or 'none'.
       */
      contentType?: 'form' | 'json' | 'none';

      /**
       * @visibility secret
       */
      clientId?: string;
      /**
       * @visibility secret
       */
      clientSecret?: string;
      /**
       * @visibility secret
       */
      username?: string;
      /**
       * @visibility secret
       */
      password?: string;
      scope?: string;

      /**
       * Extra or custom headers for Step 1 token endpoint (supports ${ENV} substitution).
       * @visibility secret
       */
      headers?: {
        [key: string]: string;
      };

      /**
       * Extra or custom body fields for Step 1 token endpoint (supports ${ENV} substitution).
       * @visibility secret
       */
      body?: {
        [key: string]: string;
      };

      /**
       * Dot-separated field path to extract token from Step 1 JSON response
       * (default: 'access_token'; also checks 'result.access_token', 'result.token', 'token', or '$raw').
       */
      tokenField?: string;

      /**
       * Cache acquired token in memory until expiry (default: false).
       */
      cacheToken?: boolean;

      /**
       * Dot-separated field path for token lifetime in seconds when cacheToken is true (default: 'expires_in').
       */
      expiryField?: string;
    };

    /**
     * Step 2 configuration: publishing the scaffolded entity to the custom ServiceNow endpoint.
     */
    publish?: {
      /**
       * Default relative path against baseUrl (e.g. /api/x_acme/cmdb/publish), overridable per template step.
       */
      path?: string;
      url?: string;
      method?: 'POST' | 'PUT' | 'PATCH';

      /**
       * Header carrying the Step 1 token (default: 'Authorization').
       */
      authHeaderName?: string;

      /**
       * Prefix prepended before the Step 1 token value (default: 'Bearer '; set '' for raw token headers).
       */
      authHeaderPrefix?: string;

      /**
       * Additional static headers sent on Step 2 publish requests.
       * @visibility secret
       */
      headers?: {
        [key: string]: string;
      };

      /**
       * Dot-separated field path in Step 2 JSON response containing the created ServiceNow entity/CI ID
       * (e.g. 'result.sys_id', 'result.u_backstage_entity_id').
       */
      entityIdField?: string;
    };
  };
}
