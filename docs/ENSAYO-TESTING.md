# Ensayo de dos organizaciones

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

1. Autoriza una fuente sintética nueva mediante `POST /sources` en la base de ensayo y conserva su formulario sin subir el archivo todavía. Sobre **esa única fila de prueba** aplica una actualización condicional de DynamoDB que cambie `awaiting` a `processing`, con `leaseOwner=qa-<marca>` y `leaseUntil` 30 minutos en el futuro. Exige en la condición el estado previo, el checksum sintético y la ausencia de `sourceRevisionId`. Así se simula que un proceso anterior sostiene la concesión, antes de conocer la versión.
2. Envía el formulario antes de que expire y anota el version ID que devuelve S3. Conserva los tiempos configurados para la cola. El worker no puede adquirir la concesión simulada y SQS enviará el mensaje a la DLQ tras cinco recepciones. Verifica que el mensaje de la DLQ es el evento de ese bucket, clave y versión exacta. Devuelve su visibilidad enseguida si lo inspeccionas con `ReceiveMessage`.
3. Libera **solo la concesión simulada** con una actualización condicional que exija `status=processing`, el mismo `leaseOwner` y la ausencia de `sourceRevisionId`. Restaura `awaiting` y elimina los dos campos de concesión. En las colas de ese stack exclusivo inicia `aws sqs start-message-move-task --source-arn <ARN-DLQ> --destination-arn <ARN-cola-ingesta> --max-number-of-messages-per-second 1`. Registra el resultado de `list-message-move-tasks`.
4. Verifica `ready`, el version ID exacto, `artifactKey` y `artifactSha256` en la fuente. Reenvía una copia del mismo cuerpo a la cola de ingesta y coteja que se conserve la referencia del artefacto y el valor de `META.sourceEpoch`. Retira la fuente con su ruta de administración. Conserva IDs y checksums como evidencia. El estado de un mensaje en la DLQ por sí solo no acredita su procesamiento posterior.
