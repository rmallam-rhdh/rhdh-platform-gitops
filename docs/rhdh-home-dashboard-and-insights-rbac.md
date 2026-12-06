# RHDH 1.10 Home Dashboard Bento Layout, Quick Links, Per-User Customization & Adoption Insights RBAC

This guide explains how to configure a **role-separated RHDH 1.10 experience**:
- **App Teams / Developers (`/` Home Dashboard):** A responsive **Bento Dashboard** featuring instant Search, **Major Golden Path Templates**, categorized **Quick Access Links**, **My Starred Favorites**, **Top Visited / Recently Visited** insights, Software Catalog explorer, and Featured TechDocs — plus **per-user drag/drop/add/remove customization** via the built-in **Customize** button.
- **Platform Team (`/adoption-insights`):** Full access to **Administration → Adoption Insights** (including Active/Licensed Users, Top Templates, Top Catalog Entities, and Search analytics), while **hiding Licensed Users and Adoption Insights completely from App Users** via RBAC.

---

## 1. What Is Already Available Out of the Box in RHDH 1.10

| Capability | Built-in RHDH 1.10 Plugin | How It Works |
| :--- | :--- | :--- |
| **Catalog Entity Bento View** | `app-config.command-centre.yaml` | Bento grid on every Component's **Overview** tab (About, Argo CD, Jenkins, SonarQube, Vault, PagerDuty, Links). |
| **Home Page Bento Dashboard (`/`)** | `red-hat-developer-hub.backstage-plugin-dynamic-home-page` | 12-column responsive grid (`mountPoint: home.page/cards`) configured declaratively in `app-config.yaml`. |
| **Major Golden Path Templates on `/`** | `TemplateSection` (`home.page/cards`) | Surfaces Golden Path Software Templates directly on the Home screen with 1-click **Choose** and **View all templates**. |
| **App Team Quick Links** | `QuickAccessCard` (`home.page/cards`) | Renders categorized, collapsible quick-link groups (Dev Spaces, Bitbucket, Jenkins, Argo CD, TechDocs) from a Git-hosted JSON file via `/api/proxy/developer-hub`. |
| **Per-User Personalization** | `DynamicHomePage` **Customize** button + `CatalogStarredEntitiesCard` | Every user can click **Customize** on `/` to **add, remove, drag, resize, and reset** cards (persisted per user), plus star their own favorite services/templates/docs. |
| **Platform-Only Adoption Insights** | `red-hat-developer-hub.backstage-plugin-adoption-insights` + RBAC | Gated by `adoption-insights.events.read` — grant **only** to Platform Team so App Users never see Licensed Users or platform-wide telemetry. |

---

## 2. Step 1 — Configure the Bento Home Dashboard (`app-config.yaml`)

Add the following under `dynamicPlugins.frontend` in your `app-config.yaml` (or `app-config.command-centre.yaml`):

