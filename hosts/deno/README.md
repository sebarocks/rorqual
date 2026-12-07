# @rorqual/harness-deno

Arnés pre-compuesto de Rorqual para Deno y su CLI.

## Instalación

Para la librería:

```sh
deno add jsr:@rorqual/harness-deno
```

Para el CLI, el paquete exporta `@rorqual/harness-deno/bin`. Deno instala el binario con las
permisos que se le pasan en la instalación:

```sh
deno install -g -n rorqual \
  --allow-env --allow-net \
  --allow-read="$HOME/.agents,$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual,." \
  --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  jsr:@rorqual/harness-deno/bin
```

Después: `rorqual --help`, `rorqual --version` o `rorqual repl`. Las sesiones viven en
`$RORQUAL_HOME` o `~/.rorqual`; `--local` las mueve a `<workspace>/.rorqual`.

## Entradas

`@rorqual/harness-deno` expone `createDenoHarness()`, `rootOptions()` y `VERSION`.
