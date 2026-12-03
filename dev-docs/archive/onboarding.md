# Onboarding y configuración de proveedores

> **Histórico.** Implementado; hoy la configuración vive en Ajustes > Proveedores (D298–D300, D305)
> y en [`../guia-uso.md`](../guia-uso.md) §3. Se conserva como registro de diseño.

| Campo      | Valor                                                                                                                                                                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado     | **Aprobado e implementado.** Sustituye el alta implícita de rutas y el uso del entorno como fuente de verdad de proveedores.                                                                                                                                                     |
| Ámbito     | Kernel de proveedores, lanzador, hosts, modos `ask`/`repl`/`serve`/`acp`/`web-basic`/`web-a2ui`, modo nuevo `config`, cliente web y documentación.                                                                                                                               |
| Sujeto     | Que un proveedor exista porque fue configurado, con credencial resuelta y catálogo descubierto, y que el primer arranque tenga una superficie explícita para crearlo.                                                                                                            |
| No toca    | El formato `.jsonl`, el contrato HTTP de sesiones, el ciclo del agente, el formato del almacén de credenciales (`<home>/credentials.json`) y el modelo de extensiones por perfil.                                                                                                |
| Sustituye  | La ruta `openai-compatible` sin `baseUrl`, el montaje de rutas built-in en los hosts, la lectura de `OPENAI_*`/`OPENROUTER_*`/`ANTHROPIC_*`/`GOOGLE_*` para decidir proveedores y la selección de modelo en `localStorage`.                                                      |
| Decisiones | Sin rutas built-in; modelos solo por `connect`; detección explícita e importación al almacén; configuración persistente con default compartido; onboarding en web y modo `config`; preflight en los modos no interactivos; `repl` no redirige; `acp` responde JSON-RPC y stderr. |
| Evidencia  | Los plugins ya separan dialectos, rutas, catálogo y `connect`; `Credentials.status` ya distingue configurada/ausente sin exponer el valor; el lanzador ya tiene comandos `providers` y `--show`; la raíz ya recibe `models`, `credentials`, `transport` y `cache`.               |

## 1. Principio

**Un proveedor no es un plugin instalado. Es una ruta configurada, con credencial resuelta y
catálogo descubierto.**

El plugin aporta el dialecto, el conector y la metadata de enriquecimiento. La instalación del
plugin no crea ninguna ruta, no lee ninguna variable y no elige ningún modelo. La ruta existe porque
alguien la configuró —el onboarding, el modo `config` o un archivo del despliegue— y está lista solo
cuando su credencial se resuelve y su catálogo se descubrió.

De ahí salen las tres reglas que ordenan el rediseño:

1. **Nada built-in**: ningún host monta rutas por defecto. El registro de rutas arranca vacío.
2. **Modelos por `connect`, siempre**: no hay listas estáticas de modelos elegibles. El catálogo de
   una ruta es el snapshot que devuelve su listado vivo.
3. **Detección explícita**: las variables de entorno se miran solo en el onboarding o en `config`.
   Después, la configuración persistente es la fuente de verdad y el `.env` no decide proveedores.

## 2. Problema

La implementación anterior confunde cuatro cosas distintas:

- **Instalado**: el plugin está montado y el dialecto registrado.
- **Disponible**: hay un catálogo, aunque sea un snapshot pineado offline.
- **Listo**: la credencial se resuelve y el catálogo se descubrió.
- **Elegido**: hay un modelo por defecto para abrir sesiones.

`GET /models` publica ruta, dialecto, procedencia y modelos, pero no el estado de la credencial. El
estado se calcula en el lanzador para `providers list` y `--show`, y no llega al cliente. El host
monta cuatro plugins con rutas fijas, incluida una `openai-compatible` sin `baseUrl` que no puede
funcionar. El cliente web elige el modelo en `localStorage`, que no comparten los demás modos.

Consecuencias:

- Un proveedor instalado sin llave de API se presenta como si estuviera listo.
- El error real aparece en el primer mensaje (`missing_credential`), lejos de la causa.
- `ask`, `repl`, `serve` y `acp` arrancan sin una selección válida y fallan a mitad del camino.
- Dos rutas `openai-compatible` con URLs distintas no se pueden configurar sin editar el host.
- No hay un lugar único, compartido por todos los modos, para configurar proveedores ni para elegir
  el modelo por defecto.