```yaml
dynamicPlugins:
  frontend:
    red-hat-developer-hub.backstage-plugin-dynamic-home-page:
      mountPoints:
        # Row 1: Full-width instant search
        - mountPoint: home.page/cards
          importName: SearchBar
          config:
            id: searchbar
            title: Search
            layouts:
              xl: { w: 12, h: 2, x: 0, y: 0 }
              lg: { w: 12, h: 2, x: 0, y: 0 }
              md: { w: 12, h: 2, x: 0, y: 0 }
              sm: { w: 12, h: 2, x: 0, y: 0 }
              xs: { w: 12, h: 2, x: 0, y: 0 }
              xxs: { w: 12, h: 2, x: 0, y: 0 }

        # Row 2: Major Golden Path Templates right at the top
        - mountPoint: home.page/cards
          importName: TemplateSection
          config:
            id: rhdh-template-section
            title: Major Golden Path Templates
            layouts:
              xl: { w: 12, h: 5, x: 0, y: 2 }
              lg: { w: 12, h: 5, x: 0, y: 2 }
              md: { w: 12, h: 5, x: 0, y: 2 }
              sm: { w: 12, h: 5, x: 0, y: 2 }
              xs: { w: 12, h: 7, x: 0, y: 2 }
              xxs: { w: 12, h: 12, x: 0, y: 2 }

        # Row 3: Quick Links (6 cols) + Per-User Starred Favorites (6 cols)
        - mountPoint: home.page/cards
          importName: QuickAccessCard
          config:
            id: quickaccess-card
            title: Quick Access
            layouts:
              xl: { w: 6, h: 6, x: 0, y: 7 }
              lg: { w: 6, h: 6, x: 0, y: 7 }
              md: { w: 6, h: 6, x: 0, y: 7 }
              sm: { w: 12, h: 6, x: 0, y: 7 }
              xs: { w: 12, h: 6, x: 0, y: 9 }
              xxs: { w: 12, h: 6, x: 0, y: 14 }
        - mountPoint: home.page/cards
          importName: CatalogStarredEntitiesCard
          config:
            id: catalog-starred-entities-card
            title: My Starred Favorites
            layouts:
              xl: { w: 6, h: 6, x: 6, y: 7 }
              lg: { w: 6, h: 6, x: 6, y: 7 }
              md: { w: 6, h: 6, x: 6, y: 7 }
              sm: { w: 12, h: 6, x: 0, y: 13 }
              xs: { w: 12, h: 6, x: 0, y: 15 }
              xxs: { w: 12, h: 6, x: 0, y: 20 }

        # Row 4: Insights-style Top Visited (6 cols) + Recently Visited (6 cols)
        - mountPoint: home.page/cards
          importName: TopVisitedCard
          config:
            id: top-visited-card
            title: Top Visited
            layouts:
              xl: { w: 6, h: 5, x: 0, y: 13 }
              lg: { w: 6, h: 5, x: 0, y: 13 }
              md: { w: 6, h: 5, x: 0, y: 13 }
              sm: { w: 12, h: 5, x: 0, y: 19 }
              xs: { w: 12, h: 5, x: 0, y: 21 }
              xxs: { w: 12, h: 5, x: 0, y: 26 }
        - mountPoint: home.page/cards
          importName: RecentlyVisitedCard
          config:
            id: recently-visited-card
            title: Recently Visited
            layouts:
              xl: { w: 6, h: 5, x: 6, y: 13 }
              lg: { w: 6, h: 5, x: 6, y: 13 }
              md: { w: 6, h: 5, x: 6, y: 13 }
              sm: { w: 12, h: 5, x: 0, y: 24 }
              xs: { w: 12, h: 5, x: 0, y: 26 }
              xxs: { w: 12, h: 5, x: 0, y: 31 }

        # Row 5: Software Catalog Explorer (8 cols) + Featured TechDocs (4 cols)
        - mountPoint: home.page/cards
          importName: EntitySection
          config:
            id: rhdh-entity-section
            title: Software Catalog
            layouts:
              xl: { w: 8, h: 6, x: 0, y: 18 }
              lg: { w: 8, h: 6, x: 0, y: 18 }
              md: { w: 8, h: 6, x: 0, y: 18 }
              sm: { w: 12, h: 6, x: 0, y: 29 }
              xs: { w: 12, h: 7, x: 0, y: 31 }
              xxs: { w: 12, h: 8, x: 0, y: 36 }
        - mountPoint: home.page/cards
          importName: FeaturedDocsCard
          config:
            id: featured-docs-card
            title: Featured TechDocs
            layouts:
              xl: { w: 4, h: 6, x: 8, y: 18 }
              lg: { w: 4, h: 6, x: 8, y: 18 }
              md: { w: 4, h: 6, x: 8, y: 18 }
              sm: { w: 12, h: 5, x: 0, y: 35 }
              xs: { w: 12, h: 5, x: 0, y: 38 }
              xxs: { w: 12, h: 5, x: 0, y: 44 }
```

> **How Per-User Customization Works Automatically:**
> Any card registered under `home.page/cards` with a `layouts:` block appears in the default Home Dashboard. Any user can click **Customize** on the Home page to add/remove cards (such as `OnboardingSection` or `JokeCard`), drag/resize them to their preference, or click **Restore defaults**. Users can also star any Component, Template, API, or Doc to pin it into **My Starred Favorites**.

---

## 3. Step 2 — Configure App Team Quick Links (`QuickAccessCard`)

