# Shared Istio Ingress Gateway Without Wildcard Certificates (SNI Passthrough & Per-Host Listeners)

> [!IMPORTANT]
> This guide documents the **Shared Mesh Ingress Gateway** architecture for **OpenShift 4.20–4.22 + OpenShift Service Mesh 3 (Ambient `STRICT` mTLS)** when enterprise PKI policy **prohibits wildcard TLS certificates** and **F5 BIG-IP does not terminate/re-encrypt per-application certificates**. A working Helm implementation and automated test suite live in `charts/gateway-cert-lab` in `rhdh-platform-gitops`.

---

## 1. Problem Statement & Design Goals

Enterprise OpenShift platforms adopting **OpenShift Service Mesh 3 (Ambient mode)** typically enforce four non-negotiable security and operational requirements:

1. **Mesh-Wide `STRICT` mTLS:** Every application pod in the mesh enforces inbound HBONE `STRICT` mTLS (`ztunnel`), with **zero `PERMISSIVE` holes**.
2. **No Wildcard TLS Certificates:** Enterprise PKI (Venafi / internal CA) requires a dedicated leaf certificate per hostname (`CN=payments.example.com`, `CN=orders.example.com`) with independent expiry and key rotation.
3. **Shared Ingress Gateway Fleet:** Platform operators want a centralized, horizontally scaled Istio `Gateway` deployment (`gw-ingress`) rather than running hundreds of separate Envoy `Deployment`s (one per microservice).
4. **No Per-App Certificate Management on F5:** F5 acts strictly as the external L4 entry point (VIP / GSLB) without storing or rotating hundreds of application TLS keys on BIG-IP appliances.

---

## 2. End-to-End Architecture & Packet Flow

In this model, **TLS terminates exactly once** — on the **Shared Istio `Gateway`** (`shared-gw`) inside OpenShift — using a dedicated HTTPS listener and dedicated Venafi leaf certificate per hostname. Everything upstream of `shared-gw` (F5 and, optionally, the OpenShift HAProxy Router) forwards **raw encrypted TLS packets using SNI (Server Name Indication)** without decrypting traffic or holding private keys.

```mermaid
flowchart LR
    Client["Client Browser / API Caller"] -->|"1. TLS ClientHello (SNI: payments.example.com)"| F5["F5 BIG-IP (L4 TCP Passthrough VIP)"]
    F5 -->|"2. Raw TLS TCP :443"| Router["OpenShift HAProxy Router (Passthrough Route by SNI)"]
    Router -->|"3. Raw TLS TCP :443"| GW["Shared Istio Gateway (gw-ingress / shared-gw)"]
    GW -->|"4. Terminates payments-tls + HTTPRoute over HBONE STRICT mTLS"| ZT["Node ztunnel (HBONE :15008)"]
    ZT -->|"5. Pod-local mTLS Verified"| Pod["App Pod (payments / payments-svc:8080)"]
```

### Step-by-Step Request Lifecycle

1. **Client Initiates TLS (`SNI = payments.example.com`):**
   The client resolves `payments.example.com` to the shared F5 VIP and sends an unencrypted `SNI` hostname inside the TLS `ClientHello` handshake.
2. **F5 BIG-IP Forwards L4 TCP (`Passthrough`):**
   F5 does **not** terminate TLS and holds **zero** application certificates. It load-balances TCP port `443` straight to the OpenShift Ingress tier.
3. **OpenShift Router Inspects SNI (`Passthrough Route`):**
   OpenShift's HAProxy Router peeks at the plaintext `SNI` header (`payments.example.com`) without decrypting the payload, matches the `passthrough` `Route` for `payments.example.com`, and forwards the raw TCP stream to `Service/shared-gw-istio:443` in `gw-ingress`.
4. **Shared Istio `Gateway` Terminates TLS & Enforces Tenant Isolation:**
   Envoy (`shared-gw`) matches its `payments` listener (`hostname: payments.example.com`), presents the dedicated Venafi leaf certificate (`payments-tls`), decrypts the HTTP request, and evaluates `HTTPRoute`s **only** from the `payments` namespace (`allowedRoutes`).
