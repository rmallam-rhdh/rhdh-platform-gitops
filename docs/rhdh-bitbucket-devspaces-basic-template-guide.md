# RHDH Basic Golden Path Template: Bitbucket Repo + Dev Spaces User Namespace & Workspace

This guide lists every prerequisite, configuration, plugin, permission, and customization required to run the **[`bitbucket-devspaces-basic-test`](../golden-path/templates/template-bitbucket-devspaces-basic.yaml)** Software Template end-to-end in Red Hat Developer Hub (RHDH 1.10) — using a **Bitbucket Data Center Service Account (SA) token** (no Bitbucket OAuth Client ID required).

---

## 1. End-to-End Workflow

```mermaid
flowchart LR
    A["Developer runs Template in RHDH"] --> B["1. Fetch & parse charts/devspaces-user-namespaces/values.yaml"]
    B --> C["2. Render skeleton-bitbucket-devspaces-basic"]
    C --> D["3. Create Bitbucket DC repo (SA Token)"]
    D --> E["4. Register catalog-info.yaml in RHDH"]
    E --> F{"users.<userSlug> exists?"}
    F -- "Yes" --> G["Reuse existing namespace (skip PR)"]
    F -- "No" --> H["Open GitOps PR -> Argo CD provisions Namespace + DevWorkspace"]
    G --> I["Launch Dev Spaces Workspace (Factory URL)"]
    H --> I
```

---

## 2. Required RHDH Dynamic Plugins (`dynamic-plugins.yaml`)

Only **2 dynamic plugins** are required when both the scaffolded app repo and the GitOps chart repo live in Bitbucket Data Center (plus 1 optional plugin if the GitOps chart repo lives in GitHub):

| Template Action(s) | Required Plugin | Required? |
| :--- | :--- | :--- |
| `publish:bitbucketServer`, `publish:bitbucketServer:pull-request` | `backstage-plugin-scaffolder-backend-module-bitbucket-server` | **Yes** |
| `roadiehq:utils:fs:parse`, `roadiehq:utils:fs:append` | `roadiehq-scaffolder-backend-module-utils` | **Yes** |
| `publish:github:pull-request` | `backstage-plugin-scaffolder-backend-module-github` | **Optional** (only if `gitopsRepoType: github`) |
| `fetch:plain:file`, `fetch:template`, `debug:log`, `catalog:register` | Core Scaffolder (`@backstage/plugin-scaffolder-backend`) | Built-in |

### Example `dynamic-plugins.yaml`
```yaml
includes:
  - dynamic-plugins.default.yaml

plugins:
  # 1. Bitbucket Data Center repo create & PR actions
  - package: oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/backstage-plugin-scaffolder-backend-module-bitbucket-server:bs_1.49.4__0.2.19
    disabled: false

  # 2. YAML parsing & appending for charts/devspaces-user-namespaces/values.yaml
  - package: oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/roadiehq-scaffolder-backend-module-utils:bs_1.49.4__4.1.2
    disabled: false

  # 3. Optional — only needed if charts/devspaces-user-namespaces is hosted in GitHub
  # - package: ./dynamic-plugins/dist/backstage-plugin-scaffolder-backend-module-github-dynamic
  #   disabled: false
```

> **Disconnected / Air-Gapped Clusters:**
> - Mirror the two OCI plugin images above to your internal registry and replace `oci://ghcr.io/redhat-developer/rhdh-plugin-export-overlays/...` with `oci://<internal-registry>/<path>/<plugin>:<tag>`.
> - Never use `ref://` — RHDH's `install-dynamic-plugins.py` only supports `oci://`, `./`, or NPM package names (and `:{{inherit}}` when overriding an entry already present in `dynamic-plugins.default.yaml`).

### Verify Installed Actions
After RHDH restarts, open **`https://<rhdh-url>/create/actions`** and verify all 4 action IDs appear:
- `publish:bitbucketServer`
- `publish:bitbucketServer:pull-request`
- `roadiehq:utils:fs:parse`
- `roadiehq:utils:fs:append`

---

## 3. Bitbucket Data Center Service Account Token & `app-config.yaml`

### 3.1 Required Bitbucket Permissions on the SA Token
Create a Bitbucket Data Center **HTTP Access Token** for the service account with:
1. **`PROJECT_ADMIN`** on the target Bitbucket Project where new application repositories will be created.
   - *Important:* Plain `PROJECT_WRITE` is **not** enough for `publish:bitbucketServer` to create a brand-new repository; it only allows pushing/opening PRs on existing repositories.
2. **`REPO_WRITE`** on the GitOps repository hosting `charts/devspaces-user-namespaces/values.yaml` (if `gitopsRepoType: bitbucketServer`), so the template can push a branch and open a Pull Request for new users.

