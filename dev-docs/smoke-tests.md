# Smoke tests

| Campo        | Valor                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Guía vigente.** No son la suite de pruebas ni forman parte de `deno task verify`.                                                   |
| Ámbito       | `examples/*-smoke.ts`, las tareas `deno task smoke:*` y la diferencia con `deno task test`.                                           |
| Documentos   | [`examples/README.md`](../examples/README.md), [`development-log.md`](development-log.md) y [`deno.json`](../deno.json) (las tareas). |
| Verificación | Cada smoke se ejecuta a mano; el resultado es diagnóstico, no una puerta de CI.                                                       |

## 1. Qué es un smoke test

Un **smoke test** es una prueba mínima de que un recorrido arranca y funciona de punta a punta. No
cubre todos los casos ni sustituye a los tests: comprueba el cableado —que los puertos, permisos,
credenciales y procesos encajan— y falla rápido cuando algo esencial está roto.

La suite de `deno task test` usa dobles: LLM simulado, transportes falsos y stores en memoria. Los
smokes usan piezas reales: un socket, un proceso hijo, el disco, `bwrap` o un proveedor de LLM. Por
eso son **opt-in**: no se ejecutan en cada cambio, necesitan entorno y algunos gastan dinero.

## 2. Smoke no es la suite

|                    | Suite (`deno task test` / `verify`) | Smoke (`deno task smoke:*`)                     |
| ------------------ | ----------------------------------- | ----------------------------------------------- |
| Cuándo corre       | En cada cambio y en CI              | A mano, cuando se decide                        |
| Determinismo       | Alto: dobles y fixtures             | Bajo: red, procesos, modelos reales             |
| Credenciales       | No                                  | Algunos sí (`OPENAI_*`, `RORQUAL_BWRAP`, token) |
| Coste              | Bajo                                | Variable; `smoke:authoring` gasta tokens        |
| Qué pregunta       | “¿Sigue cumpliéndose el contrato?”  | “¿Esto funciona fuera del laboratorio?”         |
| Qué hacer si falla | Arreglar antes de integrar          | Diagnosticar; puede ser entorno o un bug real   |

`deno task verify` no incluye ningún `smoke:*`. Si un smoke falla, la suite puede seguir en verde:
son preguntas distintas.

## 3. Cómo se ejecutan

```bash
deno task smoke:<nombre>
```

Cada tarea de [`deno.json`](../deno.json) fija sus permisos. Las variables de entorno se pasan en la
invocación; no hay un `.env` que los smokes carguen solos. Ejemplos:

```bash
OPENAI_API_KEY=... OPENAI_MODEL=... deno task smoke:authoring
RORQUAL_BWRAP=/ruta/a/bwrap deno task smoke:containment
deno task smoke:deployment
```

Los smokes escriben en `.scratch/`, `.rorqual/` o en un directorio temporal, según la tarea.
`smoke:authoring` y `smoke:authoring-open` conservan **siempre** el home, el workspace,
`transcript.txt` y `smoke.log` en `.scratch/<nombre>-smoke-*`, tanto si pasan como si fallan; el
resto sigue la receta de su tarea.

## 4. Catálogo

| Tarea                      | Qué comprueba                                                      | Necesita                    |
| -------------------------- | ------------------------------------------------------------------ | --------------------------- |
| `smoke:store`              | El store de sesiones persiste y reabre un `.jsonl` real.           | `.rorqual`                  |
| `smoke:http`               | HTTP/SSE contra un socket real, con admisión y reanudación.        | Loopback                    |
| `smoke:web`                | El cliente web y la API en el mismo origen.                        | Loopback                    |
| `smoke:web-onboarding-cdp` | Onboarding real en ambos clientes; alta, detección y recarga.      | Navegador CDP y loopback    |
| `smoke:surface`            | La superficie de perfil en `serve`.                                | Loopback                    |
| `smoke:mcp`                | MCP por stdio contra un servidor hijo.                             | Proceso hijo                |
| `smoke:mcp-http`           | MCP por HTTP con sesión y SSE.                                     | Loopback                    |
| `smoke:acp`                | ACP contra un editor/proceso hijo.                                 | Proceso, disco, entorno     |
| `smoke:shell`              | El runner real de `shell` con la allowlist del despliegue.         | Proceso, disco              |
| `smoke:web-cap`            | El puerto real de red de `web`.                                    | Loopback                    |
| `smoke:web-search`         | `webSearch` y adaptadores Brave/Tavily/SearXNG (y en vivo opt-in). | Loopback (o clave/URL real) |
| `smoke:skills`             | Descubrimiento y activación de skills con el puerto real.          | Disco                       |
| `smoke:containment`        | Contención de procesos con `bwrap` en Linux.                       | `bwrap`, Linux              |
| `smoke:deployment`         | Instalar, montar y usar una extensión con el store real de Deno.   | `.rorqual`                  |
| `smoke:authoring`          | Un LLM real escribe, construye e instala una extensión.            | `OPENAI_*`, red, `.scratch` |
| `smoke:authoring-open`     | Un LLM real escribe la extensión desde una especificación.         | `OPENAI_*`, red, `.scratch` |
| `smoke:providers`          | Un turno real por ruta (ejemplo de plugins).                       | `ANTHROPIC_*`, red          |

