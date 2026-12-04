# CitaTrama

**Respuestas de soporte con la cita exacta del manual.** CitaTrama ayuda al equipo a encontrar un procedimiento, saber qué revisión lo respalda y abrir el fragmento citado. Dirección del producto: `citatrama.lynxpardelle.com`.

## Persona compradora y problema

La persona responsable de soporte técnico de una empresa de software necesita que el equipo encuentre la instrucción vigente entre manuales, guías y procedimientos. Un resultado útil identifica la revisión consultada y permite leer el fragmento exacto que fundamenta la respuesta. La persona administradora controla las fuentes que cada equipo puede consultar.

## Primera experiencia de producto

1. La persona administradora carga un documento privado en una base de conocimiento.
2. El sistema extrae fragmentos y muestra el resultado de la ingesta.
3. La administradora publica una revisión de la base.
4. Una persona autorizada formula una pregunta y recibe una respuesta con citas o una abstención.
5. Al abrir una cita, ve el documento y fragmento de esa revisión.
6. Con permiso de consumo, la administradora puede leer los contadores diarios de su organización en `GET /api/v1/usage`. El piloto registra por separado las preguntas de evaluación sin evidencia.

## Hipótesis de venta

Cobrar la incorporación inicial de fuentes y una mensualidad por organización con un volumen de consultas y procesamiento documentado. Las cuotas por organización y los máximos de contexto limitan la exposición a consumo de modelos. Las ampliaciones de consumo requieren un precio y una autorización explícitos del comprador.

El primer piloto usa una única familia de manuales de un equipo de soporte. Medir consultas resueltas con una fuente vigente, errores que las citas permiten detectar, tiempo hasta encontrar el procedimiento y costo por consulta. Preparar un conjunto sintético evaluable antes de incorporar documentación autorizada de un cliente.

Para iniciar el piloto, acuerda con el equipo qué familia de manuales puede cargar y quién revisará las citas. Selecciona con él preguntas frecuentes y al menos una que los manuales no contesten. Cronometra la búsqueda habitual y la búsqueda con CitaTrama para cada caso. Registra un identificador de caso, la revisión, los dos tiempos, si la cita respalda el resultado y si la abstención era esperada. Conserva los textos y las correcciones en el espacio autorizado del equipo. Al cierre, comparte con la persona compradora las medianas de tiempo, el número de aciertos, abstenciones y errores, y el costo observado. Registra el precio ofrecido y su decisión sobre continuar.

## Alcance actual y pendiente

La aplicación incluye acceso por invitación, carga y publicación de revisiones, consulta de fuentes, apertura de citas y abstención. El piloto inicial puede usar el modo extractivo sin cargos de inferencia. El modo Bedrock requiere una política de uso con precio y presupuesto. La validación comercial se completa con manuales autorizados y una decisión del comprador sobre el precio.

## Procedencia

Proyecto de origen propio basado en la idea de consultar documentación con citas. Los contratos y ejemplos de este repositorio son nuevos. La evaluación utiliza textos sintéticos, sin artículos, datos, clientes ni credenciales de otros proyectos.
