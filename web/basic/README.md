# @rorqual/web-basic

Assets del cliente web básico de Rorqual (`web-basic`).

## Instalación

```sh
npm install @rorqual/web-basic
```

Se incluye directamente en los arneses CLI (`@rorqual/harness-deno` y `@rorqual/harness-node`), así
que no hace falta instalarlo aparte para usar `rorqual web-basic`. Es un paquete puro de datos sin
dependencias de `@rorqual/harness` ni `@rorqual/launcher`. También se publica en JSR. El artefacto
npm es JavaScript con declaraciones en `dist/`; los assets del cliente viajan en el paquete y la
tabla que los sirve se genera en el build.
