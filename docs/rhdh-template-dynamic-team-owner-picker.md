# Dynamic Team Metadata in RHDH Software Templates (`OwnerPicker` + `catalog:fetch`)

This guide explains how to eliminate hardcoded team dropdowns (`enum:`) and manual form fields (Jira keys, PagerDuty IDs, Vault namespaces, ServiceNow support groups, Bitbucket projects, OpenShift namespaces) in RHDH Software Templates by loading them **dynamically from Team `Group` entities in the RHDH Catalog**.

---

## 1. How It Works (Zero Hardcoded Team Values in Templates)

```mermaid
flowchart LR
    GIT["1. Team Umbrella Group YAML<br/>(golden-path/catalog/teams/payments.yaml)"] -->|"Synced every 30s"| CAT["2. RHDH Catalog<br/>kind: Group (spec.type: team)<br/>+ metadata.annotations"]
    CAT -->|"OwnerPicker dropdown"| FORM["3. Developer picks Team<br/>(group:default/team-payments)"]
    FORM -->|"action: catalog:fetch"| FETCH["4. Template reads Team annotations<br/>(APPID, Jira, Vault, PagerDuty, SNOW, NS)"]
    FETCH -->|"action: fetch:template"| REPO["5. Generated catalog-info.yaml<br/>auto-stamped with all team IDs"]
```

**Benefits:**
- **Zero template edits when onboarding a new team:** Adding a new team is a single PR adding `teams/<new-team>.yaml` — every Golden Path template picks it up automatically on the next 30s catalog refresh.
- **Zero typos:** Developers never type Vault namespaces, PagerDuty service IDs, ServiceNow CI/support groups, or Jira keys by hand.
- **Clean dropdowns:** Filtering `OwnerPicker` by `spec.type: team` shows only Umbrella Team Groups (hiding raw flat AD `-ro`/`-rw` groups).

---

## 2. Step 1 — Define Team `Group` Entities With Tool Annotations

Store one file per team under `golden-path/catalog/teams/<team>.yaml` (referenced by [`golden-path/catalog/umbrella-groups.yaml`](../golden-path/catalog/umbrella-groups.yaml)):

```yaml
apiVersion: backstage.io/v1alpha1
kind: Group
metadata:
  name: team-payments
  namespace: default
  title: Payments Team
  description: "Payments Team Umbrella Ownership Group"
  annotations:
    platform.idp/app-id: "APP-PAY-100"
    platform.idp/bitbucket-project: "PAY"
    platform.idp/namespace-prefix: "payments"
    platform.idp/jenkins-folder: "payments"
    jira/project-key: "PAY"
    pagerduty.com/service-id: "PPAY001"
    servicenow.com/support-group: "Payments-Squad-L3"
    servicenow.com/entity-id: "SN-CI-PAYMENTS"
    vault.io/namespace: "payments/nonprod"
    dynatrace.com/dynatrace-entity-id: "SERVICE-PAYMENTS-001"
spec:
  type: team
  profile:
    displayName: Payments Team
  children:
    - group:default/team-payments-ro
    - group:default/team-payments-rw
```

Register the index file once in `app-config.yaml`:
```yaml
catalog:
  processingInterval: { seconds: 30 }
  locations:
    - type: url
      target: https://bitbucket.example.com/projects/PLAT/repos/platform-gitops/browse/golden-path/catalog/umbrella-groups.yaml?at=refs/heads/main
      rules:
        - allow: [Location, Group]
```

---

## 3. Step 2 — Use `OwnerPicker` in `template.yaml`

Replace static `enum:` lists with `ui:field: OwnerPicker` filtered to `kind: Group` and `spec.type: team`:

```yaml
parameters:
  - title: 1. Service & Owning Team
    required:
      - ownerGroup
      - repoUrl
    properties:
      ownerGroup:
        title: Owning Team
        description: Select your Team Group from the RHDH Catalog (auto-populates team tool IDs).
        type: string
        ui:field: OwnerPicker
        ui:options:
          catalogFilter:
            kind: Group
            spec.type: team
```