### 3.2 Kubernetes Secret & `app-config.yaml`
Inject the token into RHDH via your existing RHDH environment Secret (e.g. `BITBUCKET_SERVER_TOKEN`) and configure `integrations.bitbucketServer` in `app-config.yaml`:

```yaml
integrations:
  bitbucketServer:
    - host: bitbucket.example.com
      apiBaseUrl: https://bitbucket.example.com/rest/api/1.0
      token: ${BITBUCKET_SERVER_TOKEN}
```

> **Why No OAuth Is Needed for Testing:**
> `template-bitbucket-devspaces-basic.yaml` intentionally omits `requestUserCredentials` on `RepoUrlPicker` and omits `token: ${{ secrets.USER_OAUTH_TOKEN }}` on `publish:bitbucketServer`, so RHDH automatically uses `integrations.bitbucketServer[].token` for repo creation, PR creation, file fetches, and `catalog:register`.
>
> *(When you are ready to switch to per-user OAuth 2.0 later, see [`rhdh-bitbucket-datacenter-oauth-golden-path.md`](./rhdh-bitbucket-datacenter-oauth-golden-path.md).)*

---

## 4. Template & Skeleton Files to Copy / Customize

The template consists of two parts in `golden-path/`:
1. **Template:** [`golden-path/templates/template-bitbucket-devspaces-basic.yaml`](../golden-path/templates/template-bitbucket-devspaces-basic.yaml)
2. **Skeleton:** [`golden-path/skeletons/skeleton-bitbucket-devspaces-basic/`](../golden-path/skeletons/skeleton-bitbucket-devspaces-basic/)
   - `catalog-info.yaml`
   - `devfile.yaml`
   - `package.json`
   - `server.js`
   - `README.md`

### 4.1 Values to Customize for Your Environment

| File | Field / Location | What to Update |
| :--- | :--- | :--- |
| `template-bitbucket-devspaces-basic.yaml` | `parameters[0].properties.repoUrl.ui:options.allowedHosts` | Your Bitbucket Data Center hostname (e.g. `bitbucket.example.com`) |
| `template-bitbucket-devspaces-basic.yaml` | `parameters[0].properties.repoUrl.ui:options.allowedProjects` | Bitbucket Project key(s) where the SA token has `PROJECT_ADMIN` |
| `template-bitbucket-devspaces-basic.yaml` | `parameters[1].properties.devSpacesBaseUrl.default` | Your OpenShift Dev Spaces URL (`https://devspaces.apps.example.com`) |
| `template-bitbucket-devspaces-basic.yaml` | `parameters[1].properties.gitopsRepoType.default` | Set to `bitbucketServer` if your GitOps repo is in Bitbucket DC |
| `template-bitbucket-devspaces-basic.yaml` | `gitopsBitbucketHost` / `gitopsBitbucketProject` / `gitopsBitbucketRepo` | Bitbucket DC repo hosting `charts/devspaces-user-namespaces/values.yaml` |
| `template-bitbucket-devspaces-basic.yaml` | `steps[fetch-skeleton].input.url` | Keep `../skeletons/skeleton-bitbucket-devspaces-basic` if template and skeleton live in the **same** repo; otherwise use `https://<bitbucket-host>/projects/<PROJECT>/repos/<REPO>/browse/<path>?at=refs/heads/main` |
| `template-bitbucket-devspaces-basic.yaml` | Branch & chart path (`?at=refs/heads/main`, `targetBranch: main`, `targetPath: charts/devspaces-user-namespaces`) | Update if your GitOps repo uses `master` or a different chart directory |
| `skeleton-bitbucket-devspaces-basic/devfile.yaml` | `components[0].container.image` | Update `registry.redhat.io/devspaces/udi-rhel9:3.30` to your internal registry mirror if air-gapped |

### 4.2 Registering the Template in RHDH
- **Recommended (GitOps `Location` index in `app-config.yaml`):**
  ```yaml
  catalog:
    locations:
      - type: url
        target: https://bitbucket.example.com/projects/PLAT/repos/platform-gitops/browse/golden-path/all-templates.yaml?at=refs/heads/main
        rules:
          - allow: [Location, Template]
  ```
- **Quick Ad-Hoc Import (UI):** Go to **Self-service → Register Existing Component** (`/catalog-import`) and paste the URL to `template-bitbucket-devspaces-basic.yaml`.

---

## 5. Dev Spaces Helm Chart & `CheCluster` Prerequisites

### 5.1 `charts/devspaces-user-namespaces/values.yaml` Format
The template parses `users.<userSlug>` from [`charts/devspaces-user-namespaces/values.yaml`](../charts/devspaces-user-namespaces/values.yaml). Ensure the file exists in your GitOps repo with a `users:` map:

