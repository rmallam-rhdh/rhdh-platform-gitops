# Enterprise TechDocs Architecture & Setup Guide: RHDH + ODF S3 + CloudBees / Jenkins CI

This guide covers the **recommended enterprise architecture** for Red Hat Developer Hub (RHDH 1.10) TechDocs using **external CI/CD generation (CloudBees / Jenkins)** and **OpenShift Data Foundation (ODF) S3-compatible object storage** across Active/Passive data centers (DC1 and DC2).

---

## 1. Why CI/CD + ODF S3 (`builder: external`) Instead of RHDH Backend (`builder: local`)

| Criterion | `builder: local` (Git-Only in RHDH Pod) | `builder: external` (CI/CD + ODF S3) — **Recommended** |
| :--- | :--- | :--- |
| **Security** | Runs Python/`mkdocs` plugins inside the RHDH backend pod (which holds Bitbucket, LDAP, Postgres, and ServiceNow secrets) | Runs in isolated CI/CD build agents; RHDH only serves static HTML/CSS/JS read-only |
| **Pod Stability** | Concurrent doc builds spike CPU/RAM and can OOMKill RHDH | Zero build load on RHDH pods |
| **Bitbucket Load & UX** | Every pod restart wipes local disk, forcing re-clones from Bitbucket and 15–60s user waits | Instant page load from S3; Bitbucket is only cloned during normal CI builds |
| **HA & Active/Passive DR** | Local pod disk is not shared across replicas or DCs | Pre-built static sites persist in DC1 & DC2 ODF S3 buckets for instant failover |

---

## 2. End-to-End Architecture (Dual-DC Local ODF)

When ODF is local to each cluster (no cross-DC ODF replication), the central CloudBees/Jenkins Shared Library generates the static site **once** and publishes it to **both** DC1 and DC2 ODF S3 buckets:

```mermaid
flowchart LR
    DEV["Developer pushes docs/ + mkdocs.yml to Bitbucket DC"] --> CI["CloudBees / Jenkins (Central Locked Shared Library)"]
    CI --> VAL["1. Ownership Guard: verify catalog-info.yaml matches GIT_URL"]
    VAL --> GEN["2. techdocs-cli generate --no-docker (builds ./site once)"]
    GEN --> PUB1["3a. techdocs-cli publish -> DC1 ODF S3 (Required)"]
    GEN --> PUB2["3b. techdocs-cli publish -> DC2 ODF S3 (Non-blocking warn if DC2 in maint.)"]
    PUB1 --> ODF1[("DC1 ODF S3 Bucket<br/>(rhdh-techdocs-prod)")]
    PUB2 --> ODF2[("DC2 ODF S3 Bucket<br/>(rhdh-techdocs-prod)")]
    ODF1 -->|"Read-Only S3 Key"| RHDH1["DC1 RHDH (Active)<br/>builder: external"]
    ODF2 -->|"Read-Only S3 Key"| RHDH2["DC2 RHDH (Passive)<br/>builder: external"]
```

---

## 3. Step 1 — Provision ODF S3 Storage & Least-Privilege Credentials

### 3.1 Bucket Isolation Strategy
- **Separate buckets per environment** (e.g., `rhdh-techdocs-nonprod` and `rhdh-techdocs-prod`) for clean blast-radius isolation and separate credentials.
- *(If a single bucket must be shared across environments, RHDH supports `techdocs.publisher.awsS3.bucketRootPath: 'nonprod'` / `'prod'`, though separate buckets per environment are strongly preferred.)*

### 3.2 Provision ODF Bucket via `ObjectBucketClaim` (Per DC)
Apply an `ObjectBucketClaim` in the RHDH namespace (or storage namespace) on both DC1 and DC2:

```yaml
apiVersion: objectbucket.io/v1alpha1
kind: ObjectBucketClaim
metadata:
  name: rhdh-techdocs-bucket
  namespace: rhdh
spec:
  generateBucketName: rhdh-techdocs
  storageClassName: openshift-storage.noobaa.io   # or ocs-storagecluster-ceph-rgw
```