5. **Ambient Mesh Delivers Over HBONE `STRICT` mTLS:**
   `shared-gw` (enrolled in Ambient discovery) encapsulates the request in an **HBONE (`:15008`) mTLS tunnel** using its SPIFFE identity to the destination node's `ztunnel`, satisfying mesh-wide `PeerAuthentication: STRICT` with zero `PERMISSIVE` exceptions.

---

## 3. Why Do We Need an OpenShift `Route` Here? (And When Can We Skip It?)

A common architectural question is: ***"If we already have F5 BIG-IP and an Istio `Gateway`, why is an OpenShift `Route` sitting between them?"***

An Istio `Gateway` (`gatewayClassName: istio`) creates an Envoy `Deployment` and an internal Kubernetes `Service` (`shared-gw-istio`) inside the cluster. On on-premises OpenShift, that `Service` is **not reachable from outside the cluster** unless an external load balancer routes TCP `:443` to it.

Whether you need an OpenShift `passthrough` `Route` depends purely on **how F5 connects to OpenShift**:

```mermaid
flowchart TD
    subgraph PathA["Option A: Standard On-Prem Setup (Uses Passthrough Route)"]
        F5A["F5 L4 VIP (1 Static Pool Forever)"] -->|"TCP :443 to Infra Nodes"| OCP_HAProxy["OpenShift Router (openshift-ingress)"]
        OCP_HAProxy -->|"SNI: orders.example.com"| GW1["shared-gw-01-istio (Hosts 1..60)"]
        OCP_HAProxy -->|"SNI: cards.example.com"| GW2["shared-gw-02-istio (Hosts 61..120)"]
    end

    subgraph PathB["Option B: Direct F5-to-Gateway (No OpenShift Route Needed)"]
        F5B["F5 VIP (MetalLB / NodePort / OVN-BGP)"] -->|"Direct TCP :443"| GWDirect["shared-gw-istio (NodePort or LoadBalancer IP)"]
    end
```

### Comparison: With OpenShift `Passthrough` `Route` vs. Direct F5-to-Gateway

| Question / Factor | Option A: Keep OpenShift `Passthrough` `Route` *(Most Common)* | Option B: Skip OpenShift `Route` *(Direct F5 → `shared-gw-istio`)* |
| :--- | :--- | :--- |
| **Why it exists** | In most enterprise clusters, F5 is **already wired once** to the OpenShift Ingress Router VIPs (`:443` on infra nodes). Without a `Route`, OpenShift's HAProxy Router rejects unknown SNI hostnames at the cluster edge. | F5 connects **directly** to `shared-gw-istio` via a `NodePort`, MetalLB `LoadBalancer` IP, F5 CIS `TransportServer`, or BGP pod/service routing — bypassing HAProxy entirely. |
| **Does OpenShift Router decrypt traffic or hold certs?** | **No.** In `termination: passthrough` mode, HAProxy is a pure L4 SNI router. It never sees plaintext HTTP and holds **zero** TLS certificates. | N/A *(HAProxy is not in the path).* |
| **Network Hops** | `F5 → HAProxy → Istio Gateway → Pod` *(+1 lightweight L4 TCP proxy hop)* | `F5 → Istio Gateway → Pod` *(1 fewer hop)* |
| **Firewall / F5 Day-1 Work** | **Zero new firewall rules or NodePorts** — reuses the existing F5 → OpenShift Router `:443` plumbing. | Requires opening a dedicated `NodePort` or `LoadBalancer` VIP range from F5 to worker/infra nodes for `shared-gw-istio`. |
| **Scaling Past 64 Hostnames (Gateway Sharding)** | **Automatic & zero F5 changes:** F5 keeps **1 static pool** pointing to OpenShift Router. GitOps `passthrough` `Route`s steer hosts `1–60` to `shared-gw-01-istio` and hosts `61–120` to `shared-gw-02-istio` by SNI. | Raw L4 TCP on F5 cannot distinguish which `Gateway` shard (`01` vs `02`) holds which cert unless you either configure an **F5 SNI iRule** or allocate **a new F5 VIP/NodePort per 64-host shard**. |

> [!TIP]
> **Rule of Thumb:**
> - **Keep the OpenShift `passthrough` `Route`** if F5 already points to your OpenShift Ingress Router VIPs or if you will exceed **64 hostnames** and want horizontal `Gateway` sharding (`shared-gw-01`, `shared-gw-02`) behind **one unchanging F5 VIP** with zero F5 team tickets.
> - **Skip the OpenShift `Route`** if you have MetalLB / BGP / dedicated `NodePort` wiring from F5 straight to `shared-gw-istio` and either stay under 64 hostnames per F5 VIP or steer shards on F5 via SNI.