## 3. Conceptos

| Concepto          | Qué es                                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Plantilla         | Metadata de un proveedor conocido: dialecto, `baseUrl` por defecto, credencial sugerida y conector. **No es una ruta**: no se monta sola. |
| Ruta (proveedor)  | La identidad que viaja en `ModelRef.provider`. Tiene `id`, plantilla o dialecto, `baseUrl`, credencial, headers y defaults.               |
| Dialecto          | El protocolo que habla la ruta (`openai-auto`, `anthropic-messages`, `google-interactions`, …). Dos rutas pueden compartirlo.             |
| Conector          | La operación que descubre modelos (`connect`). Sin conector no hay catálogo y la ruta no queda lista.                                     |
| Credencial        | Una referencia (`store`, `file`, `env`), nunca un valor. Se resuelve en el host.                                                          |
| Catálogo          | El snapshot descubierto por `connect` y persistido en `<home>/providers/<id>/models.json`. No se declara en la configuración.             |
| Selección/default | La ref `{ provider, model }` que usan los modos que no pueden elegir interactivamente. Se persiste en el despliegue.                      |
| Readiness         | El estado derivado: `ready`, `missing_credential`, `no_endpoint`, `no_catalog`, `connect_failed` o `unknown`.                             |
| Onboarding        | El flujo que detecta, crea, conecta, elige el default y reporta. Tiene dos adaptadores: web y `config`.                                   |

## 4. Configuración persistente

Archivo: `<home>/providers.json`, con escritura atómica. El caché de catálogo sigue en
`<home>/providers/`; no se mezclan. Sin home (CI, pruebas) se puede apuntar otro archivo con
`RORQUAL_PROVIDERS_FILE`.

```json
{
  "version": 1,
  "routes": [
    {
      "id": "vllm-casa",
      "template": "openai-compatible",
      "dialect": "openai-auto",
      "baseUrl": "http://192.168.1.20:8000/v1",
      "credential": { "store": "vllm-casa" }
    },
    {
      "id": "vllm-taller",
      "template": "openai-compatible",
      "dialect": "openai-auto",
      "baseUrl": "https://gateway.taller.example/v1",
      "credential": { "store": "vllm-taller" },
      "headers": {},
      "defaults": {}
    }
  ],
  "default": { "provider": "vllm-casa", "model": "qwen3-coder" },
  "onboarding": { "version": 1, "completedAt": "2026-...Z" }
}
```

Reglas del archivo:

- `version`: obligatoria; migraciones explícitas.
- `routes[].id`: obligatoria, única, `^[a-z][a-z0-9-]*$`. Es la identidad de `ModelRef.provider`.
- `routes[].template`: una plantilla conocida; aporta dialecto, `baseUrl` por defecto, credencial
  sugerida y conector. `dialect` puede pisar el de la plantilla.
- `routes[].baseUrl`: absoluta y `http(s)`. Es obligatoria para una plantilla sin endpoint por
  defecto (`openai-compatible`). El transporte ya exige mismo origen para las peticiones.
- `routes[].credential`: referencia (`store`, `file`, `env`). Nunca el valor. Si la ruta no necesita
  credencial —un endpoint local— se omite y la ruta queda `ready` sin llave.
- `routes[].headers` y `routes[].defaults`: opcionales, ya soportados por `RoutePreset`.
- **No existe `routes[].models`.** Un array de modelos en la configuración se rechaza con un error
  que explica que el catálogo se descubre con `connect`.
- `default`: `{ provider, model }` o ausente. Debe apuntar a una ruta configurada y a un modelo del
  catálogo descubierto; se valida después de hidratar los snapshots.
- `onboarding`: marca de primer arranque para los modos web. `config` la ignora. Se puede borrar
  para forzar el onboarding; no se toca al editar rutas a mano.

Precedencia de selección:

```text
--provider/--model explícitos
  > default de providers.json
  > error de configuración
```

No hay una tercera capa de `.env` ni de `localStorage` para el modelo. El tema del cliente sigue en
`localStorage` porque es una preferencia visual, no configuración del despliegue.

## 5. Plantillas y detección

