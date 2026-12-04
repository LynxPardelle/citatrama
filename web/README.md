# CitaTrama web

Angular renderiza la pantalla de acceso en Lambda y la hidrata en el navegador. Los usuarios autenticados pueden consultar por identificador de base y abrir el texto de una cita. Las cuentas con permiso de administración también pueden cargar texto o Markdown, consultar el estado y publicar una selección de fuentes.

Desde la raíz, con Node 24:

```sh
npm --prefix web ci
npm run test:web
npm run build:web
node tools/smoke-web.mjs
```

El build genera `web/dist/lambda/` con el handler `index.handler`, el servidor Angular y los recursos públicos del navegador. Lambda requiere `PUBLIC_ORIGIN` en HTTPS. El adaptador usa el origen configurado para SSR y reserva `/api/*` para API Gateway.

El inicio de sesión solicita la configuración pública de Cognito en `GET /api/config`. El callback es `/callback` y la salida vuelve a `/`. Solo el estado y el verificador temporal de PKCE se guardan en la pestaña. El token de acceso vive en memoria. Al recargar se puede reabrir la sesión a través de Cognito. Los archivos se cargan directamente al bucket autorizado usando el formulario firmado por la API.

El servidor local se inicia con `npm run dev:api` y `npm run dev:web` en dos terminales. El acceso de negocio requiere configurar identidad y membresías del ambiente.
