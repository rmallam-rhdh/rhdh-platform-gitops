{{- define "app.name" -}}
{{- default .Release.Name .Values.name | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "app.labels" -}}
app.kubernetes.io/name: {{ include "app.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: acme-platform
app.kubernetes.io/managed-by: idp-service-chart
platform.idp/app-id: {{ .Values.appId | default "APP-1000" | quote }}
backstage.io/kubernetes-id: {{ include "app.name" . }}
{{- end }}

{{- define "app.fqdn" -}}
{{- printf "%s.%s.svc.cluster.local" (include "app.name" .) .Release.Namespace }}
{{- end }}

{{- define "app.meshHost" -}}
{{- $host := (((.Values.mesh).httpRoute).host | default "") | toString | trim -}}
{{- if not $host -}}
{{- fail "mesh.httpRoute.host must be explicitly set when mesh HTTPRoute (or default Certificate hostname) is enabled — no implicit clusterBaseDomain fallback." -}}
{{- end -}}
{{- $host -}}
{{- end }}

{{- define "app.tlsSecretName" -}}
{{- if ((.Values.tls).certificate).secretName }}
{{- .Values.tls.certificate.secretName }}
{{- else }}
{{- printf "%s-tls" .Release.Namespace }}
{{- end }}
{{- end }}

{{- define "app.waypointName" -}}
{{- default "waypoint" ((.Values.mesh).waypoint).name }}
{{- end }}

{{- define "app.gatewayNamespace" -}}
{{- $useShared := true -}}
{{- if hasKey .Values "useIdpSharedGateway" -}}
{{- $useShared = .Values.useIdpSharedGateway -}}
{{- end -}}
{{- if $useShared -}}
{{- $env := (.Values.environment | default "") | toString | trim -}}
{{- if not $env -}}
{{- fail "useIdpSharedGateway=true requires 'environment' (e.g. edev, nprd, prd) to build idp-shared-gateway-<environment>" -}}
{{- end -}}
{{- printf "idp-shared-gateway-%s" $env -}}
{{- else -}}
{{- $customNs := (((.Values.mesh).gateway).namespace | default "") | toString | trim -}}
{{- if not $customNs -}}
{{- fail "useIdpSharedGateway=false requires explicit 'mesh.gateway.namespace'" -}}
{{- end -}}
{{- $customNs -}}
{{- end -}}
{{- end }}

{{- define "app.gatewayName" -}}
{{- $useShared := true -}}
{{- if hasKey .Values "useIdpSharedGateway" -}}
{{- $useShared = .Values.useIdpSharedGateway -}}
{{- end -}}
{{- if $useShared -}}
{{- default "shared-gw" ((.Values.mesh).gateway).name | toString | trim -}}
{{- else -}}
{{- $customName := (((.Values.mesh).gateway).name | default "") | toString | trim -}}
{{- if not $customName -}}
{{- fail "useIdpSharedGateway=false requires explicit 'mesh.gateway.name'" -}}
{{- end -}}
{{- $customName -}}
{{- end -}}
{{- end }}

{{- define "app.gatewayRef" -}}
{{- printf "%s/%s" (include "app.gatewayNamespace" .) (include "app.gatewayName" .) }}
{{- end }}

{{- define "app.automountServiceAccountToken" -}}
{{- $sa := .Values.serviceAccount | default dict -}}
{{- if and (hasKey $sa "automountServiceAccountToken") (not (kindIs "invalid" $sa.automountServiceAccountToken)) -}}
{{- $sa.automountServiceAccountToken | toString -}}
{{- else if ((.Values.rbac).enabled) -}}
true
{{- else -}}
false
{{- end -}}
{{- end }}

{{- define "app.vaultAuthName" -}}
{{- $auth := ((.Values.vault).auth) | default dict -}}
{{- default (printf "%s-vault-auth" (include "app.name" .)) $auth.name | trunc 63 | trimSuffix "-" -}}
{{- end }}

{{- define "app.vaultSecretDestName" -}}
{{- $dest := (.item.destination | default dict) -}}
{{- if $dest.secretName -}}
{{- $dest.secretName -}}
{{- else -}}
{{- printf "%s-%s" (include "app.name" .root) .item.name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end }}
