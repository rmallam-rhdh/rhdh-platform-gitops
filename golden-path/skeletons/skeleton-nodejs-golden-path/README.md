# ${{ values.appName }}

${{ values.appDescription }}

| Piece | Location |
|---|---|
| App | `server.js` (`GET /health`) |
| Tests | `npm test` / `npm run lint` |
| Sonar | `sonar-project.properties` |
| CI | `Jenkinsfile` |
| IDE | `devfile.yaml` |
| Deployment Chart (Separate Repo) | `${{ values.deployRepoName | default(values.appName + "-deploy") }}` *(Consumes `idp-service-chart:1.1.0` — Venafi `Certificate`, `ReferenceGrant`, and path-based `HTTPRoute` on shared Istio `Gateway`)* |

```bash
npm install
npm run lint
npm test
```
