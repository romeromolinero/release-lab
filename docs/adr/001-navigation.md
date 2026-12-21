# ADR 001 · Navegación y sesión de operador

**Aceptada · 21 de diciembre de 2026**

## Incidencia

Al volver desde Resumen mediante el logotipo, la aplicación reconstruía la URL con el idioma. Desaparecía el parámetro del tema y el navegador cargaba otro documento. El operador perdía la autorización que mantenía la página anterior.

## Decisión

Las vistas internas utilizan fragmentos. Desde `/?lang=es&theme=dark#summary-view`, el enlace de marca apunta a `#deploy`. El navegador conserva la consulta y el documento. El cambio de vista no envía una credencial al servidor.

El tema y el idioma forman parte del enlace compartible. El token solo vive en la memoria del documento. Nunca se incluye en el enlace, las cookies ni el almacenamiento web. Una recarga completa inicia una sesión de lectura. Seleccionar el idioma actual no hace nada. Cambiar a otro idioma reconstruye el documento y pide confirmación si existe una sesión de operador.

## Alternativas y límites

Guardar la clave en sessionStorage habría permitido recuperarla tras una recarga, pero prolongaría su exposición a código ejecutado en ese origen. Una sesión de servidor requeriría caducidad, revocación y nuevas protecciones para las escrituras. La demo conserva el modelo de un operador local.

## Verificación

La [prueba de navegador](../../tests/browser.py) promueve Green, activa el tema oscuro, abre Resumen y vuelve por la marca. Comprueba que se puede revertir sin introducir de nuevo el token y que al recargar se conserva el tema y se pierde la autorización. También cancela el cambio de idioma para comprobar que la sesión sigue activa.
