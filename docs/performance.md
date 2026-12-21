# ¿Qué versión respondió durante el cambio?

[Inicio](../README.es.md) · [Prueba de k6](../scripts/load.js) · [Coordinador](../scripts/performance.py) · [Incidencia de reserva](incident.md)

Este ensayo de Docker Compose para Linux y WSL2 mide peticiones HTTP a /live mientras cambia la ruta. Los dos destinos ejecutan la misma imagen con respuestas distintas. La comparación sirve para observar el cambio, no para concluir que una versión de negocio sea más rápida.

## Ejecutar en local

Necesitas el puerto 8080 libre para el laboratorio, Docker Engine con red del host en Linux, Compose y Python 3.11 o posterior. El panel de rendimiento funciona sin Grafana. El primer arranque descarga la imagen de k6.

```bash
bash scripts/deploy.sh
python3 scripts/performance.py --compose
```

Usa el laboratorio en solitario durante la prueba. El script comprueba la disponibilidad de ambos destinos y **modifica la ruta dos veces**. Conserva el historial. Si el destino inicial es Green, el orden se invierte.

| Tiempo aproximado | Carga programada | Ruta al empezar en Blue |
| --- | --- | --- |
| 0–10 s | Sube de 1 a 6 usuarios virtuales | Blue |
| 10–12 s | 6 usuarios | Blue |
| 12–28 s | 6 usuarios | Green tras la promoción |
| 28–30 s | 6 usuarios | Blue tras revertir |
| 30–40 s | Baja a 1 usuario | Blue |

Cada usuario espera 200 ms después de cada respuesta. El coordinador utiliza la hora de las muestras y confirma los cambios con la revisión esperada. Si interrumpes el ensayo, consulta el [estado](http://127.0.0.1:8080/api/state) antes de intervenir. El coordinador intenta recuperar el destino inicial solo si conserva la revisión que acaba de aplicar.

## Leer el informe

Abre [Rendimiento](http://127.0.0.1:8080/?lang=es#load) o [Performance](http://127.0.0.1:8080/?lang=en&theme=dark#load). Comprueba la fecha. Se muestra la última prueba terminada, incluso después de reiniciar el gateway. Exporta el JSON si quieres conservarlo antes de repetir.

- **Umbrales.** Cada respuesta debe ser HTTP 200 con una combinación válida de destino y versión. Además, el p95 de http_req_duration debe quedar por debajo de 250 ms. Son criterios escogidos para el laboratorio. k6 devuelve error si se incumplen.
- **Gráfica.** Elige peticiones, p95, usuarios o errores y recorre las barras con el ratón o el teclado. Cada barra agrupa respuestas en intervalos de un segundo desde la primera muestra. El último intervalo puede ser parcial. Al filtrar se muestran los últimos 10 o 20 segundos registrados. Las tarjetas y la tabla siguen describiendo el ensayo completo.
- **Usuarios.** Se cuentan identificadores de usuarios virtuales distintos que completaron una petición en cada intervalo. Es una aproximación a la concurrencia.
- **Latencia.** Los percentiles interpolan las duraciones HTTP de k6, sin espera entre iteraciones. Las filas por destino excluyen las respuestas inválidas. El total las incluye. El panel de despliegues mide otro tramo, desde el gateway al servicio.
- **Revisión.** Un cuerpo válido por sí solo no prueba que cada petición haya llegado a la revisión deseada. Para comprobar esa correspondencia usa también [el ensayo de tráfico](../scripts/traffic.py).

## Datos y permisos

El contenedor de k6 usa la red del host para llegar al puerto local y recibe el script por entrada estándar. No recibe el token, volúmenes del proyecto ni el socket de Docker. El coordinador se ejecuta en el host, lee el token del gateway y realiza las operaciones autorizadas. El informe agregado se guarda en `build/performance.json` y en el volumen del gateway mediante sustitución atómica. La ruta pública de lectura `/api/performance` entrega el último informe o `null`. No ofrece ejecución remota de pruebas.

La vista de seguridad muestra los rechazos del proceso y enlaza la CI. La topología describe la ruta de aplicación y la última disponibilidad conocida. La cronología filtra los últimos 50 eventos conservados. Para investigar un bloqueo concreto, cruza hora y destino con Loki.
