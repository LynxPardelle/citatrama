# Ensayo de dos organizaciones

## Ejecución con identidades efímeras

Con el stack `citatrama-testing` desplegado en `us-east-1` y un rol de operación de ese ambiente, el runner prepara dos identidades y ejecuta el recorrido completo. Usa Node 24 y el lockfile del runner desde la raíz del repositorio.

```sh
npm --prefix tools/pilot-identity ci
node tools/pilot-identity/node_modules/playwright/cli.js install chromium --only-shell
node --test tools/pilot-identity/identity.test.mjs
node tools/pilot-identity/index.mjs
```

Con `node tools/pilot-identity/index.mjs --verify-quota`, la primera organización temporal dispone de una consulta. El ensayo consume esa solicitud, exige HTTP 429 al usar otra clave y comprueba que repetir la primera devuelve la respuesta original sin cambiar el contador. El resultado incluye los contadores observados.

Las tres primeras órdenes preparan el navegador y verifican la lógica localmente. En Linux, si faltan bibliotecas del sistema, el instalador de Playwright admite `install --with-deps chromium --only-shell`. La última orden ejecuta el ensayo contra AWS. El SDK usa la sesión o el perfil de testing del proceso. El rol necesita `cloudformation:DescribeStacks` y `DescribeStackResource` para el stack, `cognito-idp:DescribeUserPoolClient`, `AdminCreateUser`, `AdminSetUserPassword`, `AdminGetUser` y `AdminDeleteUser` en su pool, y `dynamodb:PutItem` y `DeleteItem` en su tabla. El sitio recibe únicamente los permisos ordinarios de los usuarios de prueba.

El runner resuelve pool, cliente y tabla a partir del stack y coteja el host, health, callback y configuración OAuth publicados antes de crear usuarios. Crea direcciones de `citatrama.invalid` con mensajería `SUPPRESS` y una organización y base por identidad. Registra perfiles, membresías y política extractiva en una transacción por organización que exige claves libres. Abre una sesión privada de Chromium por identidad y canjea el código de Cognito mediante PKCE S256. Los tokens se pasan directamente al ensayo en memoria.

La limpieza intenta eliminar las filas de administración creadas incluso si falla el recorrido. Cada eliminación comprueba el identificador aleatorio del ensayo. Antes de eliminar un usuario, coteja correo, marcador y sujeto con Cognito. La salida correcta identifica la organización A, su base y su revisión para el ensayo de recuperación. Los registros de consulta, consumo, revisión y objetos permanecen como evidencia sintética. Si el proceso termina abruptamente o la limpieza devuelve error, usa el ID de ensayo para localizar los dos correos `pilot-<ID>-a@citatrama.invalid` y `pilot-<ID>-b@citatrama.invalid` y verifica el marcador `pilotRun` de cada fila antes de retirarla.

## Ejecución con cuentas ya preparadas

Ejecuta `node tools/pilot-acceptance.mjs` con Node 24 desde la raíz. `--help` muestra el contrato. El destino está fijado en `https://citatrama-test.lynxpardelle.com` y el primer paso comprueba que el endpoint de salud devuelve `testing`. El comando requiere un stack de pruebas desplegado, dos cuentas Cognito de prueba y estas variables en el proceso.

| Variable | Valor |
| --- | --- |
| `PILOT_TOKEN_A`, `PILOT_TOKEN_B` | Access tokens distintos del cliente Cognito de testing, con scope `openid`. Entrégalos al proceso mediante el mecanismo de secretos del ambiente. |
| `PILOT_BASE_A`, `PILOT_BASE_B` | Identificadores distintos con prefijo `pilot-qa-`, por ejemplo `pilot-qa-ambar` y `pilot-qa-jade`. |

Cada identidad debe pertenecer a una organización distinta, con rol administrador únicamente sobre su propia base de ensayo. En la tabla de testing, el registro `pk=SUBJECT#<sub>, sk=PROFILE` asigna `tenantId`. El perfil A también requiere `usageRole=admin`. El registro `pk=TENANT#<tenantId>#MEMBER#<sub>, sk=KB#<baseId>` contiene `status=active` y `role=admin`. No crees membresías cruzadas entre las dos bases. En ambas organizaciones configura la política de prueba `pk=TENANT#<tenantId>, sk=POLICY` con los siguientes atributos de ejemplo.

