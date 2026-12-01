{{- define "smgw.hostname" -}}
{{- if .host.hostname -}}
{{- .host.hostname -}}
{{- else -}}
{{- printf "%s.%s" .host.name .root.Values.clusterBaseDomain -}}
{{- end -}}
{{- end -}}

{{- define "smgw.tlsSecretName" -}}
{{- if .host.tlsSecretName -}}
{{- .host.tlsSecretName -}}
{{- else -}}
{{- printf "%s-tls" .host.namespace -}}
{{- end -}}
{{- end -}}
