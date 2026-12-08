# Custom RHDH 1.10 Dynamic Plugins (`plugins/`)

This directory contains the TypeScript source workspace, pre-exported assets, and `.tgz` distribution tarballs for custom Red Hat Developer Hub (`1.10` / Backstage `1.49.2`) dynamic plugins used by this platform:

| Plugin | Source Location | Exported Artifact (`plugins/dist/`) | Purpose |
| :--- | :--- | :--- | :--- |
| **`@internal/plugin-bitbucket-server-scmauth`** | [`plugins/bitbucket-server-scmauth/`](./bitbucket-server-scmauth/) *(Full TypeScript `src/`, `config.d.ts`, Jest unit tests)* | `internal-plugin-bitbucket-server-scmauth-dynamic-0.1.0.tgz` | Registers `integrations.bitbucketServer` Data Center hosts in `scmAuthApiRef` (`ScmAuth.forBitbucketServer`) alongside GitHub/GitLab/Azure/Bitbucket Cloud so Scaffolder `RepoUrlPicker` triggers per-user Bitbucket DC OAuth 2.0 popups. See [`docs/rhdh-bitbucket-datacenter-oauth-golden-path.md`](../docs/rhdh-bitbucket-datacenter-oauth-golden-path.md). |
| **`@internal/plugin-scaffolder-backend-module-servicenow-cmdb`** | [`plugins/scaffolder-backend-module-servicenow-cmdb/`](./scaffolder-backend-module-servicenow-cmdb/) *(Full TypeScript `src/`, `config.d.ts`, Jest unit tests)* | `internal-plugin-scaffolder-backend-module-servicenow-cmdb-dynamic-0.1.0.tgz` | Registers Scaffolder action `servicenow:cmdb:publish` for **two-step** ServiceNow CMDB publishing: exchanges server-side credentials (`rhdh-secrets`) for a short-lived token in memory (OAuth `/oauth_token.do`, Basic Auth, or arbitrary custom JSON/form body) and publishes the entity payload without leaking tokens into Scaffolder task outputs. See [`docs/rhdh-servicenow-http-request-scaffolding.md`](../docs/rhdh-servicenow-http-request-scaffolding.md). |
| **Enterprise Vault Namespace Fork (`@backstage-community/plugin-vault@0.19.0`)** | Standalone fork guide: [`docs/vault-plugin-bitbucket-fork-guide.md`](../docs/vault-plugin-bitbucket-fork-guide.md) *(Lab reference bundles in `vault-namespace*`)* | `internal-plugin-vault-namespace-dynamic-0.1.0.tgz`, `internal-plugin-vault-namespace-backend-dynamic-0.1.0.tgz` | Adds HashiCorp Vault Enterprise `X-Vault-Namespace` multi-tenancy, Pod ServiceAccount Kubernetes Auth JWT caching, and RHDH `PermissionsService` + `vault.io/allowed-principals` RBAC enforcement. |

---

## Building & Exporting with Pure `npm` (No Yarn Required)

This `plugins/` workspace is configured for **pure `npm`** (no Yarn or Corepack required — `legacy-peer-deps=true` is set in `.npmrc`, all `@backstage/*` versions are pinned explicitly, and `scaffolder-backend-module-servicenow-cmdb/scripts/export-dynamic.mjs` exports the RHDH 1.10 dynamic bundle using Node + `npm pack`):

```bash
cd plugins
npm install

# 1. Type-check, unit-test, and build TypeScript source
npm run tsc
npm run test:servicenow-cmdb
npm run build:servicenow-cmdb

# 2. Export & pack RHDH 1.10 dynamic plugin tarball into plugins/dist/
npm run pack:servicenow-cmdb

# 3. Print sha512 integrity hash for dynamic-plugins.yaml
echo "sha512-$(openssl dgst -sha512 -binary dist/internal-plugin-scaffolder-backend-module-servicenow-cmdb-dynamic-0.1.0.tgz | openssl base64 -A)"

# Optional: Package as OCI image (recommended alongside Snyk / DX)
cd scaffolder-backend-module-servicenow-cmdb
npx @red-hat-developer-hub/cli@1.10.8 plugin package \
  --tag quay.apps.example.com/rhdh/plugin-scaffolder-servicenow-cmdb:0.1.0
```
