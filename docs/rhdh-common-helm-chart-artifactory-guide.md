# Common Helm Chart (`idp-service-chart`), Artifactory CI & RHDH Skeleton Guide

This guide explains how to keep a single, low-maintenance **Common Microservice Helm Chart (`idp-service-chart`)** in its own Git repository, publish immutable versions to **JFrog Artifactory** via a minimal **Jenkins pipeline**, and consume it cleanly from every RHDH-scaffolded **`<app>-deploy`** repository and **Argo CD App-of-Apps** setup.

---

## 1. End-to-End Architecture

```mermaid
flowchart LR
  subgraph IDP["IDP Platform Team (Maintained Centrally)"]
    ChartGit["Bitbucket Repo:\nidp-service-chart.git\n(Chart.yaml v1.2.0 + templates/\n+ extraObjects + Jenkinsfile)"]
    Jenkins["Jenkins CI\n1. helm lint & smoke render\n2. HEAD immutability check\n3. helm package + upload"]
    Artifactory["JFrog Artifactory\n/artifactory/helm-local\n(index.yaml + idp-service-chart-1.2.0.tgz)"]
    ChartGit -->|"PR / Merge to main"| Jenkins -->|"PUT .tgz"| Artifactory
  end

  subgraph RHDH["RHDH 1.10 Golden Path Scaffolder"]
    OrgSettings["organisation-settings.yaml\nhelmRepoUrl & commonChartVersion"]
    Skeleton["golden-path/app-deploy-chart\n(Chart.yaml + values*.yaml\n— NO templates/ folder)"]
    OrgSettings --> Skeleton
  end

  subgraph AppTeam["Application Team (Per Microservice)"]
    AppDeploy["Bitbucket Repo:\n<app>-deploy.git\nChart.yaml (depends on idp-service-chart 1.2.0)\nvalues.yaml + extraObjects: []"]
    Skeleton -->|"fetch:template +\npublish:bitbucketServer"| AppDeploy
  end

  subgraph GitOps["OpenShift GitOps (Argo CD)"]
    AppOfApps["app-argocd-apps.git\nprojects/<proj>.yaml\ndeployments/<proj>/<app>/<env>.yaml"]
    Argo["Argo CD Repo Server\nhelm dependency build"]
    OCP["OpenShift Namespace\nDeployment + Service + HTTPRoute\n+ Certificate + extraObjects"]
    AppOfApps --> Argo
    AppDeploy -->|"Git clone"| Argo
    Artifactory -->|"Fetch idp-service-chart-1.2.0.tgz"| Argo
    Argo --> OCP
  end
```

### Repository Reference Map in This Project

| Component | Path in This Reference Repo | Role in Customer Bitbucket Environment |
| :--- | :--- | :--- |
| **Common Helm Chart + CI** | `charts/idp-service-chart/` | Lives in its own dedicated IDP Bitbucket repo (e.g. `IDP/idp-service-chart.git`). |
| **RHDH `<app>-deploy` Skeleton** | `golden-path/app-deploy-chart/` | Lives inside the RHDH Software Templates repo alongside your template YAMLs. Contains **only** `Chart.yaml`, `values.yaml`, `values-edev.yaml`, `values-nprd.yaml`, `values-prd.yaml`, and `README.md` (**no `templates/` folder**). |
| **Global Defaults** | `golden-path/organisation-settings/organisation-settings.yaml` | Centralizes `helmRepoUrl` and `commonChartVersion` so developers never type Artifactory URLs or chart versions in RHDH forms. |
| **Argo CD App-of-Apps Onboarding** | `golden-path/templates/modular-06-argocd-app-of-apps-pr.yaml` | Opens the Bitbucket PR registering `<app>-deploy.git` in `app-argocd-apps`. |

---

## 2. Keeping Maintenance Near-Zero: The `extraObjects` Escape Hatch

Common Helm charts become hard to maintain when every team requests custom flags for one-off resources (`CronJob`, `ConfigMap`, `PodDisruptionBudget`, `ExternalSecret`, `VaultStaticSecret`, `PersistentVolumeClaim`, custom `NetworkPolicy`).

