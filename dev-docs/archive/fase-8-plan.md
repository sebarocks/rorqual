# Plan de la Fase 8 — Confianza (M5, M4, M3)

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

## Metadatos

| Campo        | Valor                                                                                |
| ------------ | ------------------------------------------------------------------------------------ |
| Origen       | Etapa 2 de [`mejoras-pendientes.md`](mejoras-pendientes.md) (M5, M4, M3)          |
| Estado       | M5, M4a y M4b implementadas (D120, D121, D122); este plan cubre **M3**               |
| Decisiones   | Q3 y Q4 de [`mejoras-pendientes.md`](mejoras-pendientes.md), cerradas aquí (D123) |
| Deuda        | Backends nativos: **P9.3** (sandbox de procesos y red)                               |
| Verificación | `deno task verify`; replay (M7); contratos de plataforma                             |

## 1. Punto de partida

La etapa 2 llega con la confianza **declarada**, no con contención nueva:

- `approval` audita cada solicitud resuelta en el `.jsonl` (D121) y recuerda decisiones como reglas
  persistentes por operación exacta (D122).
- `M5` fijó la regla de capacidades opcionales: cada plataforma declara `xxxCapabilities` y el
  contrato comprueba lo declarado (D120). `sandbox` está declarada **no disponible** en Deno, Node y
  Bun.
- `shell` confina por allowlist de comandos, roots de `cwd`, límites y aprobación. `fs` es de solo
  lectura. No hay fence de escritura ni de proceso: si la allowlist incluye `git` o `node`, el
  agente escribe en el mismo mundo que el harness.
- La suite está en **480 tests** y `deno task verify` pasa completo.

## 2. Objetivo y límites

Separar dos cosas que hoy van juntas:

1. **Qué permite la sesión** (el contrato de modos) y **cuánto lo puede aplicar** (el reporte de
   contención).
2. **Qué autoriza la persona** (la aprobación y sus reglas), que no es contención.

M3 entrega el contrato, el reporte y la postura. **No** entrega backends nativos: Seatbelt,
bubblewrap/landlock y el sandbox de Windows son trabajo de plataforma posterior (**P9.3**). La
contención real disponible hoy es ejecutar el harness dentro de un contenedor, documentada como
opción de primera clase.

## 3. Decisiones

**Q3 — ¿La frontera se declara por sesión o por composición?** La **disponibilidad de backends** es
de la composición: el entrypoint elige qué `SandboxBackend` pasa (o ninguno). El **modo efectivo**
es de la sesión: se pasa al crearla, el `containment` de la composición lo valida contra el backend
y el reporte lo expone. El modo es vivo; su registro durable en la cabecera llegó con la v3 (D124,
etapa 3), en la misma versión que el workspace, para no abrir otra versión de formato.

**Q4 — ¿El modo «contenedor» es una postura o un backend más?** Es una **postura documentada**, no
un backend del contrato. El contenedor no lo aplica el harness: lo aplica el runtime de
contenedores. Dentro del contenedor la sesión sigue en `full`, con `enforcement: "none"` desde el
punto de vista del harness; la contención es externa y el reporte lo dice. Un backend Docker dentro
del harness sería una promesa que el propio harness no puede cumplir.

## 4. Contrato de modos

```ts
type ExecutionMode = "read-only" | "workspace-write" | "full"
type ContainmentEnforcement = "full" | "partial" | "none"

interface SandboxBackend {
  readonly name: string
  enforcement(mode: ExecutionMode): ContainmentEnforcement | undefined
}

interface ContainmentService {
  readonly mode: ExecutionMode
  readonly enforcement: ContainmentEnforcement
  readonly backend: string
}
```

- El reporte lo publica el **store de sesiones**, no la composición:
  `sessionStoreComponent({ mode, containment: backend })` valida el modo por defecto al construirse
  y cada `create({ mode })`; el árbol siempre publica `containment` con el reporte ya validado.
  - Sin backend, solo `full` es aplicable y reporta `"none"`: es el comportamiento de hoy.
  - `read-only` y `workspace-write` sin backend **fallan cerrado** al construir el store o al crear
    la sesión (`not_implemented`), no en la primera ejecución.
  - Con backend, `enforcement(mode)` decide; `undefined` o `"none"` en un modo distinto de `full`
    también fallan cerrado. Un backend que declara `partial` está diciendo qué parte cubre.
