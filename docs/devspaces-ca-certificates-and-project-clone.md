# OpenShift Dev Spaces: Custom CA Certificates, `etcd` Scale, and `project-clone` Boot Trust

This guide explains why Git repository cloning fails during workspace startup when `disableWorkspaceCaBundleMount: true` is enabled—even when your custom Universal Developer Image (UDI) already has corporate CA certificates baked in—and compares the two supported architectures for trusting internal SCM servers (e.g., Bitbucket Data Center, GitLab) without bloating OpenShift `etcd`.

---

## 1. Problem Statement

To protect OpenShift `etcd` at scale, our Dev Spaces Helm chart ([`charts/devspaces/values.yaml`](../charts/devspaces/values.yaml)) sets:

```yaml
cheCluster:
  trustedCerts:
    disableWorkspaceCaBundleMount: true
```

When this hardening flag is turned on without additional Git TLS configuration, teams commonly observe:

1. **Workspace boot fails during initial Git clone** (`Failed to clone project: Get "https://bitbucket.example.com/...": tls: failed to verify certificate: x509: certificate signed by unknown authority`).
2. **Running `git clone` manually inside the terminal *after* the workspace starts works fine**—because the custom UDI container image already has the corporate Root and Issuing CA certificates baked into `/etc/pki/ca-trust/source/anchors/`.

### Root Cause: The `project-clone` Init Container

DevWorkspace pods do **not** use the workspace's UDI image to perform the initial `projects:` clone on boot. Instead, the **DevWorkspace Operator (DWO)** injects a dedicated **`project-clone` `initContainer`** (`registry.redhat.io/devspaces/project-clone-rhel9:<tag>`) that runs `/project-clone` before the main UDI container starts:

```mermaid
flowchart LR
    subgraph Pod["DevWorkspace Pod (<user>-devspaces)"]
        direction LR
        IC["1. InitContainer: project-clone<br/>(project-clone-rhel9 image)<br/>Runs /project-clone Go binary"]
        UDI["2. Main Container: tools / udi<br/>(Custom UDI image)<br/>Has corp CAs baked into /etc/pki"]
        IC -->|"Populates /projects PVC"| UDI
    end
    IC -.->|"HTTPS Git clone at boot"| BB["https://bitbucket.example.com<br/>(Signed by Corp Internal PKI)"]
```

Because `project-clone-rhel9` is Red Hat's stock upstream image, its OS trust store (`/etc/pki/ca-trust/...`) only contains standard public Mozilla Root CAs—not your internal corporate CA. Once `disableWorkspaceCaBundleMount: true` disables the default cluster-wide CA bundle mount, `project-clone` has no way to verify `bitbucket.example.com` unless corporate CAs are supplied via `gitTrustedCertsConfigMapName` (**Option 1**) or a custom `project-clone` image (**Option 2**).

---

## 2. How `gitTrustedCertsConfigMapName` Differs from the Default CA Bundle Mount

A common concern is: *"If we mount a custom CA `ConfigMap` via `gitTrustedCertsConfigMapName`, won't that recreate the exact same `etcd` bloat problem we turned off with `disableWorkspaceCaBundleMount: true`?"*

**No—provided you only put your 1–2 internal corporate CA certificates (~2–4 KB) into `che-git-custom-cert`.**

The two mechanisms work very differently in both `eclipse-che/che-operator` and `devfile/devworkspace-operator`:

