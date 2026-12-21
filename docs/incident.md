# Una reversión que debía fallar

[Inicio](../README.es.md) · [HTTP y persistencia](design.md) · [Operación](runbook.md) · [Seguridad](../SECURITY.md)

[Ver la ejecución que generó estas dos capturas](https://github.com/romeromolinero/release-lab/actions/runs/50842814941) · 21 de diciembre de 2026 · UTC

La versión anterior sigue configurada como destino de reversión. ¿Sigue siendo una opción segura? Esta prueba separa tres preguntas. ¿Qué versión recibe tráfico? ¿Qué destinos están disponibles? ¿Por qué se rechazó el cambio?

## 1. Leer la ruta

![Panel de Release Lab tras recuperar Green](route.png)

El gateway se reinicia antes de este ensayo. Por eso se conserva el historial, pero el contador de bloqueos solo recoge la reversión posterior al reinicio. El generador sigue enviando tráfico mientras se toman las capturas en ambos idiomas.

Lee **Actividad reciente** de abajo arriba. Tras una promoción a Green y una vuelta a Blue, la revisión es 2. Un nuevo intento de volver a Green queda bloqueado. La revisión sigue en 2. La captura se toma después de recuperar Green, por eso aparece disponible aunque el historial conserve el rechazo.

El [frontend](../web/app.js) muestra el estado devuelto por el gateway. Un botón de la interfaz no concede permisos. El [gateway](../src/lab/Gateway.java) comprueba el token y el [registro de rutas](../src/lab/Ledger.java) compara la revisión recibida con la actual bajo el mismo bloqueo de escritura.

## 2. Reconstruir la incidencia

![Disponibilidad de Green, peticiones, errores y decisión del gateway](incident.png)

Lee de izquierda a derecha la fila de Green. El intervalo de indisponibilidad coincide con el incremento de reversiones rechazadas. Compara ese incremento con los errores de /live. Una respuesta 503 al operador puede proteger a quienes siguen utilizando la versión activa.

| Señal | Interpretación | Límite |
| --- | --- | --- |
| Disponibilidad de Green | El gateway comprueba /readyz y la identidad de la respuesta | Las muestras de cinco segundos pueden omitir una caída breve |
| Revisión | Número de cambios de ruta aplicados | Un rechazo conserva la revisión |
| Errores de /live | Fallos detectados por el gateway desde el arranque | Un cliente que no alcanza el gateway queda fuera |
| Latencia p95 | Estimación del tiempo de ida y vuelta al destino en el último minuto | Pocas peticiones pueden distorsionar el percentil |
| Registro del cambio | Operación, destino, ruta conservada y comprobación fallida | No identifica por sí solo si hubo fallo de red, de proceso o de identidad |

## 3. Repetir en Docker Compose

Desde la raíz, en un laboratorio de un solo operador, ejecuta:

```bash
bash scripts/deploy.sh
bash scripts/observe.sh
python3 scripts/traffic.py --compose
curl -fsS http://127.0.0.1:8080/api/state | python3 -m json.tool
```

Comprueba que Blue está activo, Green figura como anterior y ambos están listos. Si las rutas están invertidas, intercambia los colores en el ejercicio. Anota tu revisión. Depende del historial del volumen.

En otra terminal, genera tráfico hasta pulsar Ctrl+C.

```bash
while true; do
  curl -fsS --max-time 3 -w '\n' http://127.0.0.1:8080/live
  sleep 0.2
done
```

1. Abre [el panel](http://127.0.0.1:8080) y [Grafana](http://127.0.0.1:3000). Accede como operador siguiendo el [inicio rápido](../README.es.md#puesta-en-marcha). Cierra cualquier terminal que muestre la clave.
2. Solo si Green es el destino anterior, ejecuta `docker compose stop green`. Espera 25 segundos. Comprueba [StandbyUnavailable](http://127.0.0.1:9090/alerts).
3. Pulsa **Revertir** una vez y confirma. Comprueba que /live responde desde Blue y que la revisión permanece igual.
4. Ejecuta `docker compose start green` incluso si falló la prueba. Espera a que Green vuelva a estar listo. Verifica que la alerta se resuelve. El contador de rechazos conserva el incremento.
5. En Grafana, amplía el intervalo para incluir la prueba completa. En **Explore**, selecciona Loki y filtra los intentos de reversión que fallaron en la primera comprobación.

```logql
{service_name="release-lab"} | json | action="rollback" | reason="readiness_failed"
```

Si el panel está vacío, genera un cambio nuevo, espera unos segundos y revisa los servicios con `docker compose -f compose.yaml -f compose.observe.yaml ps -a`. Las consultas de lectura y los intentos sin autorización no generan entradas en este registro. Detén la monitorización con `bash scripts/observe.sh stop` antes de retirar la aplicación.

## 4. Del código a la evidencia

```mermaid
flowchart TD
    UI[Panel web] -->|POST con revisión| GW[Gateway Java]
    GW -->|Sonda| G[Green]
    GW -->|Tráfico activo| B[Blue]
    GW -->|Estado persistente| R[(routing)]
    GW -->|JSONL| A[(audit)]
    A -->|Solo lectura| C[Alloy]
    C --> L[Loki]
    P[Prometheus] -->|GET /metrics| GW
    F[Grafana] --> P
    F --> L
```

Las decisiones se escriben después de persistir la ruta. El evento contiene seis campos controlados. La fecha corresponde al gateway. Alloy conserva esa fecha al enviar la línea a Loki. Si la escritura del evento falla, el cambio aplicado sigue vigente. La referencia para recuperar el estado es el registro de rutas.

El [ensayo automatizado](../scripts/incident.py) usa un entorno desechable de GitHub Actions. Comprueba el 503, la revisión y una lectura de Blue, recupera Green y busca el evento a través del origen de datos de Grafana. El navegador abre una sesión de lectura para las capturas. Los resultados describen esta ejecución local. El laboratorio tiene un solo gateway y carece de conmutación automática si cae la versión activa.
