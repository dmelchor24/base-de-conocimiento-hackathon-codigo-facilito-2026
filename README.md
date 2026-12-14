# Productividad laboral con IA: base de conocimiento en AWS | Hackathon Código Facilito 2026

Agente de preguntas y respuestas sobre la plataforma de Código Facilito. Responde solo con la información de los documentos cargados en una base de conocimiento de Amazon Bedrock. Se despliega con AWS SAM.

## Demo en línea
- **Chat publicado:** https://base-de-conocimiento-hackathon-codigo-fa.amplify.app

### Video de la demo
<!-- Reemplaza TU_URL_DEL_VIDEO por el enlace del video (YouTube, Loom, Drive, etc.) -->
- [Enlace al video de la demo](https://www.youtube.com/watch?v=aujeZr1dky0)

## Ventajas de la solución
### Impacto tecnológico
Pensada para un caso de uso empresarial: ninguna persona tiene que estar disponible todo el tiempo para responder preguntas. Se cargan los documentos de la empresa y cualquier usuario puede consultarlos en lenguaje natural y recibir la respuesta en tiempo oportuno.
- Disponibilidad 24/7 sin depender de expertos internos ni de áreas de soporte.
- Las respuestas salen solo de los documentos cargados, así que la información es consistente y controlada.
- Actualizar el conocimiento solo requiere subir o reemplazar archivos en el bucket.

Esta solución no es un simple chatbot. Es una solución especial para cualquier organización, y lo importante es qué tipo de información se carga en el bucket de S3. Con manuales, políticas, procedimientos o catálogos, el mismo stack se convierte en el asistente de ese tema, sin cambiar el código.

### Innovación
- Se usa AWS SAM para desplegar el mismo stack en distintas regiones en cuestión de minutos.
- Es escalable y de fácil mantenimiento: basta con modificar `template.yaml` y `samconfig.toml`.

### Uso de servicios de AWS
| Servicio | Función en la solución |
|----------|------------------------|
| AWS Amplify | Hosting del chat web. |
| AWS Lambda | Captura la pregunta del usuario y la envía al agente. |
| Amazon Bedrock AgentCore (Harness) | Agente que interpreta la pregunta y redacta la respuesta. |
| Base de conocimiento de Amazon Bedrock | Recupera la información relevante de los documentos. |
| Amazon S3 | Almacena los documentos que consulta la base de conocimiento. |

## Arquitectura

![Diagrama de la solución](docs/diagrama-solucion.png)

| Paso | Recurso | Descripción |
|------|---------|-------------|
| 1 | Bucket S3 | Almacena los documentos. Con versionado, cifrado AES256 y acceso público bloqueado. |
| 2 | Base de conocimiento administrada | Bedrock Knowledge Base tipo `MANAGED` con embeddings administrados y un origen de datos S3. |
| 3 | Gateway de AgentCore | Protocolo MCP con autenticación IAM. Su target usa el conector `bedrock-knowledge-bases` (`AgenticRetrieveStream`). |
| 4 | Harness de AgentCore | Agente administrado con Amazon Nova 2 Lite. Su prompt de sistema limita las respuestas a la base de conocimiento. |
| 5 | Lambda (`src/`) | Invoca el Harness con reintentos y se expone con una URL de función (CORS limitado al dominio de Amplify y a `http://localhost:8000`). |
| 6 | Chat web (`web/`) | Interfaz de chat que consulta la URL de la Lambda. Se publica en AWS Amplify Hosting. |

## Estructura

```
.
├── template.yaml        # Infraestructura (SAM / CloudFormation)
├── samconfig.toml       # Configuración de despliegue y nombres de recursos
├── .env                 # URL de la Lambda para el chat (LAMBDA_URL). Ignorado por Git
├── .env.example         # Plantilla del .env (sí se versiona)
├── .gitignore
├── docs-kb/             # Documentos de prueba para la base de conocimiento. Ignorado por Git
│   └── codigo-facilito.md
├── docs/
│   └── diagrama-solucion.png  # Diagrama de arquitectura (el .drawio fuente se ignora en Git)
├── src/
│   ├── lambda_function.py
│   └── requirements.txt
└── web/                 # Interfaz de chat
    ├── index.html
    ├── design-system/
    │   └── tokens.css   # Paleta, fuentes, tamaños, radios y espaciado
    ├── styles.css
    ├── app.js
    └── config.env       # Lo genera el build de Amplify (LAMBDA_URL). Ignorado por Git
```

## Design system
Toda la apariencia del chat se controla desde `web/design-system/tokens.css`. `styles.css` no tiene colores ni fuentes escritos a mano.

| Capa | Qué contiene | Ejemplo |
|------|--------------|---------|
| Primitivos | Valores crudos: paleta, fuentes, escala de tamaños, espaciado, radios, duraciones | `--palette-700`, `--font-sans`, `--text-md` |
| Semánticos | Para qué se usa cada valor en el tema claro | `--accent`, `--surface`, `--header-bg` |
| Tema oscuro | Solo los semánticos que cambian con `data-theme="dark"` | `--surface`, `--text` |

Cambios comunes:
- **Paleta:** edita los valores `--palette-50` a `--palette-950`. Los dos temas se actualizan.
- **Fuente:** cambia `--font-sans` (texto) o `--font-mono` (código). Para una fuente web, agrega su `@import` al inicio de `tokens.css`.
- **Tamaño de texto, radios y espaciado:** edita las escalas `--text-*`, `--radius-*` y `--space-*`.
- **Un color puntual:** cambia el token semántico, por ejemplo `--accent` para los botones principales.

## Requisitos

- Cuenta de AWS con acceso a Amazon Bedrock y AgentCore en `us-east-1`.
- Acceso habilitado al modelo `global.amazon.nova-2-lite-v1:0`.
- [AWS CLI](https://aws.amazon.com/cli/) con credenciales configuradas.
- [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).
- Python 3.14 (runtime de la Lambda).

## Despliegue

```bash
sam validate --lint
sam build
sam deploy
```

`sam deploy` toma el stack, la región y los parámetros de `samconfig.toml`. Para borrar todo:

```bash
sam delete
```

## Cargar documentos

1. Sube los documentos al bucket (`BucketName`, por defecto `bucket-base-de-conocimiento`).
2. Verifica que el origen de datos termine de sincronizar. Puedes consultar su ID en la salida `DataSourceId`.

## Chat web
Interfaz de chat en `web/` (HTML, CSS y JavaScript, sin dependencias).
1. Copia `.env.example` a `.env` en la raíz y reemplaza el valor por la salida `FunctionUrl`:
   ```
   LAMBDA_URL=https://<id>.lambda-url.us-east-1.on.aws/
   ```
2. Sirve la **raíz del proyecto** (no la carpeta `web/`, o el navegador no podrá leer `../.env`):
   ```bash
   python3 -m http.server 8000
   ```
3. Abre `http://localhost:8000/web/`.

Características:
- Pantalla de bienvenida con preguntas sugeridas que se envían con un clic.
- Barra lateral para crear y eliminar chats (con confirmación), agrupados en Hoy, Ayer y Anteriores. Incluye "Eliminar todos los chats".
- Respuestas con formato Markdown (títulos, listas, tablas, código), botón "Copiar" en respuestas y bloques de código, y botón "Reintentar" en los errores.
- Botón para bajar al último mensaje, contador de caracteres cerca del límite de 2000 y tema claro/oscuro.
- Sin historial: los chats viven solo en la memoria de la página y se pierden al cerrar o recargar el navegador. Lo único que se guarda en `localStorage` es la preferencia de tema (`tema`).
- Cada pregunta se envía sola, con un `sessionId` nuevo. El agente no recibe contexto de mensajes anteriores y siempre consulta la base de conocimiento.
- La respuesta aparece de forma progresiva. Es un efecto visual, la Lambda responde completa.
- Si ves "Failed to fetch", revisa que el origen desde el que abres el chat esté en `AllowedOrigins` (`samconfig.toml`) y despliega con `sam build && sam deploy`.

## Amplify

El chat web se publica en AWS Amplify Hosting desde la rama `main` de GitHub. Despliega primero el backend con `sam deploy`, porque Amplify necesita la URL de la Lambda.

### Configuración de compilación

En la consola de Amplify, en la configuración de compilación de la app:

| Campo | Valor |
|-------|-------|
| Root directory | `./` |
| Install command | `echo "Sin dependencias"` |
| Build command | `test -n "$LAMBDA_URL" && echo "LAMBDA_URL=$LAMBDA_URL" > web/config.env` |
| Output directory | `web` |

Amplify usa estos campos de la consola. El repo no incluye `amplify.yml`.

### Variables de entorno

En **Environment variables**, crea una variable:

| Variable | Valor |
|----------|-------|
| `LAMBDA_URL` | Salida `FunctionUrl` del stack, por ejemplo `https://<id>.lambda-url.us-east-1.on.aws/` |

Puedes obtener el valor con `sam list stack-outputs` o copiarlo de tu `.env` local. Si la URL cambia, actualiza la variable y vuelve a desplegar: el sitio sigue usando la URL anterior hasta el siguiente build.

### Fase de build

El repo no tiene dependencias ni paso de compilación, porque `web/` es HTML, CSS y JavaScript estáticos. Cada fase hace lo siguiente:

1. **Install:** `echo "Sin dependencias"` solo imprime un mensaje. Sin este cambio, Amplify ejecuta `npm install` y falla porque no existe `package.json`.
2. **Build:** el comando tiene dos partes unidas con `&&`:
   - `test -n "$LAMBDA_URL"` comprueba que la variable no esté vacía. Si falta, el build falla aquí y no se publica un chat que no puede conectarse.
   - `echo "LAMBDA_URL=$LAMBDA_URL" > web/config.env` crea el archivo que lee `app.js` para conocer la URL de la Lambda. El `.env` local no se usa porque no está en Git, y Amplify bloquea con 403 los archivos que empiezan con punto.
3. **Output:** Amplify publica el contenido de `web/` en la raíz del dominio. El chat queda en `https://<app>.amplify.app/` y la configuración en `https://<app>.amplify.app/config.env`.

### Comprobar el despliegue

- `https://<app>.amplify.app/config.env` debe mostrar la línea `LAMBDA_URL=...`. Si responde 404, el build no generó el archivo: revisa el build command y la variable de entorno.
- El dominio de Amplify debe estar en el parámetro `AllowedOrigins` de `samconfig.toml`. Si no está, el navegador bloquea las peticiones a la Lambda por CORS ("Failed to fetch").

## Uso por API

Al terminar el despliegue, la salida `FunctionUrl` contiene la URL de la Lambda.

```bash
curl -X POST "<FunctionUrl>" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "¿Qué cursos ofrece Código Facilito?", "sessionId": "opcional"}'
```

- `prompt` (o `query`): pregunta del usuario. Es obligatorio.
- `sessionId`: identificador de sesión. Si falta, se genera uno. El chat web envía uno nuevo en cada pregunta para no mantener contexto.

Si la pregunta no tiene relación con Código Facilito, el agente responde que solo puede consultar esa información.

## Parámetros principales

Se definen en `template.yaml` y se sobrescriben en `samconfig.toml`.

| Parámetro | Valor por defecto |
|-----------|-------------------|
| `BucketName` | `bucket-base-de-conocimiento` |
| `KnowledgeBaseName` | `base-de-conocimiento-administrada` |
| `GatewayName` | `gateway-base-de-conocimiento` |
| `HarnessName` | `agenteHarnessBaseDeConocimiento` |
| `HarnessModelId` | `global.amazon.nova-2-lite-v1:0` |
| `HarnessTemperature` | `0.3` |
| `HarnessMaxTokens` | `20000` |
| `LambdaFunctionName` | `funcion-agente-base-de-conocimiento` |
| `LambdaReservedConcurrency` | `0` (sin reserva). Si es mayor que 0, limita las ejecuciones en paralelo de la Lambda |
| `AllowedOrigins` | `https://base-de-conocimiento-hackathon-codigo-fa.amplify.app,http://localhost:8000` |

## Salidas del stack

`BucketNameOut`, `KnowledgeBaseId`, `KnowledgeBaseArn`, `DataSourceId`, `GatewayId`, `GatewayUrl`, `GatewayArn`, `HarnessArn`, `HarnessId`, `LambdaFunctionArn` y `FunctionUrl`.

## Seguridad

- La URL de la función usa `AuthType: NONE`, así que cualquiera con la URL puede invocarla. Para producción, cambia a `AWS_IAM` o agrega autenticación y límites de uso.
- CORS solo permite `POST` desde los orígenes de `AllowedOrigins`. Esto impide que otras webs usen la Lambda desde el navegador, pero no bloquea llamadas directas como `curl`.
- `LambdaReservedConcurrency` puede limitar las ejecuciones en paralelo. AWS exige dejar al menos 10 ejecuciones sin reservar en la cuenta. Con el límite por defecto de 10 no se puede reservar ninguna, y el propio límite de la cuenta actúa como tope. Para usarlo, pide un aumento en Service Quotas (`L-B99A9384`).
- `.gitignore` excluye `.env` (y `.env.*`) para no subir la URL a Git, pero conserva `.env.example`. También ignora `web/config.env`, `docs-kb/`, `*.drawio`, `.aws-sam/`, `.DS_Store` y archivos temporales de Python.
- El chat lee `.env` desde el navegador, así que el servidor que lo publique también entrega ese archivo. Úsalo solo en local y deja en `.env` únicamente `LAMBDA_URL`.
- En Amplify, `web/config.env` queda público. No pongas secretos en él, solo `LAMBDA_URL`.
- Los roles IAM limitan el acceso con `aws:SourceAccount` y `aws:SourceArn`.
- Los nombres de varios recursos (bucket, roles) son fijos. Cámbialos si despliegas más de una vez en la misma cuenta.