Las plantillas son **metadata de detección**, no rutas montadas. Sin ellas no se puede saber que
`OPENAI_API_KEY` corresponde a OpenAI; con ellas, el onboarding puede proponer y crear. Ninguna se
registra en `llm.routes` hasta que se crea su ruta.

| Plantilla           | Dialecto                  | `baseUrl` por defecto                       | Credencial sugerida                                | Conector            |
| ------------------- | ------------------------- | ------------------------------------------- | -------------------------------------------------- | ------------------- |
| `openai`            | `openai-auto`             | `https://api.openai.com/v1`                 | store `openai`; `OPENAI_API_KEY`                   | OpenAI `/v1/models` |
| `openrouter`        | `openrouter-chat`         | `https://openrouter.ai/api/v1`              | store `openrouter`; `OPENROUTER_API_KEY`           | OpenRouter          |
| `anthropic`         | `anthropic-messages`      | `https://api.anthropic.com`                 | store `anthropic`; `ANTHROPIC_API_KEY`             | Anthropic           |
| `google`            | `google-interactions`     | `https://generativelanguage.googleapis.com` | store `google`; `GOOGLE_API_KEY`, `GEMINI_API_KEY` | Google              |
| `openai-compatible` | `openai-auto`             | ninguna: la define la ruta                  | la define la ruta                                  | OpenAI `/v1/models` |

La tabla es un mapa de detección y creación; no se monta. Una ruta `openai-compatible` con URL
propia es una ruta nueva, no una segunda instancia de una ruta built-in.

### 5.1 Detección

La detección ocurre **solo** en el onboarding web y en el paso de detección de `config`:

- Mira el entorno del proceso, que puede incluir `.env` si la tarea del host lo cargó. No parsea
  `.env` por su cuenta: lee variables de entorno, explícitamente.
- Para cada plantilla, busca sus variables de credencial no vacías. Si una existe y la ruta no está
  configurada, el onboarding web la **crea automáticamente**; `config` la propone y pide
  confirmación antes de escribir.
- Un `baseUrl` de entorno de la plantilla, si existe, se usa como endpoint de la ruta creada; se
  persiste, no se relee en cada arranque.
- Las rutas personalizadas (`openai-compatible` con URL propia) **no se autodetectan**: no hay forma
  de adivinar dos URLs distintas. Se agregan a mano en el onboarding o en `config`.
- Autodetección no es autoconfiguración silenciosa: el onboarding informa qué detectó, qué creó y
  qué quedó pendiente.

### 5.2 Importación de la credencial

Cuando una ruta se crea desde una variable detectada:

1. El valor se lee del entorno, sin eco y sin registrarlo.
2. Se guarda en el almacén del home (`<home>/credentials.json`) bajo el nombre de la ruta o el de la
   plantilla.
3. La ruta se persiste con `credential: { store: "<nombre>" }`, no con `env`.
4. El `.env` deja de ser necesario para esa ruta. El proceso puede seguir cargándolo para otros
   datos del despliegue —por ejemplo `RORQUAL_HTTP_TOKEN`—, pero no para proveedores.

Si el usuario prefiere una referencia de entorno explícita (CI, secretos inyectados por el
orquestador), puede editar la ruta a mano con `credential: { env: [...] }`. Eso es una decisión
consciente y documentada, no el comportamiento por defecto del onboarding.

## 6. Connect y catálogo

Crear o cambiar una ruta incluye `connect`:

1. Se valida la ruta y la credencial (si la declara).
2. Se llama al conector con el transporte del kernel. El conector usa `llm.transport`, nunca `fetch`
   directo, para que el origen y la credencial sigan acotados.
3. El listado se valida, se hashea, se diffea y se persiste como snapshot en
   `<home>/providers/<id>/models.json`.
4. La ruta queda lista solo si el snapshot tiene al menos un modelo.

La ventana de contexto forma parte del descubrimiento, junto con el id: cada entrada guarda
`contextWindow` cuando el listado la declara. Los conectores de OpenAI-compatible y Anthropic leen
los campos habituales del listado (`context_length`, `max_model_len`, `context_window`,
`max_context_length`, `max_input_tokens`); Google y OpenRouter ya la traen en su metadata. Un valor
inválido —no entero positivo o fuera de un rango creíble— se descarta, y la completan la tabla
pineada del plugin y models.dev. Si ninguna de las dos la declara, el modelo queda sin ventana: no
se adivina. El medidor y la compactación usan esa ventana; el preflight no depende de ella.

