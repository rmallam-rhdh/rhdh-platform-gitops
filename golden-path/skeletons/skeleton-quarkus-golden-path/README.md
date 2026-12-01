# ${{ values.appName }}

${{ values.appDescription }}

Catalog: **System** `${{ values.systemName }}` ← **Component** (service) `${{ values.appName }}` **providesApis** `${{ values.appName }}-api`.

| Piece | Location |
|---|---|
| App | `GET /health`, `GET /api` |
| Tests | `mvn test` |
| Sonar | `sonar-project.properties` |
| CI | `Jenkinsfile` |
| IDE | `devfile.yaml` |
| Deployment Chart (Separate Repo) | `${{ values.deployRepoName | default(values.appName + "-deploy") }}` *(Consumes `idp-service-chart:1.1.0` — Venafi `Certificate`, `ReferenceGrant`, and path-based `HTTPRoute` on shared Istio `Gateway`)* |

```bash
mvn -q test
```