| Dimension | Default CA Bundle Mount (`disableWorkspaceCaBundleMount: false`) | Additive Git/Custom CA Mount (`disableWorkspaceCaBundleMount: true` + `gitTrustedCertsConfigMapName`) |
| :--- | :--- | :--- |
| **OpenShift `inject-trusted-cabundle`** | Che Operator sets `config.openshift.io/inject-trusted-cabundle: "true"` on `ca-certs`, pulling in **all ~150 public Mozilla Root CAs** + cluster CAs. | Che Operator **removes** `config.openshift.io/inject-trusted-cabundle`, dropping the ~250–300 KB public Mozilla CA bundle completely. |
| **What gets replicated to each `<user>-devspaces` namespace?** | Full public + cluster CA bundle (`ca-certs-merged`). | **Only** the corporate PEM chain in `che-git-custom-cert` (+ tiny cluster/OIDC root CA) in `ca-certs-merged` and `devworkspace-git-tls-creds`. |
| **Per-namespace `etcd` size** | **~250–300 KB** per user namespace (~300 MB at 1,000 users) | **~4–8 KB** per user namespace (~5 MB at 1,000 users — **~97–98% reduction**) |
| **Container mount path** | Overwrites `/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem` (`subPath` mount) | 1. `/public-certs/tls-ca-bundle.pem` (file mount)<br/>2. `/etc/config/devworkspace-git-tls-creds/certificate` + `/etc/gitconfig` |
| **Effect on custom UDI image's baked-in CAs** | **Overwrites/shadows them!** Because `/etc/pki/.../tls-ca-bundle.pem` is replaced by the `ConfigMap`, Che *had* to bundle all ~150 Mozilla roots or public HTTPS (`github.com`, `npmjs.org`) would break. | **Preserves them!** `/etc/pki/ca-trust/...` inside your custom UDI image is untouched, so `curl`, `npm`, `mvn`, `pip`, and `java` keep using the CAs baked into the image layer. |
| **How `project-clone` (`initContainer`) trusts Bitbucket** | Reads replaced `/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem` | DWO mounts `/public-certs` into **both `initContainers` and `containers`**. `project-clone` (`GetAdditionalCerts()`) loads `x509.SystemCertPool()` **and appends** `/public-certs/*.pem`. |
| **How `git` CLI trusts Bitbucket after boot** | Via OS trust store (`/etc/pki/...`) | Via your custom UDI image's OS trust store **plus** auto-generated `/etc/gitconfig` (`[http "https://bitbucket.example.com"] sslCAInfo = ...`). |

### Why Default Mode Needed 300 KB (and `gitTrustedCertsConfigMapName` Does Not)

1. **When `disableWorkspaceCaBundleMount: false`:** Mounting `ca-certs-merged` directly on top of `/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem` **hides the container image's built-in `/etc/pki` trust bundle**. If Che did not include all ~150 public Mozilla Root CAs inside that `ConfigMap`, every workspace container would lose trust for public internet endpoints.
2. **When `disableWorkspaceCaBundleMount: true`:** `/etc/pki/ca-trust/...` is never overwritten. Both `project-clone-rhel9` and your custom UDI image keep all ~150 public Root CAs from their own container image layers, and `/public-certs` acts purely as an **additive** certificate directory.

---

## 3. Option 1 (Recommended): `gitTrustedCertsConfigMapName` with Minimal Corporate CA Chain

This is the recommended approach: it requires **zero custom operator infrastructure images**, survives Dev Spaces Operator upgrades automatically, preserves your custom UDI image's `/etc/pki` bundle, and adds only ~4–8 KB per user namespace.

### Step 1: Create `che-git-custom-cert` in `openshift-devspaces`

Include **only** your internal corporate Root CA and Issuing CA PEM blocks (do **not** paste a full OS `ca-bundle.crt`). See [`charts/devspaces/examples/che-git-custom-cert.yaml`](../charts/devspaces/examples/che-git-custom-cert.yaml):

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: che-git-custom-cert
  namespace: openshift-devspaces
  labels:
    app.kubernetes.io/part-of: che.eclipse.org
    app.kubernetes.io/component: che-git-custom-cert
data:
  # Include ONLY the corporate Issuing + Root CA PEM chain (~2-4 KB total)
  ca.crt: |
    -----BEGIN CERTIFICATE-----
    <CORPORATE_ISSUING_CA_PEM>
    -----END CERTIFICATE-----
    -----BEGIN CERTIFICATE-----
    <CORPORATE_ROOT_CA_PEM>
    -----END CERTIFICATE-----
  # Scope /etc/gitconfig sslCAInfo to your SCM host (recommended; no trailing slash)
  githost: https://bitbucket.example.com
```

> **Why set `githost`?**
> When `githost` is set, DevWorkspace Operator writes host-scoped Git config in `/etc/gitconfig`:
> ```ini
> [http "https://bitbucket.example.com"]
>     sslCAInfo = /etc/config/devworkspace-git-tls-creds/certificate
> ```
> If `githost` is omitted, DWO writes global `[http] sslCAInfo = ...`, which overrides `git`'s default CA bundle for public Git hosts like `https://github.com`. Always set `githost` when `ca.crt` contains only private PKI certificates.

### Step 2: Reference the ConfigMap in `charts/devspaces` Values

In your environment values file (e.g., `values-deploy.yaml`):

```yaml
cheCluster:
  trustedCerts:
    disableWorkspaceCaBundleMount: true
    gitTrustedCertsConfigMapName: che-git-custom-cert
```