`charts/idp-service-chart/templates/extra-objects.yaml` eliminates 90% of central chart change requests by rendering arbitrary Kubernetes/OpenShift manifests passed in `.Values.extraObjects` through Helm's `tpl` engine:

```yaml
{{- range .Values.extraObjects }}
---
{{- if kindIs "string" . }}
{{ tpl . $ }}
{{- else }}
{{ tpl (toYaml .) $ }}
{{- end }}
{{- end }}
```

### How Application Teams Use `extraObjects` in `<app>-deploy/values.yaml`

Teams add one-off resources directly under `idp-service-chart.extraObjects` in their own `<app>-deploy/values.yaml` (or environment overlay `values-nprd.yaml` / `values-prd.yaml`) without touching `idp-service-chart`:

```yaml
idp-service-chart:
  name: orders-service
  replicaCount: 2

  extraObjects:
    # 1. Structured YAML map (with full Helm helper & Release interpolation)
    - apiVersion: v1
      kind: ConfigMap
      metadata:
        name: '{{ include "app.name" . }}-feature-flags'
        namespace: '{{ .Release.Namespace }}'
      data:
        ENABLE_INSTANT_SETTLEMENT: "true"

    # 2. PodDisruptionBudget for Production HA
    - apiVersion: policy/v1
      kind: PodDisruptionBudget
      metadata:
        name: '{{ include "app.name" . }}-pdb'
      spec:
        minAvailable: 1
        selector:
          matchLabels:
            app.kubernetes.io/name: '{{ include "app.name" . }}'

    # 3. Raw multi-line YAML string (optional alternative)
    - |
      apiVersion: batch/v1
      kind: CronJob
      metadata:
        name: {{ include "app.name" . }}-reconcile
      spec:
        schedule: "0 2 * * *"
        jobTemplate:
          spec:
            template:
              spec:
                restartPolicy: OnFailure
                containers:
                  - name: reconcile
                    image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"
                    args: ["--reconcile"]
```

> **Platform Governance Boundary (Zero Shared-Gateway Resources):** `idp-service-chart` (`v1.4.0`) renders **zero** shared-gateway or cross-namespace `gw-ingress` resources (no shared `Gateway`, no OpenShift `Route`, and no `gw-ingress` `NetworkPolicy`). Every resource rendered by `idp-service-chart` lives strictly inside the application's own namespace (`Deployment`, `Service`, `ServiceAccount`, `HorizontalPodAutoscaler`, `PodDisruptionBudget`, `HTTPRoute` attaching via `parentRefs` to the existing shared Gateway, team `Certificate` + `ReferenceGrant`, app `Waypoint`, app HBONE `NetworkPolicy`, `AuthorizationPolicy`, `DestinationRule`, and `extraObjects`). When `autoscaling.enabled: true`, `Deployment.spec.replicas` is omitted automatically so Argo CD never fights live HPA scaling.

---

## 3. Minimal Jenkins CI & Artifactory Pipeline (`charts/idp-service-chart/Jenkinsfile`)

### 3.1 One-Time Prerequisites
1. **JFrog Artifactory:** Create (or reuse) a Local Helm repository (e.g. `https://artifactory.example.com/artifactory/helm-local`). Artifactory automatically generates and updates `index.yaml` whenever a `.tgz` chart archive is uploaded.
2. **Jenkins Credential:** Store an Artifactory service-account username + identity/API token in Jenkins Credentials as `Username with password` (default ID: `artifactory-helm-publisher`).

### 3.2 What the 2-Stage `Jenkinsfile` Does

| Stage | When It Runs | What It Verifies / Executes |
| :--- | :--- | :--- |
| **1. Lint & Smoke-Render Chart** | **Every branch & Pull Request** | Runs `helm lint .` and `helm template` against both default `values.yaml` and `ci/smoke-values.yaml` (asserting `Deployment`, `HTTPRoute`, and `extraObjects` render cleanly). Completes in ~3 seconds with no cluster dependency. |
| **2. Package & Publish to Artifactory** | **`main` branch only** | Reads `name` and `version` from `Chart.yaml`, performs an `HTTP HEAD` check against Artifactory so an already-published version (`1.2.0`) is **never overwritten** (immutability), runs `helm package .`, and uploads `idp-service-chart-<version>.tgz` via `curl -T`. |