---

## 4. Step 3 — Fetch the Selected Team Group & Stamp `catalog-info.yaml`

Add a built-in `catalog:fetch` step (no extra dynamic plugin required!) right before `fetch:template`:

```yaml
steps:
  - id: fetch-team-group
    name: 1. Load Team Metadata from RHDH Catalog
    action: catalog:fetch
    input:
      entityRef: ${{ parameters.ownerGroup }}

  - id: fetch-skeleton
    name: 2. Render Application Skeleton With Team Annotations
    action: fetch:template
    input:
      url: ../skeletons/skeleton-app
      targetPath: ./app-repo
      values:
        appName: ${{ (parameters.repoUrl | parseRepoUrl).repo }}
        ownerGroup: ${{ parameters.ownerGroup }}
        # Auto-populated from the selected Team Group's metadata.annotations (with safe defaults):
        appId: ${{ steps['fetch-team-group'].output.entity.metadata.annotations['platform.idp/app-id'] | default('APP-0000') }}
        bitbucketProject: ${{ steps['fetch-team-group'].output.entity.metadata.annotations['platform.idp/bitbucket-project'] | default('PLAT') }}
        targetNamespace: ${{ (steps['fetch-team-group'].output.entity.metadata.annotations['platform.idp/namespace-prefix'] | default('apps')) + '-dev' }}
        jenkinsFolder: ${{ steps['fetch-team-group'].output.entity.metadata.annotations['platform.idp/jenkins-folder'] | default('default') }}
        jiraProjectKey: ${{ steps['fetch-team-group'].output.entity.metadata.annotations['jira/project-key'] | default('IDP') }}
        pagerDutyServiceId: ${{ steps['fetch-team-group'].output.entity.metadata.annotations['pagerduty.com/service-id'] | default('') }}
        serviceNowSupportGroup: ${{ steps['fetch-team-group'].output.entity.metadata.annotations['servicenow.com/support-group'] | default('') }}
        vaultNamespace: ${{ steps['fetch-team-group'].output.entity.metadata.annotations['vault.io/namespace'] | default('shared/nonprod') }}
        dynatraceEntityId: ${{ steps['fetch-team-group'].output.entity.metadata.annotations['dynatrace.com/dynatrace-entity-id'] | default('') }}
```

Then render them directly in `skeleton/catalog-info.yaml`:
```yaml
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: ${{ values.appName }}
  annotations:
    platform.idp/app-id: ${{ values.appId }}
    jira/project-key: ${{ values.jiraProjectKey }}
    pagerduty.com/service-id: ${{ values.pagerDutyServiceId }}
    servicenow.com/support-group: ${{ values.serviceNowSupportGroup }}
    vault.io/namespace: ${{ values.vaultNamespace }}
    dynatrace.com/dynatrace-entity-id: ${{ values.dynatraceEntityId }}
    jenkins.io/job-full-name: "${{ values.jenkinsFolder }}/${{ values.appName }}"
spec:
  type: service
  lifecycle: experimental
  owner: ${{ values.ownerGroup }}
```

---

## 5. Troubleshooting Quick Reference

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| `OwnerPicker` dropdown is empty | No `Group` entities have `spec.type: team`, or user lacks `catalog.entity.read` on `Group` | Ensure team YAML sets `spec.type: team` and RBAC allows `read` on `kind: Group` (see `rbac-conditional-policies.yaml`) |
| Raw flat AD groups (`*-ro`, `*-rw`) clutter the dropdown | Missing `spec.type: team` filter on `OwnerPicker` | Add `spec.type: team` under `ui:options.catalogFilter` |
| `catalog:fetch` returns `null` for an annotation | Annotation key missing on the selected `Group` entity | Always add `| default('...')` in `template.yaml` so missing optional annotations never fail scaffolding |
