# CitaTrama

Respuestas de soporte con la cita exacta del manual. Un administrador sube texto o Markdown y publica una revisión. El equipo consulta la base autorizada y abre el fragmento que respalda la respuesta.

La [beta de CitaTrama](https://citatrama.lynxpardelle.com) está disponible por invitación. Con tu cuenta y el identificador de tu base puedes seguir el [recorrido con un manual de muestra](docs/BETA.md).

Angular se renderiza en Lambda detrás de CloudFront. La API usa Cognito y microservicios para registrar fuentes, procesar originales versionados y consultar una revisión. La beta usa el modo extractivo y cita los manuales directamente. El modo generativo requiere habilitar un modelo de Bedrock y fijar su precio, límites de tokens y presupuesto por organización.

## Documentación

- [Producto y piloto](docs/PRODUCTO.md)
- [Arquitectura, contratos y datos](docs/architecture/ARCHITECTURE.md)
- [Decisiones de infraestructura y recuperación](docs/architecture/adr/0001-recuperacion-por-revision.md)
- [Plan de implementación](plan/architecture-foundation-1.md)
- [Guía para agentes](AGENTS.md)
- [Alta administrativa de una persona en una base](docs/ALTA-ADMINISTRATIVA.md)

## Verificación local

Desde la raíz del repositorio, verifica el dominio con Node.js 24.

```sh
node --test services/domain/grounded-answer.test.mjs
```

Para validar la infraestructura usa AWS SAM CLI o cfn-lint.

```sh
sam validate --lint --template-file infra/template.yaml
cfn-lint --template infra/template.yaml
```

La configuración de ambientes está en `infra/environments.json` y `infra/samconfig.toml`. La plantilla principal compone tres aplicaciones SAM: distribución web, fuentes e ingesta, y consultas. Cada ambiente utiliza su propio almacenamiento, identidad y dominio.

## Límites de la validación de respuestas

El dominio recibe evidencia seleccionada por el servidor y valida que cada afirmación cite texto presente en un fragmento publicado de la organización, base y revisión consultadas. Una cita desconocida, ajena o sin correspondencia textual produce abstención de toda la respuesta. El validador entrega solo los campos de texto y citas del contrato.

La verificación estructural acredita la procedencia de una cita. La evaluación de recuperación y generación debe probar también que el texto citado sustenta la afirmación. La arquitectura incluye esa evaluación antes del piloto.

## Base compartida y operación local

La [guía local](docs/BASE-LOCAL.md) contiene los comandos de instalación, pruebas, build y ensayo de SSR. El [procedimiento de promoción](docs/promocion.md) explica cómo llega un paquete a cada ambiente. Las comprobaciones realizadas se registran en [verificación](docs/VERIFICACION.md).