No hay `models` estáticos en la configuración. Las tablas pineadas de los plugins y models.dev son
metadata de **enriquecimiento** del snapshot descubierto; no son una lista de modelos elegibles. Un
modelo que el listado vivo no devuelve no se ofrece.

Si `connect` falla —red, esquema o un gateway que no expone `/v1/models`—:

- La ruta puede quedar persistida, pero **no lista**: `connect_failed` o `no_catalog`, con el error.
- El onboarding y `config` muestran el error y permiten reintentar.
- No se habilita un fallback de modelos manuales. Si el gateway no lista modelos, no hay modelos
  descubiertos; inventarlos contradice la regla.

Seam del kernel: una ruta creada desde plantilla se registra con un catálogo base vacío y su
conector. Antes de `connect` no hay modelos; después, el snapshot es la verdad. Un ref no se
resuelve antes de `connect` porque el preflight impide abrir una sesión con una ruta no lista.

## 7. Readiness y proyección

Estados:

| Estado               | Significado                                                                         |
| -------------------- | ----------------------------------------------------------------------------------- |
| `ready`              | Credencial resuelta (o no requerida) y catálogo descubierto con al menos un modelo. |
| `missing_credential` | La ruta declara credencial y no se resuelve.                                        |
| `no_endpoint`        | La ruta necesita `baseUrl` y no la declara.                                         |
| `no_catalog`         | Todavía no se ejecutó `connect` o el snapshot está vacío.                           |
| `connect_failed`     | El último `connect` falló; el error se conserva para mostrar y reintentar.          |
| `unknown`            | El despliegue no aporta servicio de credenciales y no se puede confirmar.           |

La proyección es la misma para CLI y HTTP:

- `id`, plantilla/dialecto, `baseUrl` (o al menos su origen), procedencia del snapshot, modelos y
  `default`. Cada modelo publica su ventana de contexto descubierta o completada por models.dev.
- `credential`: `{ required, configured, source?, writable, store?, env? }`; nunca el valor.
- `readiness`: estado e issues; la UI muestra el primer bloqueo y el detalle.
- `connect`: último error, si lo hubo, sin cuerpos que puedan contener secretos.

El error compartido de preflight dice, en una línea:

```text
no hay un modelo por defecto utilizable: configura un proveedor con `rorqual config`
(o inicia la web con `web-basic`/`web-a2ui`), o pasa `--provider` y `--model`.
```

## 8. Arranque por modo

### 8.1 Preflight común

Antes de abrir el bucle, el bind o el protocolo:

1. Resolver la selección: flags explícitos o `default` persistido.
2. Verificar que la ruta exista, que el modelo esté en el catálogo descubierto y que la credencial
   esté resuelta (si la ruta la requiere).
3. Si falla, salir con el error compartido y un código distinto de cero.

Un flag explícito (`--provider`/`--model`) es una selección válida aunque no haya `default`
guardado: sirve para una invocación y para CI. No se exige persistir el default para usar flags.

### 8.2 `ask`

Sin asistente. Preflight y, si falta configuración, error y salida. No abre una sesión ni escribe en
el almacén.

### 8.3 `repl`

Sin asistente. Preflight al iniciar; si falta configuración, error y salida antes del prompt.

El comando `/config` **no redirige** al modo `config` en v1: imprime la instrucción de salir y
ejecutar `rorqual config`. Cambiar de modo dentro del bucle obligaría a transferir terminal, estado
y proceso al lanzador; no compensa. Si más adelante se quiere un redirect real, será una señal de
salida y un relanzamiento del host, no una capacidad del REPL.

### 8.4 `serve`

Sin asistente. Preflight antes del bind; sin configuración, error y salida. Un servidor API no tiene
por qué montar el onboarding; la configuración remota se hace con `web-basic`/`web-a2ui`, y la local
con `rorqual config`. Los flags explícitos permiten arrancar sin default persistido.

### 8.5 `acp`

Sin asistente. El preflight falla de las dos formas que el cliente necesita:

