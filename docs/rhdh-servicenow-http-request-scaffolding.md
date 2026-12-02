# RHDH 1.10: Calling Custom ServiceNow CMDB Endpoints from Golden Path Scaffolder Templates

## 1. Overview: Choosing Between Two-Step Token Exchange vs. Single-Step Proxy

When a Golden Path Software Template registers a newly scaffolded component in a **custom ServiceNow CMDB REST endpoint** (outside the standard ServiceNow Table API), never place shared ServiceNow service-account credentials into Scaffolder `secrets` (`${{ secrets.* }}`).

Choose between the two server-side patterns below based on how your ServiceNow endpoint authenticates:

| Pattern | When to Use | Why |
| :--- | :--- | :--- |
| **Option 1 (Recommended for Two-Step Auth): `@internal/plugin-scaffolder-backend-module-servicenow-cmdb` (`action: servicenow:cmdb:publish`)** | ServiceNow requires a **two-step flow** — Step 1 exchanges credentials (form-urlencoded `/oauth_token.do`, JSON body, or Basic Auth) for a short-lived token, and Step 2 uses that token to publish the entity. | Executes Step 1 + Step 2 **in backend memory** inside the RHDH pod using `Secret/rhdh-secrets`. Supports POST body credentials, optional token caching, and **never** writes the short-lived token into Scaffolder task outputs or PostgreSQL. |
| **Option 2 (Single-Step Static Auth): `http:backstage:request` + `proxy.endpoints`** | ServiceNow accepts a **single static header** (`x-sn-apikey`, static `Basic`, or long-lived `Bearer`) directly on the publish call. | Zero custom plugin needed; `proxy.endpoints` injects the static header server-side. *(Do not use for two-step body-credential token flows because `proxy.endpoints` cannot inject body fields and `http:backstage:request` logs Step 1's response body in task outputs).* |

---

## 2. Option 1 (Two-Step Token + Publish): `servicenow:cmdb:publish` Dynamic Plugin

Source code, Jest unit tests, and the pre-built RHDH 1.10 dynamic tarball live in this repository:
- **Source:** [`plugins/scaffolder-backend-module-servicenow-cmdb/`](../plugins/scaffolder-backend-module-servicenow-cmdb/)
- **Packaged Tarball:** [`plugins/dist/internal-plugin-scaffolder-backend-module-servicenow-cmdb-dynamic-0.1.0.tgz`](../plugins/dist/internal-plugin-scaffolder-backend-module-servicenow-cmdb-dynamic-0.1.0.tgz)

### Step 2.1: Enable `plugins.servicenowCmdb` in `charts/developer-hub` Values

No TypeScript rebuild is required when adjusting the request/response format—simply select the matching `token` and `publish` values in your `values-*.yaml` file:

#### Preset A: Standard ServiceNow OAuth (`/oauth_token.do` Form-Urlencoded → `Bearer <token>`)
```yaml
plugins:
  servicenowCmdb:
    enabled: true
    baseUrl: "${SERVICENOW_BASE_URL}"
    token:
      path: /oauth_token.do
      method: POST
      authMode: oauth-password # or client-credentials
      contentType: form
      clientId: "${SERVICENOW_CLIENT_ID}"
      clientSecret: "${SERVICENOW_CLIENT_SECRET}"
      username: "${SERVICENOW_USERNAME}"
      password: "${SERVICENOW_PASSWORD}"
      tokenField: access_token
      cacheToken: true
      expiryField: expires_in
    publish:
      path: /api/x_acme/cmdb/publish
      method: POST
      authHeaderName: Authorization
      authHeaderPrefix: "Bearer "
      entityIdField: result.sys_id
```

#### Preset B: Custom JSON Token Endpoint (`POST` JSON Body → Nested Token Field / Custom Header)
```yaml
plugins:
  servicenowCmdb:
    enabled: true
    baseUrl: "${SERVICENOW_BASE_URL}"
    token:
      path: /api/x_acme/auth/token
      method: POST
      authMode: custom
      contentType: json
      headers:
        Accept: application/json
      body:
        username: "${SERVICENOW_USERNAME}"
        password: "${SERVICENOW_PASSWORD}"
      # Supports dot-notation (e.g. result.token, data.access_token) or "$raw" for plain-text responses
      tokenField: result.token
      cacheToken: false
    publish:
      path: /api/x_acme/cmdb/publish
      method: POST
      # Use "Authorization" + "Bearer ", or a custom header + "none" for raw unprefixed token:
      authHeaderName: Authorization
      authHeaderPrefix: "Bearer "
      entityIdField: result.sys_id
```

#### Preset C: Step 1 Basic Auth Header → Step 2 Bearer Token
```yaml
plugins:
  servicenowCmdb:
    enabled: true
    baseUrl: "${SERVICENOW_BASE_URL}"
    token:
      path: /api/x_acme/auth/token
      method: POST
      authMode: basic
      contentType: none
      username: "${SERVICENOW_USERNAME}"
      password: "${SERVICENOW_PASSWORD}"
      tokenField: result.token
    publish:
      path: /api/x_acme/cmdb/publish
      method: POST
      authHeaderName: Authorization
      authHeaderPrefix: "Bearer "
      entityIdField: result.sys_id
```

### Step 2.2: Use `servicenow:cmdb:publish` in Your Golden Path `template.yaml`

Run `servicenow:cmdb:publish` **before** `fetch:template` so `steps['register-cmdb'].output.entityId` is stamped directly into `catalog-info.yaml` (`servicenow.com/entity-id`):

```yaml
  steps:
    # 1. Two-step token exchange + custom ServiceNow CMDB publish (100% server-side in memory)
    - id: register-cmdb
      name: Publish Entity to ServiceNow CMDB
      action: servicenow:cmdb:publish
      input:
        # Optional per-template overrides (omit to use app-config.yaml defaults):
        # publishPath: /api/x_acme/cmdb/publish
        # method: POST
        # entityIdField: result.sys_id
        fallbackEntityId: "component:default/${{ parameters.name }}"
        payload:
          name: ${{ parameters.name }}
          description: ${{ parameters.description }}
          owner: ${{ parameters.owner }}
          u_backstage_entity_id: "component:default/${{ parameters.name }}"

    # 2. Render skeleton and stamp servicenow.com/entity-id into catalog-info.yaml
    - id: fetch-skeleton
      name: Fetch Golden Path Skeleton
      action: fetch:template
      input:
        url: ./skeleton
        values:
          name: ${{ parameters.name }}
          description: ${{ parameters.description }}
          owner: ${{ parameters.owner }}
          serviceNowEntityId: ${{ steps['register-cmdb'].output.entityId }}
```

---

## 3. Option 2 (Single-Step Static Header): `http:backstage:request` via `proxy.endpoints`

If your ServiceNow endpoint accepts a **single static API key or Basic Auth header** without a preliminary token-exchange request:

### Step 3.1: Enable `http:backstage:request` Dynamic Plugin
```yaml
plugins:
  - package: oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/roadiehq-scaffolder-backend-module-http-request:bs_1.49.4__2.0.1
    disabled: false
```

### Step 3.2: Configure Server-Side Proxy Endpoint in `app-config.yaml`
```yaml
proxy:
  endpoints:
    /servicenow-cmdb:
      target: ${SERVICENOW_BASE_URL}
      changeOrigin: true
      credentials: require
      allowedMethods: [POST, PUT, PATCH]
      headers:
        Accept: application/json
        Content-Type: application/json
        x-sn-apikey: ${SERVICENOW_API_KEY}
```

### Step 3.3: Call via `http:backstage:request` in `template.yaml`
```yaml
  steps:
    - id: register-cmdb
      name: Register Component in ServiceNow CMDB
      action: http:backstage:request
      input:
        method: POST
        path: /proxy/servicenow-cmdb/api/x_acme/cmdb/register
        headers:
          Content-Type: application/json
        body:
          name: ${{ parameters.name }}
          description: ${{ parameters.description }}
          owner: ${{ parameters.owner }}
          u_backstage_entity_id: "component:default/${{ parameters.name }}"
```

---

## 4. Skeleton `catalog-info.yaml` Annotation

In `skeleton/catalog-info.yaml`, write `serviceNowEntityId` into `metadata.annotations`:

```yaml
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: ${{ values.name | dump }}
  description: ${{ values.description | dump }}
  annotations:
    # Links this RHDH Component to its ServiceNow CMDB CI and Incidents/Changes tab
    servicenow.com/entity-id: ${{ values.serviceNowEntityId | dump }}
spec:
  type: service
  lifecycle: production
  owner: ${{ values.owner | dump }}
```

---

## 5. Verification Checklist

1. **Confirm the action is registered**: Open `https://<rhdh-route-hostname>/create/actions` and verify `servicenow:cmdb:publish` appears with its input/output schema.
2. **Test with `plugins.servicenowCmdb.enabled: true`**: Render the chart (`helm template charts/developer-hub --set plugins.servicenowCmdb.enabled=true`) to verify both `dynamic-plugins.yaml` and `servicenowCmdb:` in `app-config.yaml`.
3. **Run the template**: Confirm Step 1 + Step 2 succeed in the Scaffolder task logs (noting that neither credentials nor the Step 1 bearer token appear in task logs or task outputs) and verify `servicenow.com/entity-id` in the scaffolded `catalog-info.yaml`.