---

## 4. Two Certificate Ownership Models (Platform-Owned vs. Team-Owned)

Every hostname on `shared-gw` gets its own Venafi `Certificate` (`cert-manager.io/v1`) and Kubernetes TLS `Secret`. You can choose who owns that `Certificate` on a **per-application basis**:

### Model 4A — Platform-Owned Certificate in `gw-ingress` *(Simplest)*
The `Certificate` and its TLS `Secret` live in `gw-ingress` alongside `shared-gw`. Application teams never see private keys and only manage `HTTPRoute` in their own namespace.

### Model 4B — Team-Owned Certificate in the App Namespace + `ReferenceGrant`
The `Certificate` and TLS `Secret` live in the **application team's own namespace** (`payments`). A `ReferenceGrant` in `payments` authorizes `Gateway/shared-gw` in `gw-ingress` to read **only** that specific TLS `Secret`.

```mermaid
flowchart LR
    subgraph AppNS["App Namespace: payments"]
        Cert["Venafi Certificate (payments-tls)"] -->|"Issues"| Sec["Secret: payments-tls"]
        RG["ReferenceGrant (allow-shared-gw-tls)"] -.->|"Permits read of payments-tls"| Sec
        HTTPRoute["HTTPRoute (payments-route)"]
    end

    subgraph GWNS["Platform Namespace: gw-ingress"]
        GW["Gateway: shared-gw (Listener: payments)"]
    end

    GW -->|"certificateRefs (cross-ns)"| Sec
    HTTPRoute -->|"parentRefs (sectionName: payments)"| GW
```

---

## 5. Complete Kubernetes & GitOps Manifests

### 5.1 Platform Namespace (`gw-ingress`): Shared `Gateway` + Passthrough `Route`

> [!NOTE]
> Rather than hand-editing `Gateway` YAML for every onboarding, render `listeners` and `Route`s from a single `hosts:` list in Helm `values.yaml` (as implemented in `charts/gateway-cert-lab`). Adding an application becomes a 4-line GitOps Pull Request (or an automated RHDH Golden Path PR step).

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: gw-ingress
  labels:
    # Enrolls the Gateway proxy in Sail Operator discoverySelector so shared-gw
    # speaks HBONE STRICT mTLS to Ambient application pods
    istio-discovery: enabled
---
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: shared-gw
  namespace: gw-ingress
spec:
  gatewayClassName: istio
  listeners:
    # --- Host 1: Platform-owned cert in gw-ingress ---
    - name: orders-https
      port: 443
      protocol: HTTPS
      hostname: orders.example.com
      tls:
        mode: Terminate
        certificateRefs:
          - kind: Secret
            name: orders-venafi-tls
            namespace: gw-ingress
      allowedRoutes:
        namespaces:
          from: Selector
          selector:
            matchLabels:
              kubernetes.io/metadata.name: orders

    # --- Host 2: Team-owned cert in `payments` namespace (via ReferenceGrant) ---
    - name: payments-https
      port: 443
      protocol: HTTPS
      hostname: payments.example.com
      tls:
        mode: Terminate
        certificateRefs:
          - kind: Secret
            name: payments-venafi-tls
            namespace: payments
      allowedRoutes:
        namespaces:
          from: Selector
          selector:
            matchLabels:
              kubernetes.io/metadata.name: payments
---
# Needed ONLY in Option A (when F5 forwards :443 to OpenShift Ingress Router)
apiVersion: route.openshift.io/v1
kind: Route
metadata:
  name: payments-passthrough
  namespace: gw-ingress
spec:
  host: payments.example.com
  port:
    targetPort: 443
  tls:
    termination: passthrough
    insecureEdgeTerminationPolicy: Redirect
  to:
    kind: Service
    name: shared-gw-istio
    weight: 100