1. Un error JSON-RPC en la primera petición que requiere el agente (`session/new` o equivalente),
   con un código y un mensaje accionable.
2. El mismo mensaje humano por stderr/diagnóstico y salida con código distinto de cero.

Nunca se escribe el error humano por `stdout`: ese canal es el protocolo.

### 8.6 `web-basic` y `web-a2ui`

Arrancan sin proveedores, porque necesitan estar vivos para mostrar el onboarding. El agente queda
deshabilitado hasta que haya un default utilizable. El onboarding se abre en el primer arranque y se
puede reabrir desde Ajustes. La web no es la fuente de verdad: consume la administración compartida.

## 9. Modo `config`

Modo de mantenimiento, interactivo, sin sesión ni `runManager`. Se ejecuta con `rorqual config` y
comparte el motor con el onboarding web. No depende del marcador de primer arranque: siempre muestra
el estado actual.

La interfaz es un **menú numerado**, no una lista de verbos que hay que recordar. El estado de las
rutas, el default y las credenciales detectadas se muestra antes de elegir; cada opción abre un
asistente corto con valores por defecto entre corchetes. `0` vuelve al menú —o sale si ya se está en
él— y una opción inválida se vuelve a preguntar.

```text
1) Ver estado
2) Agregar proveedor
3) Editar una ruta
4) Probar conexión
5) Elegir modelo predeterminado
6) Gestionar credenciales
7) Eliminar una ruta
0) Salir
```

Flujo:

1. **Estado**: rutas, readiness, credencial, catálogo, default y candidatos detectados.
2. **Detección inicial**: variables encontradas, rutas que se pueden crear y rutas ya configuradas.
   Se propone crear e importar cada candidato con confirmación; después se entra al menú.
3. **Alta**: elegir plantilla, id (con sugerencia y validación), endpoint (vacío usa el de la
   plantilla), credencial —importar del entorno, escribirla sin eco, variable de entorno o sin
   credencial—, resumen y confirmación; `connect` inmediato y errores visibles.
4. **Edición**: endpoint, credencial, headers o defaults por submenú; `connect` si corresponde.
5. **Baja**: elegir la ruta por número; si era el default, limpiarlo y avisar.
6. **Default**: elegir un modelo del catálogo descubierto por número; si hay uno solo, Enter lo
   elige; hay una opción explícita para quitarlo.
7. **Credenciales**: `login`/`logout` de una ruta con almacén, con lectura sin eco; nunca se muestra
   el valor.
8. **Reconexión**: reintentar `connect` de una ruta no lista.
9. **Salida**: terminar. Cada cambio confirmado ya está guardado; no hay transacción pendiente que
   revertir al salir. EOF cancela la operación en curso sin escribir.

La entrada por tubería sigue funcionando con números y los valores por defecto, así que el modo se
puede conducir desde tests; guardar una credencial manual exige terminal interactiva porque usa
`readSecret`.

Puertos del host: `stdin`, `terminal`, `readSecret`, `output`, `diagnostics`, `home`, `fetch`. Sin
home, el modo falla cerrado: no hay dónde persistir. La administración de proveedores se recibe como
handle de confianza; no se publica en el árbol.

Los comandos `providers list`, `providers login`, `providers logout` y `providers connect` siguen
existiendo para scripts y CI. `config` es la experiencia interactiva sobre el mismo motor; no
duplica lógica.

## 10. Onboarding web

Se habilita en `web-basic` y `web-a2ui`.

- **Primer arranque**: si `providers.json` no tiene `onboarding.completedAt`, el cliente ejecuta la
  detección al cargar, sin abrir un modal. La conversación sigue visible; el alta de sesiones
  espera a que haya un default.
- **Detección y auto-creación**: el backend detecta variables, crea las rutas faltantes, importa las
  credenciales al almacén y ejecuta `connect`. El cliente no lee el entorno ni escribe secretos.
- **Reporte**: un aviso compacto dice cuántas rutas se agregaron y cuáles fallaron; la lista de la
  pestaña Proveedores muestra cada ruta con su estado.
- **Alta manual**: desde la pestaña Proveedores se agregan rutas —incluidas dos
  `openai-compatible` con URLs distintas—, se ejecuta `connect` y se elige el default.