```yaml
defaults:
  devSpacesBaseUrl: https://devspaces.apps.example.com
  pluginRegistryInternalUrl: http://plugin-registry.openshift-devspaces.svc:8080/v3
  codeImage: registry.redhat.io/devspaces/code-rhel9:3.30
  udiImage: registry.redhat.io/devspaces/udi-rhel9:3.30
  quota:
    requestsCpu: "4"
    requestsMemory: 8Gi
    limitsCpu: "8"
    limitsMemory: 16Gi
    pvcs: "4"
    pods: "10"
  limitRange:
    defaultCpu: "1"
    defaultMemory: 2Gi
    defaultRequestCpu: 250m
    defaultRequestMemory: 512Mi

users:
  example-user:
    openShiftUser: "example-user"
    namespace: "example-user-devspaces-a1b2c"
    appId: "APP-0001"
    groupName: "group:default/developers"
    initialAppName: "sample-service"
    initialAppRepoUrl: "https://bitbucket.example.com/scm/plat/sample-service.git"
    initialAppPort: 3000
    runtimeCommand: "node server.js"
```

When a **new** `userSlug` runs the template, the template appends a new entry under `users:` and opens a PR. Once merged, Argo CD reconciles `charts/devspaces-user-namespaces`, which creates:
- `Namespace` with `app.kubernetes.io/part-of: che.eclipse.org`, `app.kubernetes.io/component: workspaces-namespace`, and `che.eclipse.org/username: <openShiftUser>`
- `ResourceQuota` & `LimitRange`
- `RoleBinding` (`admin` for `<openShiftUser>`)
- Initial `DevWorkspaceTemplate` & `DevWorkspace`

### 5.2 OpenShift Dev Spaces (`CheCluster`) Checks
To ensure Dev Spaces uses the GitOps-provisioned namespace instead of auto-creating its own:
1. Set `spec.devEnvironments.defaultNamespace.autoProvision: false` on `CheCluster`.
2. **Do not** set an explicit empty array `ignoredUnrecoverableEvents: []` on `CheCluster` (omit the field instead — an empty slice triggers an infinite `DevWorkspaceOperatorConfig` reconcile loop in `che-operator` that blocks `ConfigMap/che` updates).
3. Verify `ConfigMap/che` in `openshift-devspaces` actually reflects `"false"`:
   ```bash
   oc -n openshift-devspaces get cm che -o yaml | grep CREATION__ALLOWED
   # Expected: CHE_INFRA_KUBERNETES_NAMESPACE_CREATION__ALLOWED: "false"
   ```
4. **Project-clone image (air-gapped clusters):** Ensure `registry.redhat.io/devworkspace/devworkspace-project-clone-rhel9` is mirrored (via `ImageDigestMirrorSet` or `projectCloneContainer.image`). Do **not** point `projectCloneContainer.image` at a regular UDI image.

---

## 6. RHDH RBAC Permissions Required

Users running this template need the following permissions in your RBAC policy CSV (`rbac-policy.csv`):

```csv
p, role:default/developer, catalog.entity.read, read, allow
p, role:default/developer, catalog.location.create, create, allow
p, role:default/developer, scaffolder.template.parameter.read, read, allow
p, role:default/developer, scaffolder.template.step.read, read, allow
p, role:default/developer, scaffolder.action.execute, use, allow
p, role:default/developer, scaffolder.task.create, create, allow
p, role:default/developer, scaffolder.task.read, read, allow
```

---

## 7. Troubleshooting Quick Reference

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| `Action 'publish:bitbucketServer' not found` or `roadiehq:utils:fs:parse not found` | Dynamic plugin not enabled or failed in `install-dynamic-plugins` | Enable both plugins in `dynamic-plugins.yaml` and verify on `/create/actions` |
| `403 Forbidden` on `publish:bitbucketServer` | SA token only has `PROJECT_WRITE` | Grant `PROJECT_ADMIN` to the SA on the target Bitbucket project |
| `404` fetching `charts/devspaces-user-namespaces/values.yaml` | Wrong branch (`master` vs `main`), wrong path, or SA lacks read access to GitOps repo | Verify URL/branch on line 153 of the template and SA read/write access on the GitOps repo |
| Dev Spaces still auto-creates `<user>-devspaces` | `CheCluster` reconciliation blocked (e.g. `migration.Migrator` RBAC error or `ignoredUnrecoverableEvents: []` loop) leaving `CHE_INFRA_KUBERNETES_NAMESPACE_CREATION__ALLOWED: "true"` | Check `oc -n openshift-devspaces logs deploy/devspaces-operator --tail=30` and verify `cm/che` shows `"false"` |
| Workspace stuck in `Init:0/1` (`project-clone`) | `project-clone` image not mirrored or replaced with a UDI image | Mirror `registry.redhat.io/devworkspace/devworkspace-project-clone-rhel9` |
| Bitbucket clone fails inside Dev Spaces (`SSL certificate problem`) | Internal Bitbucket CA cert not trusted by Dev Spaces | Add your internal CA ConfigMap to `CheCluster.spec.devEnvironments.trustedCerts.gitTrustedCertsConfigMapName` |
