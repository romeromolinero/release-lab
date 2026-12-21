# Release Lab

[**Álvaro Romero Molinero**](https://github.com/romeromolinero) · [![Release checks](https://github.com/romeromolinero/release-lab/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/romeromolinero/release-lab/actions/workflows/checks.yml)

[English](README.md) · [Diseño](docs/design.md) · [Seguridad](SECURITY.md) · [Vista móvil](docs/mobile.png) · [Flujo de CI](.github/workflows/checks.yml)

En los despliegues de servicios Java hay una pregunta que me interesa especialmente. **¿Qué haces si necesitas volver atrás y la versión anterior también está fallando?**

En este laboratorio puedes probarlo. Pasa el tráfico a Green y vuelve a Blue. Detén Green e intenta revertir. El gateway comprueba Green antes de cambiar la ruta. Si falla la comprobación, Blue sigue respondiendo. Puedes verlo en el panel o seguir las peticiones a `/live` desde otra terminal. [Reproducir el fallo paso a paso](docs/incident.md).

### Cambio de versión bajo carga

![Rendimiento de Blue y Green en la vista clara](docs/load-es.png)

En [este ensayo de 40 segundos](https://github.com/romeromolinero/release-lab/actions/runs/50849263506) k6 registró 942 respuestas válidas. Las barras muestran qué destino respondió más veces cada segundo. El p95 fue de 2,06 ms y el p99 de 41,69 ms. El resultado corresponde a un único runner y no predice la capacidad de producción.

Tras desplegar con Compose, ejecuta `python3 scripts/performance.py --compose` sin otros operadores. Cambiará la ruta y volverá al destino inicial. Abre [Rendimiento](http://127.0.0.1:8080/?lang=es#load) para consultar el resultado.

[Guía del ensayo](docs/performance.md) · [Informe JSON](docs/performance.json) · [Tema oscuro](docs/load-en.png)

### Una incidencia, dos vistas

[Panel en español](docs/route.png) · [Panel en inglés](docs/route-en.png) · [Prueba del navegador](docs/dashboard.png) · [Ejecución en CI](https://github.com/romeromolinero/release-lab/actions/runs/50842814941)

![Blue sigue activo en la revisión 2 tras bloquear la reversión a Green](docs/route.png)

**¿Por qué aparece Green disponible si la reversión falló?** El navegador toma la captura después de recuperar Green. El historial conserva el rechazo y Blue sigue activo en la revisión 2.

![Grafana muestra la caída del destino de reserva, el rechazo y los registros](docs/incident.png)

**¿Cómo se comprueba?** Sigue la fila de Green, el contador de reversiones y el registro inferior. Prometheus muestrea la disponibilidad. Alloy envía a Loki la decisión del gateway. Las dos capturas proceden del mismo [ensayo automatizado](scripts/incident.py).

[Reproducir la incidencia](docs/incident.md) · [Consultar la decisión en Java](src/lab/Ledger.java) · [Revisar el aislamiento de los registros](SECURITY.md#monitoring-boundaries)

## Un resultado que puedes repetir

En una ejecución local con cuatro procesos Java, un cliente hizo **49 peticiones** a `/live`. Respondió Blue en 13, Green en 25 y Blue en las 11 restantes tras la reversión. Las 49 respuestas coincidieron con el destino esperado para su revisión. La promoción de Preview devolvió 503 y conservó la ruta de Green.

[Datos de esa ejecución](docs/traffic.local.json) · [Script de medida](scripts/traffic.py). La cantidad de peticiones depende de los tiempos del equipo. Esta muestra acotada no permite garantizar disponibilidad continua.

## Puesta en marcha

```bash
git clone https://github.com/romeromolinero/release-lab.git
cd release-lab
```

Abre una terminal en la raíz del proyecto en Linux o WSL2. Elige un modo.

| Modo | Requisitos | Arranque | Consultar el token local |
| --- | --- | --- | --- |
| Contenedores | Docker, Compose v2 con `--wait`, Bash, Python 3.11+ y curl | `bash scripts/deploy.sh` | `docker compose exec -T gateway cat /data/operator.token` |
| Procesos | JDK 21 y Python 3.11+ | `python3 scripts/local.py` | `cat .lab/operator.token` en otra terminal |

Abre [127.0.0.1:8080](http://127.0.0.1:8080). Elige [español](http://127.0.0.1:8080/?lang=es) o [inglés](http://127.0.0.1:8080/?lang=en). Cambiar de idioma recarga la página y cierra la sesión de operador. Mantén el token fuera de capturas y mensajes. El modo local usa los puertos 8080 a 8083. Con Compose solo se publica el 8080 en la interfaz local.

1. Pulsa **GET /live**. En el primer arranque verás `{"slot":"blue","version":"1.0.0"}`.
2. Pulsa **Promover** en Green, introduce el token y confirma. Recarga `/live` y comprueba la respuesta de Green.
3. Pulsa **Probar bloqueo** en Preview. El proceso está vivo y devuelve 503 en su sonda de disponibilidad. Comprueba que se conserva la revisión.
4. Pulsa **Revertir**. El servicio anterior vuelve a pasar las comprobaciones antes de recibir peticiones.
5. Ejecuta `python3 scripts/traffic.py --compose` para repetir el ejercicio con un lector HTTP en paralelo. Para el modo de procesos en el puerto predeterminado usa `--local`. El ejercicio cambia la ruta dos veces, recupera el destino inicial si termina bien y conserva el historial.

Para detenerlo, usa `docker compose down` o Ctrl+C. Cada modo mantiene su propio estado y token entre arranques. [Guía de incidencias](docs/runbook.md).

## Dónde está cada decisión

| Pregunta | Código | Prueba |
| --- | --- | --- |
| ¿Qué ocurre si dos pestañas confirman a la vez? | [Control de revisión y escritura sincronizada](src/lab/Ledger.java) | [Dos peticiones concurrentes](tests/test_release.py) obtienen un 200 y un 412 |
| ¿Y si falla el disco? | [Escritura temporal y sustitución atómica](src/lab/Ledger.java) | Una prueba provoca el fallo de guardado y verifica la ruta activa |
| ¿Puede el operador elegir cualquier URL? | [Destinos cerrados](src/lab/Slot.java) y [rutas explícitas](src/lab/Gateway.java) | Se comprueban credenciales, métodos y destino |
| ¿Y si un cambio publica un servicio interno? | [Política de Compose](scripts/policy.py) | [Pruebas de configuración](tests/test_policy.py) rechazan puertos, montajes y privilegios indebidos |
| ¿Cómo se comprueba la entrega? | [GitHub Actions](.github/workflows/checks.yml) | Pruebas, construcción de imagen, inventario de componentes, escaneo y despliegue efímero en el runner |

El panel cambia el tráfico entre instancias predefinidas. Los tres servicios usan la misma imagen con distintos roles y respuestas. El laboratorio se limita a este entorno local. No administra clústeres ni crea infraestructura en la nube.

## Por qué cambió la imagen

La primera ejecución con contenedores terminó en verde. Al revisar el detalle de Grype aparecieron 17 coincidencias con parche disponible en cinco paquetes. [Qué dejaba pasar el umbral inicial y cómo comprobar la imagen](SECURITY.md#a-green-build-still-had-packages-to-patch).

## Validación

```bash
python3 -m unittest discover -s tests -v
bash labs/maven-wrapper/reproduce.sh
```

La primera orden compila Java y prueba el comportamiento HTTP, la recuperación y las políticas de los contenedores. La segunda reproduce, sin Internet, un [fallo independiente de Maven Wrapper](labs/maven-wrapper/README.es.md). La prueba opcional del navegador está en la [guía de operación](docs/runbook.md#browser-check).

La plantilla de Apache incluida en el experimento mantiene su [licencia](labs/maven-wrapper/vendor/apache-maven-wrapper/LICENSE) y [aviso](labs/maven-wrapper/vendor/apache-maven-wrapper/NOTICE) originales.

## ¿Puedo volver a la versión anterior?

Tras el despliegue en Compose, ejecuta `bash scripts/observe.sh`. Abre [Grafana](http://127.0.0.1:3000/) y las [alertas locales](http://127.0.0.1:9090/alerts). Solo para una máquina de confianza. Grafana permite lectura anónima. Los puertos se enlazan a la interfaz local. Las cuatro imágenes auxiliares quedan fuera del escaneo de la imagen Java.

1. Ejecuta `python3 scripts/traffic.py --compose`. Comprueba qué destino quedó activo y cuál figura en **Revertir**.
2. Detén solo el destino anterior como en el [ejercicio 2](docs/runbook.md#ejercicio-2--el-destino-de-la-reversión-está-caído). Espera unos 25 segundos. Busca **StandbyUnavailable** en Prometheus.
3. Intenta revertir. Comprueba que aumenta el contador de reversiones bloqueadas y que la revisión y los errores de /live se mantienen. Recupera el contenedor incluso si falla la prueba. Comprueba que vuelve a estar listo y que la alerta desaparece.

Se toma una muestra cada cinco segundos. Un cambio corto puede quedar entre muestras. La latencia mide el viaje del gateway al destino y vuelta. El p95 es una estimación del último minuto. Preview falla a propósito. Las alertas se evalúan localmente, sin enviar avisos externos.

Ejecuta `bash scripts/observe.sh stop` antes de retirar el laboratorio. Conserva los volúmenes y elimina solo los cuatro contenedores de monitorización.

La interfaz sirve [Manrope](web/OFL.txt) desde el propio gateway bajo licencia SIL Open Font License. Los contadores y la latencia media del destino abarcan el tiempo desde el arranque del gateway. Sin peticiones, la latencia aparece como un guion.

[ADR 001 · Navegación y sesión de operador](docs/adr/001-navigation.md)
