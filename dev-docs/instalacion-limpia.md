# Instalación limpia: probar Rorqual como usuario

Procedimiento para verificar el artefacto publicado **sin clonar el repositorio**. Se ejecuta en un
directorio vacío, con el home del usuario aislado, y cubre Deno, Node y Bun. Los clientes web
`web-basic` y `web-a2ui` se prueban como parte del CLI: desde `0.2.0` vienen incluidos en los
arneses (D317) y no se instalan por separado.

Es la contraparte de `deno task smoke:artifacts`: ese smoke prueba los tarballs locales; este prueba
lo que un usuario instala desde JSR y npm.

## Versión de referencia

La versión de la familia se lee de `tools/packages.ts` (`FAMILY_VERSION`). Los ejemplos usan
`0.2.2`; cámbiala por la versión publicada.

## Preparación

```bash
mkdir -p /tmp/rorqual-user-smoke && cd /tmp/rorqual-user-smoke
export RORQUAL_HOME=/tmp/rorqual-user-smoke/home
```

## Deno

```bash
mkdir deno && cd deno
deno add jsr:@rorqual/harness@0.2.2 jsr:@rorqual/harness-deno@0.2.2
```

El CLI se instala desde el subpath `./bin`:

```bash
deno install -g -n rorqual-smoke \
  --allow-env --allow-net --allow-read --allow-write --allow-run \
  jsr:@rorqual/harness-deno@0.2.2/bin

rorqual-smoke --version
rorqual-smoke --list-modes
```

`--list-modes` debe mostrar `acp`, `ask`, `config`, `profile`, `repl`, `serve`, `web-a2ui` y
`web-basic` sin instalar ningún paquete adicional.

```bash
rorqual-smoke web-basic --port 18889 --anonymous
```

En otra terminal:

```bash
curl -s http://127.0.0.1:18889/health   # {"status":"ok"}
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:18889/  # 200
```

## Node

```bash
mkdir node && cd node
npm init -y
npm install @rorqual/harness-node@0.2.2
npx rorqual --version
npx rorqual --list-modes
```

`--list-modes` debe incluir `web-basic` y `web-a2ui`; no hay que instalar ningún addon. El mismo
paquete publica los bins `rorqual` y `rorqual-bun`.

## Bun

```bash
mkdir bun && cd bun
bun init -y
bun add @rorqual/harness-node@0.2.2
bunx rorqual --version
bunx rorqual-bun --version
bunx rorqual --list-modes
```

Bun también puede ejecutar el bin `rorqual-bun`; ambos aceptan los mismos modos y flags.

## Qué revisar en los registros

JSR:

```bash
curl -s https://jsr.io/@rorqual/harness/meta.json | head -c 200
curl -s https://jsr.io/@rorqual/harness-deno/meta.json | head -c 200
curl -s https://jsr.io/@rorqual/webui/meta.json | head -c 200
```

`latest` debe ser la versión publicada y `versions` debe contenerla.

npm:

```bash
npm view @rorqual/harness version
npm view @rorqual/harness-node version
npm view @rorqual/webui version
npm view @rorqual/web-basic version
npm view @rorqual/web-a2ui version
```

Todos los paquetes del mapa npm deben devolver la misma versión. En paquetes nuevos verás además
`0.0.0-stage` en la lista de versiones: es el placeholder de **staged publishing** que npm crea para
un paquete que todavía no existía. No es la versión instalable ni debe usarse; `latest` debe apuntar
a la versión real. Si hay una versión pendiente de revisión, `npm stage list` la muestra y no debe
quedar ninguna antes de dar el release por cerrado.

Un paquete npm publicado con un token (el primer release) no lleva atestación de procedencia. Las
versiones publicadas por trusted publishing desde GitHub Actions sí la llevan; eso se configura
después del primer publish.

## Criterio de cierre

- Deno: `--version`, `--list-modes` con `web-basic` y `web-a2ui`, `/health` y `/` responden.
- Node: `npx rorqual --version`, `--list-modes` y los binarios `rorqual`/`rorqual-bun` presentes.
- Bun: `bunx rorqual --version`, `bunx rorqual-bun --version` y `--list-modes`.
- JSR y npm sirven la misma versión en todos los paquetes del mapa.
- Ningún paquete JSR se publicó con `--allow-slow-types`.

## Registro histórico de la primera pasada

Las filas siguientes conservan el registro de `0.1.x`. Los addons web que aparecen se retiraron en
`0.2.0` (D317): desde entonces los clientes web viajan dentro de los arneses.

| Fecha      | Versión | Deno base | Deno + web | Node | Bun | Nota                                                                  |
| ---------- | ------- | --------- | ---------- | ---- | --- | --------------------------------------------------------------------- |
| 2026-12-07 | 0.1.0   | falla     | pendiente  | ok   | ok  | El CLI base falla sin addons por el error de import map de Deno.      |
| 2026-12-09 | 0.1.1   | ok        | ok         | ok   | ok  | CLI base, web-basic, `/health` y `/` desde JSR; Node y Bun desde npm. |
