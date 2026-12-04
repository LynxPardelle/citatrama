# CitaTrama en AWS

**Decisión del 3 de diciembre de 2026.** CitaTrama permite que soporte abra la cita exacta de un manual. El nombre reúne la cita y su conexión con una respuesta. La dirección de producción es `citatrama.lynxpardelle.com`.

| Límite | Propietario y contrato |
| --- | --- |
| Presentación | CloudFront entrega HTML y recursos de Angular desde una Lambda de SSR con URL privada firmada mediante OAC. El navegador hidrata el HTML y usa rutas relativas bajo `/api/`. El paquete de esta Lambda tiene su propio ciclo de compilación. |
| Identidad | Cognito emite tokens a un cliente público con código y PKCE. El alta se realiza por invitación. La API publica solo la configuración que requiere el navegador. El servidor comprueba la pertenencia a la organización y a la base. |
| Fuentes | El servicio autoriza cargas privadas, administra metadatos, publica una revisión y es dueño del puntero publicado. Devuelve un formulario temporal de S3 limitado a un objeto y un tamaño. |
| Ingesta | EventBridge entrega creaciones de originales a SQS. Una Lambda procesa la versión, escribe los fragmentos y actualiza el estado. La cola permite reintentar la extracción y aislar mensajes fallidos. |
| Consulta | El servicio lee una revisión, selecciona fragmentos elegibles, controla el presupuesto y comprueba las citas. El acceso posterior a un fragmento vuelve a comprobar la identidad y el estado vigente. |

Los servicios comparten infraestructura de almacenamiento por ambiente bajo contratos de claves y prefijos. Se publican en un stack coordinado con aplicaciones SAM anidadas. Cada Lambda escala por separado y dispone de un rol de ejecución. Un cambio en el esquema de un manifiesto exige compatibilidad entre el productor y el consumidor durante la promoción.

El patrón de Angular se contrastó con SaldoEvento y Logs of Change. Adoptamos Lambda en tiempo de solicitud, CloudFront con firma de origen y una ruta independiente para la API. Los recursos de navegador se empaquetan con el SSR para entregar la misma versión de HTML y JavaScript. El tráfico privado de API se sirve con la caché desactivada.

Los tres ambientes tienen identidad, tabla, bucket, certificado, nombre DNS y stack propios en `us-east-1`, región del certificado ACM de CloudFront. La automatización de despliegue usa OIDC y la variable de habilitación del repositorio. La verificación de un ambiente comprueba el HTML SSR, el JavaScript, la ruta de salud, la configuración de identidad y la respuesta de una ruta protegida.
