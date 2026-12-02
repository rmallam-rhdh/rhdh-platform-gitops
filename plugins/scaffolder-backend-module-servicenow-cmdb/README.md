# `@internal/plugin-scaffolder-backend-module-servicenow-cmdb`

Generic Red Hat Developer Hub (`1.10` / Backstage `1.49.2`) Scaffolder backend module registering the **`servicenow:cmdb:publish`** action for **two-step** ServiceNow CMDB registration:

1. **Step 1 (Token Exchange in Memory):** Reads `${SERVICENOW_*}` credentials from `app-config.yaml` (`Secret/rhdh-secrets`) and acquires a short-lived API/OAuth token via form-urlencoded (`/oauth_token.do`), JSON body (`authMode: custom`), or HTTP Basic Auth (`authMode: basic`), with optional TTL-aware in-memory caching.
2. **Step 2 (Custom Entity Publish):** Immediately sends the JSON entity payload from the Golden Path `template.yaml` to your custom ServiceNow endpoint with `Authorization: Bearer <token>` (or any custom header/prefix) and outputs only `{ statusCode, entityId, response }` — never exposing credentials or tokens in Scaffolder task outputs or logs.

See [`docs/rhdh-servicenow-http-request-scaffolding.md`](../../docs/rhdh-servicenow-http-request-scaffolding.md) for full `app-config.yaml` presets and `template.yaml` usage.
