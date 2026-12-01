# Centrally Managed Shared Mesh Gateway (`charts/shared-mesh-gateway`)

Production platform Helm chart managing the central OpenShift Service Mesh 3 (Ambient) ingress tier:

```text
Client (https://payments.apps.example.com/checkout)
  ──▶ OpenShift Route (`termination: passthrough`, SNI only — no F5, no wildcard cert)
  ──▶ Shared Istio Gateway (`gw-ingress/shared-gw`, terminates `payments-dev-tls` via ReferenceGrant)
  ──▶ Path-Based HTTPRoute (`PathPrefix: /checkout` in `payments-dev` from `<app>-deploy` repo)
  ──▶ App Pod (`HBONE STRICT mTLS`)
```

## 3-Repository Enterprise Layout

| Repository / Folder | Owner | Contents |
| :--- | :--- | :--- |
| **1. App Code Repo** (`golden-path/skeletons/skeleton-*-golden-path`) | App Team | Source code, unit tests, `openapi.yaml`, `Containerfile`, `Jenkinsfile`, `devfile.yaml`, `catalog-info.yaml` *(zero Helm chart files)* |
| **2. App Deployment Chart Repo** (`golden-path/app-deploy-chart`) | App Team | Thin Helm chart consuming `idp-service-chart` + `values-{edev,nprd,prd}.yaml` defining team Venafi `Certificate`, `ReferenceGrant`, and path-based `HTTPRoute` (`/<service>`) |
| **3. Centrally Managed Charts** (`charts/idp-service-chart` + `charts/shared-mesh-gateway`) | Platform Team | Base workload/mesh chart (`idp-service-chart`) and this shared `Gateway` + `passthrough` `Route` chart (`shared-mesh-gateway`) |
