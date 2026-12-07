# Changelog

Los cambios de sistema o código se registran aquí. El detalle de desarrollo y las decisiones viven
en `dev-docs/`.

## 0.1.1 — pendiente de publicación

Corrige el arranque del CLI en Deno cuando no hay ningún addon web instalado.

### Correcciones

- `discoverAddons` reconoce el error de import map de Deno
  (`Import "…" not a dependency and not in import map`) como «addon no instalado». Antes, el CLI
  base fallaba al arrancar en una instalación limpia de JSR.
- La documentación de instalación fija la versión y explica `--min-dep-age=0` para las primeras 24
  horas de una publicación.

## 0.1.0 — publicado

Primer release de la familia. Publica Stroma y Rorqual en JSR y npm desde el mismo tag y la misma
versión.

### Paquetes

- `@rorqual/stroma`, `@rorqual/harness`, `@rorqual/launcher`, `@rorqual/sandbox` y
  `@rorqual/providers` en JSR y npm.
- Stroma se publica como `@rorqual/stroma` (D315): el scope `@stroma` no se usa y la separación con
  Rorqual queda en el código, no en el namespace.
- `@rorqual/platform-deno` y `@rorqual/harness-deno` en JSR; `@rorqual/platform-node`,
  `@rorqual/platform-bun` y `@rorqual/harness-node` en npm.
- `@rorqual/harness-node` cubre Node y Bun con la raíz y el subpath `./bun`, y publica los `bin`
  `rorqual` y `rorqual-bun`.
- `@rorqual/providers` reúne OpenAI, OpenRouter, Anthropic y Google en un solo paquete con un
  subpath por proveedor.

### Clientes web

- `@rorqual/web-basic` y `@rorqual/web-a2ui` son addons opcionales que el arnés descubre al
  arrancar; no son dependencias de los arneses.
- Los artefactos npm de los clientes publican JavaScript con declaraciones en `dist/`; los assets
  viajan en el paquete y la tabla que los sirve se genera en el build.

### Distribución

- El formato de sesión se publica como **v1**, sin migradores ni lectores de versiones previas.
- `@rorqual/harness-deno` exporta `./bin`, así que el CLI se instala desde JSR con
  `deno install -g`.
- `tools/release.ts` implementa el procedimiento de release: chequeo de árbol y tag, build npm,
  dry-runs de ambos registros y publicación en orden de dependencias.
- `tools/artifact-smoke.ts` empaqueta, instala en un directorio limpio y prueba el CLI, los addons
  web y un consumidor TypeScript.
- `check:version` comprueba además que los `exports` apunten a archivos existentes, que todo paquete
  JSR tenga README y que los paquetes npm declaren descripción, repositorio canónico, README y
  LICENSE.
- Workflows de verificación y de release en GitHub Actions; el release usa OIDC para JSR y npm.
