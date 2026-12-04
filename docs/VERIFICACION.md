# Verificación de CitaTrama

## Primer despliegue de la beta

El primer despliegue se realizó con la sesión de operación autorizada en `us-east-1`. Los cambios se promovieron por los carriles del repositorio. El [CI posterior al merge en main](https://github.com/LynxPardelle/citatrama/actions/runs/47237963301) aprobó el SHA `351445d`. El paquete de aplicación de `3170f61` tiene el mismo contenido de `infra/`, `services/` y `web/` que esa versión de main. La plantilla original leída de cada uno de los tres stacks coincide exactamente con el texto UTF-8 del paquete. Su SHA-256, incluidos los saltos de línea finales, es `a289dd9153f29ba130476605f0b8fdfca7c9cef45b1090572acea0f88e4e0d0a`.

Desarrollo completó el change set `review-3170f61a9eca` del stack `citatrama-development`. El smoke sobre el dominio comprobó HTML con hidratación, un bundle JavaScript, salud, configuración de Cognito y rechazo de acceso anónimo a fuentes. Chrome abrió el formulario real de Cognito mediante PKCE desde la página de desarrollo y se verificaron la hidratación y el ancho móvil de 360 px. La cuenta conserva el modelo sin configurar. Cada ambiente usa su propio dominio, pool, almacenamiento y stack.

Una cuenta sintética de desarrollo recorrió el alta con contraseña temporal y envío suprimido, la vista previa de permisos, su aplicación y el reintento idempotente. En Chrome, Cognito pidió establecer una nueva contraseña. Angular abrió después la base autorizada. El operador retiró la cuenta y sus permisos al finalizar el ensayo `56e3d4d9-957c-45f6-8225-b1b407b73e86`.

### Producción

La [versión `v0.1.0-beta.1`](https://github.com/LynxPardelle/citatrama/releases/tag/v0.1.0-beta.1) identifica el commit de `main` cuyo código de aplicación está desplegado. La descarga de muestra publicada en la versión tiene el SHA-256 `358600b350f75e36d1cc08ee3c50d142750ec46158cda784a83da17b4dcdb2fa`. Los cambios posteriores de herramientas de ensayo y guías se promueven por los mismos carriles.

El stack `citatrama-production` completó el change set `beta-351445d` con el mismo paquete de aplicación que testing. Desde [el dominio de producción](https://citatrama.lynxpardelle.com) se verificaron renderizado de Angular en Lambda, hidratación, carga de JavaScript, salud `production` y HTTP 401 en una ruta privada sin credenciales. Chrome mostró el formulario de Cognito con PKCE S256 y retorno al dominio correcto. A 360 px la página cabía en pantalla. S3 tenía bloqueo de acceso público y versionado, DynamoDB tenía recuperación puntual y el pool aceptaba altas sólo por invitación. La Lambda de consultas tenía el modo extractivo.

El ensayo `c394c0a2-8b3b-43fb-86ca-cae6ffd2036c` comprobó el alta de una persona administradora de una base sintética, con envío de correo suprimido. La vista previa, la aplicación y el reintento del alta terminaron correctamente. Chrome completó el cambio de contraseña en Cognito y abrió la base con su sesión. Se eliminaron el usuario y los tres registros de acceso. Este ensayo verificó el primer acceso con una identidad temporal. La entrega de invitaciones a un buzón real se comprueba con el primer destinatario autorizado.

Con el [manual de muestra](beta/manual-de-muestra.txt), el ensayo de producción `63ec51d1-08e2-4825-8c2b-0652908c3547` ejercitó dos roles de una organización sintética en Chrome. La persona administradora cargó el archivo desde el navegador (S3 204, CORS del dominio) y publicó la revisión `423f26b5-9fb1-4441-8100-ce1f98f9173c`. La lectora abrió la cita sobre sincronización de la estación Bruma y obtuvo abstención ante la pregunta sobre baterías. La interfaz ocultó los controles de administración y la API rechazó con 403 el alta y el retiro de fuentes con esa identidad. La administradora retiró el documento. DynamoDB registró dos consultas, cero tokens y cero microdólares de inferencia. Las dos cuentas y sus cinco registros de acceso se eliminaron. La revisión, las versiones de muestra, los contadores y los registros de operación permanecen en el historial de esa base sintética.

### Pruebas en testing

El stack `citatrama-testing` completó el change set `beta-351445d`. El smoke público pasó en [el sitio de testing](https://citatrama-test.lynxpardelle.com). AWS confirmó el bloqueo de acceso público y versionado de S3, recuperación puntual en DynamoDB, Cognito por invitación y consultas en modo extractivo.

| Recorrido | Resultado observado |
| --- | --- |
| Dos organizaciones, ensayo `aecc31e8-8146-4aec-bef5-1fa23be3625e` | Dos identidades Cognito accedieron por PKCE. Las peticiones cruzadas recibieron 403. Un original pasó de S3 al worker y a la revisión `96625977-3325-4b48-8155-38b1216bf7f1`. La descarga firmada devolvió los bytes y el identificador de versión esperados. El reintento consumió una solicitud en total y cero tokens de modelo. Tras retirar la fuente, la cita devolvió 404 y repetir la pregunta produjo abstención. Se eliminaron las identidades. |
| Interfaz en Chrome, ensayo `96204749-4346-46f1-9874-4670e7d0b2ad` | Inicio de sesión, carga directa a S3 con CORS, ingesta, publicación, pregunta, apertura de fragmento y retiro desde la interfaz. A 360 px la vista cabía en pantalla. La fuente quedó retirada y se limpiaron la identidad y sus permisos de ensayo. |
| Recuperación del índice y del manifiesto | Se recuperó en modo lectura la versión S3 `jJWTVKtPU8y9a8Ab_rpuTDfEcwOG9fzV`. Su SHA-256, `d368d9263900a13ac44abc6cd689851c3d5a0f74972a0425d3d2cd4ce784e101`, coincidió con la revisión. Se restauró además la tabla DynamoDB al punto de las 01:13:38 UTC en una copia aislada. El puntero y la revisión recuperados coincidieron con esa versión de S3. Se confirmó la eliminación de la copia. [Acta de restauración](RESTAURAR-MANIFIESTO.md) |
| Límite diario, ensayo `87921f5d-abdf-4411-86b4-d808bb80ed53` | Con una consulta de presupuesto, una clave nueva recibió 429 después de consumirla. Reintentar la primera clave devolvió 200. El contador final fue una solicitud, cero tokens y cero microdólares de inferencia. |
| Reenvío de ingesta, ensayo `f753709a-6d5a-42a3-849b-99aa5e2a8c46` | Tras cinco recepciones, SQS envió el evento a la cola de mensajes fallidos. El reenvío terminó `COMPLETED` y el worker guardó el artefacto correspondiente a la versión original. La primera ejecución terminó antes de la comprobación adicional de un evento duplicado. El historial de los ensayos posteriores está adjunto a la [versión beta](https://github.com/LynxPardelle/citatrama/releases/tag/v0.1.0-beta.1). |

## Entrega del 3 de diciembre de 2026

En Node.js 24 se comprobó el recorrido sintético entre dos organizaciones, desde carga hasta retiro, con los handlers reales y adaptadores de prueba. El validador estructural, los límites de consulta y los reintentos tienen pruebas separadas. El conjunto extractivo recuperó la fuente esperada en 24 de 24 preguntas respondibles y se abstuvo en las otras 6 de 30. El ensayo usó cero inferencias.

El build Angular, las pruebas del navegador y el smoke del paquete SSR acreditan HTML hidratable, JavaScript y callback. El flujo visual se ensayó con identidad y API simuladas en Chrome a 1440 y 360 px. El ensayo transaccional con DynamoDB Local confirmó una sola reserva concurrente, la conciliación única y el rechazo al retirar la membresía. Las cuatro plantillas de aplicación y el bootstrap de CI pasaron cfn-lint 1.60.1 y SAM construyó las funciones y stacks anidados. Los nombres DNS figuran en los contratos de ambiente. La prueba contra Cognito, S3, colas y dominio desplegados se registra por separado.

### Promoción y preparación en AWS

La versión `3170f61` pasó por el [PR a testing](https://github.com/LynxPardelle/citatrama/pull/4) y el [PR a main](https://github.com/LynxPardelle/citatrama/pull/5). El [CI del merge en main](https://github.com/LynxPardelle/citatrama/actions/runs/47235396963) construyó el artefacto en Linux. La entrega de AWS estaba desactivada. El repositorio conserva el ID 1464552666 después de adoptar el nombre CitaTrama.

CloudFormation aceptó el paquete de desarrollo en `us-east-1`: change set `review-3170f61a9eca` del stack `citatrama-development`. Al revisarlo figuraban `CREATE_COMPLETE` y `AVAILABLE` con 24 altas en el stack raíz, incluidas tres aplicaciones anidadas. Esta evidencia corresponde a la preparación: el stack estaba en `REVIEW_IN_PROGRESS` y las URLs públicas aún carecían de despliegue. Los artefactos de la revisión se subieron al bucket de empaquetado SAM de la cuenta. El siguiente ensayo operativo ejecuta la versión en un ambiente autorizado y comprueba TLS, SSR, autenticación, uso de S3 y aislamiento de dos organizaciones.

## Base original del 19 de noviembre de 2026

Fecha: 2026-11-19.

- 14 pruebas Node de dominio, health, mapeo de ambientes y recorrido HTTP local aprobadas.
- 3 pruebas Angular de carga, fallo/reintento y respuesta inválida aprobadas.
- Build Angular production aprobado. Development y testing definidos por separado.
- Plantilla SAM validada con cfn-lint 1.60.1 sin hallazgos.
- Mapeo development/development, testing/testing y production/main comprobado; stacks separados.
- Dependencias web de producción: auditoría sin hallazgos; los cinco lockfiles resuelven el mismo conjunto de dependencias.
- Código nuevo; sin copiar datos, contenido ni marcas de los repositorios de origen.

GitHub tiene tres rulesets activos sin bypass; testing y main requieren PR, zoo/ci y su check de origen de GitHub Actions (app 15368). Los tres GitHub Environments están restringidos a sus ramas exactas. El despliegue AWS está desactivado. Identidad, persistencia de negocio, alojamiento web y el primer piloto siguen en el plan. Las pruebas puras no acreditan autorización ni transacciones distribuidas.

## Configuración remota confirmada

- integrity: https://github.com/LynxPardelle/asistente-tecnico-con-fuentes/rules/27667631
- testing: https://github.com/LynxPardelle/asistente-tecnico-con-fuentes/rules/27667633
- production: https://github.com/LynxPardelle/asistente-tecnico-con-fuentes/rules/27667637

ENABLE_AWS_DEPLOY=false comprobado como variable del repositorio. Las promociones se registran en el historial de pull requests y sus checks; los merge commits conservan el origen development → testing → main.

## CI ejecutado en GitHub

La ejecución manual https://github.com/LynxPardelle/asistente-tecnico-con-fuentes/actions/runs/44595275903 terminó success sobre 5521ce61aeca9d3e941b6ec8dda16a23739d5438. Incluye pruebas Node y Angular, lint SAM y build de producción. No desplegó AWS. Los cambios posteriores son documentación y referencia de configuración.

## Comprobación inicial de bloqueo

Se intentó actualizar development directamente a testing y main mediante la API Git refs. GitHub rechazó ambos intentos con HTTP 422 y Repository rule violations; no cambiaron los carriles protegidos.

El PR de diagnóstico https://github.com/LynxPardelle/asistente-tecnico-con-fuentes/pull/1 fue creado para observar el rechazo development → main. En la preparación inicial no apareció la ejecución; la comprobación posterior sí obtuvo el failure nativo registrado abajo. Se cerró sin fusionar. El estado inicial de disparos pendientes se reemplaza con la recuperación registrada más abajo. Las reglas permanecen activas.

Se configuraron dos políticas explícitas de Actions: promocion.yml sólo permite pull_request_target; ci.yml sólo push, pull_request y workflow_dispatch. Esas políticas y los IDs de rulesets están en .github/settings-reference.json. No se redujeron los checks ni se habilitó bypass.

Ver [diagnóstico de eventos](ACTIONS-EVENTOS.md) para reproducir y presentar evidencia a soporte. La cuenta API está autenticada. La verificación posterior utiliza eventos automáticos genuinos de GitHub, con evidencia por ejecución.

## Recuperación automática verificada

CI por push: https://github.com/LynxPardelle/asistente-tecnico-con-fuentes/actions/runs/44615646978 — success. Gate negativo de procedencia: https://github.com/LynxPardelle/asistente-tecnico-con-fuentes/actions/runs/44615865257 — failure esperado, PR BLOCKED y cerrado sin merge. Se eliminó la sonda temporal; permanecen los workflows de producto, las reglas, la app15368 y cero bypass. Ver [prueba estructurada](actions-proof.json) y [procedimiento de promoción](promocion.md). Las promociones válidas y sus merge SHA se conservan en el historial de PR de GitHub.
