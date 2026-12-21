# Pasaron 19 pruebas. ¿Por qué falló la construcción de la imagen?

[English](./README.md) · [Ver el script](./reproduce.sh) · [Release Lab](../../README.md)

## Dónde apareció el fallo

En un proyecto personal, GitHub Actions probaba una API de Java 21 y Spring Boot con PostgreSQL. Después, Docker Compose tenía que construir la imagen, arrancar los servicios y dejar la API lista para una petición HTTP.

| Evidencia del proyecto original | Primera ejecución | Tras el cambio |
| --- | --- | --- |
| Pruebas Maven en el runner | Pasaron 14 pruebas y 5 de integración | Pasaron las 19 |
| Maven Wrapper dentro de la imagen | Falló la verificación de la distribución | Verificación correcta |
| Arranque con Compose y petición HTTP | La construcción se interrumpió antes | Comprobación correcta |

La pista estaba en el orden de los pasos. Maven ya había terminado en el runner, pero dentro de la imagen fallaba antes de arrancar. Tocaba comparar los dos entornos.

## Un archivo distinto

El proyecto usaba Maven Wrapper 3.3.4 en modo `only-script`. La URL apuntaba a un ZIP y la configuración incluía el SHA-256 esperado para ese archivo. Sin una distribución en caché, esa versión del wrapper selecciona el `.tar.gz` cuando falta `unzip`. Ambos paquetes pueden contener los mismos ficheros, pero sus bytes son distintos. La comprobación de integridad detectó la diferencia.

El cambio consistió en instalar `unzip` en la **etapa de compilación** del Dockerfile, antes de invocar el wrapper. Se mantuvo la verificación del ZIP. A la imagen final de Java solo pasó el JAR de la aplicación.

## Cómo reproducirlo

Desde la raíz del repositorio, en Linux o Ubuntu bajo WSL, hacen falta Bash, GNU coreutils, grep, curl, zip, unzip, gzip y tar. El directorio temporal de `/tmp` debe permitir la ejecución.

```bash
bash labs/maven-wrapper/reproduce.sh
```

El script genera dos archivos locales con el mismo ejecutable de prueba y arranca el wrapper real de Apache en dos entornos temporales, cada uno con su propia caché vacía. Entre las dos ejecuciones cambia la disponibilidad de `unzip` para el proceso hijo. Curl solo puede leer archivos locales. El script mantiene intactas la configuración del equipo y la caché personal de Maven.

```text
PASS 1/2   without unzip   tar.gz requested   checksum rejected as expected
PASS 2/2   with unzip      zip requested      checksum verified and fixture started
```

La primera prueba exige que el wrapper seleccione el TAR.GZ y que falle exactamente la verificación esperada. Cualquier otro error hace fallar el laboratorio. La segunda exige que se seleccione el ZIP y se ejecute el fichero que contiene.

El experimento llega hasta el arranque del wrapper. Un pequeño programa simula Maven, de modo que no hace falta JDK, Docker, conexión a Internet ni acceso al proyecto original. El [flujo de GitHub Actions](../../.github/workflows/checks.yml) repite ambas comprobaciones. Las 19 pruebas de aplicación pertenecen al proyecto original.

## Qué comprobaría en otro proyecto

1. Localizar el primer comando que falla y el entorno donde se ejecuta.
2. Comparar la versión del wrapper, las herramientas instaladas y las cachés.
3. Contrastar el archivo concreto con la suma de verificación de una fuente de confianza.
4. Construir la imagen desde un entorno limpio y probar una petición HTTP.

## Fuentes

- [Incidencia 425 de Apache Maven Wrapper](https://github.com/apache/maven-wrapper/issues/425). Describe el comportamiento de la versión 3.3.4.
- [Configuración del wrapper](https://maven.apache.org/tools-archives/wrapper-3.3.4/maven-wrapper-plugin/wrapper-mojo.html). Explica la opción `distributionSha256Sum`.
- [Script original de Apache](https://github.com/apache/maven-wrapper/blob/maven-wrapper-3.3.4/maven-wrapper-distribution/src/resources/only-mvnw) en la etiqueta `maven-wrapper-3.3.4`. Se incluye la plantilla sin modificaciones junto con su [licencia](./vendor/apache-maven-wrapper/LICENSE) y [aviso](./vendor/apache-maven-wrapper/NOTICE).
