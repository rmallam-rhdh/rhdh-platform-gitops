# ${{ values.appName }}

${{ values.appDescription }}

- **Bitbucket Repository:** `https://${{ values.bitbucketHost }}/projects/${{ values.bitbucketProject }}/repos/${{ values.appName }}/browse`
- **Owner:** `${{ values.ownerGroup }}`
- **Dev Spaces User Namespace:** `${{ values.workspaceNamespace }}`
- **Launch in OpenShift Dev Spaces:** [${{ values.devSpacesBaseUrl }}](${{ values.devSpacesBaseUrl }}#https://${{ values.bitbucketHost }}/scm/${{ values.bitbucketProject | lower }}/${{ values.appName }}.git?new&devfilePath=devfile.yaml&namespace=${{ values.workspaceNamespace }})
