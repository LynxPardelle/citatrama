# Alta de una persona en una base

El operador de CitaTrama puede asociar un sujeto Cognito existente a una organización y una base del mismo ambiente con Node.js 24 y AWS CLI v2. El rol `admin` administra y publica fuentes de esa base. El rol `reader` consulta sus revisiones publicadas. El permiso para leer el consumo de la organización se solicita por separado con `--usage-admin`.

## Invitar a la primera persona

1. Confirma la dirección de correo, la organización, el identificador de la base y el rol acordados con la persona. En CloudFormation, abre `citatrama-production` en `us-east-1` y copia la salida `UserPoolId`. Para un ensayo, selecciona el stack del ambiente correspondiente.
2. En ese directorio de Cognito, busca la dirección exacta. Si ya existe una cuenta habilitada, usa su atributo `sub`. Para una cuenta nueva, selecciona **Crear usuario**, utiliza el correo acordado como nombre de usuario y elige enviar la invitación por correo con una contraseña temporal generada por Cognito. Copia el atributo `sub` de la cuenta creada.
3. Asigna el acceso con la CLI que se describe a continuación. Facilita a la persona la dirección del sitio y el identificador de su base por el canal acordado. En el primer acceso, Cognito le pedirá que establezca su propia contraseña.

## Asignar el acceso a la base

La CLI recibe el `sub` de Cognito. Obtén ese UUID del registro autorizado del usuario en el pool del ambiente. Usa la cuenta AWS acordada y el ID estable de organización y base. Este ejemplo utiliza identificadores sintéticos y sólo solicita una vista previa.

```powershell
$opciones = @(
  '--stage', 'testing',
  '--account', '000000000000',
  '--subject', '11111111-2222-4333-a444-555555555555',
  '--tenant', 'org-demo',
  '--base', 'manual-demo',
  '--role', 'admin'
)
node tools/grant-access.mjs @opciones
```

La vista previa consulta la cuenta de la sesión, los recursos físicos del stack y el usuario local habilitado en su pool. Cognito contabiliza `AdminGetUser` como actividad mensual de ese usuario. La vista previa muestra si va a crear o conservar el perfil, la membresía o la política. Una vez revisados el destino, el rol y los límites, aplica el mismo conjunto de argumentos. [Referencia de AdminGetUser](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminGetUser.html)

```powershell
node tools/grant-access.mjs @opciones --apply
```

El alta nueva utiliza hasta 100 solicitudes y 10 MiB de ingesta por organización y día UTC. Se pueden elegir cifras menores con `--daily-requests` y `--daily-ingestion-bytes`. La política es extractiva y sus máximos de tokens y gasto de modelo son cero. Los límites se comparten entre las bases y los usuarios de la organización. Para agregar un segundo miembro, utiliza los mismos valores de cuota que ya tiene la organización.

La CLI escribe las filas ausentes de forma atómica y vuelve a comprobar las compatibles dentro de la misma transacción. Si ya existen las tres filas compatibles, responde `ya configurado`. Una organización distinta en el perfil, una membresía retirada, un rol diferente, una política incompatible o un titular temporal de un ensayo producen conflicto. Si se pierde la respuesta de AWS, repite la vista previa con los mismos argumentos. Un cambio de organización, la reactivación de acceso, la elevación de un rol existente o un cambio de cuota requieren su propia operación administrativa. El alta no crea usuarios, cambia contraseñas ni envía invitaciones.

El perfil del operador necesita lectura del stack con `cloudformation:DescribeStacks` y `cloudformation:DescribeStackResource`, `cognito-idp:AdminGetUser` en el pool, y `dynamodb:GetItem`, `dynamodb:PutItem` y `dynamodb:ConditionCheckItem` en la tabla de ese ambiente. DynamoDB evalúa las acciones subyacentes de cada operación transaccional. Estos permisos pertenecen a la sesión de operación que hace el alta. Los roles del frontend y del workflow de promoción conservan sus funciones específicas.

Tras aplicar, la persona entra por el dominio del ambiente, inicia sesión y selecciona el ID de la base. El administrador puede cargar una fuente de prueba y una persona con rol lector puede consultar una revisión que ya esté publicada. Para ensayar toda la cadena con dos organizaciones sintéticas, está disponible el [procedimiento de testing](ENSAYO-TESTING.md).
