# Consumo de consultas de CitaTrama

El servicio resuelve el sujeto desde el JWT de Cognito, la organización desde el perfil del servidor y el permiso desde la membresía activa de la base. La tabla de cada ambiente mantiene la política por organización. El aprovisionamiento administrativo escribe la política en la tabla y cambia su versión cuando actualiza límites o precios.

Este ejemplo de DynamoDB DocumentClient habilita cien consultas extractivas diarias para una organización sintética. Las respuestas extractivas reproducen un fragmento con su cita. La carga de fuentes usa el límite de bytes en el mismo registro.

```json
{
  "pk": "TENANT#demo",
  "sk": "POLICY",
  "version": "sintetica-1",
  "mode": "extractive",
  "maxRequests": 100,
  "dailyIngestionBytes": 10485760,
  "dailyInputTokens": 0,
  "dailyOutputTokens": 0,
  "dailyMicroUsd": 0,
  "maxInputTokens": 0,
  "maxOutputTokens": 0,
  "inputMicroUsdPerMillion": 0,
  "outputMicroUsdPerMillion": 0
}
```

Para inferencia, el operador configura `ModelArn` en el stack y usa exactamente ese ARN de modelo en `POLICY.modelArn`, junto con `mode=bedrock`. El modelo debe admitir Converse y CountTokens en la región elegida. El operador verifica los precios vigentes y el presupuesto acordado antes de establecer los dos precios por millón, los máximos por solicitud y los límites diarios. Todos son enteros. Un microdólar equivale a una millonésima de USD. La suma de entrada y salida se redondea hacia arriba al microdólar por solicitud. La vigencia comercial del precio se revisa fuera de la aplicación. La configuración inicial omite el ARN.

Cada POST de consulta lleva `Idempotency-Key` y el cuerpo `{"question":"…"}`. Al reservar, DynamoDB comprueba en una transacción el perfil, la membresía, el puntero publicado, todas las fuentes candidatas, la política, la unicidad de la clave y el saldo del día UTC. La reserva suma una solicitud, la entrada que contó Bedrock, la salida máxima y su costo máximo. La abstención previa a generar y el modo extractivo consumen una solicitud y cero inferencia. El mismo actor, base, revisión y pregunta reutilizan la reserva. Un contenido diferente con la misma clave devuelve 409. El estado 429 indica que la cuota o la política impidió la reserva.

Un resultado confirmado se escribe en `TENANT#<org>#REQUEST#<clave> / META` al mismo tiempo que se devuelve el saldo sobrante al registro diario original. El estado `done` contiene `actual` y el resultado. La lectura repetida vuelve a comprobar permisos y vigencia de las fuentes. `GET /api/v1/usage` requiere `usageRole=admin` en el perfil de la organización y devuelve los contadores del día UTC incluyendo reservas abiertas.

**Conciliación de consumo incierto.** Si se interrumpe la operación después de reservar, el estado `reserved` mantiene el cargo máximo y una nueva consulta con la misma clave obtiene 202. Para investigar, localizar por organización y clave el registro de solicitud y su día, modelo, versión y precios guardados. Comparar con la evidencia autorizada del proveedor. Si puede acreditarse el consumo exacto, utilizar la operación transaccional `settleTransaction` con el hash original, `hold`, consumo efectivo y un resultado de abstención si se perdió la respuesta. La operación exige que siga en `reserved` y actualiza la fila diaria de ese día una sola vez. Si el consumo sigue siendo incierto, conservar la reserva. No reenviar la inferencia para intentar reconstruir la respuesta.

**Ensayo local de transacciones.** Con DynamoDB Local y las dependencias de `services/questions` instaladas, ejecutar `node services/questions/verify-ledger.mjs http://127.0.0.1:8000` desde la raíz. El ensayo exige una dirección de loopback, usa credenciales sintéticas y crea y retira su propia tabla. Verifica el límite con saldo ya utilizado, dos reservas en paralelo, la restitución del remanente una sola vez y la denegación por membresía revocada.
