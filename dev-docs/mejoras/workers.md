# Cloudflare Workers — despliegue modular y alternativas

| Campo        | Valor                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Propuesta no comprometida.** Nota de exploración y diseño; no hay plan aprobado ni `D`; no se implementa ahora.                                                                                                                                                                                                                                                                                                                                          |
| Origen       | Deuda **P47** (backend `FsBackend` sobre R2) y **P48** (plataforma Cloudflare Workers, separada del target navegador **P64**).                                                                                                                                                                                                                                                                                                                             |
| Ámbito       | Despliegue de Rorqual en Cloudflare Workers (`workerd`): arquitectura modular multi-worker con panel de control y UI (enfoque principal), y aislamiento de un Dynamic Worker por sesión (posibilidad alternativa).                                                                                                                                                                                                                                         |
| Decisiones   | Ninguna. Preguntas abiertas: **W1–W6**.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Evidencia    | [`http-carrier.ts`](../../rorqual/src/http-carrier.ts), [`runs.ts`](../../rorqual/src/runs.ts), [`sse.ts`](../../rorqual/src/sse.ts), [`events.ts`](../../rorqual/src/events.ts), [`sessions.ts`](../../rorqual/src/sessions.ts), [`approval.ts`](../../rorqual/src/capabilities/approval.ts), [`fs.ts`](../../rorqual/src/capabilities/fs.ts), [`stroma-portabilidad.md`](../stroma-portabilidad.md), [`platforms/README.md`](../../platforms/README.md). |
| Verificación | No aplica: no hay código.                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Esta nota recoge la discusión específica sobre ejecutar Rorqual en **Cloudflare Workers**
(`workerd`), ya separada del target navegador para evitar mezclar modelos de ejecución distintos.
Explora dos arquitecturas complementarias con énfasis en la primera —un despliegue modular en varios
Workers gobernado desde un panel de control y una UI— y deja la segunda —un Worker nuevo por sesión
mediante Dynamic Workers— como posibilidad alternativa o de evolución posterior.

---

## 1. Por qué separar Workers de navegador

En documentos anteriores (`P48`, [`stroma-portabilidad.md`](../stroma-portabilidad.md)) Workers y
navegador aparecían agrupados porque comparten dos restricciones negativas: no tienen procesos
(`shell` ni MCP `stdio`) ni `import()` dinámico desde disco. Sin embargo, son targets con
arquitecturas, amenazas y servicios completamente distintos:

| Eje               | Cloudflare Workers (`P48`)                               | Navegador / Web Workers (`P64`)                   |
| ----------------- | -------------------------------------------------------- | ------------------------------------------------- |
| Naturaleza        | Host de servidor multi-usuario/cloud en el edge          | Runtime local en la pestaña del usuario           |
| Persistencia      | Durable Object SQLite, D1, R2                            | OPFS, IndexedDB                                   |
| Red y secretos    | `fetch` sin CORS; secretos en el host                    | Sujeto a CORS; BYOK o proxy externo               |
| Composición       | Varios Workers, bindings declarativos, RPC, contenedores | Un Web Worker + pestaña                           |
| Frontera de fallo | Evicción de isolates, costos por duración y subrequests  | Cierre de pestaña, cuotas de almacenamiento local |

Por eso esta nota cubre **únicamente Cloudflare Workers** (`P48` y el lado R2 de `P47`); el target
navegador queda separado en **`P64`** en [`deuda.md`](../deuda.md).

---

## 2. Diagnóstico del código actual frente a Workers

El trabajo previo de portabilidad (`deno task check:no-host`, Fase 17 de `fs` y `serve` como
plugins) deja a Rorqual cerca de correr en `workerd`. El problema principal no está en las APIs del
núcleo, sino en el **modelo de ejecución con estado en memoria**.

### 2.1 Lo que ya encaja sin cambios en el núcleo

- **Núcleo host-free:** `@rorqual/stroma` y `@rorqual/harness` usan solo ES2022 y Web Standards
  (`fetch`, `Request`/`Response`, `ReadableStream`, `AbortSignal`, `crypto.randomUUID`).
