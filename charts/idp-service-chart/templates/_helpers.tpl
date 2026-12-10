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
{{- if (.Values.mesh.httpRoute).host }}
{{- .Values.mesh.httpRoute.host }}
{{- else if .Values.mesh.host }}
{{- .Values.mesh.host }}
{{- else }}
{{- printf "%s.%s" .Release.Namespace .Values.clusterBaseDomain }}
{{- end }}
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

{{- define "app.gatewayTier" -}}
{{- if .Values.environment -}}
{{- .Values.environment | toString | trim -}}
{{- else if regexMatch "-(edev|dev)$" .Release.Namespace -}}
edev
{{- else if regexMatch "-(nprd|uat|sit)$" .Release.Namespace -}}
nprd
{{- else if regexMatch "-(prd|prod)$" .Release.Namespace -}}
prd
{{- end -}}
{{- end }}

{{- define "app.gatewayNamespace" -}}
{{- if ((.Values.mesh).gateway).namespace -}}
{{- .Values.mesh.gateway.namespace | toString | trim -}}
{{- else -}}
{{- $prefix := default "idp-shared-gateway" ((.Values.mesh).gateway).namespacePrefix | toString | trim -}}
{{- $tier := include "app.gatewayTier" . -}}
{{- if $tier -}}
{{- printf "%s-%s" $prefix $tier -}}
{{- else -}}
{{- $prefix -}}
{{- end -}}
{{- end -}}
{{- end }}

{{- define "app.gatewayName" -}}
{{- default "shared-gw" ((.Values.mesh).gateway).name | toString | trim -}}
{{- end }}

{{- define "app.gatewayRef" -}}
{{- printf "%s/%s" (include "app.gatewayNamespace" .) (include "app.gatewayName" .) }}
{{- end }}
