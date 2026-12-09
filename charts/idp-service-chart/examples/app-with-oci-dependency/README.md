# Example 2: Consuming `idp-service-chart` via OCI Registry (`oci://`)

Use this pattern when publishing `idp-service-chart` to an **OCI-compliant registry** (JFrog Artifactory OCI/Docker repository, Red Hat Quay, Harbor, or GHCR) instead of a classic `index.yaml` HTTP Helm repository.

## 1. Publishing `idp-service-chart` to OCI (IDP Platform Team / CI)

Unlike classic Helm HTTP repos, OCI registries do **not** use `index.yaml` — each chart version is stored as an immutable OCI artifact tag:

```bash
cd charts/idp-service-chart

# 1. Authenticate to the OCI registry
echo "$ARTIFACTORY_TOKEN" | helm registry login artifactory.example.com \
  --username "$ARTIFACTORY_USER" --password-stdin

# 2. Package & push as OCI artifact (creates artifactory.example.com/helm-oci/idp-service-chart:1.4.0)
helm package . --destination .dist
helm push .dist/idp-service-chart-1.4.0.tgz oci://artifactory.example.com/helm-oci
```

## 2. `Chart.yaml` (`oci://`) in `<app>-deploy`

Point `dependencies[].repository` to the parent OCI prefix (**without** `/idp-service-chart` at the end — Helm appends `<name>` automatically):

```yaml
dependencies:
  - name: idp-service-chart
    version: "1.4.0"
    repository: "oci://artifactory.example.com/helm-oci"
```

## 3. Local Render / Test by Application Developers

```bash
echo "$ARTIFACTORY_TOKEN" | helm registry login artifactory.example.com \
  --username "$ARTIFACTORY_USER" --password-stdin

helm dependency update --skip-refresh
helm template billing-api . -n billing-app -f values.yaml
```

## 4. Argo CD One-Time Setup for OCI Helm Dependencies

> **Important Argo CD OCI Rule:** In an Argo CD repository `Secret` with `enableOCI: "true"`, set `url` to `<host>/<repo-prefix>` **without** `oci://` or `https://`:

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: artifactory-helm-oci
  namespace: openshift-gitops
  labels:
    argocd.argoproj.io/secret-type: repository
type: Opaque
stringData:
  type: helm
  name: artifactory-helm-oci
  enableOCI: "true"
  # No oci:// or https:// scheme when enableOCI is true!
  url: artifactory.example.com/helm-oci
  username: <artifactory-readonly-user>
  password: <artifactory-readonly-token>
```

And in `app-argocd-apps` (`projects/<project>.yaml`), allowlist `artifactory.example.com/helm-oci` (or `artifactory.example.com/*`) under `sourceRepos:`.