```json
{
  "version": "synthetic-1", "mode": "extractive",
  "dailyIngestionBytes": 65536, "maxRequests": 30,
  "dailyInputTokens": 0, "dailyOutputTokens": 0, "dailyMicroUsd": 0,
  "maxInputTokens": 0, "maxOutputTokens": 0,
  "inputMicroUsdPerMillion": 0, "outputMicroUsdPerMillion": 0
}
```

Usa organizaciones y bases dedicadas y ejecuta el ensayo sin otras consultas simultáneas en A. La prueba compara los contadores del día UTC. La base A puede estar vacía o contener únicamente fuentes ya retiradas de ensayos anteriores.

El ensayo verifica acceso legítimo y rechazo cruzado, crea un documento sintético, repite la reserva de carga, envía el formulario firmado a S3 y espera hasta tres minutos a que el worker indique `ready`. Publica una revisión, comprueba que un intento sobre el puntero anterior devuelve conflicto, formula una pregunta y verifica una sola solicitud sin tokens ni costo de modelo. Abre el fragmento citado, comprueba su aislamiento, retira la fuente y exige que la cita deje de abrirse y que el reintento de la misma pregunta se abstenga. Al salir intenta retirar la fuente incluso si falla una comprobación. El índice, la revisión, los registros de consumo y los objetos versionados permanecen en los recursos de testing.

Un resultado correcto imprime el ambiente y el ID de revisión. Registra esa salida junto al SHA desplegado, stack y fecha en el acta del ensayo. Las pruebas en memoria de este repositorio ejercitan el mismo recorrido con los handlers de aplicación y registros sintéticos.

## Recuperar el índice publicado

Después del ensayo anterior, usa un perfil AWS de lectura de testing y define `PILOT_TENANT_A`, `PILOT_BASE_A` y `PILOT_REVISION_ID` con la organización sintética, la base A y la revisión que imprimió el runner. Ejecuta `node tools/recovery-drill.mjs`. El comando usa AWS CLI, resuelve tabla y bucket desde CloudFormation, coteja el puntero publicado y el checksum de la revisión en DynamoDB y verifica que pertenece al documento sintético esperado. Busca una versión conservada de la clave de índice, recupera una copia temporal y aplica el mismo validador de ámbito, fragmentos y SHA-256 que la Lambda de consulta. Al terminar elimina la copia local. El resultado incluye stack, revisión, version ID de S3 y checksum. Este ensayo verifica la recuperación del artefacto sin escribir en AWS. La restitución del servicio después de perder una tabla entera requiere un ensayo adicional de recuperación puntual de DynamoDB en una tabla aislada.

## Verificar el reenvío de la DLQ

La prueba local `node --test tools/recovery-drill.test.mjs` inyecta cinco fallos transitorios, conserva el cuerpo del evento y vuelve a enviarlo después de que venza la concesión. Comprueba que el worker acepta la versión original exactamente una vez frente a otra entrega duplicada. La segunda prueba corrompe una copia del índice y comprueba que solo se acepta una versión retenida con el checksum y el ámbito publicados.

Para acreditar el transporte real en AWS, usa un stack **testing exclusivo para datos sintéticos**, sin otros productores ni consumidores de la cola durante el ensayo. Las dos colas deben estar vacías al inicio. Conserva el stack ID, el SHA desplegado y una marca única de ensayo.

El runner `node tools/pilot-identity/dlq.mjs --run-exclusive-testing` ejecuta el procedimiento siguiente después de las pruebas normales de API y UI. Usa las mismas dependencias y el navegador del runner de identidad. Comprueba que el pool esté vacío, que haya un único mapping habilitado hacia el worker esperado, que la DLQ carezca de mapping y que no haya movimientos activos. Crea una identidad sintética temporal y una sola fuente marcada. Con visibilidad de 210 segundos y cinco recepciones, reserva aproximadamente 25 a 35 minutos para el recorrido y las métricas. El resultado comprueba un movimiento, la versión exacta, el checksum y la época de la fuente, y el consumo del duplicado mediante la métrica de borrados de SQS en una ventana propia. Al final intenta retirar la fuente y limpiar los registros de identidad aun si falla una comprobación.