ODF automatically creates a `ConfigMap` (`BUCKET_NAME`, `BUCKET_HOST`, `BUCKET_PORT`, `BUCKET_REGION`) and a `Secret` (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`) with the same name (`rhdh-techdocs-bucket`).

### 3.3 Separate Read-Only vs Write S3 Keys (Least Privilege)
ODF S3 authenticates via **S3 Access Key + Secret Key** (not AD groups directly on the bucket):
1. **RHDH Read-Only Keypair:** Create a dedicated S3 user/keypair with **only** `s3:GetObject` and `s3:ListBucket` on the TechDocs bucket. Store it in RHDH's Kubernetes Secret (`rhdh-secrets`).
2. **CloudBees / Jenkins Write Keypair:** Store the write S3 keypair (`s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket`) in **HashiCorp Vault / CloudBees Credentials**, restricted via CloudBees RBAC / AD group entitlements to **only** the platform-managed Shared Library / authorized controllers. Never expose the raw S3 write key to developer Jenkinsfiles.

---

## 4. Step 2 — Configure RHDH (`dynamic-plugins.yaml` & `app-config.yaml`)

### 4.1 Enable TechDocs Dynamic Plugins & Override `pluginConfig` (`dynamic-plugins.yaml`)

> **Critical RHDH 1.10 Finding (Verified Live):**
> In RHDH 1.10, `dynamic-plugins.default.yaml` injects `techdocs: { builder: local, publisher: { type: local } }` into `app-config.dynamic-plugins.yaml`, which is loaded **after** `app-config.yaml` and silently overrides it!
> If you only set `techdocs.publisher.type: awsS3` in `app-config.yaml`, RHDH will still log `Creating Local publisher for TechDocs`. You **must** also set `pluginConfig.techdocs` directly under `backstage-plugin-techdocs-backend` in `dynamic-plugins.yaml`:

```yaml
plugins:
  - package: oci://registry.access.redhat.com/rhdh/backstage-plugin-techdocs:{{inherit}}
    disabled: false
  - package: oci://registry.access.redhat.com/rhdh/backstage-plugin-techdocs-backend:{{inherit}}
    disabled: false
    pluginConfig:
      techdocs:
        builder: external
        generator:
          runIn: local
        publisher:
          type: awsS3
          awsS3:
            bucketName: ${TECHDOCS_BUCKET_NAME}
            endpoint: https://${TECHDOCS_S3_HOST}
            region: ${TECHDOCS_S3_REGION}
            s3ForcePathStyle: true
            credentials:
              accessKeyId: ${TECHDOCS_S3_READ_ACCESS_KEY}
              secretAccessKey: ${TECHDOCS_S3_READ_SECRET_KEY}
```

### 4.2 Configure TechDocs in `app-config.yaml` (Same on DC1 & DC2, Local ODF Endpoint per DC)
```yaml
techdocs:
  # External CI/CD builds and publishes docs; RHDH only reads pre-built HTML from ODF S3
  builder: external
  generator:
    runIn: local
  publisher:
    type: awsS3
    awsS3:
      bucketName: ${TECHDOCS_BUCKET_NAME}
      # Optional: set only if sharing a single bucket across environments/apps
      # bucketRootPath: prod
      endpoint: https://${TECHDOCS_S3_HOST}
      region: ${TECHDOCS_S3_REGION}
      # REQUIRED for ODF (NooBaa MCG / Ceph RGW) path-style S3 endpoints
      s3ForcePathStyle: true
      credentials:
        accessKeyId: ${TECHDOCS_S3_READ_ACCESS_KEY}
        secretAccessKey: ${TECHDOCS_S3_READ_SECRET_KEY}
```

### 4.3 Environment Variables in RHDH Secret (`rhdh-secrets`)
```yaml
TECHDOCS_BUCKET_NAME: rhdh-techdocs-prod
TECHDOCS_S3_HOST: s3-openshift-storage.apps.dc1.example.com   # dc2.example.com on DC2
TECHDOCS_S3_REGION: us-east-1                                 # placeholder required by AWS SDK for ODF
TECHDOCS_S3_READ_ACCESS_KEY: <read-only-access-key>
TECHDOCS_S3_READ_SECRET_KEY: <read-only-secret-key>
```

> **Internal TLS CA Trust (Important for ODF Routes):**
> If ODF's S3 route uses an internal enterprise CA certificate, mount your corporate CA bundle into RHDH and set `NODE_EXTRA_CA_CERTS=/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem` (avoid `NODE_TLS_REJECT_UNAUTHORIZED=0` in production).

---

## 5. Step 3 — Application Repository Files (`catalog-info.yaml` & `mkdocs.yml`)

Every repository publishing TechDocs needs:

1. **`catalog-info.yaml`** (with `backstage.io/techdocs-ref: dir:.`):
   ```yaml
   apiVersion: backstage.io/v1alpha1
   kind: Component
   metadata:
     name: payments-service
     namespace: default
     annotations:
       backstage.io/techdocs-ref: dir:.
       backstage.io/source-location: url:https://bitbucket.example.com/projects/PAY/repos/payments-service/browse
   spec:
     type: service
     lifecycle: production
     owner: group:default/rhdh-payments
   ```
2. **`mkdocs.yml`** (at repo root):
   ```yaml
   site_name: Payments Service
   nav:
     - Overview: index.md
     - Architecture: architecture.md
   plugins:
     - techdocs-core
   ```
3. **`docs/index.md`** (and any additional Markdown files under `docs/`).

---

## 6. Step 4 — CloudBees / Jenkins Configuration (IDP Land, Dual-DC & Overwrite Protection)

### 6.0 Where Should This Pipeline Run? (IDP Land vs App Team Controllers)
**Run the TechDocs build & publish job in IDP land (on the central IDP CloudBees / Jenkins controller)** — do **not** distribute ODF S3 write credentials to application team controllers:
- **Zero S3 write credentials in app-team space:** Even if a developer edits their `Jenkinsfile`, they cannot access `odf-techdocs-*-write-creds` or bypass the overwrite-protection check.
- **Zero boilerplate in scaffolded app repos:** App repos only contain `catalog-info.yaml`, `mkdocs.yml`, and `docs/`.
- **Central upgrades:** Updating `techdocs-cli`, `mkdocs-techdocs-core`, or DC1/DC2 ODF S3 endpoints happens in **one** pipeline instead of hundreds of app repos.
- **Triggering:** Attach a Bitbucket webhook on scaffolded repos (on push to `main`) or invoke a single authenticated trigger call from the app team's pipeline passing `REPO_URL` and `BRANCH`.

### 6.1 Preventing Repo A from Overwriting Repo B's TechDocs
TechDocs stores files in S3 under `<namespace>/<kind>/<entity-name>/` (for example `default/component/payments-service/`). If all repositories share one S3 write key, S3 alone cannot verify which Bitbucket repo owns `payments-service`.

Enforce **two layers of protection**:
1. **Central Locked CloudBees Shared Library (Primary Control — Recommended):**
   - Developers only call `publishTechDocs()` in their `Jenkinsfile`; they never have access to the S3 write keys.
   - Inside the trusted Shared Library, before running `techdocs-cli publish`, validate that:
     - `catalog-info.yaml` exists in the repo, AND
     - `metadata.name` (or `backstage.io/source-location`) matches the **actual Bitbucket repository name / `GIT_URL`** currently being built.
   - This makes it impossible for `repo-a`'s pipeline to pass `--entity default/component/repo-b` and overwrite another team's docs.
2. **Optional S3 Prefix Isolation per Team/Project (Strict Multi-Tenant Security):**
   - Assign each Bitbucket project/team its own Backstage `metadata.namespace` (e.g. `payments`), and issue per-team S3 write keys whose S3 bucket policy restricts `s3:PutObject` / `s3:DeleteObject` strictly to `arn:aws:s3:::<bucket>/payments/*`.

### 6.2 Pre-Baked Air-Gapped TechDocs Builder Image (For Jenkins Agents)
Because OpenShift CI agents do not run Docker-in-Docker (`--no-docker`), build one central container image in your internal registry containing Node.js + `@techdocs/cli` + Python 3 + `mkdocs-techdocs-core`:

```dockerfile
FROM registry.access.redhat.com/ubi9/nodejs-20:latest
USER 0
RUN dnf install -y python3 python3-pip && \
    pip3 install --no-cache-dir mkdocs-techdocs-core && \
    npm install -g @techdocs/cli && \
    dnf clean all
USER 1001
```

### 6.3 Central CloudBees / Jenkins Shared Library (`vars/publishTechDocs.groovy`)
```groovy
def call(Map config = [:]) {
    def catalogFile = config.catalogFile ?: 'catalog-info.yaml'
    def docsBranch  = config.branch ?: 'main'

    // Only publish TechDocs from the default branch
    if (env.BRANCH_NAME && env.BRANCH_NAME != docsBranch) {
        echo "Skipping TechDocs publish on non-default branch: ${env.BRANCH_NAME}"
        return
    }

    if (!fileExists('mkdocs.yml') || !fileExists(catalogFile)) {
        echo "No mkdocs.yml or ${catalogFile} found — skipping TechDocs."
        return
    }

    // 1. Parse catalog-info.yaml and enforce repo-to-entity ownership guard
    def entity = readYaml file: catalogFile
    def kind      = (entity.kind ?: 'Component').toLowerCase()
    def namespace = (entity.metadata?.namespace ?: 'default').toLowerCase()
    def name      = (entity.metadata?.name ?: '').toLowerCase()

    // Extract actual Bitbucket repo name from GIT_URL (e.g. .../scm/pay/payments-service.git -> payments-service)
    def repoName = (env.GIT_URL ?: '')
        .replaceAll(/\.git$/, '')
        .tokenize('/')
        .last()
        .toLowerCase()

    if (!name || name != repoName) {
        error("TechDocs security check failed: catalog-info.yaml metadata.name ('${name}') must match repository name ('${repoName}').")
    }

    def entityRef = "${namespace}/${kind}/${name}"
    echo "Verified TechDocs entity ownership: ${entityRef}"

    // 2. Generate static HTML site ONCE (no Docker-in-Docker required)
    sh 'techdocs-cli generate --no-docker --source-dir . --output-dir ./site'

    // 3. Publish to DC1 (Active — required)
    withCredentials([usernamePassword(
        credentialsId: 'odf-techdocs-dc1-write-creds',
        usernameVariable: 'AWS_ACCESS_KEY_ID',
        passwordVariable: 'AWS_SECRET_ACCESS_KEY'
    )]) {
        sh """
          AWS_REGION=us-east-1 \
          techdocs-cli publish \
            --publisher-type awsS3 \
            --storage-name rhdh-techdocs-prod \
            --entity ${entityRef} \
            --directory ./site \
            --awsEndpoint https://s3-openshift-storage.apps.dc1.example.com \
            --awsS3ForcePathStyle
        """
    }

    // 4. Publish to DC2 (Passive — non-blocking warn so DC2 patching does not break CI)
    try {
        withCredentials([usernamePassword(
            credentialsId: 'odf-techdocs-dc2-write-creds',
            usernameVariable: 'AWS_ACCESS_KEY_ID',
            passwordVariable: 'AWS_SECRET_ACCESS_KEY'
        )]) {
            sh """
              AWS_REGION=us-east-1 \
              techdocs-cli publish \
                --publisher-type awsS3 \
                --storage-name rhdh-techdocs-prod \
                --entity ${entityRef} \
                --directory ./site \
                --awsEndpoint https://s3-openshift-storage.apps.dc2.example.com \
                --awsS3ForcePathStyle
            """
        }
    } catch (Exception e) {
        unstable("Warning: TechDocs publish to Passive DC2 failed (DC1 succeeded): ${e.message}")
    }
}
```

### 6.4 Developer `Jenkinsfile` Usage (2 Lines)
```groovy
@Library('platform-shared-lib@main') _
pipeline {
  agent { label 'techdocs-builder' }
  stages {
    stage('Publish TechDocs') {
      steps {
        publishTechDocs()
      }
    }
  }
}
```

---

## 7. DR Catch-Up Sync (After Passive DC Maintenance or Rebuild)

If DC2 was offline during maintenance or its ODF bucket was rebuilt, backfill all existing TechDocs from DC1 to DC2 in one command (no need to re-run CI on every repo):

```bash
# Using MinIO Client (mc) or rclone
mc alias set dc1 https://s3-openshift-storage.apps.dc1.example.com <DC1_READ_KEY> <DC1_READ_SECRET>
mc alias set dc2 https://s3-openshift-storage.apps.dc2.example.com <DC2_WRITE_KEY> <DC2_WRITE_SECRET>
mc mirror --overwrite --remove dc1/rhdh-techdocs-prod dc2/rhdh-techdocs-prod
```

---

## 8. Troubleshooting Quick Reference

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| RHDH logs `Creating Local publisher for TechDocs` despite `app-config.yaml` having `awsS3` | `dynamic-plugins.default.yaml` sets `publisher.type: local` in `app-config.dynamic-plugins.yaml`, overriding `app-config.yaml` | Add `pluginConfig.techdocs` (`builder: external`, `publisher.type: awsS3`) directly under `backstage-plugin-techdocs-backend` in `dynamic-plugins.yaml` (Section 4.1) |
| `ENOTFOUND <bucket>.s3-openshift-storage...` | Missing `s3ForcePathStyle: true` (AWS SDK using virtual-hosted bucket URL) | Set `s3ForcePathStyle: true` in `app-config.yaml` / `dynamic-plugins.yaml` and pass `--awsS3ForcePathStyle` to `techdocs-cli publish` |
| `UNABLE_TO_VERIFY_LEAF_SIGNATURE` / `SELF_SIGNED_CERT_IN_CHAIN` | Internal CA cert on ODF S3 route not trusted by Node.js | Mount internal CA bundle and set `NODE_EXTRA_CA_CERTS` in both RHDH and the Jenkins agent |
| TechDocs tab says **"No documentation found"** after publish | Case mismatch in `--entity` (must be all lowercase `default/component/<name>`) or `bucketRootPath` mismatch | Verify the S3 object key matches `<bucketRootPath>/<ns>/<kind>/<name>/index.html` in lowercase |
| `AccessDenied` on RHDH TechDocs page | Read-only S3 key missing `s3:GetObject` or `s3:ListBucket` | Verify bucket policy grants `s3:GetObject` on `bucket/*` and `s3:ListBucket` on `bucket` |
| `techdocs-cli generate` fails with `Cannot connect to Docker daemon` | Missing `--no-docker` flag on OpenShift CI agent | Always run `techdocs-cli generate --no-docker` inside the pre-baked `techdocs-builder` container image |

---

## 9. Live Verification Checklist (Validated in Lab)

Confirm all 4 signals after deploying:

1. **RHDH connects to S3 read-only on startup:**
   ```bash
   oc -n <rhdh-ns> logs deploy/<rhdh-deployment> -c backstage-backend | grep -iE "Creating .* publisher|Successfully connected to the AWS S3 bucket"
   # Expected:
   # techdocs info Creating AWS S3 Bucket publisher for TechDocs
   # techdocs info Successfully connected to the AWS S3 bucket <bucket-name>.
   ```
2. **Central IDP job generates once and publishes to both DC1 & DC2 buckets:**
   - Verify `techdocs-cli generate --no-docker` succeeds without Docker-in-Docker and `techdocs-cli publish --awsS3ForcePathStyle` uploads static files (`index.html`, `search/search_index.json`, `techdocs_metadata.json`, `assets/`) to both DC1 and DC2 buckets.
3. **Overwrite-protection guard blocks spoofed repos:**
   - Test with a repo URL whose name differs from `catalog-info.yaml`'s `metadata.name` — confirm the pipeline exits before calling `techdocs-cli publish`.
4. **RHDH serves docs directly from S3 (`200 OK`) with zero build activity:**
   ```bash
   oc -n <rhdh-ns> logs deploy/<rhdh-deployment> -c backstage-backend | grep "/api/techdocs/static/docs/"
   # Expected:
   # "GET /api/techdocs/static/docs/default/component/<app>/search/search_index.json HTTP/1.1" 200
   ```
