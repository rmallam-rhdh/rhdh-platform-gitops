# Multi-Team Catalog Isolation & Flat-AD RBAC in Red Hat Developer Hub (RHDH 1.10)

This guide documents the production-grade multi-team onboarding and Role-Based Access Control (RBAC) architecture for Red Hat Developer Hub (RHDH 1.10 / Backstage 1.49.4) in enterprise environments where **Active Directory / LDAP does NOT support nested groups (100% flat AD groups)**.

It answers four core enterprise questions:
1. **100% Flat Active Directory + Local RHDH Umbrella Groups:** How to keep every Active Directory group completely flat (users only, zero AD group nesting) while using a single local RHDH Catalog YAML file (`umbrella-groups.yaml`) to group each team's `-ro` and `-rw` AD groups under a parent team `Group` entity in RHDH.
2. **Flexible Catalog Visibility (InnerSource Read-All vs. Team-Restricted Read) with Only 2 Global Roles:** How to either let **everyone logging in discover APIs/Components** (with write restricted strictly to the owning team and per-item `platform.idp/visibility: restricted` opt-in for confidential items) **or** enforce **strict per-team read isolation** using just 2 reusable roles (`role:default/team-viewer` and `role:default/team-editor`) — see **[Step 4](#step-4-configure-rbac-conditional-policiesyaml-set-once--never-edited-when-new-teams-onboard)** and **[Section 6](#6-innersource-discovery-mode-read-all-by-default-team-only-write--opt-in-team-restricted-visibility)**.
3. **Exact Delta From the Previous Nested-LDAP Design & Repeatable Team Onboarding:** What changes from the nested-AD setup and the exact 3-step workflow when a new application team onboards.

---

## 1. What Changed from the Previous Nested-AD Design? (Migration Delta)

Previously, we created the parent umbrella group (`rhdh-payments-users` / `team-payments`) inside Active Directory/LDAP and nested the `-ro` and `-rw` child groups inside it. Because the customer's Active Directory **does not support nested groups**, we move the parent umbrella `Group` declaration out of Active Directory and into a **Local RHDH Catalog YAML file (`umbrella-groups.yaml`)**.

Everything else (`includeTransitiveGroupOwnership: true`, `rbac-policies.csv`, `rbac-conditional-policies.yaml`, and `spec.owner` on microservices) remains **100% identical**!

<table>
  <thead>
    <tr>
      <th>Component</th>
      <th>Previous Design (Nested AD Groups)</th>
      <th>New Design (100% Flat AD + Local RHDH Umbrella Groups)</th>
      <th>What You Need to Change</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>1. Active Directory Groups</strong></td>
      <td>3 AD groups per team:<br>• <code>rhdh-payments-ro</code> (flat)<br>• <code>rhdh-payments-rw</code> (flat)<br>• <code>rhdh-payments-users</code> (nested parent in AD)</td>
      <td><strong>Only 2 flat AD groups per team:</strong><br>• <code>rhdh-payments-ro</code> (flat user members)<br>• <code>rhdh-payments-rw</code> (flat user members)<br><em>(Zero nested groups in AD!)</em></td>
      <td>Do <strong>not</strong> nest groups in AD. If an empty parent group (e.g. <code>rhdh-payments-users</code>) was already created in AD, either delete it in AD or exclude it in <code>ldapOrg</code>'s <code>groups.options.filter</code> so AD doesn't overwrite the local RHDH group.</td>
    </tr>
    <tr>
      <td><strong>2. Parent Umbrella Group Definition (<code>rhdh-&lt;team&gt;</code>)</strong></td>
      <td>Synced from AD <code>member:</code> attributes via <code>ldapOrg</code></td>
      <td>Defined in Git via a master index file (<code>umbrella-groups.yaml</code> with <code>kind: Location</code>) pointing to per-team files under <code>./teams/&lt;team&gt;.yaml</code></td>
      <td>Add 1 Git URL entry under <code>catalog.locations</code> in <code>app-config.yaml</code> (with <code>allow: [Location, Group]</code>) and set <code>catalog.processingInterval: { seconds: 30 }</code>.</td>
    </tr>
    <tr>
      <td><strong>3. LDAP Group Sync Filter (<code>app-config.yaml</code>)</strong></td>
      <td>Synced all groups in the OU (which also caused slow catalog loading)</td>
      <td>Restricted to <strong>only</strong> flat RHDH <code>-ro</code> and <code>-rw</code> groups (+ <code>rhdh-platform-admins</code>) with explicit 6-attribute projection</td>
      <td>Update <code>catalog.providers.ldapOrg.default.groups.options.filter</code> to match only <code>(|(cn=rhdh-*-ro)(cn=rhdh-*-rw)(cn=rhdh-platform-admins))</code> and set <code>options.attributes</code>.</td>
    </tr>
    <tr>
      <td><strong>4. <code>includeTransitiveGroupOwnership</code></strong></td>
      <td><code>true</code> (at root of <code>app-config.yaml</code>)</td>
      <td><code>true</code> (at root of <code>app-config.yaml</code>)</td>
      <td><strong>No change</strong> (keep <code>includeTransitiveGroupOwnership: true</code>).</td>
    </tr>
    <tr>
      <td><strong>5. RBAC Roles &amp; Policies (<code>rbac-policies.csv</code> &amp; <code>rbac-conditional-policies.yaml</code>)</strong></td>
      <td>2 global roles (<code>team-viewer</code>, <code>team-editor</code>) + <code>IS_ENTITY_OWNER ($ownerRefs)</code></td>
      <td>2 global roles (<code>team-viewer</code>, <code>team-editor</code>) + <code>IS_ENTITY_OWNER ($ownerRefs)</code></td>
      <td><strong>No change!</strong> (Just ensure no unconditional <code>p, role:default/team-viewer, catalog-entity, read, allow</code> line exists in <code>rbac-policies.csv</code>).</td>
    </tr>
    <tr>
      <td><strong>6. Microservice <code>catalog-info.yaml</code></strong></td>
      <td><code>spec.owner: group:default/rhdh-payments</code></td>
      <td><code>spec.owner: group:default/rhdh-payments</code></td>
      <td><strong>No change!</strong></td>
    </tr>
  </tbody>
</table>

### Exact Config Diff: The Only 2 Sections in `app-config.yaml` That Change From the Previous Cluster Setup

```yaml
catalog:
  # CHANGE 1: Set Git URL polling interval to 30 seconds (default is 100-150s)
  processingInterval: { seconds: 30 }

  providers:
    ldapOrg:
      default:
        groups:
          - dn: "OU=Groups,DC=corp,DC=example,DC=com"
            options:
              # CHANGE 2A: Sync ONLY RHDH-users + flat -ro and -rw AD groups (prevents loading all AD groups & avoids parent name collisions)
              filter: "(&(objectClass=group)(|(cn=RHDH-users)(cn=rhdh-*-ro)(cn=rhdh-*-rw)(cn=rhdh-platform-admins)))"
              paged: true
              # Drop `memberOf` on flat AD groups so RHDH never builds/walks nested AD group chains
              attributes: [distinguishedName, objectGUID, cn, description, member]
            map:
              rdn: cn
              name: cn
              displayName: cn
              description: description
              members: member

  locations:
    # CHANGE 2B: Add ONE Git URL pointing to umbrella-groups.yaml (which targets ./teams/*.yaml)
    - type: url
      target: https://github.com/rmallam-rhdh/rhdh-platform-gitops/blob/main/golden-path/catalog/umbrella-groups.yaml
      rules:
        - allow: [Location, Group]

permission:
  rbac:
    # Cap transitive group depth to prevent deep/cyclic /api/catalog/entities/by-refs storms
    maxDepth: 1
```

---

## 2. Architecture Overview: How 100% Flat AD Groups Stitch with Local RHDH Umbrella Groups

In RHDH 1.10 (`@backstage/plugin-catalog-backend`), `BuiltinKindsEntityProcessor.postProcessEntity()` processes every `kind: Group` entity in the catalog and emits **bidirectional** relationships (`parentOf` and `childOf`) into PostgreSQL's `relations` table — **even when the parent `Group` comes from a local YAML file and the child `Group` entities come from Active Directory (`ldapOrg`)!**

```text
A. Active Directory (100% FLAT — Zero Group Nesting!)
   ├── RHDH-users                     <── Flat Portal Login Group (Assigned ONCE on Entra ID Enterprise App)
   ├── rhdh-payments-rw               <── Flat AD Group (Direct user member: alice)
   ├── rhdh-payments-ro               <── Flat AD Group (Direct user member: bob)
   ├── rhdh-retail-rw                 <── Flat AD Group (Direct user member: carol)
   └── rhdh-retail-ro                 <── Flat AD Group (Direct user member: dave)

B. Local RHDH Catalog File (umbrella-groups.yaml — Links Flat AD Groups to a Team Owner)
   ├── kind: Group (name: rhdh-payments)   <── Used as spec.owner: group:default/rhdh-payments on Components
   │     spec.children:
   │       - group:default/rhdh-payments-rw
   │       - group:default/rhdh-payments-ro
   │
   └── kind: Group (name: rhdh-retail)     <── Used as spec.owner: group:default/rhdh-retail on Components
         spec.children:
           - group:default/rhdh-retail-rw
           - group:default/rhdh-retail-ro
```

```mermaid
flowchart TD
    subgraph AD["1. Active Directory (100% Flat Groups — Users Only)"]
        FLAT["CN=RHDH-users (Flat Portal Login Group)<br/>Direct members: alice, bob, carol"]
        RO["CN=rhdh-payments-ro (Flat AD Group)<br/>Direct member: bob"]
        RW["CN=rhdh-payments-rw (Flat AD Group)<br/>Direct member: alice"]
    end

    subgraph ENTRA["2. Microsoft Entra ID (Configured ONCE on Day 1)"]
        EAPP["RHDH Enterprise Application<br/>Properties: Assignment required = YES"]
        UAG["Users and groups:<br/>- RHDH-users"]
        EAPP --- UAG
    end

    subgraph GITOPS["3. Local RHDH Catalog YAML (umbrella-groups.yaml)"]
        UMB["kind: Group<br/>metadata.name: rhdh-payments<br/>spec.children:<br/>- group:default/rhdh-payments-ro<br/>- group:default/rhdh-payments-rw"]
    end

    subgraph RHDH["4. Red Hat Developer Hub 1.10 (Catalog Stitcher + RBAC)"]
        STITCH["Catalog Relation Stitcher<br/>Emits childOf / parentOf between<br/>flat AD groups & local Umbrella Group"]
        RESOLVER["Transitive Ownership Resolver<br/>includeTransitiveGroupOwnership: true"]
        RBAC["2 Global RBAC Roles (/opt/app-root/src/rbac)<br/>rhdh-payments-ro -> role:default/team-viewer<br/>rhdh-payments-rw -> role:default/team-editor"]
    end

    subgraph REPO["5. App Team Repo (catalog-info.yaml)"]
        COMP["Component: payments-checkout-service<br/>spec.owner: group:default/rhdh-payments"]
    end

    FLAT -->|"Entra Connect Sync"| ENTRA
    RO & RW -->|"LDAPS (ldapOrg)"| STITCH
    UMB -->|"Local File / GitOps URL"| STITCH
    ENTRA -->|"Verified email claim"| RESOLVER
    STITCH -->|"bob -> memberOf rhdh-payments-ro<br/>-> childOf rhdh-payments"| RESOLVER
    RESOLVER -->|"JWT $ownerRefs:<br/>user:default/bob,<br/>group:default/rhdh-payments-ro,<br/>group:default/rhdh-payments"| RBAC
    COMP -->|"IS_ENTITY_OWNER matches<br/>group:default/rhdh-payments"| RBAC
```

### What Happens When You Click the Parent Group or Log In:
1. **In the RHDH UI (Group Page):** When you click on the parent group `rhdh-payments`, **RHDH shows `rhdh-payments-ro` and `rhdh-payments-rw` as Child Groups in the tree diagram**, and clicking either child group shows the AD users synced from LDAP!
2. **At Login (`bob` in `rhdh-payments-ro`):**
   - `ldapOrg` synced `user:default/bob` with `memberOf: [group:default/rhdh-payments-ro]`.
   - `umbrella-groups.yaml` emitted `group:default/rhdh-payments-ro` → `childOf` → `group:default/rhdh-payments`.
   - Because `includeTransitiveGroupOwnership: true` is enabled, RHDH's `TransitiveGroupOwnershipResolver` walks 1 level up (`childOf`) and issues Bob a Backstage JWT containing:
     `$ownerRefs = ["user:default/bob", "group:default/rhdh-payments-ro", "group:default/rhdh-payments"]`.
3. **In the Catalog (`IS_ENTITY_OWNER`):**
   - `rbac-policies.csv` maps `group:default/rhdh-payments-ro` → `role:default/team-viewer`.
   - `rbac-conditional-policies.yaml` checks if the component's `spec.owner` (`group:default/rhdh-payments`) is in Bob's `$ownerRefs`. It matches! Bob sees **only** Payments components (read-only) and cannot see Retail components.

---

## 3. Complete Step-by-Step Configuration Guide

### Step 1: Configure Flat Groups in Active Directory & Fast LDAP Filters in `app-config.yaml`

In Active Directory, only flat user groups exist:
- `CN=RHDH-users` (flat portal login group)
- `CN=rhdh-payments-ro` and `CN=rhdh-payments-rw` (flat team groups)
- `CN=rhdh-retail-ro` and `CN=rhdh-retail-rw` (flat team groups)

In `app-config.yaml`, configure `ldapOrg` with **strict group filtering** and **attribute projection** so RHDH only loads your RHDH `-ro` and `-rw` groups (and never loads thousands of unrelated corporate AD groups or overwrites your local umbrella groups):

```yaml
# Top-level (root) of app-config.yaml — REQUIRED so flat AD child groups inherit local YAML parent groups!
includeTransitiveGroupOwnership: true

catalog:
  rules:
    - allow: [Component, System, API, Group, User, Resource, Location, Template, Domain]

  providers:
    ldapOrg:
      default:
        target: "ldaps://ad.corp.example.com:636"
        bind:
          dn: "${LDAP_BIND_DN}"
          secret: "${LDAP_BIND_PASSWORD}"
        # Explicitly set AD vendor attributes if RootDSE is restricted
        vendor:
          dnAttributeName: distinguishedName
          uuidAttributeName: objectGUID
        # Run every 30 minutes so background LDAP stitching doesn't thrash the DB
        schedule:
          frequency: { minutes: 30 }
          timeout: { minutes: 10 }
          initialDelay: { seconds: 15 }

        users:
          - dn: "OU=Users,DC=corp,DC=example,DC=com"
            options:
              scope: sub
              # Sync ONLY active users who are direct members of the flat RHDH-users login group:
              filter: "(&(objectClass=user)(objectCategory=person)(!(userAccountControl:1.2.840.113556.1.4.803:=2))(memberOf=CN=RHDH-users,OU=Groups,DC=corp,DC=example,DC=com))"
              paged: true
              # Fetch ONLY the 6 attributes RHDH needs (avoids default ["*", "+"] AD payload bloat):
              attributes:
                - distinguishedName
                - objectGUID
                - sAMAccountName
                - cn
                - mail
                - memberOf
            map:
              rdn: cn
              name: sAMAccountName
              displayName: cn
              email: mail
              memberOf: memberOf
            set:
              metadata.namespace: default

        groups:
          - dn: "OU=Groups,DC=corp,DC=example,DC=com"
            options:
              scope: sub
              # CRITICAL: Sync ONLY RHDH-users + the flat -ro, -rw, and platform-admin AD groups!
              # 1. Prevents loading thousands of unrelated corporate AD groups (fixes slow Catalog page loads).
              # 2. Excludes parent umbrella group names so AD never overwrites local umbrella-groups.yaml.
              filter: "(&(objectClass=group)(|(cn=RHDH-users)(cn=rhdh-*-ro)(cn=rhdh-*-rw)(cn=rhdh-platform-admins)))"
              paged: true
              attributes:
                - distinguishedName
                - objectGUID
                - cn
                - description
                - member
                - memberOf
            map:
              rdn: cn
              name: cn
              description: description
              displayName: cn
              members: member
              memberOf: memberOf
            set:
              metadata.namespace: default
```

---

### Step 2: Create the Git-Defined Umbrella Groups Index (`umbrella-groups.yaml`) and `./teams/` Folder

Instead of cramming 50 teams into one giant file or editing `app-config.yaml` every time a team onboards, use a **single `kind: Location` index file** (`golden-path/catalog/umbrella-groups.yaml`) that points to modular per-team files inside `golden-path/catalog/teams/<team>.yaml`:

```text
golden-path/catalog/
├── umbrella-groups.yaml          <── Registered ONCE in app-config.yaml (kind: Location index)
└── teams/
    ├── payments.yaml             <── Payments team umbrella Group (spec.children: [-ro, -rw])
    └── retail.yaml               <── Retail team umbrella Group (spec.children: [-ro, -rw])
```

#### 1. Master Index File (`golden-path/catalog/umbrella-groups.yaml`)
```yaml
apiVersion: backstage.io/v1alpha1
kind: Location
metadata:
  name: rhdh-umbrella-groups-index
  namespace: default
  description: Master index of Git-defined Umbrella Team Groups (100% Flat AD/LDAP Architecture)
spec:
  targets:
    - ./teams/payments.yaml
    - ./teams/retail.yaml
```

#### 2. Per-Team Umbrella Group Files (`golden-path/catalog/teams/payments.yaml` & `retail.yaml`)
`golden-path/catalog/teams/payments.yaml`:
```yaml
apiVersion: backstage.io/v1alpha1
kind: Group
metadata:
  name: rhdh-payments
  namespace: default
  title: Payments Team
  description: Payments Umbrella Ownership Group (links flat AD rhdh-payments-ro and rhdh-payments-rw)
spec:
  type: team
  profile:
    displayName: Payments Team
  # Links the 2 flat Active Directory groups synced by ldapOrg:
  children:
    - group:default/rhdh-payments-ro
    - group:default/rhdh-payments-rw
```

`golden-path/catalog/teams/retail.yaml`:
```yaml
apiVersion: backstage.io/v1alpha1
kind: Group
metadata:
  name: rhdh-retail
  namespace: default
  title: Retail Team
  description: Retail Umbrella Ownership Group (links flat AD rhdh-retail-ro and rhdh-retail-rw)
spec:
  type: team
  profile:
    displayName: Retail Team
  children:
    - group:default/rhdh-retail-ro
    - group:default/rhdh-retail-rw
```

#### 3. Register `umbrella-groups.yaml` in `app-config.yaml` with a 30-Second Refresh Interval
In `app-config.yaml`, set `catalog.processingInterval: { seconds: 30 }` and register `umbrella-groups.yaml` with `allow: [Location, Group]`:

```yaml
catalog:
  # Polls Git URL locations every 30 seconds (overrides the 100–150s default)
  processingInterval: { seconds: 30 }
  locations:
    # Master Umbrella Team Groups Index (resolves ./teams/*.yaml relative to this Git URL)
    - type: url
      target: https://github.com/rmallam-rhdh/rhdh-platform-gitops/blob/main/golden-path/catalog/umbrella-groups.yaml
      rules:
        - allow: [Location, Group]
```
*(In a Bitbucket Data Center environment, point `target:` to `https://bitbucket.example.com/projects/PLAT/repos/rhdh-gitops/raw/golden-path/catalog/umbrella-groups.yaml?at=refs%2Fheads%2Fmain`).*

> **How Fast Does a New Team File under `./teams/` Load into RHDH?**
> - **Automatic 30-Second Git Refresh (`processingInterval: { seconds: 30 }`):** With `processingInterval: { seconds: 30 }`, RHDH re-reads `umbrella-groups.yaml` from Git every **~30 seconds**, discovers any new `./teams/<team>.yaml` file added to `spec.targets`, and ingests the new `Group` entity automatically with **zero `app-config.yaml` changes and zero pod restarts**.
> - **Instant Refresh (0 seconds):** Clicking the **Refresh** icon on `rhdh-umbrella-groups-index` in the RHDH UI (or calling `POST /api/catalog/refresh`) pulls the new team from Git immediately.

---

### Step 3: Configure `rbac-policies.csv` (2 Global Roles + Flat AD Group Bindings)

In `app-config.yaml`:
```yaml
permission:
  enabled: true
  rbac:
    admin:
      users:
        - name: user:default/platform-admin
      superUsers:
        - name: user:default/platform-admin
    pluginsWithPermission:
      - catalog
      - scaffolder
      - permission
      - kubernetes
      - argocd
      - jenkins
      - sonarqube
      - techdocs
    policies-csv-file: /opt/app-root/src/rbac/rbac-policies.csv
    conditionalPoliciesFile: /opt/app-root/src/rbac/rbac-conditional-policies.yaml
    policyFileReload: true
```

In `rbac-policies.csv` (rendered automatically from `permission.teamGroups.readOnly` and `permission.teamGroups.readWrite` in `values.yaml`):

> **CRITICAL RULE:** Never put `p, role:default/team-viewer, catalog-entity, read, allow` or `p, role:default/team-editor, catalog-entity, read, allow` in `rbac-policies.csv`! If an unconditional `catalog-entity` `read` rule exists in `rbac-policies.csv`, RHDH grants read access to **all** catalog items and ignores `rbac-conditional-policies.yaml`. All `catalog-entity` (`read`, `update`, `delete`) permissions must come **exclusively** from `rbac-conditional-policies.yaml`.

```csv
# Role 1: Team Viewer (Read-Only) — catalog-entity read comes ONLY from rbac-conditional-policies.yaml!
p, role:default/team-viewer, catalog.location.read, read, allow
p, role:default/team-viewer, scaffolder.template.parameter.read, read, allow
p, role:default/team-viewer, scaffolder.template.step.read, read, allow
p, role:default/team-viewer, kubernetes.clusters.read, read, allow
p, role:default/team-viewer, kubernetes.resources.read, read, allow
p, role:default/team-viewer, argocd.view.read, read, allow

# Role 2: Team Editor (Read-Write) — catalog-entity read/update/delete comes ONLY from rbac-conditional-policies.yaml!
p, role:default/team-editor, catalog.entity.create, create, allow
p, role:default/team-editor, catalog.location.create, create, allow
p, role:default/team-editor, catalog.location.read, read, allow
p, role:default/team-editor, catalog.location.delete, delete, allow
p, role:default/team-editor, scaffolder.template.use, use, allow
p, role:default/team-editor, scaffolder.template.parameter.read, read, allow
p, role:default/team-editor, scaffolder.template.step.read, read, allow
p, role:default/team-editor, scaffolder.action.execute, use, allow
p, role:default/team-editor, scaffolder.task.create, create, allow
p, role:default/team-editor, scaffolder.task.read, read, allow
p, role:default/team-editor, scaffolder.task.cancel, update, allow
p, role:default/team-editor, kubernetes.clusters.read, read, allow
p, role:default/team-editor, kubernetes.resources.read, read, allow
p, role:default/team-editor, argocd.view.read, read, allow

# Portal-wide login group (gives every logged-in user baseline read discovery in Option 4A;
# omit this single line if using Strict Team-Only Isolation Option 4B!)
g, group:default/RHDH-users, role:default/team-viewer

# Flat AD Read-Only team groups (auto-rendered from permission.teamGroups.readOnly)
g, group:default/rhdh-payments-ro, role:default/team-viewer
g, group:default/rhdh-retail-ro, role:default/team-viewer

# Flat AD Read-Write team groups (auto-rendered from permission.teamGroups.readWrite)
g, group:default/rhdh-payments-rw, role:default/team-editor
g, group:default/rhdh-retail-rw, role:default/team-editor
```

> **Note on Case Sensitivity in `rbac-policies.csv`:** Casbin matches group entity refs **case-sensitively**. Match the exact capitalization of your AD group's `cn` (`group:default/RHDH-users` if `CN=RHDH-users` in AD, or `group:default/rhdh-users` if lowercase).

---

### Step 4: Configure `rbac-conditional-policies.yaml` (Set Once — Never Edited When New Teams Onboard)

Choose between **InnerSource Discovery Mode** (everyone logging in discovers non-restricted APIs/Components; only owning team writes; teams can mark confidential items `platform.idp/visibility: restricted` — full details in **[Section 6](#6-innersource-discovery-mode-read-all-by-default-team-only-write--opt-in-team-restricted-visibility)**) or **Strict Team Isolation Mode** (teams only see their own items):

#### Option 4A — InnerSource Discovery + Team-Only Write + Per-Item `restricted` Opt-In *(Recommended)*
*(Include `(cn=RHDH-users)` in `ldapOrg`'s group filter and `g, group:default/RHDH-users, role:default/team-viewer` in `rbac-policies.csv` so all logged-in users inherit baseline read discovery.)*

```yaml
---
# 1. Team Viewer (and RHDH-users): Read ALL items UNLESS marked `platform.idp/visibility: restricted`
#    (Restricted items remain readable ONLY by their owning team's -ro & -rw groups via IS_ENTITY_OWNER)
result: CONDITIONAL
roleEntityRef: role:default/team-viewer
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - read
conditions:
  anyOf:
    - resourceType: catalog-entity
      rule: IS_ENTITY_OWNER
      params:
        claims:
          - $ownerRefs
    - not:
        resourceType: catalog-entity
        rule: HAS_ANNOTATION
        params:
          annotation: platform.idp/visibility
          value: restricted
---
# 2. Team Editor (Read): Same read visibility as Team Viewer
result: CONDITIONAL
roleEntityRef: role:default/team-editor
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - read
conditions:
  anyOf:
    - resourceType: catalog-entity
      rule: IS_ENTITY_OWNER
      params:
        claims:
          - $ownerRefs
    - not:
        resourceType: catalog-entity
        rule: HAS_ANNOTATION
        params:
          annotation: platform.idp/visibility
          value: restricted
---
# 3. Team Editor (Write): Update/Refresh & Delete/Unregister ONLY on own team's entities
result: CONDITIONAL
roleEntityRef: role:default/team-editor
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - update
  - delete
conditions:
  resourceType: catalog-entity
  rule: IS_ENTITY_OWNER
  params:
    claims:
      - $ownerRefs
```

#### Option 4B — Strict Team-Only Read Isolation Mode *(Every Component & API Hidden From Other Teams)*

```yaml
---
# 1. Team Viewer: Read own team's entities (via transitive parent group in $ownerRefs) + shared Templates/Users/Groups
result: CONDITIONAL
roleEntityRef: role:default/team-viewer
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - read
conditions:
  anyOf:
    - resourceType: catalog-entity
      rule: IS_ENTITY_OWNER
      params:
        claims:
          - $ownerRefs
    - resourceType: catalog-entity
      rule: IS_ENTITY_KIND
      params:
        kinds:
          - Template
          - User
          - Group
---
# 2. Team Editor (Read): Same read visibility as Team Viewer
result: CONDITIONAL
roleEntityRef: role:default/team-editor
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - read
conditions:
  anyOf:
    - resourceType: catalog-entity
      rule: IS_ENTITY_OWNER
      params:
        claims:
          - $ownerRefs
    - resourceType: catalog-entity
      rule: IS_ENTITY_KIND
      params:
        kinds:
          - Template
          - User
          - Group
---
# 3. Team Editor (Write): Update/Refresh & Delete/Unregister ONLY on own team's entities
#    (Excludes IS_ENTITY_KIND so editors cannot delete shared Golden Path Templates!)
result: CONDITIONAL
roleEntityRef: role:default/team-editor
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - update
  - delete
conditions:
  resourceType: catalog-entity
  rule: IS_ENTITY_OWNER
  params:
    claims:
      - $ownerRefs
```

---

### Step 5: Set `spec.owner` on Team Catalog Entities (`catalog-info.yaml`)

Every microservice, API, or System owned by a team sets `spec.owner` to the **local Umbrella Group name** (`group:default/rhdh-payments`):

```yaml
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: payments-checkout-service
  annotations:
    backstage.io/kubernetes-id: payments-checkout-service
    backstage.io/kubernetes-namespace: team-payments-nonprod
spec:
  type: service
  lifecycle: production
  owner: group:default/rhdh-payments
  system: payments-platform
```

---

## 4. Day-2 Runbook: How to Onboard a Brand-New Application Team (e.g. `lending`)

When a new application team (for example, **Lending**) comes in, **zero Entra ID changes**, **zero nested AD groups**, and **zero conditional policy edits** are needed. Follow these exact 3 steps:

### Step 1: Active Directory Team Creates 2 Flat AD Groups
1. Create two flat AD groups:
   - `CN=rhdh-lending-ro,OU=Groups,...` (Read-Only members)
   - `CN=rhdh-lending-rw,OU=Groups,...` (Read-Write members)
2. Add the Lending developers directly to **`RHDH-users`** (so Entra ID lets them log in) and directly to either **`rhdh-lending-ro`** or **`rhdh-lending-rw`**.
   *(Because both group names match `(|(cn=rhdh-*-ro)(cn=rhdh-*-rw))` in `ldapOrg`, RHDH automatically syncs them on the next LDAP cycle).*

### Step 2: Platform Team Adds the Team to GitOps (`teams/lending.yaml` + `umbrella-groups.yaml` + `values.yaml`)
In a single GitOps Pull Request:

1. **Create `golden-path/catalog/teams/lending.yaml`**:
   ```yaml
   apiVersion: backstage.io/v1alpha1
   kind: Group
   metadata:
     name: rhdh-lending
     namespace: default
     title: Lending Team
     description: Lending Umbrella Ownership Group
   spec:
     type: team
     profile:
       displayName: Lending Team
     children:
       - group:default/rhdh-lending-ro
       - group:default/rhdh-lending-rw
   ```
2. **Add `./teams/lending.yaml` to `spec.targets` in `golden-path/catalog/umbrella-groups.yaml`**:
   ```yaml
   spec:
     targets:
       - ./teams/payments.yaml
       - ./teams/retail.yaml
       - ./teams/lending.yaml   # <-- Added for Lending Team (picked up from Git in ~30 seconds!)
   ```
3. **Add the two flat AD group names under `permission.teamGroups` in `charts/developer-hub/values.yaml`**:
   ```yaml
   permission:
     teamGroups:
       readOnly:
         - RHDH-users         # <-- Portal-wide baseline read discovery (Option 4A)
         - rhdh-payments-ro
         - rhdh-retail-ro
         - rhdh-lending-ro   # <-- Added for Lending Read-Only
       readWrite:
         - rhdh-payments-rw
         - rhdh-retail-rw
         - rhdh-lending-rw   # <-- Added for Lending Read-Write
   ```
   *(Once merged, RHDH pulls `umbrella-groups.yaml` → `./teams/lending.yaml` from Git within **30 seconds**, and Argo CD updates `ConfigMap/rbac-policies` which hot-reloads the new `g, group:default/rhdh-lending-*, ...` bindings with **zero pod restarts**).*

### Step 3: Lending Team Sets `spec.owner` on Their Services
When Lending scaffolds or registers components in RHDH, they select or set:
```yaml
spec:
  owner: group:default/rhdh-lending
```
Done! Lending `-ro` users can immediately view only Lending services, Lending `-rw` users can edit/scaffold Lending services, and neither can see Payments or Retail services.

---

## 5. Performance Tuning & Troubleshooting Checklist (Customer Environment)

### 5.1 Fixing Slow Catalog Page Loads (When Only ~10 Components Exist)
If the Catalog page takes several seconds to load only ~10 components, `ldapOrg` is syncing thousands of unrelated corporate AD groups because `groups.options.filter` is too broad (e.g. `(objectClass=group)`) and `options.attributes` was omitted (defaulting to `["*", "+"]`).
- **Fix**: Apply the exact `groups.options.filter` (`(&(objectClass=group)(|(cn=rhdh-*-ro)(cn=rhdh-*-rw)(cn=rhdh-platform-admins)))`), `options.attributes` list, and `schedule.frequency: { minutes: 30 }` shown in **Section 3, Step 1**.
- **Result**: On the first sync after restart (`initialDelay: 15s`), RHDH automatically prunes all non-matching `Group` entities and relations from PostgreSQL, dropping Catalog query times to **<150ms**.

### 5.2 Verifying the Parent → Child Group Link in the RHDH UI
After registering `umbrella-groups.yaml`:
1. In RHDH, navigate to the parent group `rhdh-payments` (`/catalog/default/group/rhdh-payments`).
2. Verify that the **Child Groups** card shows `rhdh-payments-ro` and `rhdh-payments-rw`.
3. Click **⋮ → Inspect entity → Raw YAML** on `rhdh-payments` and confirm:
   ```yaml
   relations:
     - type: parentOf
       targetRef: group:default/rhdh-payments-ro
     - type: parentOf
       targetRef: group:default/rhdh-payments-rw
   ```
4. If `rhdh-payments` still shows `children: []`, check if a group with the exact same name (`rhdh-payments`) also exists in Active Directory and is being synced by `ldapOrg`. Making `ldapOrg` filter strictly for `(|(cn=rhdh-*-ro)(cn=rhdh-*-rw))` ensures Active Directory never collides with the local `rhdh-payments` umbrella group.

### 5.3 Why a User in a Read-Only (`-ro`) Group Can Still See ALL Catalog Items
In RHDH 1.10 (`@backstage-community/plugin-rbac`), **an unconditional `ALLOW` rule always wins over a `CONDITIONAL` rule**. If a user in `rhdh-payments-ro` can see all 10 catalog items across other teams, check these 4 items:
1. **Test User Listed in `permission.rbac.admin.users` or `superUsers`:** Remove your test user/group from `admin.users` and `superUsers` when testing `team-viewer`.
2. **Unconditional `catalog-entity` Line in `rbac-policies.csv`:** Confirm `rbac-policies.csv` does **NOT** contain `p, role:default/team-viewer, catalog-entity, read, allow` (or `team-editor`). Static CSV `allow` rules bypass `rbac-conditional-policies.yaml`.
3. **User Not Logged Out / Re-Logged In After Group Sync:** Because `$ownerRefs` (`ent` array) is minted inside the user's Backstage JWT **at sign-in time**, click **Settings → Sign Out** and sign back in after `umbrella-groups.yaml` is ingested so your JWT includes `group:default/rhdh-payments`.
4. **Stale Policy in PostgreSQL (`casbin_rule` table):** Check **Administration → RBAC → `team-viewer`** in the RHDH UI to confirm `catalog-entity` is marked as **Conditional** (not a static rule from an older CSV load).

---

## 6. InnerSource Discovery Mode: Read-All by Default, Team-Only Write & Opt-In Team-Restricted Visibility

By default, Section 3 isolates **all** `Component` and `API` entities strictly to their owning team. In many enterprises, you want **everyone logging in to RHDH** to discover shared catalog items (such as `API`s, `System`s, and `Component`s) while still enforcing:
1. **Write (`update` / `delete`) restricted strictly to the owning team's `-rw` group**, AND
2. **Team-only `read` isolation whenever required** (either per-entity via an annotation or globally by entity `kind`).

> **CRITICAL RULE STILL APPLIES:** Even in Read-All discovery mode, **never** add static `p, role:default/team-viewer, catalog-entity, read, allow` to `rbac-policies.csv` — static CSV `allow` rules cannot be overridden for restricted/private team items! Keep all `catalog-entity` rules inside `rbac-conditional-policies.yaml`.

### 6.1 Step 1 — Allow All Logged-In Portal Users (`RHDH-users`) to Inherit `team-viewer`
So that **every** authenticated user (including architects, product managers, or new joiners in `CN=RHDH-users` who are not yet in a team `-ro`/`-rw` group) can browse public catalog items:
1. Include `(cn=RHDH-users)` in `ldapOrg`'s group filter in `app-config.yaml`:
   ```yaml
   filter: "(&(objectClass=group)(|(cn=RHDH-users)(cn=rhdh-*-ro)(cn=rhdh-*-rw)(cn=rhdh-platform-admins)))"
   ```
2. Add one role binding to `rbac-policies.csv` (or `permission.teamGroups.readOnly` in `values.yaml`):
   ```csv
   g, group:default/RHDH-users, role:default/team-viewer
   ```

### 6.2 Step 2 — Choose Your Visibility Mode in `rbac-conditional-policies.yaml`

Because `policyFileReload: true` is enabled, swapping between Mode A, Mode B, and strict team isolation hot-reloads in place with **zero pod restarts**.

#### Mode A (Recommended): Open Catalog Discovery + Team-Only Write + Per-Item `restricted` Opt-In
Every logged-in user can read all `API`, `Component`, `System`, `Domain`, `Resource`, `Template`, `User`, and `Group` entities **unless** the owning team marks an entity `platform.idp/visibility: restricted` in `catalog-info.yaml` (which immediately makes that item **readable only by its owning team's `-ro` and `-rw` groups**):

```yaml
---
# 1. Team Viewer (and all RHDH-users):
#    - Reads ALL non-restricted catalog items across the org (APIs, Components, Systems, Templates)
#    - Reads `restricted` items ONLY if the user belongs to the owning team ($ownerRefs)
result: CONDITIONAL
roleEntityRef: role:default/team-viewer
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - read
conditions:
  anyOf:
    - resourceType: catalog-entity
      rule: IS_ENTITY_OWNER
      params:
        claims:
          - $ownerRefs
    - not:
        resourceType: catalog-entity
        rule: HAS_ANNOTATION
        params:
          annotation: platform.idp/visibility
          value: restricted
---
# 2. Team Editor (Read): Same read visibility as Team Viewer
result: CONDITIONAL
roleEntityRef: role:default/team-editor
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - read
conditions:
  anyOf:
    - resourceType: catalog-entity
      rule: IS_ENTITY_OWNER
      params:
        claims:
          - $ownerRefs
    - not:
        resourceType: catalog-entity
        rule: HAS_ANNOTATION
        params:
          annotation: platform.idp/visibility
          value: restricted
---
# 3. Team Editor (Write): Update/Refresh & Delete/Unregister ONLY on own team's entities!
result: CONDITIONAL
roleEntityRef: role:default/team-editor
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - update
  - delete
conditions:
  resourceType: catalog-entity
  rule: IS_ENTITY_OWNER
  params:
    claims:
      - $ownerRefs
```

**How a team locks any specific `Component` or `API` to team-only read under Mode A:**
Add one annotation in that repo's `catalog-info.yaml`:
```yaml
apiVersion: backstage.io/v1alpha1
kind: Component # (or kind: API)
metadata:
  name: payments-fraud-engine
  annotations:
    # Hides this entity from everyone outside `group:default/rhdh-payments` (-ro & -rw)
    platform.idp/visibility: restricted
spec:
  type: service
  lifecycle: production
  owner: group:default/rhdh-payments
```

#### Mode B (Alternative): Team-Private `Component`s by Default + Org-Wide `API` Discovery (`public` Opt-In)
If you want **`Component`s to remain read-only to their owning team by default**, while **all `API`s, `System`s, and `Domain`s are discoverable by everyone** (and teams can opt individual Components into org-wide visibility with `platform.idp/visibility: public`):

```yaml
---
result: CONDITIONAL
roleEntityRef: role:default/team-viewer # (apply the exact same block to role:default/team-editor `read`)
pluginId: catalog
resourceType: catalog-entity
permissionMapping:
  - read
conditions:
  anyOf:
    # 1. Own team always sees all of its own Components, APIs, and Resources
    - resourceType: catalog-entity
      rule: IS_ENTITY_OWNER
      params:
        claims:
          - $ownerRefs
    # 2. Everyone logging in can discover APIs, Systems, Domains, Templates, Users, and Groups
    - resourceType: catalog-entity
      rule: IS_ENTITY_KIND
      params:
        kinds:
          - API
          - System
          - Domain
          - Template
          - User
          - Group
    # 3. Teams can opt any Component into org-wide read by adding `platform.idp/visibility: public`
    - resourceType: catalog-entity
      rule: HAS_ANNOTATION
      params:
        annotation: platform.idp/visibility
        value: public
```

### 6.3 Effective Access Matrix (Mode A)

| User Persona | Normal `API` / `Component` *(no annotation)* | Restricted `API` / `Component` *(`platform.idp/visibility: restricted`, `owner: rhdh-payments`)* | Golden Path `Template`s |
| :--- | :--- | :--- | :--- |
| **General User** (`RHDH-users` only) | **Read** | Hidden | View only |
| **Other Team (`rhdh-retail-ro` / `-rw`)** | **Read** *(cannot edit/delete)* | Hidden | View (`-ro`) / Execute (`-rw`) |
| **Owning Team Viewer (`rhdh-payments-ro`)** | **Read** *(cannot edit/delete)* | **Read** *(cannot edit/delete)* | View only |
| **Owning Team Editor (`rhdh-payments-rw`)** | **Read + Write (`update`/`delete`)** | **Read + Write (`update`/`delete`)** | Execute / Scaffold |

---

## 7. Flat Active Directory Pitfalls & Troubleshooting

### 7.1 `Login failed: unable to resolve user identity` (Flat AD Sibling Groups)
When all AD groups (`RHDH-users`, `rhdh-platform-admins`, `rhdh-*-ro`, `rhdh-*-rw`) are **flat siblings** (not nested):
- A user who is **only** a member of `rhdh-platform-admins` (and **not** in `RHDH-users`) will **NOT** be synced if `users.options.filter` only checks `(memberOf=CN=RHDH-users,...)`. Without a Catalog `User` entity, Microsoft Entra ID login fails with `unable to resolve user identity`.
- **Active Directory caveat:** AD LDAP does **not** support wildcards inside `memberOf=` (e.g. `memberOf=CN=rhdh-*` is invalid in AD) — only exact group DNs work.
- **Two clean fixes:**
  1. **Option A (Recommended at scale):** Ensure every RHDH user and platform admin is added to the single flat portal-access group (`RHDH-users`) **in addition** to their flat team/admin group.
  2. **Option B (Explicit OR in `users.options.filter`):** OR the exact DNs of any flat groups whose members are not in `RHDH-users`:
     ```ldap
     (&(objectCategory=person)(objectClass=user)(mail=*)(!(userAccountControl:1.2.840.113556.1.4.803:=2))(|(memberOf=CN=RHDH-users,OU=Groups,DC=corp,DC=example,DC=com)(memberOf=CN=rhdh-platform-admins,OU=Groups,DC=corp,DC=example,DC=com)))
     ```
- **Why the `users:` section is mandatory:** Never remove `users:` from `ldapOrg` (unless another provider like `microsoftGraphOrg` syncs `User` entities). Both Microsoft sign-in resolution and User ↔ Group RBAC mapping depend on synced `kind: User` entities.
- **Sign-in resolver alignment:** When `users.map` uses `name: sAMAccountName` and `email: mail`, configure `auth.providers.microsoft.<env>.signIn.resolvers` with **`emailMatchingUserEntityProfileEmail`** (not `emailLocalPartMatchingUserEntityName`).

### 7.2 Stopping `POST /api/catalog/entities/by-refs` Storms & Pod Freezes
If RHDH logs show hundreds of `POST /api/catalog/entities/by-refs` (`node-fetch/1.0`) calls per second under one `trace_id` and the pod becomes unresponsive:
1. **Drop `memberOf` from `groups:`** (both `groups.options.attributes` and `groups.map`) so flat AD groups never create or traverse nested/cyclic AD group chains. Keep `members: member` on `groups:` and `memberOf: memberOf` on `users:`.
2. **Cap RBAC traversal depth** in `app-config.yaml`:
   ```yaml
   permission:
     rbac:
       maxDepth: 1
   ```
3. **Scope `groups.dn`** directly to the OU holding your RHDH groups (`OU=Groups,DC=corp,DC=example,DC=com`) instead of the forest root.

### 7.3 Stopping `metadata check failed` Warnings on AD Groups
Backstage enforces strict `metadata.name` validation (`<= 63` characters, `[a-zA-Z0-9-_.]` only — **no spaces** or special characters). If a wildcard group filter (`cn=rhdh-*-ro`) matches AD groups with spaces in their `cn` or names longer than 63 characters, RHDH logs `metadata check failed` on every sync. Keep all matched RHDH AD group `cn` values DNS-safe (`<= 63` chars, no spaces) or narrow the filter.
