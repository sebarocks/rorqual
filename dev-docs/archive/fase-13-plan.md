# Plan de la Fase 13 — Perfiles de despliegue (M13)

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

## Metadatos

| Campo        | Valor                                                                                                                                                                                                                                                                      |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Etapa 5 de [`mejoras-pendientes.md`](mejoras-pendientes.md): **M13** (perfiles de despliegue). Diseño en [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md) §4; el huésped es el lanzador ([`lanzador.md`](../lanzador.md#L226))                                       |
| Estado       | **Cerrada (M13.0–M13.4).** El home, la fuente de selección y las composiciones registradas —con la composición rica— tienen código, pruebas y documentación; la suite está en 775, los contratos en 24/25/24 y los modos en 16/16/16                                       |
| Decisiones   | **Q15** y las cuestiones §15.2 y §15.3 del modelo se responden aquí; las estructurales se registran como **D141–D146**; la deuda nueva es **P17**                                                                                                                          |
| Estrategia   | **El perfil es una fuente de selección, no una composición.** Primero el home de D117 como dato del entrypoint; después el perfil como archivo inerte que se valida y se convierte en `Selection`; la composición sigue siendo código registrado                           |
| Verificación | `deno task verify` completo, contrato de modos extendido con perfiles y composiciones, y un e2e por host con un home temporal: sesión creada en el home, perfil elegido, composición rica montada y fallo cerrado con un perfil inválido                                   |
| Deuda        | **P17**: allowlists de `shell`/`web` por entorno o flag, `extensionCleanupComponent` en la raíz, MCP en la composición rica, recarga y `declarations/<hash>.json` (M14), aprobación de perfil aplicada (M14), `--list-profiles`/`--show` como contrato y `home` en Windows |

## 1. Punto de partida

La etapa 5 sigue abierta después de M15. Están cerradas M10 (D130), M10b (D132), M12 (D133–D136) y
M15 (D137–D140); lo que queda del orden propuesto es **M13**, M14 y, al final, M11
([`mejoras-pendientes.md`](mejoras-pendientes.md#L649)). M15 dejó explícita la costura: el perfil
de M13 es **una fuente de selección más** del lanzador, y el lanzador no cambia
([`lanzador.md`](../lanzador.md#L226)).

**Lo que hay hoy.**

- **La selección es dato y se declara persistible.** `Selection { v, mode, root, options }` está
  documentada como «lo que un perfil de M13 podrá persistir»
  ([`contracts.ts:50`](../../launcher/src/contracts.ts#L50-L52)), y `parse` la construye sin tocar
  disco ([`args.ts:185`](../../launcher/src/args.ts#L185)).
- **El home de D117 no existe.** `DEFAULT_SESSION_DIRECTORY` es `.rorqual/sessions`
  ([`sessions.ts:127`](../../rorqual/src/sessions.ts#L127)) y los stores de extensiones usan
  `.rorqual/extensions` como default
  ([`deno/src/extensions.ts:15`](../../platforms/deno/src/extensions.ts#L15),
  [`node/src/extensions.ts:18`](../../platforms/node/src/extensions.ts#L18); Bun reusa el de Node,
  [`bun/src/platform.ts:108`](../../platforms/bun/src/platform.ts#L108)). No hay una sola referencia
  a `RORQUAL_HOME` en el código: D117 se decidió y no se implementó.
- **La factory del store solo tiene `forSession`.** D117 pide parametrizarla por ámbito y por raíz
  ([`contracts.ts:710`](../../rorqual/src/contracts.ts#L710)); hoy la raíz es una constante de la
  plataforma y no hay ámbito `profile`.
- **El registro de composición tiene una sola entrada y no está nombrado.** Los tres arneses montan
  `defaultComposition({ instructions })` y la tool `calculate`
  ([`hosts/deno/src/root.ts:29`](../../hosts/deno/src/root.ts#L29-L30));
  `RootOptions.sessionComposition` acepta un `Component` o una lista, sin nombre y sin opciones
  validadas ([`contracts.ts:128`](../../launcher/src/contracts.ts#L128)).
- **El parseo es síncrono y no lee nada.** `parse(argv, registry)` devuelve `Parsed` sin IO;
  `launch` es el único punto asíncrono antes de `compose`
  ([`launch.ts`](../../launcher/src/launch.ts)). No hay gramática para `--profile` ni para
  `--list-profiles`.
- **La versión de la selección está congelada en v1.** El contrato de modos comprueba que una
  selección `v: 2` se rechaza ([`modes.ts:187`](../../tools/platform-contract/modes.ts#L187) y
  [`compose.test.ts:92`](../../launcher/tests/compose.test.ts#L92)); con M13 esa prueba cambia de
  versión, no desaparece.
- **Las políticas vivas ya tienen sus validadores compartidos.** `fs`, `shell`, `web` y `approval`
  validan sus límites con las mismas reglas al montar y al actualizar
  ([`policy.ts:26`](../../rorqual/src/capabilities/policy.ts#L26)), y el parche rechaza la identidad
  y la allowlist. Es exactamente la forma que el perfil necesita para cumplir R4.

**Lo que falta para M13.**

1. La resolución del home (D117) como dato del entrypoint, con sesiones y extensiones bajo `<home>/`
   y `.rorqual/` como excepción declarada.
2. Un archivo de perfil inerte: esquema, validador puro, lector y digest de la declaración.
3. La gramática y la precedencia: `--profile`, `--list-profiles`, CLI sobre perfil sobre defaults, y
   `Selection` v2 con su fuente.
4. Un registro de composiciones de sesión por nombre —`default` y `capabilities`—, con el validador
   de opciones y las clases de operación de cada una, para que «elegir una composición» signifique
   algo verificable.

## 2. Objetivo y límites

**Objetivo.** Que un despliegue se elija con un archivo del home —`rorqual --profile dev serve`— sin
recompilar ni reescribir el bin, y que el home de D117 exista de verdad: sesiones, extensiones y
perfiles bajo `<home>/`, con `<workspace>/.rorqual` como modo local explícito. El perfil **no**
define la composición: la elige entre las que el código registra y fija opciones que la composición
declara.

**Límites.**

- No se toca el formato de sesión (v3), el agent loop, el registro de tools ni el contrato de
  plataforma. La v3 ya lleva `workspace` y `mode` en la cabecera; el perfil no añade campos al log.
- No hay capacidades nuevas: las que monta la entrada rica (`fs`, `shell`, `web`, `approval` y
  extensiones) ya existen y están probadas. Lo que cambia es que una composición registrada las
  monta juntas y que el perfil fija opciones declaradas; el perfil no enciende nada que la
  composición no declare, y `mcp` queda fuera de la composición rica.
- El perfil **no puede** tocar la superficie de confianza: no declara `containment`, ni backend de
  sandbox, ni los `roots` de `fs`, ni el `cwd` de `shell`, ni los `hosts` de `web`, ni allowlists.
  Esos son del proyecto y los aporta el entrypoint (D117, cuestión 11 del modelo).
- No hay YAML ni TOML: el archivo es JSON y se valida con un esquema cerrado.
- No hay herencia entre perfiles, ni merges por capas, ni variables por perfil, ni secretos en el
  perfil. Un secreto entra por flag (`Secrets`), como hoy (M15-5).
- No hay escritura de perfiles: no existe `profile new`, ni edición desde el cliente, ni
  publicación. La instalación de artefactos de perfil es M14.
- No hay recarga en caliente: el perfil se lee al arrancar. La recarga explícita es de M14 (I8).
- No se cambia el arranque: los modos, el driver y los puertos siguen siendo los de M15.

## 3. Estrategia

| Capa                        | Qué posee en M13                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Home (`@rorqual/harness`)   | `resolveHome({ environment, cwd })`, la estructura `<home>/{sessions,extensions,rules,profiles}`, el lector de perfiles                    |
| Núcleo del lanzador         | El esquema y el validador de perfil, la precedencia, `Selection` v2, `ProfileReader`, el registro de composiciones                         |
| Arnés (`hosts/*`)           | El home resuelto desde su entorno, el perfil leído por su filesystem y las composiciones que registra en código                            |
| Composición de sesión       | Las entradas `default` y `capabilities`, sus opciones y sus `kinds`; `agent: false` en `defaultComposition`                                |
| Plataformas (`platforms/*`) | Sin cambios de contrato: siguen entregando entorno, filesystem, `serve`, `stdin` y assets; el store de extensiones gana la raíz por ámbito |
| Modos (`repl`, `serve`)     | Sin cambios: el perfil elige opciones y composición, no el transporte                                                                      |

**Regla de reparto.** La **forma** del perfil, la precedencia y la validación son núcleo porque son
lo que el lanzador ya poseía con la gramática (M15-1). La **resolución del home** es del harness: es
una convención del producto, no del host, y la plataforma solo entrega el mapa de entorno que ya
expone. La **decisión** de qué composiciones existen es del arnés, en código, como las `RootOptions`
de M15-2. El lanzador no decide política ni conoce capacidades: valida lo que la composición
declara.

**Por qué el home primero y el perfil después.** Porque el perfil vive en el home. Al revés se
escribiría un lector de perfiles con una ruta inventada y habría que moverlo en la entrega
siguiente. Es además la deuda que M15 dejó anotada: el default de sesiones cambia «cuando D117
exista» (M15-12, P16).

**Por qué el perfil es archivo y no documento de build (Q15).** Porque el diseño del modelo ya lo
resolvió en §4.3 y porque el caso de uso es la persona, no el build: un conjunto de extensiones y
límites debe valer para todos los proyectos sin copiarse en cada `.rorqual/`, y una aprobación de
perfil no debería repetirse por repositorio (D117). Un build que necesite lo mismo no queda fuera:
puede serializar una `Selection` y pasarla como dato, que es la forma que el lanzador ya acepta.

## 4. Contratos propuestos

### 4.1 Home y lector

```ts
// @rorqual/harness — convención del producto, pura sobre el mapa de entorno del host.
export interface HomeOptions {
  /** `RORQUAL_HOME`, `HOME` o `USERPROFILE`, en ese orden. */
  readonly environment: Readonly<Record<string, string | undefined>>
  /** Base para un `RORQUAL_HOME` relativo. */
  readonly cwd: string
  /** Reglas de ruta del host; por defecto `posix`. */
  readonly pathStyle?: PathStyle
}
/** Ruta absoluta del home, o `undefined` si el host no ofrece ninguna convención. */
export function resolveHome(options: HomeOptions): string | undefined

/** Estructura bajo el home; el modo local la sustituye por `<workspace>/.rorqual`. */
export interface HomeLayout {
  readonly root: string
  readonly sessions: string
  readonly extensions: string
  readonly rules: string
  readonly profiles: string
  /** Archivo global de instrucciones (`<home>/AGENTS.md`). */
  readonly instructions: string
}
export function homeLayout(root: string, pathStyle?: PathStyle): HomeLayout
/** Raíces del modo local (D119): sin `profiles` ni `instructions`, que son del home. */
export function localLayout(workspace: string, pathStyle?: PathStyle): LocalLayout
```

```ts
// @rorqual/launcher — puerto del lanzador; la implementación vive en el harness.
export interface ProfileReader {
  /** Texto de `profiles/<name>/profile.json`, o `undefined` si no existe. */
  read(name: string): Promise<string | undefined>
  /** Nombres de perfil presentes, ordenados. */
  list(): Promise<readonly string[]>
}
```

La implementación única se apoya en `SessionFileSystem`: `readTextFile` para la declaración y
`listDirectories` para enumerar los perfiles. `listDirectories` no existía —`listFiles` solo ve
archivos— y se añadió al puerto en M13.2: los tres stores lo implementan y el contrato de plataforma
lo comprueba. Es `profileReader({ fileSystem, home, pathStyle })`, así que no hay tres lectores.

### 4.2 Perfil

```ts
/** Declaración inerte. El nombre es el de su directorio; el archivo no lo repite. */
export interface Profile {
  readonly v: 1
  /** Composición de sesión registrada en código. Obligatoria. */
  readonly composition: string
  /** Modo de arranque por defecto cuando la línea de comandos no da uno. */
  readonly mode?: string
  /** Host que debe ejecutarlo; `inherit` (por defecto) acepta cualquiera. */
  readonly platform?: string
  /** Modo de ejecución por defecto de las sesiones que cree el perfil. */
  readonly executionMode?: ExecutionMode
  /** Opciones por capacidad, validadas por la composición elegida. */
  readonly capabilities?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** Ámbito y política de las instalaciones de perfil (M14): se valida, no se aplica todavía. */
  readonly approval?: { readonly scope: "profile" } & ApprovalPolicyUpdate
}
```

Reglas del archivo: JSON objeto, sin claves desconocidas, sin `null`, con `v` igual a 1; el nombre
sale del directorio y se valida con el patrón de id (`^[a-z][a-z0-9_-]{0,63}$`); el `digest` es el
SHA-256 del JSON canónico, la misma canonicalización que ya usa la auditoría de aprobaciones (D121).

### 4.3 Selección v2

```ts
export type SelectionSource =
  | { readonly kind: "argv" }
  | { readonly kind: "profile"; readonly name: string; readonly digest: string }

export interface Selection {
  readonly v: 2
  readonly mode: string
  readonly root: { readonly sessions?: string; readonly executionMode?: ExecutionMode }
  readonly options: Readonly<Record<string, unknown>>
  readonly source: SelectionSource
  /** Clave de la composición registrada; `default` si nadie la declara. */
  readonly composition: string
  /** Opciones por capacidad que la composición declara (M13.3). */
  readonly capabilities?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}
```

El perfil no entra como una `Selection` sino como una **semilla** (`SelectionSeed`): rellena
defaults de la gramática y la línea de comandos sigue ganando. La línea se entrega a `parse` sin
`--profile`, así que la gramática no conoce perfiles y no necesita un lector.

`root.sessions` **deja de llevar el default**: solo aparece si `--sessions` lo pidió. La ruta
resuelta (`<home>/sessions` o `<workspace>/.rorqual/sessions`) es un dato del arnés y se imprime en
`--show`, no viaja en la selección. Una selección v1 se rechaza con un mensaje que nombra la
versión, igual que hoy una v2.

### 4.4 Composiciones de sesión

```ts
// @rorqual/launcher — una entrada del registro; el arnés las construye en código.
export interface SessionCompositionEntry {
  readonly name: string
  readonly description: string
  /**
   * Valida las opciones del perfil para esta composición y devuelve las ya normalizadas.
   * Una clave que la composición no monta es un error, no se ignora.
   */
  readonly options?: (
    raw: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  ) => Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /**
   * Clases de operación que esta composición puede producir (`shell`, `fs.write`, `web.mutate`, …).
   * Acotan las claves de `approval.policy`; una clase ausente es un error de uso.
   */
  readonly kinds?: readonly string[]
  /** Árbol de sesión. El lanzador lo pasa al store sin interpretarlo. */
  readonly build: (
    options: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  ) => Component | readonly Component[]
}
```

`RootOptions` gana `sessionCompositions: readonly SessionCompositionEntry[]`. El campo actual
`sessionComposition` se conserva como azúcar: se registra con el nombre `default` y sin validador de
opciones, así que un perfil que nombre `default` y traiga `capabilities` falla cerrado en vez de
ignorarlas. Si el arnés registra además una entrada `default` en `sessionCompositions`, el registro
explícito gana y el azúcar se ignora; los tres arneses registran sus dos entradas explícitas.

La selección **siempre** nombra una composición (`default` sin perfil), así que no hace falta un
`defaultSessionComposition`: un despliegue que quiera otra composición por defecto registra una
entrada con ese nombre.

### 4.5 Arranque

```ts
export interface LaunchConfig<P extends LauncherPorts> {
  // …los campos de M15: host, argv, version, ports, registry, driver, signal…
  /** Datos de despliegue, o una función del layout ya resuelto (M13.1). */
  readonly root: RootOptionsSource
  /** Lector de perfiles; sin él, `--profile` falla cerrado. */
  readonly profiles?: ProfileReader
}

/** Lo que el arnés recibe cuando necesita saber dónde viven los datos. */
export type RootOptionsSource = RootOptions | ((layout: LaunchLayout) => RootOptions)
```

La forma de función es la costura de M13.1: el arnés construye el store de extensiones y el archivo
global de instrucciones sobre el layout, y no puede hacerlo antes de que el lanzador interprete
`--local` y `--sessions`. `--show` no la invoca, porque no monta.

`parse` gana una semilla para que la precedencia sea una sola regla:

```ts
export interface SelectionSeed {
  readonly mode?: string
  readonly root?: SelectionRoot
  readonly options?: Readonly<Record<string, unknown>>
}
export function parse<P extends LauncherPorts>(
  argv: readonly string[],
  registry: ModeRegistry<P>,
  seed?: SelectionSeed,
): Parsed
```

`launch` hace: `requestedProfile(argv)` (pre-escaneo puro) → `profiles.read(name)` → `parse` con la
semilla del perfil → `compose`. Con `--profile` y sin modo en la línea de comandos, el modo es el
del perfil; con `--list-profiles`, `launch` lista y sale sin montar.

## 5. El home y las raíces

```text
<home>/                       # RORQUAL_HOME, o ~/.rorqual
  sessions/<id>.jsonl
  extensions/<id>/
  rules/rules.jsonl
  profiles/<name>/profile.json

<workspace>/.rorqual/         # modo local (D119): excepción declarada, no default
  sessions/
  extensions/
  rules/
```

| Pieza       | Dónde lo decide el host                                                       | Dónde lo aplica el lanzador               |
| ----------- | ----------------------------------------------------------------------------- | ----------------------------------------- |
| `home`      | `resolveHome({ environment, cwd })` y lo pasa como puerto                     | No lo resuelve ni lee entorno             |
| sesiones    | default `<home>/sessions`; `--sessions` gana; `--local` → `.rorqual/sessions` | `SessionStoreOptions.directory`           |
| extensiones | default `<home>/extensions`; `--local` → `.rorqual/extensions`                | Raíz que el store recibe por ámbito       |
| reglas      | `<home>/rules` cuando el despliegue monta el almacén                          | `JsonlApprovalRuleStoreOptions.directory` |
| perfiles    | `<home>/profiles/<name>/profile.json`                                         | `ProfileReader.read(name)`                |

- **`--local`** es la excepción de D119 y aplica a sesiones, extensiones y reglas; **nunca** mueve
  el perfil. Para contención completa en CI la palanca sigue siendo `RORQUAL_HOME`.
- **Sin home disponible** (ni `RORQUAL_HOME` ni `HOME` ni `USERPROFILE`), el arranque falla cerrado
  nombrando `RORQUAL_HOME`; `--local` es la salida explícita. No hay default oculto en el workspace.
- **Sin migración de datos.** Un historial en `.rorqual/sessions` no se mueve ni se copia: se abre
  con `--sessions .rorqual/sessions` o con `--local`. Se documenta como cambio de default, no como
  pérdida.
- **La cabecera v3 no cambia.** Las sesiones siguen planas bajo `sessions/` y el workspace viaja en
  la cabecera (D119); agrupar sigue siendo una proyección.
- **El store de extensiones** pasa a recibir la raíz por ámbito: `forSession(sessionId)` conserva su
  firma y se añade `forProfile(name)`, que todavía no usa nadie y que M14 necesita. La raíz deja de
  ser una constante de la plataforma.
- **Instrucciones.** `InstructionsOptions.globalFile` ya está declarado como «archivo global (home
  del harness)» ([`instructions.ts:37`](../../rorqual/src/capabilities/instructions.ts#L37)); el
  arnés lo apunta a `<home>/AGENTS.md` en M13.1, así que el home también deja de ser decorativo para
  el prompt.
- **Permisos.** Los bins de Deno, Node y Bun necesitan leer y escribir bajo el home; las órdenes de
  [`guia-uso.md`](../../dev-docs/guia-uso.md), [`guia-node.md`](../../dev-docs/guia-node.md),
  [`guia-bun.md`](../../dev-docs/guia-bun.md) y la receta de contenedor de [`confianza.md`](../../dev-docs/confianza.md)
  cambian en la misma entrega.

## 6. La fuente de selección

```text
rorqual <modo> [flags] [--profile <nombre>]
rorqual --profile <nombre>            # modo por defecto del perfil
rorqual --list-profiles
rorqual --show <modo> [--profile <nombre>]
```

- **`--profile` es un flag del lanzador**, como `--sessions`: se acepta en cualquier modo, antes o
  después del modo, y no aterriza en `Selection.options`. Antes del modo exige un caso en la rama
  previa de `parse`, que hoy solo conoce `--help`, `--version`, `--list-modes` y `--show`.
- **Precedencia única: CLI > perfil > default del flag.** Se implementa con la semilla de `parse`,
  no fusionando selecciones ya construidas. Un flag repetido sigue siendo error; un secreto nunca
  viene del perfil.
- **`--list-profiles`** necesita IO, así que lo resuelve `launch` y no `parse`; imprime nombre,
  composición y `platform` de cada perfil, sin capacidades ni contenido.
- **`--show`** imprime la selección final con `source` (`argv` o `profile` + digest), la composición
  elegida, las capacidades normalizadas, `components` del modo y una sección `resolved` con `home` y
  `sessions`. Los secretos siguen saliendo `<redactado>`.
- **Errores de uso (código 2), con nombre y campo:** perfil ausente, JSON inválido, `v` desconocida,
  clave desconocida, composición no registrada, modo no registrado, `platform` distinta del binario.
- **R6.** Sin `--profile` no se lee ningún archivo y rige la composición por defecto del entrypoint.

## 7. Las composiciones registradas

El arnés registra **dos** entradas en M13.3:

| Entrada        | Qué monta                                                                                                                                           | Para qué                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `default`      | `defaultComposition()` y la tool `calculate`                                                                                                        | Lo que el bin monta hoy; es la composición de R6          |
| `capabilities` | `approval`, `fs` escribible con sus tools, `web` y `shell` si el despliegue declara allowlist, extensiones si hay store, y el contexto de `default` | El agente de trabajo: leer, escribir y pedir autorización |

`default` sigue siendo la composición del entrypoint cuando no hay `--profile` (R6), así que M13 no
cambia el comportamiento de quien no usa perfiles. `capabilities` se elige con un perfil: el valor
nuevo aparece cuando alguien lo declara.

**MCP no entra en la composición rica.** Un servidor MCP se declara en código y su cliente se
construye ahí; el perfil no aporta servidores. Queda como deuda cuando haya una fuente declarada
(P17), y no cambia el alcance de esta fase.

### 7.1 Qué monta `capabilities` y en qué orden

```ts
export interface CapabilitiesCompositionOptions {
  readonly workspace: string
  readonly fileSystem: LocalFileSystemPort
  readonly pathPort: PathPort
  readonly runner?: CommandRunner
  readonly environment?: () => Readonly<Record<string, string>>
  /** Allowlist de comandos. Sin ella, `shell` no se monta. */
  readonly shellCommands?: readonly string[]
  /** Allowlist de hosts. Sin ella, `web` no se monta. */
  readonly webHosts?: readonly string[]
  /** Store de extensiones de la sesión. Sin él, el host de extensiones no se monta. */
  readonly extensionStore?: ExtensionStoreFactory
  /** Clases de operación que el despliegue puede producir; acotan `approval.policy`. */
  readonly kinds?: readonly string[]
  readonly instructions?: InstructionsOptions | false
}

export function capabilitiesComposition(
  options: CapabilitiesCompositionOptions,
): SessionCompositionEntry
```

Devuelve la **entrada** y no el árbol: así el despliegue registra el nombre, las opciones que acepta
y las clases que produce en un solo objeto, y el lanzador no tiene que adivinar nada.

Orden: `approval` → `fs` con `fsTools` y `fsWriteTools` → `web` y `shell` con sus tools → contexto
(`prompt`, entorno, instrucciones, medidor, compactación) → host de extensiones con
`create_component`, `remove_component` y `list_components` → `agentComponent`. El host de
extensiones va **después** de todo proveedor que un artefacto pueda inyectar y **antes** del agente:
es la regla operativa que D118 fijó en el §6.3 del modelo.

`defaultComposition()` gana `agent: AgentOptions | false`, como ya tiene `instructions` y
`compaction`, para que la entrada rica monte el contexto sin el agente y lo coloque al final. Es
aditivo y no altera a quien no lo pasa; `capabilities` construye su contexto con esa misma función,
así que la deriva entre los dos árboles es de una llamada y no de una copia.

### 7.2 De dónde sale cada dato

| Dato                        | Origen                                | Nunca  |
| --------------------------- | ------------------------------------- | ------ |
| `roots` y `cwdRoots`        | `workspace` del arnés                 | perfil |
| `commands` de `shell`       | `RootOptions` del despliegue (código) | perfil |
| `hosts` de `web`            | `RootOptions` del despliegue (código) | perfil |
| store de extensiones        | `<home>/extensions`                   | perfil |
| `writable` de `fs`          | la entrada (`true` en `capabilities`) | perfil |
| clases de operación         | la entrada y las tools del despliegue | perfil |
| límites, métodos y política | perfil (los flags, si existen, ganan) | —      |

Si el despliegue no declara `shellCommands` o `webHosts`, la capacidad **no se monta** y una opción
de perfil para ella es un error: el perfil no puede inventar red ni comandos (M13-11, D117). El
arnés de esta fase no declara ninguna, así que `capabilities` entrega `fs`, `approval` y
extensiones; `shell` y `web` llegan cuando un despliegue las declare (P17).

### 7.3 Opciones por capacidad

| Capacidad      | El perfil puede fijar                                                       | El perfil nunca fija                           |
| -------------- | --------------------------------------------------------------------------- | ---------------------------------------------- |
| `fs`           | `maxBytes`, `maxEntries`                                                    | `roots`, `writable`, backend                   |
| `shell`        | `timeoutMs`, `maxOutputBytes`                                               | `commands`, `cwdRoots`, runner, `envAllowlist` |
| `web`          | `timeoutMs`, `maxBytes`, `maxBodyBytes`, `maxRedirects`, `methods`          | `hosts`, el puerto de red                      |
| `approval`     | `policy` (tabla del §7.4), `timeoutMs`, `defaultOutcome`                    | el canal de decisión, el almacén de reglas     |
| `extensions`   | `maxExtensions`                                                             | el store, el importador                        |
| `compaction`   | `reserveTokens`, `keepRecentTokens`, `contextWindowTokens`, `charsPerToken` | `enabled`, `summarizer` (función)              |
| `meter`        | `contextWindowTokens`, `charsPerToken`                                      | `estimate` (función)                           |
| `instructions` | `fileNames`, `maxBytes`                                                     | `fileSystem`, `globalFile` (home del arnés)    |

Reglas:

- **Cada entrada del registro declara dos cosas: `options` y `kinds`.** `options` valida y normaliza
  las opciones del perfil; `kinds` son las clases de operación que la composición puede producir y
  acotan las claves de `approval.policy`. La entrada `capabilities` declara `shell` y `web.mutate`
  solo si monta esas capacidades, más `fs.write` si `fs` es escribible, `extension.install` si monta
  el host y las clases de las tools del despliegue. Los validadores de límites y listas son los de
  [`policy.ts`](../../rorqual/src/capabilities/policy.ts#L26) y los de
  [`composition.ts`](../../rorqual/src/composition.ts#L39): R4 sin un segundo juego de reglas.
- **Dos «approval» que no son lo mismo.** La fila `approval` de esta tabla es la **capacidad de
  sesión** que decide por clase de operación; el campo `approval` del perfil (§4.2) es el **ámbito
  de instalación** de artefactos de perfil, que llega con M14. Son dos cosas distintas con el mismo
  nombre y el plan las califica siempre.
- **Una capacidad que la composición no monta es un error**, no una opción ignorada: un perfil que
  pide `shell.timeoutMs` sobre la entrada `capabilities` de esta fase —sin allowlist— se ve al
  arrancar.
- **`capabilities.<nombre>` es un objeto de opciones, nunca un interruptor.**
  `{"compaction": false}` se rechaza: retirar una capacidad no es fijar opciones (Q14,
  [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md#L95)). Las opciones que son **funciones**
  (`summarizer`, `estimate`) no son expresables en JSON y el validador las rechaza: un perfil no
  transporta código.
- **`fs` escribible.** `capabilities` monta `fs` con `writable: true`, así que la capacidad puede
  escribir; el modo de la sesión y la aprobación por llamada siguen siendo las puertas y, sin ellas,
  la escritura se deniega antes de publicar una solicitud. La composición decide que la capacidad
  existe, no qué puede hacer una sesión concreta.
- **Extensiones.** El host se monta cuando el despliegue aporta el store, y el arnés lo construye
  sobre `<home>/extensions`; la instalación de un componente declara `extension.install` y pasa por
  aprobación. `maxExtensions` es un límite y el perfil puede fijarlo. El barrido de artefactos
  huérfanos (`extensionCleanupComponent`) es P17.
- **`mode`** del perfil es el default del arranque; un modo explícito en la línea de comandos gana y
  debe existir en el registro del arnés.
- **`executionMode`** del perfil es el default de las sesiones nuevas; `--execution-mode` gana. Un
  perfil `read-only` sin backend de contención sigue fallando cerrado, como hoy.
- **`platform`** verifica, no selecciona: `inherit` por defecto; un host distinto del binario que
  arranca es error de uso. El perfil nunca elige plataforma (invariante 10 de
  [`lanzador.md`](../lanzador.md#L203)).
- **`approval`** del perfil se valida y se guarda en el digest de la declaración; su efecto
  —autorizar instalaciones `scope: profile`— llega con M14, que es cuando existen.

### 7.4 La política de aprobación como tabla

`ApprovalPolicy` es una función y un perfil no transporta código. Para que «el perfil fija la
política» signifique algo, `approval.policy` es una **tabla por clase de operación**:

```json
{ "approval": { "policy": { "shell": "ask", "fs.write": "ask", "web.mutate": "deny" } } }
```

- Las claves se validan contra los `kinds` que la entrada declara; una clase que la composición no
  puede producir es error de uso que la nombra.
- Una clase omitida decide `ask`: el default de la tabla no autoriza nada.
- La tabla se traduce a una `ApprovalPolicy` en la entrada del registro. `defaultOutcome` solo
  admite los desenlaces que no autorizan (`denied`, `cancelled`), como el contrato de hoy.
- **La política decide primero y las reglas solo afinan el `ask`.** Un `deny` del perfil no lo
  revierte una regla persistente del workspace, y un `allow` del perfil salta la pregunta. Por eso
  la tabla es una decisión de la persona en su home, se imprime en `--show` y entra en el digest de
  la declaración.

## 8. Entregas

1. **M13.0 — Plan y decisiones.** Este documento: Q15 respondida, §15.2 y §15.3 del modelo
   respondidas, tabla de decisiones cerrada. Sin código.
2. **M13.1 — El home como dato (D117).** ✅ `resolveHome`, `homeLayout` y `localLayout` en el
   harness con 13 pruebas puras; puerto `home` y `pathStyle` en `LauncherPorts`; `resolveLayout` en
   el lanzador con 9 pruebas; `--local` y `--sessions`; `ExtensionStoreFactory.forProfile` y la raíz
   por ámbito en los dos stores (Bun reusa el de Node), con dos pruebas nuevas en el contrato de
   plataforma; `RootOptionsSource` y `LaunchLayout` para que el arnés construya el store y
   `<home>/AGENTS.md` sobre el layout; e2e por host con dos directorios temporales;
   `DEFAULT_SESSION_DIRECTORY` deja de ser el default del lanzador.
3. **M13.2 — El perfil como fuente de selección.** ✅ Esquema cerrado, `validateProfile`,
   `seedFromProfile` y `loadProfile` en el lanzador; `ProfileReader` y `profileReader` en el harness
   con `SessionFileSystem.listDirectories` (puerto y contrato de plataforma); `--profile` y
   `--list-profiles`; `Selection` v2 con `source`, `composition` y `capabilities`; digest SHA-256
   del JSON canónico; `--show` con origen y composición; los errores `invalid_profile`,
   `unknown_composition` y `platform_mismatch`; 12 pruebas de perfil en el lanzador y 5 del lector.
4. **M13.3 — Composiciones registradas y composición rica.** ✅ `SessionCompositionEntry` con
   `options` y `kinds`; `resolveComposition` en el lanzador con el azúcar `default`;
   `capabilitiesComposition()` con `fs` escribible, `approval`, extensiones cuando hay store y
   `web`/`shell` condicionadas a sus allowlists; `agent: false` en `defaultComposition`; la tabla de
   política del §7.4 traducida a `ApprovalPolicy` y validada contra `kinds`; `--show` valida la
   composición y las capacidades sin montar; 11 pruebas de composición y 8 del registro; un e2e por
   host que monta la composición rica desde un perfil.
5. **M13.4 — Documentación y cierre.** ✅ Guías, README, tesis, portabilidad, distribución,
   [`confianza.md`](../../dev-docs/confianza.md), [`lanzador.md`](../lanzador.md),
   [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md) y
   [`mejoras-pendientes.md`](mejoras-pendientes.md) actualizados; **D141–D146** y **P17** en el
   log; `deno task verify` limpio y el recuento fijado en **775** (Deno y Node), **24/25/24** de
   plataforma y **16/16/16** de modos.

Cada entrega es útil sola. M13.1 no depende del perfil; M13.2 depende del home solo para saber dónde
leer, así que se prueba con un `ProfileReader` en memoria; M13.3 no depende de M13.2 para sus
pruebas, porque las opciones se validan contra el registro y no contra un archivo.

## 9. Pruebas previstas

- **Home.** `resolveHome` con `RORQUAL_HOME` absoluto, con relativo resuelto contra el `cwd`, con
  `HOME`, con `USERPROFILE` y sin ninguna de las tres (`undefined`); `homeLayout` compone las cinco
  rutas sin duplicar separadores en los dos estilos.
- **Raíces.** El lanzador compone `<home>/sessions` por defecto, `--sessions` gana, `--local` mueve
  sesiones, extensiones y reglas juntas y no mueve el perfil. Un `home` ausente falla cerrado
  nombrando `RORQUAL_HOME`.
- **Store de extensiones.** `forSession` escribe bajo la raíz del arnés; `forProfile` escribe bajo
  `profiles/<name>/extensions`; un id inválido se rechaza igual que hoy.
- **Esquema del perfil.** Archivo válido mínimo; `v` desconocida; JSON que no es objeto; clave
  desconocida; `capabilities` que no es objeto; `approval` con `scope` distinto de `profile`; nombre
  de directorio inválido.
- **Precedencia.** Un flag explícito gana al perfil; el perfil gana al default; un secreto solo
  puede venir de la línea de comandos; el modo, cuando no se da, sale del perfil.
- **Fuente y digest.** `source.kind` es `argv` sin `--profile` y `profile` con él; el digest es
  estable ante el orden de claves y cambia con una coma del contenido; `--show` imprime el digest y
  no el contenido.
- **Fallos cerrados.** Perfil inexistente, composición no registrada, modo no registrado, `platform`
  ajena y `--list-profiles` sin lector: error de uso con el nombre y el campo, sin montar nada.
- **Opciones por capacidad.** Cada fila del §7.3 aceptada con su opción válida y rechazada con una
  clave que la composición no monta o con un valor que el validador del montaje rechazaría; `false`
  como interruptor rechazado; una función (`summarizer`) rechazada por no ser JSON.
- **Composición rica.** Con puertos falsos monta `approval`, `fs` y extensiones; sin `shellCommands`
  ni `webHosts` no monta `shell` ni `web`, y una opción de perfil para ellas es error; con allowlist
  monta y la tool aparece; `fs` escribe con `writable` y una sesión `read-only` deniega antes de
  pedir aprobación; el agente queda al final del árbol y el host de extensiones después de los
  proveedores.
- **Política como tabla.** Una clase declarada se aplica; una omitida decide `ask`; una desconocida
  es error de uso; un `deny` del perfil no lo revierte una regla persistente; un `defaultOutcome`
  que autoriza se rechaza.
- **Contrato de modos.** Por host: `--profile` con un lector falso monta el modo y `--show` no
  monta; una selección `v: 3` se rechaza; un perfil inválido falla antes de tocar los puertos.
- **e2e por host.** Con `RORQUAL_HOME` en un temporal: `serve` crea la sesión bajo
  `<home>/sessions`, `--local` la crea bajo `<workspace>/.rorqual/sessions`, `--profile` aplica la
  composición y `--show` no filtra secretos.

## 10. Decisiones

| ID     | Pregunta                                                | Opciones                                                | Recomendación                                                                                                                                                                                                            | Bloquea |
| ------ | ------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| M13-1  | ¿Dónde vive el perfil?                                  | Home (D117); workspace                                  | **Home**, con `<workspace>/.rorqual` como modo local declarado (D119). Responde **Q15**: archivo de selección, no documento de build; un build serializa una `Selection`                                                 | M13.2   |
| M13-2  | ¿Qué selecciona el perfil?                              | Modo; árbol de sesión; ambos                            | **Ambos, con campos distintos**: `mode` es default del arranque y `composition` el árbol. Corrige la lectura ambigua de [`lanzador.md`](../lanzador.md#L226) y del §4.2 del modelo                                       | M13.2   |
| M13-3  | ¿Quién resuelve el home?                                | Harness; plataforma; lanzador                           | **Harness**, con una función pura sobre el mapa de entorno que la plataforma ya entrega; el lanzador lo recibe como puerto. Una implementación, no tres                                                                  | M13.1   |
| M13-4  | ¿El home viaja en la selección?                         | Sí, como ruta; no                                       | **No**: la selección no lleva rutas absolutas. `--show` imprime el home y la raíz de sesiones como dato resuelto del arnés                                                                                               | M13.1   |
| M13-5  | ¿El default de sesiones y extensiones se mueve al home? | Sí; se mantiene el actual                               | **Sí**: cierra M15-12 y el ítem de P16. `--local` es la excepción, `--sessions` el override y no hay migración de datos                                                                                                  | M13.1   |
| M13-6  | ¿La factory de extensiones cambia en esta fase?         | Ahora; en M14                                           | **Ahora**: `forProfile` y raíz por ámbito, porque la raíz es justo lo que cambia el home y son dos implementaciones (Bun reusa Node)                                                                                     | M13.1   |
| M13-7  | ¿`Selection` sube a v2?                                 | Campo opcional en v1; v2                                | **v2** con `source`: la procedencia es identidad y la auditoría futura la necesita. El contrato de modos pasa a rechazar v3 y `root.sessions` deja de llevar el default                                                  | M13.2   |
| M13-8  | ¿Dónde se lee el perfil?                                | Puerto del lanzador; el bin lee y pasa texto            | **Puerto `ProfileReader`** con implementación única sobre `SessionFileSystem`; el lanzador no toca disco y el arnés no duplica el parseo                                                                                 | M13.2   |
| M13-9  | ¿Dónde se valida el perfil?                             | Lanzador; harness; plataforma                           | **Lanzador**, reutilizando los validadores de política y composición que el harness exporta (cambio aditivo). Es R4 con un solo juego de reglas                                                                          | M13.2   |
| M13-10 | ¿Qué hace un campo desconocido?                         | Se ignora; error de uso                                 | **Error de uso** que nombra el campo y el perfil: un perfil que promete de más se ve, no se ignora                                                                                                                       | M13.2   |
| M13-11 | ¿Qué puede fijar `capabilities`?                        | Límites, métodos y política; también roots y allowlists | **Solo lo que no es del proyecto**: límites, `web.methods`, la tabla de `approval.policy` y `extensions.maxExtensions`. `roots`, `cwd`, `hosts`, `commands`, `writable`, allowlists y `containment` no se declaran nunca | M13.3   |
| M13-12 | ¿Cómo se valida `capabilities`?                         | Esquema global; validador por composición               | **Por composición**: cada entrada del registro declara `options` y `kinds`, y una capacidad o una clase que no monta es error. `capabilities.<n>` es objeto de opciones, nunca un interruptor                            | M13.3   |
| M13-13 | ¿Qué hace `platform`?                                   | Selecciona; verifica; se prohíbe                        | **Verifica**: `inherit` por defecto; un host distinto del binario es error de uso. El perfil nunca elige plataforma (invariante 10)                                                                                      | M13.2   |
| M13-14 | ¿Precedencia entre CLI, perfil y defaults?              | CLI > perfil > default; perfil > CLI                    | **CLI > perfil > default**, uniforme y para todos los flags salvo los secretos, que solo entran por CLI. Se implementa con la semilla de `parse`, no fusionando selecciones                                              | M13.2   |
| M13-15 | ¿El `approval` del perfil se aplica en M13?             | Sí; se valida y espera a M14                            | **Se valida y se registra la forma; el efecto es M14**, cuando existe una instalación `scope: profile`. Responde §15.3: el canal sigue siendo el transporte, el perfil solo declara el ámbito                            | M13.2   |
| M13-16 | ¿Hay `--list-profiles`?                                 | Sí; no                                                  | **Sí**, resuelto en `launch` porque necesita IO; lista nombre, composición y `platform`, sin capacidades ni contenido                                                                                                    | M13.2   |
| M13-17 | ¿El perfil se recarga en caliente?                      | Sí; no                                                  | **No**: se lee al arrancar. La recarga es explícita y es M14 (I8)                                                                                                                                                        | M13.2   |
| M13-18 | ¿Cómo se identifica la declaración?                     | Ninguna; SHA-256 del JSON canónico                      | **SHA-256 canónico** en `source.digest`, misma canonicalización que D121; `declarations/<hash>.json` es M14                                                                                                              | M13.2   |
| M13-19 | ¿Qué pasa con `RootOptions.sessionComposition`?         | Se elimina; queda como azúcar                           | **Queda como azúcar** registrada como `default` sin validador de opciones: compatibilidad para las pruebas y despliegues actuales, y un perfil que nombre `default` con `capabilities` falla cerrado                     | M13.3   |
| M13-20 | ¿Qué pasa si el host no ofrece home?                    | Default en el workspace; falla cerrado                  | **Falla cerrado** nombrando `RORQUAL_HOME`; `--local` es la salida explícita. No hay default oculto que escriba en un repositorio ajeno (D117)                                                                           | M13.1   |
| M13-21 | ¿Qué monta la composición rica?                         | Solo contexto; capacidades de trabajo                   | **`approval`, `fs` escribible con sus tools, `web`/`shell` si hay allowlist, extensiones si hay store, contexto y agente al final**; `default` sigue siendo la del bin                                                   | M13.3   |
| M13-22 | ¿`fs` de `capabilities` es escribible?                  | Sí; solo lectura                                        | **Sí**: el modo de la sesión y la aprobación por llamada siguen gateando cada escritura. Solo lectura convertiría al agente en un lector de archivos                                                                     | M13.3   |
| M13-23 | ¿De dónde salen las allowlists de `shell` y `web`?      | `RootOptions` (código); perfil; defaults del arnés      | **`RootOptions`**: D117 las asigna al entrypoint y el perfil no las declara. Sin allowlist la capacidad no se monta; el arnés de la fase no declara ninguna (P17)                                                        | M13.3   |
| M13-24 | ¿Cómo expresa el perfil `approval.policy`?              | Tabla por clase; presets; fuera del perfil              | **Tabla por clase** validada contra los `kinds` de la entrada, con `ask` en las omitidas. La política decide primero y las reglas solo afinan el `ask`                                                                   | M13.3   |
| M13-25 | ¿La composición rica monta extensiones?                 | Sí cuando hay store; no                                 | **Sí**: el store vive en `<home>/extensions` y la instalación pasa por `extension.install`. Cierra la Fase 7 en los bins y da sentido al home                                                                            | M13.3   |
| M13-26 | ¿El bin cambia de composición por defecto?              | `default` sigue; `capabilities` pasa a default          | **`default` sigue** (R6): el valor de la fase aparece cuando alguien escribe un perfil, y quien no lo usa no ve un cambio de comportamiento                                                                              | M13.3   |

## 11. Riesgos y límites

- **El default de sesiones se mueve.** Un historial existente en `.rorqual/sessions` desaparece de
  la vista hasta abrirlo con `--sessions .rorqual/sessions` o `--local`. Es el precio de D117 y se
  documenta como cambio de default, no como migración.
- **Permisos.** Deno necesita `--allow-read`/`--allow-write` sobre el home; las órdenes de las guías
  y la receta de contenedor cambian. Un bin con los permisos viejos falla con `EPERM` en la primera
  escritura, no al arrancar: el e2e con `RORQUAL_HOME` temporal lo detecta.
- **Windows.** `HOME` no existe; `resolveHome` cubre `USERPROFILE` y los separadores, pero el e2e
  corre en POSIX. La prueba pura del mapa de entorno es la que cubre la convención.
- **Un perfil escrito a mano se rompe ante un campo desconocido.** Es intencional: el error nombra
  el campo. El riesgo es de adopción, no de corrección.
- **Vocabulario.** `Composition` en el lanzador ya significa **modo**; la composición de sesión se
  llama `SessionCompositionEntry` y el documento no la abrevia. Confundirlas es el defecto más
  probable de una revisión de esta fase.
- **Dos árboles que mantener.** `default` y `capabilities` son dos composiciones en código. La
  segunda construye su contexto con `defaultComposition()`, así que la deriva es de una llamada y no
  de una copia; aun así, un cambio de contexto hay que decidirlo para las dos.
- **`shell` y `web` no se montan en esta fase.** El arnés no declara allowlists, así que la
  composición rica entrega `fs`, `approval` y extensiones. Quien espere `run_command` o `http_fetch`
  en el bin no los verá hasta que un despliegue los declare (P17).
- **`fs` escribible.** La postura cambia respecto del default del harness: la composición
  `capabilities` puede escribir. Las puertas son el modo de la sesión y la aprobación por llamada;
  una sesión `full` con la clase `fs.write` en `allow` escribe sin preguntar, y eso lo decidió la
  persona en su home, no el proyecto.
- **Extensiones in-process.** La doctrina no cambia —el código corre en el proceso y la barrera es
  la aprobación (`extension.install`), no el aislamiento—, pero la **superficie del bin sí**: antes
  no había forma de instalar un componente desde él y ahora la hay cuando un perfil elige
  `capabilities`. El store queda en el home y [`confianza.md`](../../dev-docs/confianza.md) lo documenta en
  M13.4.
- **Una tabla de política puede relajar.** `allow` por clase en el perfil salta la pregunta; `deny`
  no lo revierte una regla persistente, porque la política decide primero. Es visible en `--show` y
  en el digest, pero es una palanca real y el documento lo dice.
- **El perfil no es contención.** `execution-mode: full` en un perfil no crea sandbox; la postura de
  [`confianza.md`](../../dev-docs/confianza.md) no cambia con esta fase.
- **`--show` crece.** La sección `resolved` es presentación, no contrato, hasta que un consumidor la
  use (P16). El digest sí es estable y sirve para comparar declaraciones.
- **Dos lecturas del modelo.** [`lanzador.md`](../lanzador.md#L226) dice que el perfil «elige un
  modo registrado» y [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md) §4.2 dice que elige una
  composición. M13-2 las concilia con dos campos; los dos documentos se corrigen en M13.4.
- **Sin home en un host sin proceso.** Un host por petición no tiene `HOME` ni entorno: no puede
  usar `--profile`. No es un fallo de portabilidad: el perfil es una comodidad de los hosts con
  proceso y una `Selection` serializada sigue siendo la vía para ese host.

## 12. Deuda nueva (P17)

Allowlists de `shell` y `web` declaradas por entorno o por flag del bin, que es lo que enciende esas
capacidades sin tocar el perfil; `extensionCleanupComponent` en la raíz para barrer artefactos
huérfanos; servidores MCP en la composición rica cuando haya una fuente declarada; recarga explícita
de perfiles y `declarations/<hash>.json` (M14); aprobación de perfil aplicada e instalación
`scope: profile` (M14); `--list-profiles` y la sección `resolved` de `--show` como contrato si un
consumidor los usa; `home` en Windows con un e2e nativo; un escritor de perfiles (`profile new`) si
la edición a mano no alcanza; y la poda de perfiles huérfanos cuando M14 exista.

## 13. Documentación a corregir

1. [`README.md`](../../README.md): arranque con `--profile`, home y permisos nuevos; recuentos; el
   enlace a [`lanzador.md`](../lanzador.md), que hoy falta en la lista de documentación; y el enlace
   a este plan.
2. [`dev-docs/guia-uso.md`](../../dev-docs/guia-uso.md): home, `--local`, `--profile`, `--list-profiles` y las
   órdenes con los permisos del home.
3. [`dev-docs/guia-node.md`](../../dev-docs/guia-node.md) y [`dev-docs/guia-bun.md`](../../dev-docs/guia-bun.md): lo mismo por host
   y el `RORQUAL_HOME` en el contenedor.
4. [`dev-docs/confianza.md`](../../dev-docs/confianza.md): la receta de contenedor escribe fuera del workspace;
   entran el home, el modo local y la postura de la composición `capabilities` (fs escribible,
   extensiones in-process y la tabla de aprobación como palanca).
5. [`dev-docs/lanzador.md`](../lanzador.md): §12 con la fuente de archivo implementada y las preguntas
   §16 que M13 cierra.
6. [`dev-docs/modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md): §4.2 con `mode` y `root`, §4.3 con el
   lector, §15.2 y §15.3 con su decisión y §15.8/§15.9 marcadas como M14.
7. [`mejoras-pendientes.md`](mejoras-pendientes.md): M13 implementada, Q15 respondida, §8 y
   §10 actualizados y este plan enlazado como el de M13.
8. [`docs/tesis-stroma-rorqual.md`](tesis-stroma-rorqual.md): estado de la etapa 5 y tabla de
   capacidades; el perfil es despliegue, no capacidad.
9. [`dev-docs/stroma-portabilidad.md`](../stroma-portabilidad.md): el home es del entrypoint y no de la
   plataforma.
10. [`dev-docs/distribucion.md`](../distribucion.md): el home en la primera ejecución de un paquete
    publicado.
11. [`dev-docs/development-log.md`](../development-log.md): sección «Etapa 5 — M13» con **D141–D146**,
    P17 y la validación.

## 14. No objetivos

- YAML, TOML o un lenguaje de configuración: el perfil es JSON con esquema cerrado.
- Herencia, merges por capas, `extends` o perfiles por proyecto dentro del workspace.
- Variables de entorno por perfil, secretos en el perfil o referencias a un almacén de credenciales.
- Escritura, publicación o instalación de perfiles y artefactos de perfil (M14).
- Recarga en caliente, observadores de archivo o generaciones por perfil.
- Un perfil que elija la plataforma, el backend de contención o la allowlist de una capacidad.
- Un perfil que encienda o apague capacidades (`capabilities: { shell: false }`).
- Subcomandos (`rorqual profile list`): el lanzador corta en el primer token desconocido (M15-6).
- Una UI de perfiles en el cliente web.
- Workers, navegador o un host sin home en esta fase.

## 15. Preguntas abiertas

1. ¿Un `RORQUAL_HOME` relativo se resuelve contra el `cwd` del proceso o se rechaza? La
   recomendación del plan es resolverlo contra el `cwd` e imprimir el absoluto en `--show`;
   rechazarlo obliga a una regla más sin ganar claridad.
2. ¿Se acepta `XDG_CONFIG_HOME` además de `RORQUAL_HOME`? La recomendación es no: una variable y una
   convención, como DSH con su home.
3. ¿`--list-profiles` es contrato o presentación? Se queda como presentación hasta que un consumidor
   la use (P17).
4. ¿La `Selection` v2 la lee alguien fuera del lanzador? Hoy no; si el cliente web la consume, la
   sección `resolved` deja de ser presentación.
5. ¿Un perfil puede fijar `compaction: false` o `instructions: false`? La recomendación es no:
   retirar una pieza es cambiar la composición, y eso es código (Q14). Si se aceptara, sería una
   capacidad de la composición y no del perfil.

**Resueltas al implementar.** La 1 se resolvió como se recomendaba: un `RORQUAL_HOME` relativo se
resuelve contra el `cwd` y `--show` imprime la ruta resuelta. La 2 se cerró en no: una sola variable
y una sola convención. La 3 y la 4 siguen como presentación y quedan en **P17** si un consumidor las
usa. La 5 se cerró en no: `capabilities.<nombre>` es un objeto de opciones y una pieza que la
composición no monta es un error, no un interruptor.