### 3.3 Releasing a New Chart Version
1. Edit templates/values in `idp-service-chart.git` and bump `version:` in `Chart.yaml` (e.g. `1.2.0` -> `1.3.0`).
2. Open a Bitbucket PR — Stage 1 validates `helm lint` and smoke rendering.
3. Merge the PR to `main` — Stage 2 publishes `idp-service-chart-1.3.0.tgz` to Artifactory. Existing microservices stay pinned to `1.2.0` until they choose to upgrade.

---

## 4. How the Common Chart Ties to the RHDH Skeleton (`golden-path/app-deploy-chart`)

### 4.1 What Lives in the RHDH Skeleton (`golden-path/app-deploy-chart/`)
Unlike a standalone full chart skeleton, `golden-path/app-deploy-chart/` has **no `templates/` directory at all**:

```text
golden-path/app-deploy-chart/
├── Chart.yaml          # Umbrella Chart.yaml declaring dependency on idp-service-chart
├── README.md           # Per-service GitOps & routing runbook
├── values.yaml         # Base values nested under `idp-service-chart:` + `extraObjects: []`
├── values-edev.yaml    # EDEV overrides nested under `idp-service-chart:`
├── values-nprd.yaml    # NPRD/UAT overrides nested under `idp-service-chart:`
└── values-prd.yaml     # PRD overrides nested under `idp-service-chart:`
```

1. **`golden-path/app-deploy-chart/Chart.yaml`** renders into `<app>-deploy/Chart.yaml`:
   ```yaml
   apiVersion: v2
   name: orders-service-deploy
   description: "Orders API — Dedicated Application Deployment Chart consuming IDP central idp-service-chart"
   type: application
   version: 0.1.0
   appVersion: "1.0.0"
   dependencies:
     - name: idp-service-chart
       version: "1.2.0"
       repository: "https://artifactory.example.com/artifactory/helm-local"
   ```
2. **`golden-path/app-deploy-chart/values.yaml`** nests all workload, TLS, mesh, resource, and `extraObjects` settings under the dependency key `idp-service-chart:` (as required by Helm umbrella subchart scoping):
   ```yaml
   idp-service-chart:
     name: orders-service
     appId: "APP-1042"
     replicaCount: 1
     image:
       repository: registry.access.redhat.com/ubi9/openjdk-21-runtime
       tag: "latest"
     # ... tls, mesh, resources ...
     extraObjects: []
   ```

### 4.2 How the RHDH Software Template Renders & Publishes `<app>-deploy`

In your Golden Path Software Template (`steps:`), `fetch:template` points `url:` to `../app-deploy-chart` and passes `helmRepoUrl` and `commonChartVersion` from `resource:default/golden-path-organisation-settings`:

