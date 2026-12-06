# Multi-Instance Jenkins / CloudBees Integration Guide for RHDH 1.10

This guide explains how to connect Red Hat Developer Hub (RHDH 1.10) to **multiple Jenkins / CloudBees controllers** (for example, separate controllers per business unit, environment, or IDP vs App teams) using `@backstage-community/plugin-jenkins-backend`.

---

## 1. Enable the Jenkins Dynamic Plugins (`dynamic-plugins.yaml`)

Enable both the frontend and backend Jenkins plugins (using `:{{inherit}}` from `dynamic-plugins.default.yaml` or your internal OCI registry mirror):

```yaml
plugins:
  - package: oci://registry.access.redhat.com/rhdh/backstage-community-plugin-jenkins:{{inherit}}
    disabled: false
  - package: oci://registry.access.redhat.com/rhdh/backstage-community-plugin-jenkins-backend:{{inherit}}
    disabled: false
```

---

## 2. Configure Multiple Controllers in `app-config.yaml`

Replace any single `jenkins.baseUrl` block with a **`jenkins.instances`** array. Each CloudBees controller gets a unique `name`, `baseUrl`, `username`, and `apiKey`:

```yaml
jenkins:
  instances:
    # 'default' is used automatically when catalog-info.yaml omits an instance prefix
    - name: default
      baseUrl: https://cloudbees-idp.example.com
      username: ${JENKINS_USER_DEFAULT}
      apiKey: ${JENKINS_API_KEY_DEFAULT}

    - name: payments
      baseUrl: https://cloudbees-payments.example.com
      username: ${JENKINS_USER_PAYMENTS}
      apiKey: ${JENKINS_API_KEY_PAYMENTS}

    - name: retail
      baseUrl: https://cloudbees-retail.example.com
      username: ${JENKINS_USER_RETAIL}
      apiKey: ${JENKINS_API_KEY_RETAIL}
```

> **CloudBees Sub-Path Controllers:** If your CloudBees Operations Center exposes controllers under sub-paths (for example `https://cloudbees.example.com/payments-controller`), include the full controller path in `baseUrl` with no trailing slash.

---

## 3. Kubernetes Secret & CloudBees Service Account Permissions

### 3.1 Minimum Permissions on Each CloudBees / Jenkins Controller
Create a dedicated **read-only** service account + API token on each controller with:
- `Overall/Read`
- `Job/Read` (and `Job/Build` **only** if you want developers to trigger rebuilds directly from RHDH)

### 3.2 Store Credentials in RHDH Secret (`rhdh-secrets`)
```yaml
apiVersion: v1
kind: Secret
metadata:
  name: rhdh-secrets
  namespace: rhdh
type: Opaque
stringData:
  JENKINS_USER_DEFAULT: rhdh-sa
  JENKINS_API_KEY_DEFAULT: <api-token-idp>
  JENKINS_USER_PAYMENTS: rhdh-sa
  JENKINS_API_KEY_PAYMENTS: <api-token-payments>
  JENKINS_USER_RETAIL: rhdh-sa
  JENKINS_API_KEY_RETAIL: <api-token-retail>
```

> **Internal TLS CA Trust:** If your CloudBees controllers use an enterprise internal CA, mount the CA bundle into RHDH and set `NODE_EXTRA_CA_CERTS=/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem`.

---

## 4. Annotate Catalog Entities (`catalog-info.yaml`)

Prefix the job path with **`<instance-name>:`** in `jenkins.io/job-full-name` (omit `/job/` URL segments — use plain folder/job names separated by `/`):

```yaml
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: checkout-service
  annotations:
    # Routes to the 'payments' CloudBees controller defined in app-config.yaml
    jenkins.io/job-full-name: "payments:team-payments/checkout-service"
spec:
  type: service
  lifecycle: production
  owner: group:default/rhdh-payments
```

### Supported Annotation Patterns
| Pattern | Behavior |
| :--- | :--- |
| `"payments:team-payments/checkout-service"` | Queries the **`payments`** controller for `team-payments/checkout-service` |
| `"team-idp/platform-job"` *(no prefix)* | Falls back to the instance named **`default`** |
| `"payments:team-payments/build,payments:team-payments/deploy"` | Displays multiple comma-separated jobs on the **same** controller |

### Golden Path Template Tip
In your Software Templates (`template.yaml`), expose a dropdown parameter (`jenkinsInstance: [default, payments, retail]`) and render the annotation in `skeleton/catalog-info.yaml`:
```yaml
annotations:
  jenkins.io/job-full-name: "${{ values.jenkinsInstance }}:${{ values.teamFolder }}/${{ values.appName }}"
```

---

## 5. Troubleshooting Quick Reference

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| `Unable to find Jenkins instance '<name>'` | Annotation prefix does not match any `jenkins.instances[].name` (or no `default` instance when prefix is omitted) | Verify exact lowercase `name` match between `app-config.yaml` and `catalog-info.yaml` |
| `404 Not Found` on a valid job | `/job/` segments included in annotation (e.g. `payments:job/team/job/app`) | Remove `/job/` segments — use `"payments:team/app"` |
| `401 Unauthorized` / `403 Forbidden` | Service account token invalid or missing `Job/Read` on that controller | Regenerate API token and grant `Overall/Read` + `Job/Read` |
| `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | Controller TLS cert signed by internal CA not trusted by Node.js | Mount enterprise CA bundle and set `NODE_EXTRA_CA_CERTS` in RHDH |
