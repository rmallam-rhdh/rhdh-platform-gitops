# RHDH 1.10 Modular Golden Path Guide (4 Atomic Bitbucket Data Center Templates)

Instead of coupling developer namespace onboarding, source code creation, Helm chart scaffolding, and ServiceNow/GitOps promotion into a single fragile monolith template, the **Modular Golden Path** splits the lifecycle into **4 independent, single-responsibility templates** indexed by [`golden-path/modular-templates.yaml`](../golden-path/modular-templates.yaml):

```mermaid
flowchart LR
    T1["1. modular-01-devspaces-namespace<br/>(Once per developer)<br/>Bitbucket PR -> <user>-devspaces"]
    T2["2. modular-02-app-code-repo<br/>(Once per new service)<br/>Bitbucket <app> repo + Devfile + Catalog"]
    T3["3. modular-03-app-deploy-chart<br/>(New or Brownfield service)<br/>Bitbucket <app>-deploy Helm repo<br/>(HTTPRoute + ReferenceGrant + Cert)"]
    T4["4. modular-04-servicenow-and-promote<br/>(Day-2 Release & CMDB)<br/>Optional 2-step ServiceNow CMDB +<br/><app>-deploy Promotion PR"]

    T1 -.->|"Workspace ready"| T2
    T2 -->|"EntityPicker (Component)"| T3
    T3 -->|"EntityPicker (<app>-deploy)"| T4
```

---

## 1. Overview of the 4 Modular Templates

| Piece | Template File | Steps | Dynamic Plugins Needed |
| :---: | :--- | :--- | :--- |
| **1** | [`modular-01-devspaces-namespace.yaml`](../golden-path/templates/modular-01-devspaces-namespace.yaml) | `fetch:plain:file` → `roadiehq:utils:fs:parse` → `roadiehq:utils:fs:append` → `publish:bitbucketServer:pull-request` | `scaffolder-backend-module-bitbucket-server`, `roadiehq-scaffolder-backend-module-utils` |
| **2** | [`modular-02-app-code-repo.yaml`](../golden-path/templates/modular-02-app-code-repo.yaml) | `fetch:template` (`nodejs` or `quarkus` skeleton + `devfile.yaml` + `catalog-info.yaml`) → `publish:bitbucketServer` → `catalog:register` | `scaffolder-backend-module-bitbucket-server` |
| **2B (Option A)** | [`template-team-defaults-option-a.yaml`](../golden-path/templates/template-team-defaults-option-a.yaml) | `catalog:fetch` (`ownerGroup` from `catalog/teams/<team>.yaml`) → auto-resolves Bitbucket Project, Jira, PagerDuty, ServiceNow, Vault, Jenkins & Namespace annotations → `fetch:template` → `publish:bitbucketServer` → `catalog:register` | `scaffolder-backend-module-bitbucket-server` |
| **3** | [`modular-03-app-deploy-chart.yaml`](../golden-path/templates/modular-03-app-deploy-chart.yaml) | `catalog:fetch` (`EntityPicker`) → `fetch:template` (`../app-deploy-chart`) → `publish:bitbucketServer` (`<app>-deploy`) | `scaffolder-backend-module-bitbucket-server` |
| **4** | [`modular-04-servicenow-and-promote.yaml`](../golden-path/templates/modular-04-servicenow-and-promote.yaml) | `catalog:fetch` → `servicenow:cmdb:publish` *(optional toggle)* → `fetch:plain:file` → `roadiehq:utils:fs:append` → `publish:bitbucketServer:pull-request` | `scaffolder-backend-module-bitbucket-server`, `roadiehq-scaffolder-backend-module-utils`, *(optional `servicenow-cmdb`)* |

---

## 2. Folder Layout to Copy into a Customer Templates Repository

Copy the `golden-path/` folder structure so relative paths (`../skeletons/...` and `../app-deploy-chart`) resolve automatically regardless of branch:

```text
developer-hub-software-templates/
├── modular-templates.yaml                         <── Register in catalog.locations
├── app-deploy-chart/                              <── Used by Piece 3
│   ├── Chart.yaml
│   ├── README.md
│   ├── values.yaml
│   ├── values-edev.yaml
│   ├── values-nprd.yaml
│   └── values-prd.yaml
├── skeletons/                                     <── Used by Piece 2
│   ├── skeleton-bitbucket-devspaces-basic/
│   └── skeleton-quarkus-golden-path/
└── templates/
    ├── modular-01-devspaces-namespace.yaml
    ├── modular-02-app-code-repo.yaml
    ├── modular-03-app-deploy-chart.yaml
    └── modular-04-servicenow-and-promote.yaml
```

---

## 3. Registering & Rolling Out One Piece at a Time

1. Ensure `catalog.rules` in `app-config.yaml` includes **`Template`** and **`Location`**:
   ```yaml
   catalog:
     rules:
       - allow: [Component, System, Resource, Location, API, Template, Group, Domain]
     locations:
       - type: url
         target: "https://bitbucket.example.com/projects/IDP/repos/developer-hub-software-templates/browse/modular-templates.yaml?at=refs/heads/main"
         rules:
           - allow: [Location, Template]
   ```
2. In `modular-templates.yaml`, you can comment out Pieces `2`–`4` while testing Piece `1`, then uncomment each subsequent template as you sign off each integration.
3. Update default Bitbucket host (`bitbucket.example.com`), project keys (`PLAT` / `IDP`), Dev Spaces URL (`https://devspaces.apps.example.com`), and cluster base domain (`apps.example.com`) inside each template's `parameters` block.
