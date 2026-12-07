# ${{ values.appName }}-deploy

Standalone Argo CD Helm Deployment Chart for **`${{ values.appName }}`** (no external Helm registry dependencies).

## Included Kubernetes & Service Mesh Resources
- `templates/deployment.yaml` & `templates/service.yaml` (non-root restricted-v2 securityContext + health probes)
- `templates/httproute.yaml` (Gateway API path-based route attaching to `${{ values.sharedGatewayNamespace }}/${{ values.sharedGatewayName }}`)
- `templates/certificate.yaml` & `templates/referencegrant.yaml` (Team Venafi TLS cert + cross-namespace secret grant)
- `templates/authorizationpolicy.yaml` (Istio Ambient allow rule from `${{ values.sharedGatewayNamespace }}`)
- Per-environment GitOps overlays: `values-edev.yaml`, `values-nprd.yaml`, `values-prd.yaml`

## Argo CD Application Example (EDEV)
```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: ${{ values.appName }}-edev
  namespace: openshift-gitops
spec:
  project: default
  source:
    repoURL: https://<bitbucket-host>/scm/<project>/${{ values.appName }}-deploy.git
    targetRevision: main
    path: .
    helm:
      valueFiles:
        - values.yaml
        - values-edev.yaml
  destination:
    server: https://kubernetes.default.svc
    namespace: ${{ values.targetNamespace }}
  syncPolicy:
    automated:
      prune: true
      selfHeal: true
```
