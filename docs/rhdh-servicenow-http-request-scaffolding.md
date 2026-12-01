# RHDH 1.10: Calling Custom ServiceNow CMDB HTTP Endpoints from Golden Path Scaffolder Templates

## 1. Overview & Security Architecture

When a Golden Path Software Template needs to register a newly scaffolded component in a **custom ServiceNow CMDB REST endpoint** (outside the standard ServiceNow Table API), do **not** put shared ServiceNow API keys or service-account credentials into Scaffolder `secrets` (`${{ secrets.* }}`).

<table>
  <thead>
    <tr>
      <th>Credential Pattern</th>
      <th>When to Use</th>
      <th>Why</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Server-Side Backend Proxy (<code>proxy.endpoints</code>) + <code>rhdh-secrets</code> (Recommended for ServiceNow CMDB)</strong></td>
      <td>Shared service-account API keys, Bearer tokens, or Basic Auth for backend systems (ServiceNow, Jira, SonarQube, Artifactory).</td>
      <td>RHDH reads <code>${SERVICENOW_*}</code> from Kubernetes <code>Secret/rhdh-secrets</code> (Vault/ESO) and injects the auth header strictly server-side. Neither the browser, the template YAML, nor Scaffolder task logs ever see the secret.</td>
    </tr>
    <tr>
      <td><strong>Scaffolder <code>secrets</code> (<code>${{ secrets.USER_OAUTH_TOKEN }}</code>)</strong></td>
      <td>Interactive <strong>per-user</strong> credentials (e.g. Bitbucket Data Center OAuth 2.0 popup via <code>RepoUrlPicker</code>).</td>
      <td>Scoped to a single developer's browser session and single task run. Never use for shared admin/CMDB integration keys.</td>
    </tr>
  </tbody>
</table>

*(Note: If you are calling the standard ServiceNow Table API instead of a custom scripted REST endpoint, the official `backstage-community-plugin-scaffolder-backend-module-servicenow` plugin provides `action: servicenow:now:table:createRecord`, which also reads `servicenow.baseUrl`, `servicenow.username`, and `servicenow.password` directly from server-side config with no template secrets required).*

---

## 2. Prerequisites: Enable the `http:backstage:request` Dynamic Plugin

Ensure the `roadiehq-scaffolder-backend-module-http-request` dynamic plugin is enabled in `dynamic-plugins.yaml` (`ConfigMap/dynamic-plugins-rhdh`):

```yaml
plugins:
  - package: oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/roadiehq-scaffolder-backend-module-http-request:bs_1.49.4__2.0.1
    disabled: false
```

Verify that `http:backstage:request` is registered by opening `https://<rhdh-route-hostname>/create/actions` in RHDH.

---

## 3. Step 1: Configure the Server-Side Proxy Endpoint in `app-config.yaml`

Reuse the existing ServiceNow credentials already mounted into the RHDH pod from `Secret/rhdh-secrets` (Vault / External Secrets Operator). Add a dedicated proxy route under `proxy.endpoints:` in `app-config.yaml`:

```yaml
proxy:
  endpoints:
    /servicenow-cmdb:
      target: ${SERVICENOW_BASE_URL}
      changeOrigin: true
      # Require an authenticated RHDH session / Scaffolder token to invoke this proxy
      credentials: require
      # Restrict to only the HTTP verbs required by your CMDB registration endpoint
      allowedMethods: [GET, POST, PUT, PATCH]
      headers:
        Accept: application/json
        Content-Type: application/json
        # Configure the exact authentication header expected by your custom ServiceNow endpoint:
        # Option 1 (ServiceNow API Key header):
        x-sn-apikey: ${SERVICENOW_API_KEY}
        # Option 2 (OAuth / Bearer Access Token):
        # Authorization: "Bearer ${SERVICENOW_ACCESS_TOKEN}"
        # Option 3 (Basic Auth — base64 of username:password):
        # Authorization: "Basic ${SERVICENOW_BASIC_AUTH_B64}"
```

### Security Best Practices for `proxy.endpoints`
- **`credentials: require`**: Ensures unauthenticated requests to `/api/proxy/servicenow-cmdb` are rejected with `401`.
- **Minimal `allowedMethods`**: Restrict to `[POST]` (or `[GET, POST]`) — omit `DELETE` unless explicitly required.
- **No Secret Leakage**: `${SERVICENOW_*}` is substituted inside the RHDH backend container at startup and never exposed to users or template inputs.

---

## 4. Step 2: How `servicenow.com/entity-id` Is Generated During Scaffolding