```yaml
    - id: settings
      name: Load Global Organisation Settings
      action: catalog:fetch
      input:
        entityRef: resource:default/golden-path-organisation-settings

    - id: fetch-deploy-chart
      name: Render Thin Umbrella <app>-deploy Chart (Backed by Artifactory idp-service-chart)
      action: fetch:template
      input:
        url: ../app-deploy-chart
        targetPath: ./deploy-repo
        values:
          helmRepoUrl: ${{ steps.settings.output.entity.spec.helmRepoUrl }}
          commonChartVersion: ${{ steps.settings.output.entity.spec.commonChartVersion }}
          runtimeType: quarkus
          bootstrapImageRepo: registry.access.redhat.com/ubi9/openjdk-21-runtime
          bootstrapImageTag: latest
          appId: ${{ steps['fetch-team'].output.entity.metadata.annotations['platform.idp/app-id'] | default('APP-1042') }}
          groupName: ${{ parameters.ownerGroup }}
          appName: ${{ (parameters.repoUrl | parseRepoUrl).repo }}
          appDescription: ${{ parameters.appDescription }}
          systemName: ${{ (parameters.repoUrl | parseRepoUrl).project | lower }}
          port: ${{ parameters.port }}
          targetNamespace: ${{ (steps['fetch-team'].output.entity.metadata.annotations['platform.idp/namespace-prefix'] | default('apps')) + '-app' }}
          clusterBaseDomain: ${{ steps.settings.output.entity.spec.clusterBaseDomain }}
          sharedGatewayName: ${{ steps.settings.output.entity.spec.sharedGatewayName }}
          sharedGatewayNamespace: ${{ steps.settings.output.entity.spec.sharedGatewayNamespace }}
          teamIngressHost: ${{ (steps['fetch-team'].output.entity.metadata.annotations['platform.idp/namespace-prefix'] | default('apps')) + '-app.' + steps.settings.output.entity.spec.clusterBaseDomain }}
          routePathPrefix: ${{ parameters.routePathPrefix if parameters.routePathPrefix else ('/' + (parameters.repoUrl | parseRepoUrl).repo) }}
          enableTeamCertificate: ${{ parameters.enableTeamCertificate }}
          venafiIssuerName: ${{ steps.settings.output.entity.spec.venafiIssuerName }}
          venafiIssuerKind: ClusterIssuer

    - id: publish-deploy-repo
      name: Create & Push <app>-deploy Repository in Bitbucket Data Center
      action: publish:bitbucketServer
      input:
        repoUrl: ${{ (parameters.repoUrl | parseRepoUrl).host }}?project=${{ (parameters.repoUrl | parseRepoUrl).project }}&repo=${{ (parameters.repoUrl | parseRepoUrl).repo }}-deploy
        sourcePath: ./deploy-repo
        defaultBranch: main
        repoVisibility: private
        token: ${{ secrets.USER_OAUTH_TOKEN }}
```

*(Note: Because `golden-path/app-deploy-chart` contains no `templates/*.yaml` files with raw Go `{{ .Values.* }}` syntax — except the single-quoted strings inside commented `extraObjects` examples, which Backstage's `${{ ... }}` Nunjucks parser leaves untouched — you don't even need `copyWithoutTemplating: [templates/*.yaml]`!)*

---

## 5. Argo CD & `app-argocd-apps` Integration Checklist

For Argo CD to pull `idp-service-chart-1.2.0.tgz` when syncing `<app>-deploy.git`, complete these **two one-time platform steps**:

### Step 1: Register Artifactory as a `type: helm` Repository in Argo CD (Once per Cluster)

Create a read-only Argo CD repository Secret in `openshift-gitops` (via Vault / ExternalSecret):

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: artifactory-helm-local
  namespace: openshift-gitops
  labels:
    argocd.argoproj.io/secret-type: repository
type: Opaque
stringData:
  type: helm
  name: artifactory-helm-local
  url: https://artifactory.example.com/artifactory/helm-local
  username: <artifactory-readonly-user>
  password: <artifactory-readonly-token>
```

### Step 2: Allowlist the Artifactory Helm Repo URL in `app-argocd-apps` (`projects/<project>.yaml`)

> [!IMPORTANT]
> When an Argo CD `Application` renders an umbrella `Chart.yaml` from `<app>-deploy.git` that declares a `dependencies[].repository` URL (`https://artifactory.example.com/artifactory/helm-local`), **Argo CD's `AppProject` checks `spec.sourceRepos` against BOTH `<app>-deploy.git` AND the Artifactory Helm repository URL**.

Add the Artifactory Helm URL **once** to `sourceRepos:` in `projects/<project>.yaml` inside `app-argocd-apps`:

```yaml
namespaces:
  - idp-noop
  - idp-orders

sourceRepos:
  - https://artifactory.example.com/artifactory/helm-local
  - https://bitbucket.example.com/scm/idp/orders-deploy.git
```

After that, `deployments/<project>/<app>/<env>.yaml` created by `modular-06-argocd-app-of-apps-pr` works with **zero changes**:

```yaml
enabled: true
namespace: idp-orders
chart:
  repoURL: https://bitbucket.example.com/scm/idp/orders-deploy.git
  path: .
  targetRevision: main
helm:
  valueFiles:
    - values.yaml
autoSync:
  enabled: false
  prune: false
  selfHeal: false
```

---

## 6. Reference Consumer Examples (`file://` vs `oci://`)

Two complete reference consumer charts are included under `charts/idp-service-chart/examples/`:

| Example Directory | `dependencies[].repository` Format | When to Use |
| :--- | :--- | :--- |
| **[`charts/idp-service-chart/examples/app-with-file-dependency/`](../charts/idp-service-chart/examples/app-with-file-dependency/)** | `file://../..` | Local chart development, testing chart edits before publishing, or Git monorepos (`helm dependency update --skip-refresh`). |
| **[`charts/idp-service-chart/examples/app-with-oci-dependency/`](../charts/idp-service-chart/examples/app-with-oci-dependency/)** | `oci://artifactory.example.com/helm-oci` | OCI registry publishing (`helm push <pkg>.tgz oci://...` — no `index.yaml` required; uses `enableOCI: "true"` and scheme-less `url: artifactory.example.com/helm-oci` in Argo CD's repository `Secret`). |

---

## 7. Values Schema (`values.schema.json`) & Minimum Required vs Optional Fields

`charts/idp-service-chart/values.schema.json` is packaged inside `idp-service-chart`, so **`helm lint`**, **`helm template`**, **`helm upgrade --install`**, and **Argo CD** automatically validate every application's `values.yaml` (catching misspelled keys via `additionalProperties: false`, invalid port ranges, missing image tags, or malformed `pathPrefix` / timeout strings before deployment).

### 7.1 What an Application Team Must Provide vs Platform Defaults

Because Helm merges `idp-service-chart/values.yaml` defaults before validating `values.schema.json`, an `<app>-deploy/values.yaml` only **needs** to set the app-specific fields below:

| Field (under `idp-service-chart:`) | Required From App Team? | Default in Common Chart | Purpose |
| :--- | :--- | :--- | :--- |
| **`name`** | **Recommended** | Helm `.Release.Name` | Workload, `Service`, `ServiceAccount`, and `HTTPRoute` name (`^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$`). |
| **`appId`** | **Yes (Governance)** | `"APP-1000"` | Enterprise CMDB/Application ID stamped on `platform.idp/app-id` labels and `APP_ID` env var. |
| **`image.repository`** | **Yes** | `ubi9/ubi-minimal` | Container image repository without tag (`minLength: 1`). |
| **`image.tag`** | **Yes** | `"latest"` | Container image tag (`minLength: 1`). |
| **`service.port`** | **Yes (if not `8080`)** | `8080` (`1..65535`) | Container + `Service` HTTP port. |
| **`service.healthCheckPath`** | Optional | `"/health"` (`^/.*`) | HTTP readiness/liveness probe and `HTTPRoute` health path (e.g. `"/q/health"` for Quarkus). |
| **`useIdpSharedGateway` + `environment`** | **Yes (`true` + `edev\|nprd\|prd`)** | `true` + `"edev"` | When `true`, deterministically targets `idp-shared-gateway-<environment>` (`shared-gw`). When `false`, explicit `mesh.gateway.name` and `mesh.gateway.namespace` are required. |
| **`mesh.gateway.name` / `namespace`** | **Required ONLY when `useIdpSharedGateway: false`** | `shared-gw` / `""` | Custom non-shared Istio Gateway name & namespace (enforced by `values.schema.json` `if/then/else` and `_helpers.tpl`). |
| **`mesh.httpRoute.host`** | **Yes (Required when `mesh.enabled: true` & `httpRoute.enabled: true`)** | `"example-app.apps.example.com"` | Explicit team/environment ingress FQDN (custom vanity/API domain, GSLB hostname, or cluster apps FQDN — zero `clusterBaseDomain` fallback guessing). |
| **`mesh.httpRoute.pathPrefix`** | **Yes (for shared host)** | `"/"` (`^/.*`) | URL path prefix for this service (e.g. `"/orders"` with `rewritePrefix: "/"`). |
| **`tls.certificate.enabled`** | **Yes (`true` on 1st app, `false` on siblings)** | `true` | Creates team Venafi `Certificate` + `ReferenceGrant` (`false` when sharing an existing namespace cert). |
| **`mesh.enabled`** | Optional (`true` for mesh, `false` for non-mesh) | `true` | When `true`, stamps `istio.io/dataplane-mode: ambient` and renders mesh/Gateway resources. When `false`, stamps `istio.io/dataplane-mode: none` (safe even in Ambient-labeled namespaces), skips all Istio/Gateway CRDs, and skips `useIdpSharedGateway` gateway-namespace requirements. |
| **`mesh.dataplane`** | Platform Default (Locked) | `"ambient"` (`enum: ["ambient"]`) | Ambient-only mesh mode (`sidecar` is disallowed by schema; pods always stamp `sidecar.istio.io/inject: "false"`). |
| **`mesh.waypoint.enabled` / `create` / `name`** | Optional (East-West L7 only) | `false` / `false` / `"waypoint"` | Prevents per-service Waypoint pod sprawl: `enabled: false` deploys 0 Waypoints; `enabled: true, create: false, name: "waypoint"` reuses 1 shared namespace Waypoint (`create: true` on at most 1 release per namespace). |
| **`mesh.destinationRule.enabled`** | Optional (Opt-in Gateway/Waypoint policy) | `false` (`connectTimeout: 5s`, `maxConnections: 1024`) | Disabled by default in Ambient mode (`ztunnel` handles HBONE mTLS automatically; `tls.mode: ISTIO_MUTUAL` is omitted). Enable only when circuit breaking, outlier pod ejection, or sticky sessions / `LEAST_REQUEST` are needed at the Shared Gateway or Waypoint. |
| **`route.enabled`** | Optional (**Non-mesh only**: `mesh.enabled: false`) | `false` (`edge` TLS + `Redirect`) | Creates a native OpenShift `Route` for external non-mesh HTTP/HTTPS workloads. Fails fast if `mesh.enabled: true` so mesh workloads never bypass the Istio Gateway. |
| **`resources.requests` & `limits`** | Optional (Tuned per app) | `100m/256Mi/256Mi` .. `500m/512Mi/1Gi` | CPU, memory, and `ephemeral-storage` requests & limits (validated by `values.schema.json`). |
| **`rbac.enabled` / `rules` / `additionalRoleBindings`** | Optional (K8s API callers only) | `false` (`automountServiceAccountToken: false`) | Creates namespace `Role` + `RoleBinding` (or binds to existing `Role`/`ClusterRole`). When `rbac.enabled: false`, `automountServiceAccountToken` defaults to `false` on both `ServiceAccount` and `Deployment` PodSpec; when `rbac.enabled: true`, it automatically switches to `true`. |
| **`vault.staticSecrets` & `vault.auth`** | Optional (HashiCorp VSO) | `[]` / `auth.enabled: false` | Renders `secrets.hashicorp.com/v1beta1` `VaultStaticSecret` (and optional per-app `VaultAuth`), wires `rolloutRestartTargets` to `Deployment`, and auto-injects the synced Secret via `injectAs: envFrom`, `volume` (`mountPath`), or `none` (keeps `automountServiceAccountToken: false`). |
| **`env` / `envFrom` / `extraVolumeMounts` / `extraVolumes`** | Optional | `[]` | Additional container env vars (`secretKeyRef`), ConfigMap/Secret `envFrom` refs, and volume mounts on `Deployment`. |
| **`autoscaling.enabled`** | Optional (`true` in NPRD/PRD) | `false` (`2..5`, CPU `75%`, Mem `80%`) | Enables `autoscaling/v2` HPA and omits `Deployment.spec.replicas`. |
| **`pdb.enabled`** | Optional (`true` in NPRD/PRD) | `false` (`minAvailable: 1`) | Enables `policy/v1` `PodDisruptionBudget`. |
| **`extraObjects`** | Optional | `[]` | Escape hatch list of extra K8s/OCP manifests (`apiVersion`, `kind`, `metadata` required per object). |

### 7.2 Minimal Valid `<app>-deploy/values.yaml`

```yaml
idp-service-chart:
  name: orders-api
  appId: "APP-1042"
  image:
    repository: artifactory.example.com/docker-local/orders-api
    tag: "1.0.0"
  service:
    port: 8080
    healthCheckPath: /q/health
  mesh:
    httpRoute:
      host: payments-app.apps.example.com
      pathPrefix: /orders-api
      rewritePrefix: "/"
```