- **Contrato de `fs` remoto:** [`FsBackend`](../../rorqual/src/contracts.ts#L3039-L3113) trabaja con
  `FsTarget` y `FsVersion` opacos más `features` declarativas (D251–D254). Un backend sobre **R2**
  puede cumplir `replaceIfVersion` usando el `etag` de R2 y escrituras condicionales
  (`onlyIf: { etagMatches }`), sin emular `realPath` ni symlinks.
- **HTTP y assets desacoplados:** [`ServeFn`](../../rorqual/src/http-carrier.ts#L52-L55) recibe
  `(request: Request) => Promise<Response>` y [`UiAssets`](../../rorqual/src/http-assets.ts#L12-L15)
  delega en `serve(request)` (conectable a Workers Static Assets).
- **Red y MCP HTTP:** [`WebFetchPort`](../../rorqual/src/capabilities/web.ts#L128), proveedores LLM,
  `web_search` y MCP por HTTP operan sobre `fetch`.

### 2.2 Los cuatro puntos reales de fricción

1. **Runs en background y SSE en conexiones separadas:** `POST /sessions/:id/messages`
   ([`http-sessions.ts`](../../rorqual/src/http-sessions.ts#L248-L266)) responde `202` y lanza una
   promesa en memoria dentro de [`runManagerComponent`](../../rorqual/src/runs.ts#L44-L156),
   mientras el cliente consume `GET /sessions/:id/events`
   ([`sse.ts`](../../rorqual/src/sse.ts#L38-L108)) desde el bus en memoria de
   [`eventsComponent`](../../rorqual/src/events.ts#L48-L60). En un Worker stateless esas peticiones
   aterrizan en isolates distintos.
2. **Aprobaciones como promesas suspendidas en RAM:**
   [`approvalComponent`](../../rorqual/src/capabilities/approval.ts#L137-L164) mantiene `pending` en
   un `Map` con `setTimeout` esperando que `POST /sessions/:id/approvals/:approvalId`
   ([`http-sessions.ts`](../../rorqual/src/http-sessions.ts#L358-L390)) llegue a la misma instancia
   viva de la sesión.
3. **Persistencia orientada a `.jsonl` con append:**
   [`SessionFileSystem`](../../rorqual/src/sessions.ts#L211-L229) asume `appendTextFile` y escaneo
   de directorio (`listFiles`) al arrancar el store. R2 no tiene `append` nativo (obligaría a
   reescribir el objeto completo por línea), mientras que **DO SQLite** y **D1** son naturales para
   un log de entradas por sesión.
4. **Detalles del transporte y capacidades sin procesos:**
   - [`HttpCarrier.read()`](../../rorqual/src/http-carrier.ts#L278-L303) marca `inProcess = true` y
     saltea el pipeline de interceptores (`trust`, `identity`, `access`, `limits`). Un adaptador de
     Workers debe implementar `ServeFn` capturando el `handler` de `listen()`, no delegar en `read`.
   - [`limitsComponent`](../../rorqual/src/http-limits.ts#L35-L47) y
     [`authLaunchComponent`](../../rorqual/src/http-auth.ts#L108-L120) guardan estado en memoria;
     [`sessionCookie`](../../rorqual/src/http-auth.ts#L41-L43) omite `Secure` por D179 (HTTP local
     sin TLS), algo que en HTTPS público conviene parametrizar.
   - `shell` (`CommandRunner`), MCP `stdio` y `ExtensionStore` (`import()` de archivos) no existen
     en un isolate V8 puro.

---

## 3. Enfoque principal (Idea 1): Rorqual modular en Cloudflare con panel de control y UI

La idea principal consiste en tratar Cloudflare como un **host distribuido y modular**, en vez de
portar `serve` como un monolito único: varios Workers y servicios especializados de Cloudflare se
enchufan de forma declarativa, y una UI con **panel de control** permite observar qué módulos están
presentes y configurar Rorqual modularmente.

### 3.1 Regla de corte: no trocear Stroma por red

Partir los componentes internos de Stroma (`prompt`, `agent`, `approval`, `tools`, `fs`) en Workers
distintos rompería sus invariantes: hooks sincrónicos, waterfalls (`tools.pre_execute`,
`fs/observed`, `approval.settled`) y reversión LIFO dentro del mismo `Context`.

El corte sano separa Workers por **ciclo de vida y frontera de aislamiento**, manteniendo el árbol
de Stroma **entero dentro del Durable Object de sesión**, y exponiendo el resto de capacidades como
módulos enchufables mediante **Service Bindings** (RPC directo entre Workers sin pasar por
internet):

```text
Navegador (web-a2ui + Panel de Control modular)
      │
      ▼
[ Worker 1: Control Plane / Gateway ]  ──► Workers Static Assets (UI)
  • Auth, límites globales, onboarding ──► D1 (índice global de sesiones, perfiles, config)
  • Autodescubre bindings en `env`
  • Expone API de topología y módulos
      │
      │ (Service Binding / RPC)
      ▼
[ Worker 2: Session Host (1 Durable Object por sesión) ]
  • Árbol Stroma + `@rorqual/harness` completo
  • Agent loop, hooks, events, approval, SSE/WebSocket
  • SQLite embebido del DO (transcript durable de esa sesión)
      │
      ├──► (opcional) Binding R2                   → capacidad `fs` remota (`FsBackend`)
      ├──► (opcional) Worker 3: Sandbox/Container  → capacidad `shell` + `fs` POSIX real
      ├──► (opcional) Worker 4: Channels / Jobs    → webhooks (p. ej. Telegram), cron, GC
      └──► (opcional) Dynamic Worker Loader        → extensiones aisladas o Code Mode
```

Ventajas directas sobre el contrato de Rorqual:

- **Fallo cerrado visible en la UI:** si un binding o Worker opcional no está conectado en `env`, el
  Control Plane lo detecta y reporta esa capacidad como no disponible, exactamente igual que
  `capabilities.ts` en Deno/Node/Bun.
- **Paridad casi directa con `serve` y `web-a2ui`:** al enrutar `/sessions/:id/*` siempre al mismo
  Durable Object (`idFromName(sessionId)`), `POST /messages`, `GET /events`, `POST /approvals/:id` y
  `POST /cancel` aterrizan en la misma instancia viva sin reescribir `runLoop` ni
  `approvalComponent`.
- **Desarrollo local unificado:** `wrangler dev` (Miniflare) ejecuta múltiples Workers, Durable
  Objects, SQLite, D1 y R2 en local sin necesidad de desplegar en la nube durante el desarrollo.

### 3.2 Qué gobierna el despliegue vs. qué gobierna el panel en vivo

Para evitar confusión sobre qué puede cambiar un botón de la UI en Cloudflare:

- **Declarado en despliegue (`wrangler.jsonc`):** qué recursos y Service Bindings están conectados a
  cada Worker (bucket R2, base D1, contenedor sandbox, Worker de canales). Un Worker no aprovisiona
  infraestructura nueva por sí solo salvo que se integre con la API de cuenta de Cloudflare.
- **Configurable en vivo desde el panel de control (sin redeployar):**
  1. **Topología y estado de módulos:** lectura en tiempo real de qué bindings están presentes en
     `env` (`sessions: DO SQLite`, `fs: R2`, `shell: Sandbox`, `web_search`, etc.).
  2. **Perfiles y composición modular:** activar o desactivar capacidades disponibles por perfil,
     modo de ejecución y techo (D324), políticas de `approval`, límites de `fs`/`web`, prompts,
     skills y servidores MCP HTTP, persistidos en D1 y aplicados al abrir o recargar sesiones.
  3. **Proveedores y buscador web:** equivalente en D1/secrets a los paneles actuales de
     [`provider-panel.js`](../../web/a2ui/lib/provider-panel.js) y
     [`web-search-panel.js`](../../web/a2ui/lib/web-search-panel.js).
  4. **Operación de sesiones:** listado global desde D1, estado de runs activos, cancelación,
     compactación, revocación de reglas y purga.

### 3.3 Encaje en la estructura de paquetes del repositorio

Siguiendo la separación de [`platforms/README.md`](../../platforms/README.md#L11-L27) y D330:

- **`@rorqual/platform-workers` (`platforms/workers/`):** implementa únicamente los puertos del
  harness para `workerd` (`ServeFn` sobre `fetch`, adaptador de sesiones sobre DO SQLite,
  `FsBackend` sobre R2, capacidades declaradas). El núcleo no importa nada de este paquete.
- **Host Cloudflare (p. ej. `hosts/cloudflare/` o paquete de despliegue):** compone la topología de
  Workers (`control-plane`, `session-host` y módulos opcionales), sus `wrangler.jsonc` modulares y
  el enlazado con Static Assets.
- **Panel de control modular en la UI:** conviene diseñar el panel de perfiles/capacidades sobre una
  API declarativa de capacidades para que no quede atado exclusivamente a Cloudflare (pudiendo vivir
  como vista del cliente web sobre `@rorqual/webui`/`web-a2ui`), añadiendo únicamente la vista de
  bindings/Workers cuando el host es Cloudflare.

### 3.4 Adopción incremental

1. **Etapa 1 (núcleo mínimo operable):** 2 Workers (`control-plane` + `session-host` con 1 DO por
   sesión), D1 para índice/configuración, Static Assets sirviendo `web-a2ui` y R2 opcional para
   `FsBackend`.
2. **Etapa 2 (módulos enchufables):** añadir Workers opcionales conectados por Service Binding según
   aparezca la necesidad: `sandbox` (Cloudflare Containers, convergente con `P39`), canales/cron y
   aislamiento de extensiones con `env.LOADER`.

---

## 4. Posibilidad alternativa / complementaria (Idea 2): un Worker nuevo por sesión

Una alternativa más radical —y compatible como evolución de la Idea 1— es que **cada sesión corra en
su propio Worker aislado** en vez de compartir el mismo código desplegado en el `session-host`.

### 4.1 Qué descarta y qué primitiva la hace viable

- **Descartado:** desplegar un Worker clásico de cuenta vía API (o subir scripts a _Workers for
  Platforms_) por cada sesión. Es lento, genera residuos de despliegue y sigue siendo stateless.
- **Viable hoy:** combinar **Dynamic Worker Loader (`env.LOADER`)** con **Durable Object Facets**:
  un Durable Object **supervisor** (código confiable del host) carga al vuelo en milisegundos el
  código de esa sesión como un Dynamic Worker (_Facet_):

```text
[ Control Plane Worker (Panel + UI + Auth + D1) ]
                     │
                     ▼
[ DO Supervisor de la sesión (código de confianza) ]
  • Retiene secretos (API keys) y auditoría
  • Controla la red saliente (`globalOutbound: null` o interceptor)
  • Inyecta solo los bindings/RPC aprobados para el perfil
  • Instancia el Dynamic Worker de la sesión como Facet:
        │
        ▼
  [ Dynamic Worker / Facet de la sesión ]
    • Isolate V8 dedicado a esa sesión
    • Base SQLite propia y aislada (no puede leer la del supervisor ni otras sesiones)
    • Corre Stroma + `@rorqual/harness` + las extensiones aprobadas de esa sesión
```

### 4.2 Qué aporta específicamente a Rorqual

1. **Extensiones dinámicas contenidas de verdad (`P19`, `P28`):** en local las extensiones corren
   _in-process_. Con un Dynamic Worker por sesión (o por extensión), el agente puede
   generar/instalar extensiones empaquetadas vía
   [`BuilderPort`](../../rorqual/src/contracts.ts#L2008) y recargar la sesión en un isolate fresco
   que físicamente no puede leer memoria ni datos de otra sesión.
2. **Contención de red y secretos en el host (`P35`):** con `globalOutbound` bloqueado o filtrado en
   el supervisor y el `Llm` expuesto por RPC, el código de la sesión jamás toca credenciales crudas
   ni puede exfiltrar datos fuera de la allowlist.
3. **Inmutabilidad por cierre de perfil:** cada sesión se instancia con su cierre exacto
   ([`profile-plan.ts`](../../rorqual/src/capabilities/profile-plan.ts)); un `reload` o `fork`
   levanta un Dynamic Worker nuevo con el nuevo cierre.
4. **Code Mode ligero:** con `env.LOADER.load()` una sesión puede ejecutar scripts JS/TS generados
   por el agente en isolates desechables en milisegundos, cubriendo parte de los casos de uso sin
   encender contenedores.

### 4.3 Comparativa frente a 1 Durable Object clásico por sesión

| Criterio                         | 1 DO clásico por sesión (Idea 1)   | DO Supervisor + Dynamic Worker Facet (Idea 2)        |
| -------------------------------- | ---------------------------------- | ---------------------------------------------------- |
| Aislamiento de datos             | 1 SQLite por sesión                | 1 SQLite del supervisor + 1 SQLite aislado del Facet |
| Aislamiento de código / memoria  | Mismo bundle compartido            | Isolate V8 dedicado y código distinto por sesión     |
| Extensiones dinámicas por sesión | Limitado (sin `import()` de disco) | Nativo y aislado                                     |
| Contención de red y secretos     | Lógica en el harness               | En el runtime (`globalOutbound` + RPC)               |
| Complejidad y depuración         | Baja–media                         | Alta (padre + supervisor + bundling en runtime)      |
| Madurez                          | GA, estable                        | Open beta (plan Paid de Workers)                     |
| Acoplamiento a Cloudflare        | Moderado (en `platforms/workers`)  | Alto en el host (`@rorqual/harness` sigue intacto)   |

### 4.4 Encaje entre ambas ideas

No compiten: la Idea 1 establece el Control Plane, el panel modular, D1 y el enrutado por sesión; la
Idea 2 puede incorporarse de forma gradual cuando exista necesidad real de aislamiento duro:

1. Arrancar con **1 DO clásico por sesión** (Idea 1).
2. Introducir `env.LOADER` de forma acotada para **extensiones aisladas o Code Mode** antes de mover
   la sesión completa.
3. Envolver la sesión entera como **DO Facet** solo si se busca aislamiento multi-tenant fuerte o
   composiciones de código distintas por sesión.

---

## 5. Otras alternativas evaluadas (fuera del eje principal)

- **Worker stateless embebido (SDK turno-a-turno):** hidratar el historial desde D1/R2 al llegar un
  `POST`, ejecutar [`runLoop`](../../rorqual/src/agent.ts#L75) devolviendo el stream SSE en esa
  misma respuesta y persistir al cierre. Es trivial de probar hoy como validación del SDK
  `@rorqual/harness` en `workerd`, pero no soporta el contrato completo de `serve`, cancelación
  externa ni aprobaciones interactivas.
- **Durable Execution con Cloudflare Workflows:** convertir cada turno del modelo en `step.do()` y
  cada `approval.ask` en `step.waitForEvent()`. Aporta supervivencia ante evicciones y aprobaciones
  de horas o días sin costo ocioso, pero obliga a rediseñar `runLoop` y `approval` para suspender y
  reanudar fuera de memoria y a puentear el streaming de deltas hacia el DO. Queda diferido hasta
  que exista un caso de uso que exija esa durabilidad.

---

## 6. Preguntas abiertas

### W1 — ¿Adaptar `SessionFileSystem` sobre DO SQLite o abrir un puerto orientado a registros?

- **Opción A:** implementar [`SessionFileSystem`](../../rorqual/src/sessions.ts#L211-L229) sobre una
  tabla SQLite dentro del DO (una fila por línea anexada). Cero cambios en `sessions.ts`, a costa de
  emular nombres de archivo y `rename`.
- **Opción B:** extraer un puerto de persistencia orientado a sesiones y entradas (`appendEntry`,
  `readEntries`, `listSessions`) que el backend local implemente sobre `.jsonl` y el de Workers
  sobre DO SQLite + índice D1.

**Qué decide.** Si `@rorqual/platform-workers` entra sin tocar `rorqual/src/sessions.ts` o si
conviene limpiar esa costura antes.

### W2 — ¿SSE clásico o WebSocket con Hibernation en el Durable Object?

- **Opción A (SSE):** compatibilidad inmediata con `web-a2ui` y `sseComponent`, manteniendo el DO
  activo mientras la pestaña siga conectada.
- **Opción B (WebSocket Hibernation):** menor costo en sesiones ociosas, implementando el plugin
  `upgrade.ws` sobre [`HttpCarrier.upgrade`](../../rorqual/src/http-carrier.ts#L195) y un adaptador
  de cliente en `@rorqual/webui`.

**Qué decide.** El equilibrio entre compatibilidad inmediata con el cliente actual y costo operativo
por tiempo de conexión ociosa.

### W3 — ¿Dónde vive la UI del panel de control modular?

- **Opción A:** el panel de capacidades y perfiles es una vista de cliente web sobre una API
  declarativa común (reutilizable en Deno, Node, Bun y Cloudflare), y el host Cloudflare solo suma
  el módulo de estado de bindings y Workers.
- **Opción B:** un paquete UI específico de Cloudflare acoplado a su topología.

**Qué decide.** Si el panel modular beneficia a toda la familia de hosts o solo al despliegue edge.

### W4 — ¿Cómo se ajustan `http.trust` y las cookies de sesión en HTTPS público?

Hoy [`sessionCookie`](../../rorqual/src/http-auth.ts#L41-L43) omite `Secure` por D179 y
[`trustComponent`](../../rorqual/src/http-trust.ts#L55) valida contra `facts.host` y `trustedHosts`.
Falta definir la configuración de cookie `Secure`, la estrategia de autenticación en borde (token,
cookie o Cloudflare Access) y el almacenamiento del estado de `http.limits` fuera de memoria local.

### W5 — ¿Cuándo incorporar Dynamic Workers (`env.LOADER`)?

- **Opción A:** reservar `env.LOADER` primero para extensiones aisladas y Code Mode dentro de la
  Idea 1.
- **Opción B:** adoptar DO Supervisor + Dynamic Worker Facet (Idea 2) desde el primer prototipo
  multi-sesión.

**Qué decide.** La complejidad inicial de bundling y depuración que asume el primer corte de
Workers.

### W6 — ¿Dónde viven las credenciales de proveedores en Cloudflare?

Opciones: Secrets del Worker (simples, pero requieren despliegue para rotar), secretos cifrados en
D1 gestionables desde el panel de control, o retención exclusiva en el DO supervisor (cuando se use
la Idea 2) inyectando `Llm` por RPC.

---

## 7. Glosario de referencia

### 7.1 Servicios y piezas de Cloudflare

| Término                           | Qué es                                                                                                     | Papel en Rorqual                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Worker**                        | Función JS/TS serverless sin memoria garantizada entre peticiones.                                         | Gateway HTTP, autenticación, UI estática y enrutado.                                            |
| **Isolate (V8)**                  | Entorno ligero de ejecución JavaScript aislado en memoria dentro de V8.                                    | Unidad de aislamiento entre Workers sin el peso de un contenedor.                               |
| **Durable Object (DO)**           | Worker con identidad única global, memoria viva mientras hay tráfico y base SQLite local adjunta.          | Host con estado de una sesión (Stroma, runs, aprobaciones, eventos y transcript).               |
| **Dynamic Worker (`env.LOADER`)** | API que permite a un Worker instanciar otro Worker al vuelo en milisegundos con código y bindings propios. | Ejecutar extensiones aisladas, Code Mode o una sesión completa en su propia burbuja (Idea 2).   |
| **Durable Object Facet**          | Dynamic Worker ejecutado dentro de un DO supervisor con su propia base SQLite aislada.                     | Habilita «un Worker con estado durable por sesión» sin exponer el SQLite ni secretos del padre. |
| **Service Binding**               | Enlace interno entre dos Workers de la misma cuenta que habilita llamadas RPC directas sin red pública.    | Conectar el Control Plane con el host de sesiones y con módulos opcionales enchufables.         |
| **D1**                            | Base de datos SQLite global gestionada por Cloudflare.                                                     | Índice global de sesiones, perfiles, proveedores y configuración del panel.                     |
| **R2**                            | Almacenamiento de objetos tipo S3 sin cobro de egreso.                                                     | Backend remoto para `FsBackend` (`P47`).                                                        |
| **Workers Static Assets**         | Servicio integrado para servir archivos estáticos desde el mismo Worker.                                   | Servir `web-a2ui` y el panel de control en el mismo origen que la API.                          |
| **Containers / Sandbox**          | Contenedores Linux bajo demanda conectados a un Worker.                                                    | Proveer `shell` (`CommandRunner`) y filesystem POSIX real cuando V8 no alcanza.                 |
| **Workflows**                     | Motor de ejecución durable (`step.do`, `step.waitForEvent`) resistente a reinicios y esperas largas.       | Alternativa futura si se necesitan runs o aprobaciones humanas de horas/días.                   |
| **Wrangler**                      | CLI y configuración (`wrangler.jsonc`) de Cloudflare; `wrangler dev` corre Miniflare en local.             | Declaración de bindings/Workers y pruebas locales completas sin desplegar a la nube.            |

### 7.2 Términos de arquitectura

| Término                              | Qué significa                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| **Binding**                          | Recurso o servicio conectado a un Worker en `wrangler.jsonc` y expuesto en `env`. Sin binding no hay acceso.  |
| **Control Plane / Execution Plane**  | Separación entre gobernar (UI, auth, perfiles, índice) y ejecutar trabajo pesado o riesgoso (`shell`, tools). |
| **Stateless / Stateful**             | Sin estado fiable entre peticiones (Worker normal) frente a con estado coordinado (Durable Object).           |
| **SSE / WebSocket Hibernation**      | SSE mantiene el DO despierto; WebSocket con Hibernation permite dormir el DO sin cerrar el socket ocioso.     |
| **`globalOutbound`**                 | Control de salida a internet de un Dynamic Worker: `null` la bloquea o un Worker padre filtra cada `fetch`.   |
| **Bundle / Bundler**                 | Empaquetado de módulos TS/JS a JS listo para cargar en `env.LOADER`, que no lee archivos desde disco.         |
| **Extensión _in-process_ / aislada** | _In-process_ comparte memoria con Rorqual; aislada corre en su propio isolate con capacidades acotadas.       |
