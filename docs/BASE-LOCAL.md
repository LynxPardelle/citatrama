# CitaTrama en desarrollo

Con Node.js 24, instalar los paquetes desde los lockfiles. Los servicios usan SDK de AWS y el frontend usa Angular standalone con NgRx SignalStore.

```sh
npm --prefix web ci
npm --prefix services/sources ci
npm --prefix services/ingestion ci
npm --prefix services/questions ci
npm run check:config
npm test
npm run test:web
npm --prefix services/questions run build
npm run build:web
node tools/smoke-web.mjs
cfn-lint -r us-east-1 -t infra/*.yaml infra/ci/*.yaml
```

El smoke invoca el mismo handler empaquetado que usa la Lambda. Para iterar sobre la interfaz, ejecutar `npm run dev:api` y `npm run dev:web` en dos terminales. El proxy conecta Angular en localhost:4200 con el endpoint local de salud en 127.0.0.1:4201. Para ensayar identidad Cognito, S3 y el flujo completo se utiliza el ambiente aislado de [testing](ENSAYO-TESTING.md).

Desde `infra/`, `sam build --template-file template.yaml` compone el paquete de presentación y las aplicaciones de fuentes e ingesta y consultas. El archivo `samconfig.toml` relaciona ambiente, stack y zona DNS. El procedimiento de [promoción](promocion.md) utiliza un artefacto por SHA en us-east-1.
