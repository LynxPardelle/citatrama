# Verificación de CitaTrama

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
