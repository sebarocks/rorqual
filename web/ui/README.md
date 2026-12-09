# @rorqual/webui

Assets compartidos (`/lib/*`: transporte, SSE, markdown, temas y utilidades de ajustes) de los
clientes web de Rorqual (`@rorqual/web-basic` y `@rorqual/web-a2ui`).

## Instalación

```sh
npm install @rorqual/webui
```

Se incluye directamente como dependencia de `@rorqual/web-basic`, `@rorqual/web-a2ui` y los arneses
CLI (`@rorqual/harness-deno`, `@rorqual/harness-node`). Es un paquete puro de datos sin dependencias
de runtime. También se publica en JSR. El artefacto npm es JavaScript con declaraciones en `dist/`;
los archivos de `lib/` viajan en el paquete y la tabla que los sirve se genera en el build.
