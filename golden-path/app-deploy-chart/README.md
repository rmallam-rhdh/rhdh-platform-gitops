# `${{ values.appName }}-deploy` — Application Deployment & Mesh Routing Chart

Dedicated GitOps deployment repository for **`${{ values.appName }}`** (`APPID: ${{ values.appId }}`), separated cleanly from the application source code repository (`${{ values.appName }}`).

## 3-Tier Enterprise GitOps Architecture

1. **Application Source Repo (`${{ values.appName }}`):** Application code, unit tests, `openapi.yaml`, `Containerfile`, `Jenkinsfile`, `devfile.yaml`, and `catalog-info.yaml`.
2. **Application Deployment Repo (`${{ values.appName }}-deploy` — this repo):** Thin umbrella Helm chart consuming `idp-service-chart:${{ values.commonChartVersion | default("1.2.0") }}` from `${{ values.helmRepoUrl | default("https://artifactory.example.com/artifactory/helm-local") }}` and owning:
   - Workload deployment & sizing (`values.yaml`, `values-edev.yaml`, `values-nprd.yaml`, `values-prd.yaml`)
   - **Team Venafi `Certificate`** (`${{ values.targetNamespace }}-tls`) + **`ReferenceGrant`** (`allow-shared-gw-tls`) in `${{ values.targetNamespace }}`
   - **Path-based `HTTPRoute`** (`PathPrefix: ${{ values.routePathPrefix | default("/" + values.appName) }}`) attaching to the central shared Istio `Gateway` (`${{ values.sharedGatewayNamespace | default("gw-ingress") }}/${{ values.sharedGatewayName | default("shared-gw") }}`)
   - **One-off app CRs via `idp-service-chart.extraObjects`** (`ConfigMap`, `CronJob`, `PodDisruptionBudget`, `ExternalSecret`, etc.) without changing the central chart
3. **Centrally Managed Platform Charts (`idp-service-chart` in Artifactory & `charts/shared-mesh-gateway`):** Platform-owned base workload chart published by Jenkins CI to Artifactory and central `shared-gw` + OpenShift `passthrough` `Route` chart.

## End-to-End Request Path

```text
https://${{ values.teamIngressHost | default(values.targetNamespace + "." + values.clusterBaseDomain) }}${{ values.routePathPrefix | default("/" + values.appName) }}
  ──▶ OpenShift Route (`termination: passthrough` — SNI only, no F5, no wildcard cert)
  ──▶ Shared Istio Gateway (`${{ values.sharedGatewayNamespace | default("gw-ingress") }}/${{ values.sharedGatewayName | default("shared-gw") }}` — terminates `${{ values.targetNamespace }}-tls` via ReferenceGrant)
  ──▶ HTTPRoute (`PathPrefix: ${{ values.routePathPrefix | default("/" + values.appName) }}` -> URLRewrite `/`)
  ──▶ `${{ values.appName }}` Pod (`HBONE STRICT mTLS`)
```

## Sharing One Team Certificate Across Multiple Path-Routed Microservices

- Keep `tls.certificate.enabled: true` and `tls.referenceGrant.enabled: true` on the **first** deployment in `${{ values.targetNamespace }}` that owns the team hostname `${{ values.teamIngressHost | default(values.targetNamespace + "." + values.clusterBaseDomain) }}`.
- On subsequent microservices deployed into `${{ values.targetNamespace }}` under different paths (e.g. `/ledger`, `/refunds`), set `tls.certificate.enabled: false` and `tls.referenceGrant.enabled: false` so they reuse the same listener and certificate without duplicate `Certificate` CRs.

## Local Render & Lint Check

```bash
helm lint .
helm template ${{ values.appName }} . --namespace ${{ values.targetNamespace }}
```
