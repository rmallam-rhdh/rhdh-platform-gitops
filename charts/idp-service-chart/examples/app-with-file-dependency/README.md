# Example 1: Consuming `idp-service-chart` via Local `file://` Dependency

Use this pattern for local development, testing chart changes before publishing, or Git monorepos where `idp-service-chart` lives in a sibling folder.

## 1. `Chart.yaml` (`file://`)
Points `dependencies[].repository` to the relative (or absolute `file:///abs/path/...`) directory containing `idp-service-chart`:

```yaml
dependencies:
  - name: idp-service-chart
    version: "1.4.0"
    repository: "file://../.."
```

## 2. Pull Dependency & Render / Deploy

Pass `--skip-refresh` so Helm does not spend time refreshing remote internet chart repositories:

```bash
cd charts/idp-service-chart/examples/app-with-file-dependency

# 1. Vendor idp-service-chart-1.4.0.tgz into ./charts/
helm dependency update --skip-refresh

# 2. Lint & dry-run render manifests
helm lint . -f values.yaml
helm template billing-api . -n billing-app -f values.yaml

# 3. Deploy to OpenShift
helm upgrade --install billing-api . -n billing-app --create-namespace -f values.yaml
```

> **Argo CD Monorepo Note:** If you use `file://` dependencies inside a Git monorepo synced by Argo CD, commit the generated `Chart.lock` and `charts/idp-service-chart-1.4.0.tgz` created by `helm dependency update --skip-refresh` so `argocd-repo-server` does not need to resolve `file://..` paths outside the application directory.
