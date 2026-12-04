# Cómo probar CitaTrama

La beta de CitaTrama permite consultar manuales técnicos privados y abrir el fragmento exacto que respalda una respuesta. El acceso es por invitación. La invitación de Cognito sirve para establecer la contraseña. El operador de la beta también te facilita el identificador de tu base.

1. Abre [CitaTrama](https://citatrama.lynxpardelle.com), pulsa **Entrar con mi cuenta** e inicia sesión. En tu primera visita, Cognito te pedirá que cambies la contraseña temporal. Escribe el identificador de base que recibiste.
2. Si administras la base, descarga el [manual de muestra en texto](https://github.com/LynxPardelle/citatrama/releases/download/v0.1.0-beta.1/manual-de-muestra.txt), abre **Administrar fuentes** y cárgalo. Pulsa **Actualizar fuentes** hasta que termine de procesarse. La beta acepta texto UTF-8 o Markdown de hasta 1 MiB por archivo.
3. Selecciona el manual y pulsa **Publicar revisión**. En bases con varios manuales, selecciona todos los que deban formar parte de esa revisión.
4. En **Consultar**, pregunta *¿Cómo reintentar la sincronización de la estación Bruma?* Abre el fragmento citado y comprueba que contiene la instrucción de usar el menú Estado. Con permisos de lectura puedes empezar directamente por este paso en una base ya publicada.
5. Prueba *¿Cuántas baterías alcalinas necesito?* El manual carece de esa información. La respuesta esperada es una abstención.

La beta usa recuperación por palabras y respuestas extractivas. Funciona mejor con los mismos nombres de equipos y procedimientos que aparecen en el manual. Cada consulta se limita a la organización, la base autorizada y la revisión publicada. Al retirar una fuente se bloquean las nuevas aperturas de sus citas. Un enlace de descarga ya emitido caduca en 60 segundos.

Para reportar un problema, anota el ambiente, la hora aproximada, el paso y el resultado esperado. Usa el manual sintético al compartir un ejemplo. Las cuotas y el procedimiento de alta están en la [guía de operación](ALTA-ADMINISTRATIVA.md).