Backstage does **not** automatically generate a random ServiceNow ID on its own, because `servicenow.com/entity-id` is the **correlation key** that the RHDH ServiceNow plugin uses to query ServiceNow (by default matching ServiceNow's `u_backstage_entity_id` column).

During scaffolding, your template automatically guarantees that ServiceNow CMDB and `catalog-info.yaml` share the exact same ID using one of two patterns:

<table>
  <thead>
    <tr>
      <th>Pattern</th>
      <th>How It Works</th>
      <th>Best When</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Option A: Deterministic Backstage Entity ID (Recommended)</strong></td>
      <td>The template constructs a deterministic ID (e.g. <code>component:default/${{ parameters.name }}</code>), sends it in the CMDB POST payload (<code>u_backstage_entity_id</code>), and stamps the exact same string into <code>catalog-info.yaml</code>.</td>
      <td>Your custom ServiceNow CMDB endpoint accepts an external/Backstage ID field (<code>u_backstage_entity_id</code>) and stores it on the CI record.</td>
    </tr>
    <tr>
      <td><strong>Option B: ServiceNow-Generated ID (<code>sys_id</code> / CI Number)</strong></td>
      <td>The template runs the <code>http:backstage:request</code> CMDB registration step <strong>before</strong> <code>fetch:template</code>, reads the returned ID from <code>${{ steps['register-cmdb'].output.body.result.sys_id }}</code>, and stamps it into <code>catalog-info.yaml</code>.</td>
      <td>ServiceNow CMDB is the system of record that generates the unique CI identifier (e.g. <code>sys_id</code> or <code>APP-12345</code>) upon creation.</td>
    </tr>
  </tbody>
</table>

---

## 5. Step 3: Call the Custom Endpoint in Your Golden Path `template.yaml`

Run the CMDB registration step **before** `fetch:template` so the resulting ID is available to write into `catalog-info.yaml` before publishing the repository to Bitbucket:

```yaml
apiVersion: scaffolder.backstage.io/v1beta3
kind: Template
metadata:
  name: golden-path-with-servicenow-cmdb
  title: Golden Path Service (With ServiceNow CMDB Registration)
  description: Registers a new CI in a custom ServiceNow CMDB endpoint via RHDH backend proxy and stamps servicenow.com/entity-id into catalog-info.yaml
spec:
  owner: group:default/platform-team
  type: service

  parameters:
    - title: Service Information
      required:
        - name
        - owner
      properties:
        name:
          title: Component Name
          type: string
        description:
          title: Description
          type: string
        owner:
          title: Owning Team
          type: string
          ui:field: OwnerPicker
          ui:options:
            catalogFilter:
              kind: Group

  steps:
    # 1. Call custom ServiceNow CMDB endpoint via the RHDH backend proxy (ZERO secrets in template!)
    - id: register-cmdb
      name: Register Component in ServiceNow CMDB
      action: http:backstage:request
      input:
        method: POST
        # Maps to ${SERVICENOW_BASE_URL}/api/<custom-namespace>/cmdb/register
        path: /proxy/servicenow-cmdb/api/<custom-namespace>/cmdb/register
        headers:
          Content-Type: application/json
        body:
          name: ${{ parameters.name }}
          description: ${{ parameters.description }}
          owner: ${{ parameters.owner }}
          # Option A: send deterministic Backstage entity-id to ServiceNow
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
          # Option A (deterministic Backstage entity ID):
          serviceNowEntityId: "component:default/${{ parameters.name }}"
          # Option B (ServiceNow-generated ID returned in JSON response body):
          # serviceNowEntityId: ${{ steps['register-cmdb'].output.body.result.sys_id }}
```

### Skeleton `catalog-info.yaml` Annotation

In `skeleton/catalog-info.yaml`, write the `serviceNowEntityId` value into `metadata.annotations`:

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

## 6. Verification Checklist

1. **Confirm `http:backstage:request` is loaded**: Navigate to `https://<rhdh-route-hostname>/create/actions` and verify `http:backstage:request` appears in the actions list.
2. **Confirm `proxy.endpoints['/servicenow-cmdb']` is active**: Check `backstage-backend` startup logs for `[proxy] /servicenow-cmdb -> https://...`.
3. **Run the template and inspect `register-cmdb` step output**: Confirm HTTP `200`/`201` from your custom ServiceNow endpoint and verify the generated `catalog-info.yaml` in the new repository contains the matching `servicenow.com/entity-id` annotation.