- **Cierre**: al cerrar Ajustes con un default listo se marca `onboarding.completedAt`. Sin default
  no se marca y el aviso sobre la conversación sigue visible; la pestaña se puede reabrir siempre.
- **Default automático**: si queda exactamente un modelo listo y no hay default, se elige y se
  informa. Con varios, hay que elegir; no se adivina.

Endpoints implementados, todos con la identidad y el acceso del carrier:

| Método   | Ruta                          | Qué hace                                                               |
| -------- | ----------------------------- | ---------------------------------------------------------------------- |
| `GET`    | `/providers`                  | Rutas, readiness, default, plantillas, estado del onboarding.          |
| `GET`    | `/providers/detect`           | Candidatos detectados; no crea nada.                                   |
| `POST`   | `/providers`                  | Crea una ruta; opcionalmente importa credencial y ejecuta `connect`.   |
| `PATCH`  | `/providers/:id`              | Cambia `baseUrl`, credencial, headers o defaults.                      |
| `DELETE` | `/providers/:id`              | Elimina la ruta; limpia el default si apuntaba a ella.                 |
| `POST`   | `/providers/:id/connect`      | Reintenta el descubrimiento.                                           |
| `PUT`    | `/providers/default`          | Fija o limpia el default.                                              |
| `PUT`    | `/providers/:id/credential`   | Escribe una credencial; write-only, sin eco.                           |
| `DELETE` | `/providers/:id/credential`   | Borra la credencial del almacén de la ruta.                            |
| `POST`   | `/onboarding/start`           | Detecta sin intervención: crea, importa, conecta y devuelve el reporte. |
| `POST`   | `/onboarding/complete`        | Marca el onboarding como completado.                                   |

La web no guarda el modelo en `localStorage`. El tema sigue ahí porque es preferencia visual.

Los dos clientes montan el panel de proveedores dentro de la pestaña **Proveedores** de Ajustes
(`createProviderPanel` en `web/basic/lib/model-catalog.js`). La ventana, sus pestañas y el panel
comparten hojas servidas en `/lib/` (`settings-window.css`, `settings-tabs.js`,
`provider-settings.css`), así que siguen la paleta y el modo activos (D305). El primer arranque no
abre un modal: la detección deja un aviso sobre la conversación que lleva a Ajustes.

## 11. Arquitectura

### 11.1 Administración en la raíz

`ProviderAdmin` es un valor del despliegue, construido por el host, con:

- store de `providers.json` (lectura/escritura atómica);
- `models` (rutas, catálogo, `connect`);
- `credentials` (status, save, remove);
- plantillas (dialecto, `baseUrl`, credencial sugerida, conector);
- entorno para detección.

Operaciones: `list`, `detect`, `autoDetect`, `create`, `update`, `remove`, `connect`, `setDefault`,
`login`, `logout`, `complete`. No expone valores de credenciales.

**No es un servicio del árbol.** Se pasa como handle de confianza al `mount` de los modos que lo
necesitan (`config`, web) y de ahí a las rutas de onboarding. Ningún artefacto de sesión puede
inyectarlo, resolver credenciales ni escribir el archivo de proveedores. Esto conserva D281.

### 11.2 Hosts

- Montan **dialectos y plantillas**, no rutas. El registro de rutas arranca vacío.
- Leen `providers.json` (o `RORQUAL_PROVIDERS_FILE`), construyen las contribuciones de las rutas,
  hidratan los snapshots desde `<home>/providers/` y montan `models`.
- Eliminan la construcción de rutas desde `OPENAI_*`, `OPENROUTER_*`, `ANTHROPIC_*` y `GOOGLE_*`.
- Construyen `ProviderAdmin` y lo pasan al modo.
- Sin home, las rutas configuradas manualmente pueden existir en un archivo explícito; no hay
  detección ni importación al almacén.

### 11.3 Kernel y plugins

- El parser/validador de `providers.json` y los tipos de administración viven en el kernel o el
  lanzador compartido, no en cada host.
- Los plugins exponen dialectos, plantillas y conectores. `openAiProvider` y sus hermanos pueden
  quedar como helpers para pruebas o hosts que quieran montar rutas a mano, pero el host estándar no
  los usa para rutas por defecto.
