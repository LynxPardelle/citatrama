# Ambientes y promoción

| Ambiente GitHub | Rama exacta | Stack |
| --- | --- | --- |
| development | development | citatrama-development |
| testing | testing | citatrama-testing |
| production | main | citatrama-production |

El cambio entra en development. Se promueve por PR development → testing → main usando merge commits. Testing y main requieren zoo/ci y zoo/promotion/testing o zoo/promotion/production. Los tres carriles bloquean borrado y force push; no hay bypass configurado.

El control de origen usa pull_request_target de metadatos exclusivamente, sin checkout ni ejecución del código del PR. Comprueba la rama de origen y el ID del mismo repositorio. CI usa pull_request con permisos de lectura y no obtiene credenciales AWS.

Se conserva el modelo de cero aprobaciones obligatorias de la primera ronda para que un propietario individual pueda promover. Estas reglas exigen PR, origen y pruebas; no acreditan revisión humana independiente. El administrador puede modificar las reglas. development admite integración directa y PR desde feature.

## Entrega de CitaTrama en AWS

El deploy está desactivado por defecto: sólo se habilita con ENABLE_AWS_DEPLOY=true como variable de repositorio después de configurar y probar los ambientes. AWS_DEPLOY_ROLE_ARN, AWS_CFN_ROLE_ARN, AWS_ARTIFACT_BUCKET y AWS_REGION son variables de cada GitHub Environment; no se almacenan claves AWS de larga duración. El rol debe aceptar OIDC aud=sts.amazonaws.com y sub=repo:LynxPardelle@74871143/citatrama@1464552666:environment:<ambiente>, limitado a su stack y recursos.

CI construye Angular SSR, el servicio de consultas y el paquete SAM completo. El job de despliegue descarga el artefacto de ese mismo SHA, comprueba la rama y el ambiente y aplica el stack en us-east-1. El smoke público verifica el HTML, un bundle JavaScript, salud, configuración Cognito y la exigencia de identidad en una ruta privada. Los certificados ACM se validan en la zona pública de lynxpardelle.com mediante DNS. El modelo de pago permanece sin configurar al crear un ambiente.

| Ambiente | Sitio configurado |
| --- | --- |
| development | citatrama-dev.lynxpardelle.com |
| testing | citatrama-test.lynxpardelle.com |
| production | citatrama.lynxpardelle.com |

El [bootstrap de entrega](../infra/ci/README.md) define la confianza OIDC, los permisos sobre los artefactos y la separación entre rol de CI y rol de ejecución de CloudFormation.

## Verificación y reversión

La primera beta se publica con la sesión AWS del operador. El operador prepara un change set por ambiente, confirma la cuenta, la región, la zona, el parámetro `Stage`, el valor de `ModelArn`, las acciones y el paquete que pasó CI. Se ejecuta primero desarrollo. El dominio debe pasar `node tools/check-site.mjs development https://citatrama-dev.lynxpardelle.com`. Testing repite esa verificación y añade el [ensayo de dos organizaciones](ENSAYO-TESTING.md). Producción recibe el mismo paquete tras ese ensayo. La [evidencia](VERIFICACION.md) registra de forma separada el despliegue del operador y el estado del job automático de GitHub.

En una actualización posterior, revisa el change set también en busca de reemplazos o eliminaciones de datos, identidades y DNS. Si un cambio de aplicación falla después de publicarse, vuelve a empaquetar la versión anterior verificada, revisa el cambio del ambiente y repite el smoke público. El bucket y la tabla conservan sus datos. Un problema de contenido se resuelve retirando la fuente y publicando una revisión con el conjunto de documentos aprobado.

Revisar Settings → Rules → Rulesets y Settings → Environments antes de promover. La evidencia de esta preparación se guarda en docs/VERIFICACION.md. Para revertir: commit de revert en development y promoción por testing y main, sin borrar ni reescribir los carriles. Tablas y buckets tienen retención; revertir código no revierte datos.

[Rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets) · [OIDC en AWS](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws)

## Estado de la preparación

Las reglas remotas y los ambientes están activos. CI automático por push pasó y el gate negativo de procedencia se verificó con un evento pull_request_target. Ver [verificación](VERIFICACION.md) y [eventos de Actions](ACTIONS-EVENTOS.md). La cadena válida se comprueba mediante PR y checks obligatorios, conservando los resultados en el historial de GitHub.

## Checks que habilitan un PR

Las promociones requieren resultados de eventos genuinos push/pull_request/pull_request_target del commit correspondiente. Una ejecución workflow_dispatch permite revisar CI, pero no sustituye un check obligatorio de PR. Ante un evento pendiente, conservar las reglas y verificar la asociación del check con la revisión actual antes de fusionar.

[Evaluación de checks obligatorios](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks#checks-from-some-workflow-jobs-are-not-evaluated).

## Ventanas de pruebas con SQS

El lector de IngestionQueue queda pausado en development. En testing y production se mantiene activo. Los objetos y mensajes siguen sujetos a las políticas de retención, por lo que debe abrirse la ventana antes de cargar datos.

1. Confirmar el ambiente, la cuenta y la región. Obtener la cola del stack y verificar en Lambda que el origen SQS y la función correspondan al mismo ambiente.
2. Antes de la prueba, habilitar temporalmente esa asociación en la consola de Lambda. Esperar a que su estado sea Enabled y probar con datos sintéticos.
3. Al terminar, bloquear nuevas cargas de prueba y verificar que no haya mensajes pendientes, en vuelo o con retraso ni fallos por resolver en la cola de mensajes fallidos. Deshabilitar la asociación y comprobar el estado Disabled. No esperar al siguiente despliegue para restaurarlo porque CloudFormation puede omitir recursos sin cambios.
