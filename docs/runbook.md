# Operación del laboratorio

[Inicio](../README.es.md) · [Contrato HTTP](design.md) · [Controles](../SECURITY.md)

## Antes de cambiar una ruta

Desde la raíz, ejecuta `bash scripts/deploy.sh` y comprueba `docker compose ps`. El script valida la configuración renderizada y construye una imagen local. Los cuatro servicios deben estar vivos aunque Preview falle la disponibilidad. Una versión que responde a `/healthz` puede devolver 503 en `/readyz`.

```bash
curl -fsS http://127.0.0.1:8080/api/state | python3 -m json.tool
curl -i http://127.0.0.1:8080/live
curl -fsS http://127.0.0.1:8080/metrics
```

Comprueba la versión activa antes de la práctica. Si el puerto 8080 está ocupado, detén solo tu instancia anterior. El modo sin Docker permite `LAB_PORT=9080 python3 scripts/local.py`. Los scripts de tráfico usan siempre el 8080.

## Ejercicio 1 · Entrega controlada

Ejecuta `python3 scripts/traffic.py --compose` sin otro operador cambiando rutas. En el modo de procesos usa `--local`. El script hace cambios reales sobre el laboratorio, comprueba el rechazo sin credenciales y de revisiones obsoletas, promueve la alternativa, intenta promover Preview y vuelve al destino inicial.

El resultado debe tener tres revisiones con al menos una muestra cada una y `failed_or_inconsistent` igual a cero. Si se interrumpe el ejercicio, comprueba `/api/state` y `/live` antes de revertir. No se presupone que una petición agotada haya fallado en el servidor.

## Ejercicio 2 · El destino de la reversión está caído

Solo en tu laboratorio de Compose. Parte de **Blue** y promueve **Green**. Comprueba `/live`. Con Green activo, detén únicamente Blue.

```bash
docker compose stop blue
curl -fsS http://127.0.0.1:8080/live
```

Pulsa **Revertir**. Debe fallar la comprobación de Blue y seguir respondiendo Green. Recupera el contenedor incluso si una comprobación anterior falló.

```bash
docker compose start blue
docker compose ps
```

Espera a que Blue aparezca como lista. Repite **Revertir** y comprueba que la revisión avanza una vez. Si el propio servicio activo falla, `/live` responderá 503 y `/healthz` puede seguir en 200. Valora la alternativa disponible antes de promoverla.

## Ejercicio 3 · Dos operadores

Abre dos pestañas con el mismo estado. En ambas inicia la promoción de la versión sana que no esté activa. Deja ambos diálogos abiertos. Confirma la primera y después la segunda. Espera un 200 y un 412. La segunda confirmación conserva la revisión que vio el operador al abrir el diálogo.

## Persistencia y limpieza

- `docker compose logs --tail 60 gateway` muestra incidencias del proceso. Evita compartir credenciales y logs sin revisar.
- `docker compose restart gateway` debe conservar el destino, la revisión y el historial. Los contadores del proceso se reinician.
- `docker compose down` retira el entorno y conserva su volumen. En modo local, Ctrl+C conserva `.lab/`.
- Para rotar un token que se haya compartido por error en Compose, detén el gateway, ejecuta `docker compose run --rm --no-deps --entrypoint rm gateway -f /data/operator.token` y vuelve a arrancar con `docker compose up -d --wait`. En modo local, detén el proceso, retira solo `.lab/operator.token` y arranca de nuevo. El anterior deja de funcionar tras el arranque.
- Si el registro es ilegible, conserva una copia privada antes de intervenir. Revisa permisos y espacio disponible. El proceso rechaza un registro inconsistente en el arranque.

## Comprobar la imagen

Para comparar con la CI, ejecuta `docker compose build --no-cache gateway`. La compilación aplica las actualizaciones disponibles de Ubuntu. Si tienes Grype instalado, ejecuta `grype release-lab:local --only-fixed --fail-on high` y revisa también `grype release-lab:local` para incluir los avisos sin parche. Compara los paquetes y la fecha de la base de datos. Consulta [el primer informe y las decisiones tomadas](../SECURITY.md#a-green-build-still-had-packages-to-patch).

## Browser check

En Linux con Python 3.11+ y JDK 21, prepara una instalación desechable de Playwright. La descarga necesita conexión y las bibliotecas de Chromium.

```bash
python3 -m venv .lab/browser
.lab/browser/bin/pip install playwright==1.56.0
.lab/browser/bin/playwright install chromium
.lab/browser/bin/python -m tests.browser
```

Añade `--screenshots` al último comando si quieres actualizar las dos capturas de documentación con una ejecución local. El flujo de CI instala las dependencias de sistema del navegador en el runner.
