# Preparación del despliegue por ambiente

La plantilla `github-oidc.yaml` crea un rol de GitHub Actions y un bucket privado y versionado de artefactos para un ambiente. Un administrador aplica este stack por separado del producto en `us-east-1`. CloudFormation conserva el bucket cuando se elimina el stack de preparación.

El rol confía en el proveedor OIDC de GitHub instalado en la cuenta, en la audiencia `sts.amazonaws.com` y en el sujeto exacto del repositorio y el ambiente. El 3 de diciembre de 2026 la API de GitHub confirmó `use_default=true`, `use_immutable_subject=true` y el prefijo `repo:LynxPardelle@74871143/citatrama@1464552666`. El Environment de GitHub restringe las ramas que pueden solicitar ese sujeto. La lectura siguiente comprueba la configuración pública de claims sin emitir un token.

```powershell
gh api repos/LynxPardelle/citatrama/actions/oidc/customization/sub --jq '{use_default,use_immutable_subject,sub_claim_prefix}'
```

**Permisos del workflow.** El rol puede escribir y leer el prefijo `packages/` del bucket de su ambiente, preparar el cambio del stack raíz con el rol ejecutor designado, utilizar la transformación SAM, examinar o ejecutar cambios del stack y seguir eventos del stack raíz e hijos. La delegación `iam:PassRole` admite exclusivamente el rol de ese ambiente y el servicio CloudFormation. Los nombres exactos de acciones, condiciones y recursos están en la política `Release` de la plantilla.

**Rol ejecutor de CloudFormation.** El administrador verifica que la cuenta ya tenga el proveedor OIDC con la audiencia indicada y un rol `citatrama-<ambiente>-cfn-execution` confiado a `cloudformation.amazonaws.com`. La plantilla acepta la ruta IAM existente mediante `ExecutionRolePath`, que por defecto es `/`. El bucket permite a ese rol leer versiones de artefactos en `packages/`. Los permisos de aprovisionamiento del ejecutor se revisan en la cuenta antes de usarlo. Cubren el stack y sus tres stacks hijos, Lambda e IAM de ejecución, API Gateway, Logs, DynamoDB, S3, SQS y EventBridge, además de Cognito, ACM, CloudFront y Route 53. La política DNS debe limitar escritura a la zona, nombres de alias del ambiente y CNAME de validación ACM correspondiente. Los roles que pueda pasar el ejecutor deben ser roles de runtime del producto y su ambiente. Los identificadores de algunos recursos se asignan durante el primer despliegue. La plantilla de CI no concede al ejecutor permisos de aprovisionamiento.

Con el perfil administrativo de la cuenta y el ambiente elegidos, el procedimiento reproducible utiliza siempre el mismo nombre de stack. Este ejemplo prepara desarrollo.

```powershell
$stage = 'development'
$region = 'us-east-1'
$account = aws sts get-caller-identity --query Account --output text
aws iam get-open-id-connect-provider --open-id-connect-provider-arn "arn:aws:iam::${account}:oidc-provider/token.actions.githubusercontent.com" --query ClientIDList
aws iam get-role --role-name "citatrama-$stage-cfn-execution" --query Role.Arn
aws cloudformation deploy --region $region --stack-name "ci-citatrama-$stage" --template-file infra/ci/github-oidc.yaml --parameter-overrides "Stage=$stage" --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset
aws cloudformation describe-stacks --region $region --stack-name "ci-citatrama-$stage" --query 'Stacks[0].Outputs'
```

En cada GitHub Environment, `AWS_DEPLOY_ROLE_ARN` usa `WorkflowRoleArn`, `AWS_CFN_ROLE_ARN` usa `ExecutionRoleArn`, `AWS_ARTIFACT_BUCKET` usa `ArtifactsBucket` y `AWS_REGION` usa `us-east-1`. SAM debe recibir `--s3-bucket`, `--s3-prefix packages` y `--role-arn`. La variable del repositorio `ENABLE_AWS_DEPLOY` controla si se ejecuta el job. Un despliegue de desarrollo desde su rama protegida comprueba la federación y los permisos efectivos. Retirar un artefacto histórico puede impedir recuperar versiones anteriores.

La referencia oficial describe el formato de sujeto inmutable y los parámetros de SAM. [GitHub OIDC](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims) · [AWS SAM deploy](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-cli-command-reference-sam-deploy.html).