### 3.1 Store `quick-access-links.json` in Your Bitbucket / GitOps Repo
```json
[
  {
    "title": "Developer Tools & Workspaces",
    "isExpanded": true,
    "links": [
      { "label": "OpenShift Dev Spaces", "url": "https://devspaces.apps.example.com", "iconUrl": "code" },
      { "label": "Bitbucket Data Center", "url": "https://bitbucket.example.com", "iconUrl": "scmp" },
      { "label": "Self-Service Golden Paths", "url": "/create", "iconUrl": "add" },
      { "label": "TechDocs Portal", "url": "/docs", "iconUrl": "docs" }
    ]
  },
  {
    "title": "CI/CD, Quality & Operations",
    "isExpanded": true,
    "links": [
      { "label": "CloudBees / Jenkins CI", "url": "https://jenkins.apps.example.com", "iconUrl": "build" },
      { "label": "Argo CD GitOps", "url": "https://argocd.apps.example.com", "iconUrl": "cloud" },
      { "label": "SonarQube Quality", "url": "https://sonarqube.apps.example.com", "iconUrl": "check" },
      { "label": "API Directory", "url": "/api-docs", "iconUrl": "api" }
    ]
  }
]
```

### 3.2 Expose It via `proxy.endpoints['/developer-hub']` in `app-config.yaml`
For an air-gapped / enterprise cluster hosting `quick-access-links.json` in **Bitbucket Data Center**:

```yaml
proxy:
  endpoints:
    /developer-hub:
      target: https://bitbucket.example.com/projects/PLAT/repos/platform-gitops/raw/quick-access-links.json?at=refs/heads/main
      changeOrigin: true
      allowedMethods: [GET]
      headers:
        Authorization: Bearer ${BITBUCKET_SERVER_TOKEN}
```

---

## 4. Step 3 — Separate Platform Team vs App Users (Hide Licensed Users)

### 4.1 Gate Adoption Insights Strictly to Platform Team (`rbac-policies.csv`)
In `app-config.yaml`, ensure `adoption-insights` is listed under `permission.rbac.pluginsWithPermission`:
```yaml
permission:
  enabled: true
  rbac:
    pluginsWithPermission:
      - catalog
      - scaffolder
      - permission
      - kubernetes
      - techdocs
      - adoption-insights
```

In `rbac-policies.csv`, grant `adoption-insights.events.read` **only** to your Platform Admin role (do **not** grant it to `team-viewer` or `team-editor`):
```csv
# Platform Team ONLY — sees Administration -> Adoption Insights (including Licensed Users)
p, role:default/platform-admin, adoption-insights.events.read, read, allow
g, group:default/rhdh-platform-admins, role:default/platform-admin
```

- **Platform Team (`rhdh-platform-admins`):** Sees **Administration → Adoption Insights** (`/adoption-insights`) with Active/Licensed Users, Top Templates, Top Catalog Entities, and Search analytics.
- **App Users (`team-viewer` / `team-editor`):** Cannot open `/adoption-insights` and never see Licensed Users counts; they get the clean Bento Home Dashboard on `/`.

> **Note on Adoption Insights Widgets:** `red-hat-developer-hub.backstage-plugin-adoption-insights` exports only the single `AdoptionInsightsPage` (it does not export individual chart widgets without the Licensed Users card). If you ever want org-wide adoption charts *without* Licensed Users on App Users' Home screen, build a lightweight custom frontend dynamic plugin exposing safe KPI cards into `home.page/cards`.

### 4.2 Role-Specific Quickstart / Onboarding Cards (`app.quickstart`)
`OnboardingSection` natively supports `roles: [admin]` vs `roles: [developer]` in `app-config.yaml` (`app.quickstart`), so Platform Admins see admin setup tasks (RBAC, Extensions, Adoption Insights) while App Users see developer tasks (Explore Templates, Import Repo, Catalog, Learning Paths).

---

## 5. Verification Checklist

1. **Log in as an App User (`team-viewer` / `team-editor`):**
   - Home (`/`) displays the Bento Dashboard: Search → Major Golden Path Templates → Quick Access + My Starred Favorites → Top Visited + Recently Visited → Software Catalog + Featured TechDocs.
   - Click **Customize** on Home → verify you can drag/resize/add/remove cards per user.
   - Verify **Administration → Adoption Insights** is hidden and `/adoption-insights` denies access (no Licensed Users visible).
2. **Log in as a Platform Admin (`rhdh-platform-admins`):**
   - Verify **Administration → Adoption Insights** loads with full usage telemetry and Licensed Users metrics.
