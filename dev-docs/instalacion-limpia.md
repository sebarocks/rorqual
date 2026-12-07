# Instalación limpia: probar Rorqual como usuario

Procedimiento para verificar el artefacto publicado **sin clonar el repositorio**. Se ejecuta en un
directorio vacío, con el home del usuario aislado, y cubre Deno, Node y Bun, además de los addons web
opcionales.

Es la contraparte de `deno task smoke:artifacts`: ese smoke prueba los tarballs locales; este prueba
lo que un usuario instala desde JSR y npm.

## Versión de referencia

La versión de la familia se lee de `tools/packages.ts`. Los ejemplos usan `0.1.1`; cámbiala por la
versión publicada.

## Preparación

```bash
mkdir -p /tmp/rorqual-user-smoke && cd /tmp/rorqual-user-smoke
export RORQUAL_HOME=/tmp/rorqual-user-smoke/home
```

En Deno 2.9, una versión publicada hace menos de 24 horas queda bloqueada por
`minimumDependencyAge`. Para probarla en el momento usa `--min-dep-age=0` en `deno add`, `deno install`,
`deno run` y `deno cache`. Después de 24 horas el flag no hace falta.

## Deno

```bash
mkdir deno && cd deno
deno add --min-dep-age=0 jsr:@rorqual/harness@0.1.1 jsr:@rorqual/harness-deno@0.1.1
```

El CLI se instala desde el subpath `./bin`:

```bash
deno install -g -n rorqual-smoke --min-dep-age=0 \
  --allow-env --allow-net \
  --allow-read="$HOME/.agents,$RORQUAL_HOME,." \
  --allow-write="$RORQUAL_HOME,." \
  --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  jsr:@rorqual/harness-deno@0.1.1/bin

rorqual-smoke --version
rorqual-smoke --list-modes
```

`--list-modes` debe funcionar **sin** addons web y mostrar `web-basic` y `web-a2ui` como
`(no instalado: …)`. Si el CLI falla con `Import "@rorqual/web-basic" not a dependency and not in
import map`, el descubrimiento de addons está tratando mal la ausencia: es el defecto que corrige
0.1.1.

Instala un cliente y comprueba que el modo pasa a estar disponible:

```bash
deno add --min-dep-age=0 jsr:@rorqual/web-basic@0.1.1
rorqual-smoke --list-modes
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
npm install @rorqual/harness-node@0.1.1
npx rorqual --version
npx rorqual --list-modes
```

Después, el addon web:

```bash
npm install @rorqual/web-basic@0.1.1
npx rorqual --list-modes
node -e "const m = await import('@rorqual/web-basic'); console.log(m.version, m.mode.name)"
```

El `import` debe funcionar en Node: el artefacto npm de los clientes es JavaScript en `dist/`, no
TypeScript. Node no procesa TypeScript dentro de `node_modules`.

## Bun

```bash
mkdir bun && cd bun
bun init -y
bun add @rorqual/harness-node@0.1.1
bunx rorqual --version
bunx rorqual --list-modes
```

Bun también puede ejecutar el bin `rorqual-bun`.

## Qué revisar en los registros

JSR:

```bash
curl -s https://jsr.io/@rorqual/harness/meta.json | head -c 200
curl -s https://jsr.io/@rorqual/harness-deno/meta.json | head -c 200
```

`latest` debe ser la versión publicada y `versions` debe contenerla.

npm:

```bash
npm view @rorqual/harness version
npm view @rorqual/harness-node version
npm view @rorqual/web-basic version
```

Debe devolver la misma versión. En paquetes nuevos verás además `0.0.0-stage` en la lista de
versiones: es el placeholder de **staged publishing** que npm crea para un paquete que todavía no
existía. No es la versión instalable ni debe usarse; `latest` debe apuntar a la versión real. Si hay
una versión pendiente de revisión, `npm stage list` la muestra y no debe quedar ninguna antes de
dar el release por cerrado.

Un paquete npm publicado con un token (el primer release) no lleva atestación de procedencia. Las
versiones publicadas por trusted publishing desde GitHub Actions sí la llevan; eso se configura
después del primer publish.

## Criterio de cierre

- Deno: `--version`, `--list-modes` sin addons y con `web-basic`, `/health` y `/` responden.
- Node: `npx rorqual --version`, `--list-modes` y el addon web importa.
- Bun: `bunx rorqual --version` y `--list-modes`.
- JSR y npm sirven la misma versión en los paquetes compartidos.
- Ningún paquete JSR se publicó con `--allow-slow-types`.

## Registro de la primera pasada

| Fecha      | Versión | Deno base | Deno + web | Node | Bun | Nota                                                                 |
| ---------- | ------- | --------- | ---------- | ---- | --- | -------------------------------------------------------------------- |
| 2026-12-07 | 0.1.0   | falla     | pendiente  | ok   | ok  | El CLI base falla sin addons por el error de import map de Deno.     |
| pendiente  | 0.1.1   | pendiente | pendiente  | ok   | ok  | 0.1.1 corrige el descubrimiento de addons; verificar tras publicar.  |