Además de los permisos operativos de la prueba de identidad, el rol necesita leer el pool y las asignaciones Lambda, consultar métricas de CloudWatch y leer atributos y tareas de las dos colas. En la DLQ debe poder recibir el mensaje de ensayo, devolver inmediatamente su visibilidad e iniciar el reenvío. SQS exige los permisos subyacentes de redrive, incluido borrar el mensaje movido. El runner envía a la cola de ingesta una copia verificada del mismo evento. Para la tabla de testing necesita lectura y actualizaciones condicionales de la concesión de esa fuente. Si S3 no devuelve el ID de versión en la carga, comprueba ese original con `HeadObject`. Usa un rol de operación de testing y conserva los logs del ensayo con el identificador, las fases y los tiempos.

1. Autoriza una fuente sintética nueva mediante `POST /sources` en la base de ensayo y conserva su formulario sin subir el archivo todavía. Sobre **esa única fila de prueba** aplica una actualización condicional de DynamoDB que cambie `awaiting` a `processing`, con `leaseOwner=qa-<marca>` y `leaseUntil` 30 minutos en el futuro. Exige en la condición el estado previo, el checksum sintético y la ausencia de `sourceRevisionId`. Así se simula que un proceso anterior sostiene la concesión, antes de conocer la versión.
2. Envía el formulario antes de que expire y anota el version ID que devuelve S3. Conserva los tiempos configurados para la cola. El worker no puede adquirir la concesión simulada y SQS enviará el mensaje a la DLQ tras cinco recepciones. Verifica que el mensaje de la DLQ es el evento de ese bucket, clave y versión exacta. Devuelve su visibilidad enseguida si lo inspeccionas con `ReceiveMessage`.
3. Libera **solo la concesión simulada** con una actualización condicional que exija `status=processing`, el mismo `leaseOwner` y la ausencia de `sourceRevisionId`. Restaura `awaiting` y elimina los dos campos de concesión. En las colas de ese stack exclusivo inicia `aws sqs start-message-move-task --source-arn <ARN-DLQ> --destination-arn <ARN-cola-ingesta> --max-number-of-messages-per-second 1`. Registra el resultado de `list-message-move-tasks`.
4. Verifica `ready`, el version ID exacto, `artifactKey` y `artifactSha256` en la fuente. Reenvía una copia del mismo cuerpo a la cola de ingesta y coteja que se conserve la referencia del artefacto y el valor de `META.sourceEpoch`. Retira la fuente con su ruta de administración. Conserva IDs y checksums como evidencia. El estado de un mensaje en la DLQ por sí solo no acredita su procesamiento posterior.

El 4 de diciembre de 2026 UTC, el ensayo `f753709a-6d5a-42a3-849b-99aa5e2a8c46` registró cinco recepciones en el stack de testing `80b5fe70-ef7c-11f1-9a28-0ea9e97d0e13` entre 01:04 y 01:18. A las 01:23 el mensaje llegó a la DLQ con la clave y versión esperadas. La tarea de reenvío terminó `COMPLETED`; al volver a consultar SQS constaban un mensaje previsto y uno movido. La fuente `ae49905cd728732a2148c543c12d8e5f8ee46f28b716f3b46decc684ab1550c4` conservó la versión `S07HHynV1RLPm6wg.m6iAL84zDLUtvLf` y el artefacto `b41eba91a07d361a56c1971aa2e2180101cc95588f98c82a3790ece66332b78f` después de retirarla. El primer runner limpió la identidad y la fuente antes de enviar el duplicado porque el contador aproximado de SQS todavía no se había actualizado cuando apareció `COMPLETED`. La prueba de regresión reproduce esa secuencia. El runner actual vuelve a leer el contador y coteja los bytes del artefacto en S3; si el contador queda sin confirmar exige también evidencia de procesamiento de la cola por CloudWatch.