- El catálogo base de una ruta creada es vacío; `connect` lo llena. Las tablas pineadas enriquecen
  metadata, no seleccionan modelos.
- La ruta `openai-compatible` sin `baseUrl` desaparece del registro.

### 11.4 Modos

`config` se registra como modo de mantenimiento en `defaultModes` y aparece en `--help`. No crea
sesión ni se ofrece como modo de agente. Los modos existentes conservan sus nombres.

## 12. Seguridad

- La configuración guarda referencias, nunca valores.
- Las credenciales viven en `<home>/credentials.json` (0600 y escritura atómica) o en el entorno
  explícito de una ruta; nunca se persisten en `providers.json`, `localStorage` ni logs.
- `config` lee secretos con `readSecret`, sin eco. La web los transmite al endpoint write-only con
  la identidad y el acceso del carrier; no los guarda ni los devuelve. En redes no confiables, sirve
  la web detrás de TLS; el HTTP integrado no cifra el tráfico.
- `baseUrl` puede apuntar a loopback o a una red privada para permitir proveedores locales/LAN. El
  backend consulta la URL configurada; por eso el acceso administrativo debe reservarse a operadores
  confiables. En despliegues con operadores no confiables, restringe el acceso a estas rutas y la
  salida de red mediante el carrier/proxy y controles de egress. El transporte sí impide que un
  conector redirija a un origen no declarado.
- El error de un conector no incluye cabeceras ni cuerpos que puedan contener secretos.
- `ProviderAdmin` no se publica en el árbol; los artefactos de sesión no pueden resolver
  credenciales ni escribir configuración.
- El `baseUrl` no es un secreto, pero puede revelar topología interna; la proyección HTTP muestra el
  origen y no credenciales embebidas.

## 13. Migración y deuda de `.env`

La migración está aplicada en los hosts y guías:

- Los hosts estándar ya no crean rutas desde variables `OPENAI_*`, `OPENROUTER_*`, `ANTHROPIC_*` ni
  `GOOGLE_*`. El entorno solo se consulta en el onboarding web o al ejecutar `rorqual config`.
- Las tareas Deno ya no cargan `.env` obligatoriamente. Bun puede cargarlo según su mecanismo de
  ejecución; eso no convierte sus variables de proveedor en configuración persistente.
- `RORQUAL_HTTP_TOKEN` y otros datos del despliegue no relacionados con proveedores siguen siendo
  variables de entorno válidas.
- La selección antigua guardada por web-basic en `localStorage` se elimina al iniciar; el cliente
  A2UI conserva su clave de sesión, que no es una selección de modelo.
- Los snapshots conectados que estaban en `<home>/providers/providers/<id>/models.json` se migran al
  leerlos a `<home>/providers/<id>/models.json`; al borrar o reemplazar una ruta también se invalida
  la ubicación antigua. Los snapshots no sustituyen a un `connect` exitoso de una ruta configurada.
- Si `providers.json` falta al iniciar, se trata como configuración vacía. La web abre el onboarding
  por ausencia de `onboarding.completedAt`; para forzarlo manualmente, detén y reinicia el host tras
  quitar ese marcador. Un archivo presente pero inválido falla cerrado con ruta y motivo
  sanitizados.

Las guías actualizadas son `README.md`, `dev-docs/guia-uso.md`, `dev-docs/guia-node.md`,
`dev-docs/guia-bun.md`, `dev-docs/proveedores.md`, `dev-docs/modo-acp.md`, `dev-docs/confianza.md` y
`dev-docs/smoke-tests.md`.

## 14. Cortes de aplicación