*(Note: Under the hood, CheCluster maps this to `spec.devEnvironments.trustedCerts.gitTrustedCertsConfigMapName: che-git-custom-cert`. Note also that if OpenShift's cluster-wide `Proxy/cluster` CR in `openshift-config` specifies `spec.trustedCA.name` with a minimal corporate CA `ConfigMap`, Che Operator automatically merges that `ca-bundle.crt` into `/public-certs` as well.)*

### Step 3: Verify in a User Workspace Namespace

After Argo CD syncs `devspaces`, verify the synced `ConfigMap` sizes and pod mounts:

```bash
# 1. Confirm synced ConfigMap size is ~4-8 KB (not ~300 KB)
oc get configmap ca-certs-merged devworkspace-git-tls-creds \
  -n <user>-devspaces -o yaml | wc -c

# 2. Restart or create a DevWorkspace and verify project-clone initContainer succeeded
oc get pod -n <user>-devspaces -l controller.devfile.io/devworkspace_name
oc logs -n <user>-devspaces <workspace-pod> -c project-clone

# 3. Verify /public-certs and /etc/gitconfig inside the running workspace
oc exec -n <user>-devspaces <workspace-pod> -- ls -la /public-certs
oc exec -n <user>-devspaces <workspace-pod> -- cat /etc/gitconfig
```

---

## 4. Option 2 (Alternative): Custom `project-clone` Image via Global `DevWorkspaceOperatorConfig`

If your platform policy strictly prohibits syncing even a ~4 KB Git TLS `ConfigMap` per user namespace and you **already** run an automated image pipeline that bakes corporate CAs into `udi-rhel9`, you can apply the exact same pattern to `project-clone-rhel9`.

### Step 1: Build a Thin Extended `project-clone` Image

```dockerfile
FROM registry.redhat.io/devspaces/project-clone-rhel9:3.30
USER 0
COPY corp-ca-chain.crt /etc/pki/ca-trust/source/anchors/corp-ca-chain.crt
RUN update-ca-trust
USER 1001
```

> **Important Warning — Do NOT Point `projectClone.image` at Your UDI Image!**
> The `project-clone` `initContainer` executes the compiled `/project-clone` Go binary built from `devfile/devworkspace-operator`. That binary does **not** exist in `udi-rhel9`. Your custom clone image **must** derive `FROM registry.redhat.io/devspaces/project-clone-rhel9:<version>`.

### Step 2: Configure `config.workspace.projectClone.image` on Global `DevWorkspaceOperatorConfig`

Set `config.workspace.projectClone.image` in the global `DevWorkspaceOperatorConfig` (`devworkspace-operator-config` in `openshift-devspaces`, rendered by [`charts/devspaces/templates/devworkspace-operator-config.yaml`](../charts/devspaces/templates/devworkspace-operator-config.yaml)):

```yaml
apiVersion: controller.devfile.io/v1alpha1
kind: DevWorkspaceOperatorConfig
metadata:
  name: devworkspace-operator-config
  namespace: openshift-devspaces
config:
  workspace:
    projectClone:
      image: registry.example.com/devspaces/project-clone-rhel9-custom:3.30
      imagePullPolicy: IfNotPresent
```

### Trade-Off of Option 2

Whenever Red Hat upgrades the OpenShift Dev Spaces Operator (e.g., `3.30` → `3.31`), an explicit `config.workspace.projectClone.image` override pins the old `project-clone` binary until your CI pipeline rebuilds and updates the tag.

---

## 5. Summary Decision Matrix

| Criteria | Default (`disableWorkspaceCaBundleMount: false`) | **Option 1: `disableWorkspaceCaBundleMount: true` + `gitTrustedCertsConfigMapName` (Recommended)** | Option 2: `disableWorkspaceCaBundleMount: true` + Custom `projectClone.image` |
| :--- | :--- | :--- | :--- |
| **`project-clone` boot clone works?** | Yes | **Yes** (via `/public-certs`) | **Yes** (via `/etc/pki` in custom clone image) |
| **Preserves custom UDI `/etc/pki` store?** | No (overwritten by `subPath` mount) | **Yes** | **Yes** |
| **`etcd` footprint per user namespace** | High (~250–300 KB) | **Negligible (~4–8 KB with corp CAs only)** | Lowest (no Git TLS `ConfigMap`) |
| **Operator upgrade maintenance** | Zero | **Zero** (operator manages `project-clone` image) | Medium (must rebuild & bump `projectClone.image` tag on upgrades) |
| **Supported out-of-the-box in `charts/devspaces`?** | N/A (disabled by hardening) | **Yes** (`values.yaml` + `examples/che-git-custom-cert.yaml`) | Requires `projectClone.image` in `devworkspace-operator-config.yaml` |