La receta detallada de cada smoke está en [`examples/README.md`](../examples/README.md).

## 5. `smoke:authoring`

```bash
OPENAI_API_KEY=... OPENAI_MODEL=... deno task smoke:authoring
OPENAI_BASE_URL=https://... deno task smoke:authoring   # gateway compatible
```

El smoke monta la composición `creator` con el store real de Deno sobre un home temporal en
`.scratch/`, arranca un run con un proveedor real y pide al modelo que:

1. escriba el fuente de una extensión y llame `build_extension`;
2. instale el manifiesto resultante con `install_extension`.

El smoke aprueba automáticamente las tarjetas de aprobación y **exige** el recorrido completo:

- que el índice del perfil tiene un registro `install`;
- que `<home>/extensions/objects/<hash>/mod.js` existe;
- que llega `session.reloaded` en 10 segundos;
- que la tool `line_count` está montada y responde;
- imprime la salida de `line_count` (`3` para el texto de prueba).

El home se siembra con `profiles/creator/profile.json` para que `install_extension` actualice la
declaración, no solo el índice, y el prompt pide `consumes: ["tools"]` para que el manifiesto
declare lo que el componente inyecta.

El smoke conserva siempre el home, el workspace, `transcript.txt` (los mensajes) y `smoke.log` (todo
lo que imprimió) bajo `.scratch/`, también cuando termina bien.

**Qué significa que falle.** Puede ser que el modelo no siga las instrucciones, que no elija las
tools, que la recarga no llegue o que la tool no monte. El smoke no distingue por sí solo entre “el
harness está roto” y “el modelo no colaboró”: imprime la transcripción y conserva el home y el log
para eso. Un fallo aquí **no** rompe la suite ni bloquea `verify`.

**Qué no prueba.** Que el modelo escriba código portable en general, ni que lo haga bien en tareas
distintas. Para eso hace falta un eval, no un smoke.

## 6. Smoke de capacidad: `smoke:authoring-open`

```bash
OPENAI_API_KEY=... OPENAI_MODEL=... deno task smoke:authoring-open
```

Es la versión **sin fuente**: el prompt no trae el código. El modelo lee `AUTHORING.md` del
workspace —forma del componente, contrato de `build_extension` e `install_extension`— y escribe una
extensión `slugify` que debe cumplir cuatro casos fijos:

```text
"Hola Mundo"     -> "hola-mundo"
"Ñandú y más"    -> "nandu-y-mas"
"  Ya--listo  "  -> "ya-listo"
"Café_2026"      -> "cafe-2026"
```

Después exige el mismo recorrido que `smoke:authoring`: índice, objeto, `session.reloaded`,
`slugify` montada y las cuatro salidas correctas.

**No es una puerta.** Un fallo puede ser el modelo, el prompt, la documentación o el harness; el log
dice en qué etapa quedó. Una ejecución que pasa demuestra que el camino es posible **esa vez**; no
demuestra que el modelo sea bueno en general. Para eso está el eval. Por eso el smoke de capacidad
es opt-in y nunca entra en `verify`.

**Diferencia con `smoke:authoring`.** El guiado aísla el harness del modelo porque le da el fuente;
el abierto prueba la promesa completa de autoría, con la incertidumbre del modelo incluida. Los dos
se complementan: si el guiado falla, es más probable que sea el harness; si solo falla el abierto,
es más probable que sea el modelo, el prompt o la documentación.

## 7. Smoke de onboarding web: `smoke:web-onboarding-cdp`

```bash
BROWSER=chromium deno task smoke:web-onboarding-cdp
```

Arranca `web-basic` y `web-a2ui` con un home temporal y un proveedor local falso, y los conduce por
CDP en un navegador headless. Comprueba el primer arranque y el cierre del onboarding, el alta
manual con `connect` y la ventana de contexto descubierta, el default persistido, la recarga, el
alta de una sesión y la ausencia de secretos en la proyección. Después repite el arranque con
`OPENAI_API_KEY` y `OPENAI_BASE_URL` en el entorno para ejercitar la detección, la importación al
almacén (0600) y la elección automática del único modelo listo.

Requiere un Chromium compatible con CDP (`BROWSER`, por defecto `microsoft-edge`), `DENO_DIR`
apuntando a una caché ya poblada y permiso para lanzar procesos. No usa claves reales y borra el
home temporal al terminar.

## 8. Deuda: eval de autoría (P49)

Un **eval** mide calidad, no cableado: varias tareas de autoría, varios modelos, varias repeticiones
y métricas —instalaciones correctas, fuente portable, secuencia de tools, tokens, latencia y coste—.
No está implementado y no entra en `verify`.

**P49 · Eval de autoría.** Construir un banco de tareas de extensiones y medir qué modelos las
resuelven, con qué fiabilidad y a qué coste. Se decide después de ver el resultado de
`smoke:authoring` y `smoke:authoring-open`; un smoke solo dice si el camino funciona una vez.

## 9. Cuándo añadir uno

Un smoke nuevo se justifica cuando hay una pieza real que los dobles no pueden representar —un
socket, un proceso, una credencial, un backend del sistema operativo— y un recorrido corto que diga
si está conectada. Si el caso se puede cubrir con un doble, va a la suite, no aquí.
