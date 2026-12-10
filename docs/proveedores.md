# Proveedores

Rorqual no trae rutas de proveedor preconfiguradas. Antes de usar `ask`, `repl` o `serve` hay que
crear una ruta, resolver su credencial si la necesita, ejecutar `connect` y elegir un modelo.

```bash
deno task rorqual config
deno task rorqual providers list
deno task rorqual providers connect ID_DE_RUTA
deno task rorqual providers login ID_DE_RUTA
```

`config` abre un menú con el estado y las operaciones: agregar o editar una ruta, probar conexión,
elegir el default, gestionar credenciales y eliminar. Antes del menú detecta credenciales en el
entorno y pide confirmación para importarlas al almacén.

`web-basic` y `web-a2ui` pueden arrancar sin proveedor y ofrecen onboarding en el cliente. Al abrir
por primera vez detectan credenciales, crean las rutas faltantes, las conectan y muestran el
resultado. Si hay un solo modelo listo, lo eligen; si hay varios, hay que elegir.

## Almacenamiento

- `<config>/providers.json` (`~/.config/rorqual/providers.json`): rutas y modelo predeterminado.
- `<cache>/providers/<id>/models.json` (`~/.cache/rorqual/providers/<id>/models.json`): catálogo
  descubierto.
- `<config>/credentials.json` (`~/.config/rorqual/credentials.json`): credenciales guardadas por
  referencia `store`.

`RORQUAL_HOME` unifica todas las raíces en un solo directorio. `RORQUAL_PROVIDERS_FILE` apunta a
otro `providers.json`, por ejemplo en CI. El catálogo no se guarda en `providers.json`; se descubre
con `connect`.

## Credenciales

`providers.json` guarda referencias, nunca secretos:

- `{ "store": "nombre" }`: usa `<config>/credentials.json`.
- `{ "file": { "path": "/ruta/privada" } }`: lee otro archivo.
- `{ "env": ["MI_API_KEY"] }`: lee una variable del entorno.

Si una referencia combina fuentes, se prueban en orden `store`, `file`, `env`.

No pongas secretos en `headers`, ejemplos, logs ni archivos versionados. `providers login` y
`providers logout` requieren una referencia `store`.

## Rutas

- Las rutas `openai-compatible` exigen una `baseUrl` absoluta HTTP(S), sin credenciales, consulta ni
  fragmento. Pueden convivir varias rutas con endpoints distintos.
- `connect` necesita que el proveedor liste modelos. Si falla o la lista está vacía, la ruta no está
  lista; no hay fallback manual.
- La ventana de contexto se guarda con cada modelo descubierto. Si el listado no la declara o el
  valor no es creíble, la completa models.dev. Un modelo local sin ventana y sin entrada en
  models.dev no muestra porcentaje en el medidor.

## Variables de entorno

`config` y el primer onboarding detectan `OPENAI_API_KEY`, `OPENROUTER_API_KEY`,
`ANTHROPIC_API_KEY`, `GOOGLE_API_KEY` y `GEMINI_API_KEY`. `OPENAI_MODEL` y similares no fijan el
default del host; usa `config`, la web o `--provider`/`--model`.

`.env` no se carga solo en Deno ni en Node; Bun lo carga automáticamente. En Deno, `--allow-env` es
necesario. `RORQUAL_HTTP_TOKEN` no es una credencial de proveedor: autentica clientes de `serve`.

`--provider` y `--model` eligen una ruta y un modelo descubiertos para una ejecución, sin eludir el
preflight. `--provider` exige `--model`; `--model` solo usa la ruta del default.

## CI

```json
{
  "version": 1,
  "routes": [{
    "id": "gateway-ci",
    "template": "openai-compatible",
    "baseUrl": "https://gateway.example.test/v1",
    "credential": { "env": ["CI_LLM_API_KEY"] }
  }]
}
```

Guarda el archivo en una ruta estable, apunta `RORQUAL_PROVIDERS_FILE` a ella e inyecta
`CI_LLM_API_KEY` desde el gestor de secretos. El proceso necesita acceso de lectura al archivo de
configuración y al caché del home. Después ejecuta `providers connect gateway-ci`, comprueba los
modelos con `providers list` y pasa `--provider gateway-ci --model <id>` o elige un default.

La referencia completa está en [`../dev-docs/guia-uso.md`](../dev-docs/guia-uso.md) §3 y
[`../dev-docs/proveedores.md`](../dev-docs/proveedores.md).