```

### 5.2 Application Namespace (`payments`): Venafi `Certificate`, `ReferenceGrant` & `HTTPRoute`

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: payments
  labels:
    istio-discovery: enabled
    istio.io/dataplane-mode: ambient
---
# Included in `payments` when using Model 4B (Team-Owned Certificate)
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: payments-venafi-cert
  namespace: payments
spec:
  secretName: payments-venafi-tls
  commonName: payments.example.com
  dnsNames:
    - payments.example.com
  issuerRef:
    kind: ClusterIssuer
    name: enterprise-venafi-issuer
---
# Grants `Gateway/shared-gw` in `gw-ingress` read access to TLS Secrets in `payments`
apiVersion: gateway.networking.k8s.io/v1beta1
kind: ReferenceGrant
metadata:
  name: allow-shared-gw-tls
  namespace: payments
spec:
  from:
    - group: gateway.networking.k8s.io
      kind: Gateway
      namespace: gw-ingress
  to:
    - group: ""
      kind: Secret
      name: payments-venafi-tls
---
# Application routing rules owned by the `payments` team
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: payments-route
  namespace: payments
spec:
  parentRefs:
    - group: gateway.networking.k8s.io
      kind: Gateway
      name: shared-gw
      namespace: gw-ingress
      sectionName: payments-https
  hostnames:
    - payments.example.com
  rules:
    - matches:
        - path:
            type: PathPrefix
            value: /
      backendRefs:
        - name: payments-svc
          port: 8080
```

---

## 6. Built-In Multi-Tenant Security & Fault Isolation

Every behaviour below has been empirically tested on OpenShift 4.20 + OSSM 3.4 in `charts/gateway-cert-lab`:

| Security / Reliability Property | How This Model Enforces It |
| :--- | :--- |
| **Native Hostname Hijack Prevention** | Each listener binds `hostname: <app>.example.com` **and** `allowedRoutes` matching `kubernetes.io/metadata.name: <app-ns>`. If namespace `intruder` creates an `HTTPRoute` claiming `orders.example.com`, Istio rejects it natively with `Accepted=False` (`NotAllowedByListeners`). |
| **Zero Default / Fallback Certificate Exposure** | Clients connecting by raw IP or with an unknown SNI receive an immediate TLS handshake rejection — Envoy never serves another tenant's certificate as a default fallback. |
| **Broken Certificate Blast-Radius Isolation** | If one application's Venafi renewal fails, **only that single listener** marks `Programmed=False (InvalidCertificateRef)`. All other 59 listeners on `shared-gw` continue serving traffic and rotating certificates normally *(as long as `Certificate`s share the same Argo CD sync wave as `Gateway` rather than an earlier blocking wave)*. |
| **Zero-Downtime Key Rotation** | When `cert-manager` renews `payments-venafi-tls`, Istio streams the updated keypair to `shared-gw` via SDS within seconds — **no Envoy pod restart** and zero dropped connections on any tenant. |

---

## 7. Scaling Past 64 Hostnames & Migrating to `ListenerSet` (OCP 4.23+)

### 7.1 Scaling Past the 64-Listener Limit Today (OCP 4.20–4.22)
Upstream Kubernetes Gateway API validates `maxItems: 64` on `Gateway.spec.listeners`.
- In your Helm `hosts:` catalogue chart, group hosts in batches of **50–60** per `Gateway` (`shared-gw-01`, `shared-gw-02`, or domain-aligned gateways such as `payments-shared-gw`, `retail-shared-gw` in `gw-ingress`).
- Each host's `passthrough` OpenShift `Route` points its `spec.to.name` to the corresponding `shared-gw-<shard>-istio` `Service`.
- **External DNS and F5 VIPs never change**, because every shard sits behind the same OpenShift Ingress Router VIP.

### 7.2 Seamless Evolution to `ListenerSet` on OpenShift 4.23+
Once the cluster upgrades to **OpenShift 4.23+**, OpenShift bundles **Gateway API `v1.5.1`**, which installs the standard `ListenerSet` (`gateway.networking.k8s.io/v1`) CRD supported by OSSM 3 (`gatewayClassName: istio`):
1. Add `spec.allowedListeners` once on `shared-gw`.
2. Move each app's listener block from the central `hosts:` list into a `ListenerSet` CR directly inside the app team's namespace (removing even the `ReferenceGrant`, since `ListenerSet` and the Venafi `Secret` live in the same namespace).
3. Neither F5, DNS, Venafi `Certificate`s, nor the `passthrough` `Route`s require any cutover or IP change.