| Corte | Entrega                                                                                                                       | Criterio de aceptación                                                                                                    |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 0     | Tipos, schema y parser de `providers.json`; `ProviderAdmin` con fakes; tests puros.                                           | Un archivo inválido falla con ruta y motivo; `models` estático se rechaza; dos rutas con la misma id fallan.              |
| 1     | Núcleo de administración: readiness, detección, create/update/remove, connect, default, login/logout; store atómico.          | Dos rutas `openai-compatible` con URLs distintas se crean y conectan; `providers` las lista; el default se valida.        |
| 2     | Hosts sin rutas built-in; dialectos y plantillas; carga de configuración y snapshots; `ProviderAdmin` en el mount; preflight. | Sin configuración, `ask`/`repl`/`serve`/`acp` fallan con el error compartido; con default arrancan; flags funcionan.      |
| 3     | Modo `config` interactivo; paridad con los comandos `providers`; tests con stdin falso.                                       | Se crean dos rutas, se conectan, se elige default, se guarda y se relee al reiniciar.                                     |
| 4     | Onboarding web en `web-basic`/`web-a2ui`; endpoints; UI; primer arranque y reporte; quitar `localStorage` de modelo.          | Primer arranque siempre; auto-creados y candidatos visibles; dos rutas manuales; default; recarga conserva; sin secretos. |
| 5     | ACP JSON-RPC + stderr; mensajes de `ask`/`repl`/`serve`; `/config` sin redirect; limpieza de `.env` y guías; smokes.          | ACP responde error y sale; `repl` imprime la instrucción; no queda ruta built-in ni lectura de env para proveedores.      |

## 15. Pruebas

- **Unitarias**: parser, validaciones, ids duplicados, `models` estático rechazado, detección por
  plantilla, importación al almacén, readiness, precedencia del default, proyección sin secretos,
  ventana de contexto descubierta y descarte de un valor inválido con relleno desde models.dev.
- **Integración**: dos rutas `openai-compatible` con transporte falso; cada `connect` pega en su
  `baseUrl`; cada resolución usa su credencial; un `connect` fallido deja la ruta no lista; un
  default inválido no arranca. Un test de host con filesystem real crea, conecta, elige default y
  reinicia releyendo `providers.json` y el snapshot.
- **Modos**: `ask`, `repl`, `serve` y `acp` sin configuración; con default; con flags. ACP verifica
  JSON-RPC y stderr. `config` con stdin/terminal falso crea, conecta y persiste.
- **Web**: CDP de primer arranque en ambos clientes, alta manual, default, recarga, autodetección
  desde el entorno con importación al almacén, reporte y ausencia de secretos en la proyección y en
  `localStorage`.
- **Tareas y docs**: `deno task` sin `.env` de proveedor; guías actualizadas; `smoke:web` y
  `smoke:web-onboarding-cdp` documentados.
- **Regresión**: `check`, `test`, `test:node`, modos Deno/Node/Bun, `smoke:web`.

## 16. Decisiones cerradas y abiertas

Cerradas:

- Sin rutas built-in; sin `models` estáticos; `connect` siempre.
- Detección explícita solo en onboarding y `config`; importación al almacén.
- `providers.json` con `default` y marca de onboarding.
- Onboarding en web-basic/web-a2ui y modo `config`; sin asistente en ask/repl/serve/acp.
- `repl` imprime la instrucción, no redirige.
- `acp` responde por JSON-RPC y por stderr, y sale con error.
- `ProviderAdmin` fuera del árbol.

Cerradas durante la implementación:

- Las cinco plantillas built-in se exportan desde plugins; cada una aporta una fábrica por ruta y
  `connect`. El dialecto de una ruta sin template no se admite en v1.
- La proyección HTTP incluye solo el origen de `baseUrl`; nunca usuario, contraseña, path o query.
- La web puede escribir credenciales en v1 mediante endpoints write-only autenticados; si el acceso
  cruza redes no confiables, el despliegue debe cifrarse con TLS.
- El onboarding se fuerza quitando `onboarding.completedAt` y reiniciando el host. Si falta
  `providers.json`, el host carga configuración vacía y la web abre onboarding. Un archivo inválido
  no se reemplaza automáticamente: se informa ruta/motivo y se corrige fuera del proceso.
- Los endpoints de proveedor pueden usar loopback o redes privadas para permitir modelos locales; el
  operador autenticado es de confianza. El carrier acota origen/redirecciones, pero no aplica una
  allowlist SSRF de destino al `baseUrl` configurado. En despliegues multiusuario se requiere
  aislamiento/egress adicional.
- La ventana de contexto se descubre con el id del listado; un valor inválido o ausente se completa
  con la tabla pineada y models.dev (D299). El borrado de una clave ausente en el caché es una
  operación válida: invalidar un snapshot que todavía no existe no puede dejar la configuración a
  medias (D300). La configuración persistente, la detección y el preflight se cierran en D298.
