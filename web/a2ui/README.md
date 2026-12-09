# @rorqual/web-a2ui

Assets del cliente web A2UI de Rorqual (`web-a2ui`).

## Instalación

```sh
npm install @rorqual/web-a2ui
```

Se incluye directamente en los arneses CLI (`@rorqual/harness-deno` y `@rorqual/harness-node`), así
que no hace falta instalarlo aparte para usar `rorqual web-a2ui`. Es un paquete puro de datos sin
dependencias de `@rorqual/harness` ni `@rorqual/launcher`. También se publica en JSR. El artefacto
npm es JavaScript con declaraciones en `dist/`; los assets del cliente viajan en el paquete y la
tabla que los sirve se genera en el build.
