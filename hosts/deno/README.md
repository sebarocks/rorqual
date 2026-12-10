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
  --allow-read="$HOME/.config/rorqual,$HOME/.local/share/rorqual,$HOME/.cache/rorqual,$HOME/.rorqual,$HOME/.agents,." \
  --allow-write="$HOME/.config/rorqual,$HOME/.local/share/rorqual,$HOME/.cache/rorqual,$HOME/.rorqual,." \
  --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  jsr:@rorqual/harness-deno/bin
```

Después: `rorqual --help`, `rorqual --version`, `rorqual repl` o `rorqual web-basic` (los clientes
web `web-basic` y `web-a2ui` vienen incluidos). El estado sigue XDG (`~/.config/rorqual`,
`~/.local/share/rorqual`, `~/.cache/rorqual`) o `$RORQUAL_HOME`; un `~/.rorqual` heredado se adopta
con aviso hasta ejecutar `rorqual migrate-home`. `--local` mueve sesiones, extensiones y reglas a
`<workspace>/.rorqual`.

## Entradas

`@rorqual/harness-deno` expone `createDenoHarness()`, `rootOptions()` y `VERSION`.