- El contrato **no** promete que un backend envuelva el proceso: el backend declara, y el entrypoint
  pasa los puertos que aplican la contención (por ejemplo, un `CommandRunner` que envuelve el
  comando). Sin esos puertos, el modo no se monta. La documentación de autoría lo deja explícito.
- `readExecutionMode` y `resolveContainment` son las piezas puras del contrato. El modo por sesión
  viaja en `SessionConfig` (`containment`); `SessionStoreOptions.mode` fija el default y
  `create({ mode })` lo sobrescribe. `GET /sessions/:id` y el alta reportan `containment`; la CLI lo
  imprime al crear la sesión y con `/containment`.

## 5. Qué capacidades lo consultan

- **`shell`**: en `read-only` no lanza procesos; es la interpretación conservadora, porque sin un
  sandbox no se puede saber si un comando solo lee. En `workspace-write` y `full` sigue su política
  actual (allowlist, roots de `cwd`, aprobación); la contención adicional es del backend.
- **`fs`**: hoy solo lee, así que el modo no cambia nada. La escritura (M10) consultará el modo
  antes de mutar; el contrato queda listo.
- **`web`**: la red no está contenida por los modos. Aprobar por host es otra ficha; hoy la
  allowlist de hosts es la política.
- **Artefactos de extensión**: corren in-process y **no** están sujetos al modo (§14 del modelo). El
  contrato no los cubre y la postura lo dice.

## 6. Postura de confianza

Nuevo [`confianza.md`](../../dev-docs/confianza.md):

- Qué contiene hoy el harness: política (allowlist, roots, aprobación, reglas persistentes), no
  contención. `full`/`none` es el default y el reporte lo hace visible.
- Las cuatro respuestas legítimas de la comparación y dónde está Rorqual: sandbox del SO, sandbox
  más aprobación, reglas persistentes, o confiar en el contenedor. Rorqual hoy tiene la política más
  explícita y la contención más débil; M3 no lo disimula.
- La **receta de contenedor** como opción de primera clase: montar el workspace, aislar el home, sin
  privilegios, red mínima para el LLM y el workspace como única escritura.
- La aprobación no es contención; el código de una extensión corre con los permisos del proceso.

## 7. Pruebas

- Unitarias del contrato: `full`/`none` sin backend; `read-only` sin backend falla al construir el
  store y `create({ mode })`; un backend falso reporta `full`/`partial` y un modo no soportado
  falla; el servicio se publica por sesión con el modo validado; `readExecutionMode` rechaza lo
  desconocido.
- `shell`: en una sesión `read-only` el proceso no se lanza y la llamada falla con
  `permission_denied`; en `full` el comportamiento no cambia.
- HTTP: el detalle de sesión y el alta reportan `containment`; un modo inválido responde 400.
- CLI: crear/seleccionar una sesión imprime el modo y el grado de contención.
- `deno task verify` completo; `check:no-host` (el contrato no nombra un host).

## 8. Entregas

1. **Plan y postura** (`fase-8-plan.md`, `confianza.md`).
2. **Contrato**: tipos, `readExecutionMode`/`resolveContainment`, modo por sesión y reporte en el
   store, transporte HTTP/CLI.
3. **Shell**: `read-only` falla cerrado.
4. **Pruebas y documentación**: D123 en el log, estado de M3 en el backlog, guía de uso.

## 9. Riesgos

- **Prometer contención que no existe.** Se mitiga con el fail-closed y con el reporte `none`; la
  postura dice que el contenedor es la contención real de hoy.
- **Portabilidad.** El contrato no depende del SO; el backend es un puerto que una plataforma puede
  no ofrecer. `sandbox: false` en las tres plataformas es la declaración honesta.
- **Modo por sesión sin registro durable.** Hasta la v3, reabrir una sesión la monta con el modo por
  defecto del store. Quedó declarado y la v3 lo resolvió (D124): la cabecera guarda el modo efectivo
  y abrir lo revalida.
- **Artefactos in-process.** El modo no los cubre; un artefacto malicioso tiene los permisos del
  proceso. La postura lo dice y M14 no cambia esa frontera.

## 10. No objetivos

- Implementar Seatbelt, bubblewrap/landlock o el sandbox de Windows (P9.3).
- Contener la red por host o por destino.
- Contener los artefactos de extensión.
- Un backend Docker dentro del harness.
- Persistir el modo en la cabecera antes de la v3.
