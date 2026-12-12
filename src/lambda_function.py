import json
import boto3
import uuid
import os
from datetime import datetime, timezone
from time import sleep
from botocore.exceptions import ClientError

# Configuración
BEDROCK_REGION = os.environ.get('REGION')
HARNESS_ARN = os.environ.get('HARNESS_ARN')  # ARN del Harness (estable), no el de la versión ejecutable
MAX_RETRIES = int(os.environ.get('MAX_RETRIES', '3'))
MIN_SESSION_ID_LENGTH = 33  # exigido por runtimeSessionId

agentcore_client = boto3.client('bedrock-agentcore', region_name=BEDROCK_REGION)


def _ensure_valid_session_id(session_id):
    """AgentCore Runtime exige runtimeSessionId de al menos 33 caracteres."""
    if len(session_id) < MIN_SESSION_ID_LENGTH:
        session_id = (session_id + str(uuid.uuid4())).replace('-', '')[:64]
    return session_id


def _extract_completion(response):
    """Acumula el texto de los eventos contentBlockDelta que devuelve invoke_harness."""
    completion = ''
    for event in response.get('stream', []):
        if 'contentBlockDelta' in event:
            delta = event['contentBlockDelta'].get('delta', {})
            if 'text' in delta:
                completion += delta['text']
        elif 'runtimeClientError' in event:
            raise Exception(json.dumps({
                'errorType': 'RuntimeClientError',
                'errorMessage': event['runtimeClientError'].get('message', 'Error desconocido del harness'),
                'statusCode': 502
            }))
    return completion


def lambda_handler(event, context):
    try:
        # Parsear body
        body = json.loads(event['body']) if isinstance(event.get('body'), str) else event.get('body', {})

        # Obtener parámetros básicos
        user_input = body.get('prompt') or body.get('query', '')
        if not user_input or not user_input.strip():
            return {
                'statusCode': 400,
                'headers': {'Content-Type': 'application/json'},
                'body': json.dumps({
                    'error': 'EmptyInputError',
                    'message': 'El mensaje está vacío o solo contiene espacios.',
                    'timestamp': datetime.now(timezone.utc).isoformat()
                })
            }
        user_input = user_input.strip()
        session_id = _ensure_valid_session_id(body.get('sessionId', str(uuid.uuid4())))

        # Invocar el Harness con reintentos automáticos
        completion = ''
        for attempt in range(MAX_RETRIES):
            try:
                response = agentcore_client.invoke_harness(
                    harnessArn=HARNESS_ARN,
                    runtimeSessionId=session_id,
                    messages=[{
                        'role': 'user',
                        'content': [{'text': user_input}]
                    }]
                )

                completion = _extract_completion(response)
                break  # Salir si tuvo éxito

            except ClientError as e:
                error_code = e.response['Error']['Code']

                # Reintentar solo si es throttling y quedan intentos
                if error_code == 'ThrottlingException' and attempt < MAX_RETRIES - 1:
                    sleep(2 ** attempt * 2)  # Backoff: 2s, 4s, 8s
                    continue

                # Propagar error con info estructurada para n8n
                status_code = e.response.get('ResponseMetadata', {}).get('HTTPStatusCode', 500)
                raise Exception(json.dumps({
                    'errorType': error_code,
                    'errorMessage': str(e),
                    'statusCode': status_code
                }))

        # Respuesta exitosa
        return {
            'statusCode': 200,
            'headers': {'Content-Type': 'application/json'},
            'body': json.dumps({
                'response': completion.strip() if isinstance(completion, str) else completion,
                'sessionId': session_id,
                'timestamp': datetime.now(timezone.utc).isoformat()
            }, ensure_ascii=False)
        }

    except Exception as e:
        # Intentar parsear error estructurado
        try:
            error_data = json.loads(str(e))
            status_code = error_data.get('statusCode', 500)
            error_type = error_data.get('errorType', 'UnknownError')
        except Exception:
            status_code = 500
            error_type = type(e).__name__

        # Retornar error estructurado para n8n
        return {
            'statusCode': status_code,
            'headers': {'Content-Type': 'application/json'},
            'body': json.dumps({
                'error': error_type,
                'message': str(e),
                'timestamp': datetime.now(timezone.utc).isoformat()
            })
        }
