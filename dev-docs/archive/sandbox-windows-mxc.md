# Sandbox de procesos en Windows con Microsoft MXC — propuesta

> **Histórico.** Implementado y verificado en Windows 11 24H2+ (`D321` cierra `P37`). La guía
> vigente vive en [`../windows.md`](../windows.md). Se conserva como registro de diseño.

| Campo        | Valor                                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Deuda **P37** (backend de Windows, abierta al cerrar la Fase 16 con **D233–D238**) y disponibilidad GA de Microsoft Execution Containers (MXC v1.0, octubre de 2026)      |
| Estado       | **Implementado y verificado en Windows 11 24H2+ (D321 cierra P37).**                                                                                                      |
| Ámbito       | `@rorqual/sandbox`, hosts (`deno`, `node`, `bun`), `shell` (normalización de `env` en Windows), `examples/containment-smoke.ts`, `dev-docs/windows.md` y CI de Windows    |
| Decisiones   | **D321** (cerrada; respeta **D233–D238**). Preguntas abiertas residuales **W1, W3–W8** (**W2** cerrada por **D321**)                                                      |
| Relación     | [`windows.md`](../windows.md), [`confianza.md`](../confianza.md), [`contenedores.md`](contenedores.md) (**P39**), [`fase-16-plan.md`](../archive/fase-16-plan.md)         |
| Verificación | `deno task verify` en 0 (Linux) + `deno task smoke:containment` en 0 (16 comprobaciones en Windows 11 24H2+ real)                                                         |

## 0. Cómo leerlo

Este documento estudia cómo cerrar **P37** (sandbox de procesos en Windows) mediante **Microsoft
Execution Containers (MXC)** y su ejecutor standalone `wxc-exec.exe`, manteniendo intacto el
contrato [`SandboxBackend`](../../rorqual/src/contracts.ts#L3847-L3866) y sin compilar ni distribuir
binarios nativos propios (**D238**).

No es un plan aprobado ni promete soporte para Windows 10. Si solo se lee una sección, que sea la
§3 (arquitectura de dos mitades) y la §8 (postura y alternativas para Windows 10).

## 1. El problema y por qué MXC cambia P37

En la Fase 16 (**D234**, **D238**), Windows quedó fuera porque no ofrecía un equivalente nativo de
`bwrap` (Linux) ni de `sandbox-exec` (macOS): cualquier backend nativo exigía escribir, compilar,
firmar y distribuir un helper propio en Rust o C++ (con AppContainer o tokens `WRITE_RESTRICTED` +
ACLs NTFS + Job Objects), algo que JSR no publica (**P38**).

La aparición de **Microsoft MXC** (`microsoft/mxc`, licencia MIT, GA en octubre de 2026) cambia esa
ecuación para **Windows 11 24H2 (build 26100) o superior**:

| Enfoque en Windows                                          | Aislamiento (`workspace-write`) | ¿Pide admin / UAC?   | ¿Helper nativo propio? | Encaje en `SandboxBackend`      |
| ----------------------------------------------------------- | ------------------------------- | -------------------- | ---------------------- | ------------------------------- |
| **MXC (`wxc-exec.exe`, `ProcessContainer` sobre PSEC)**     | Alto (política declarativa OS)  | No (en Win11 24H2+)  | No (binario Microsoft) | Sí, con `mxc-runner` efímero    |
| **Restricted Token (`WRITE_RESTRICTED` + SID + Job Object)** | Medio-alto (muta DACLs NTFS)    | No (modo unelevated) | Sí (Rust/C++ propio)   | Sí (wrapper CLI tipo `bwrap`)   |
| **Codex *elevated* / `srt-win` (usuario local + Firewall)** | Alto (incluye red)              | Sí (setup UAC)       | Sí                     | Complejo; sobrepasa D235        |
| **AppContainer puro**                                       | Alto (pero rompe toolchains)    | No                   | Sí                     | Alta fricción con `%USERPROFILE%` |
| **Contenedor Docker/Podman (P39)**                          | Muy alto (red + lecturas)       | Depende del daemon   | No                     | Pide seam por sesión (no `argv`) |
| **Windows Sandbox (`.wsb`)**                                | VM desechable                   | Pro + Hyper-V        | No                     | Inviable: GUI, sin stdio/CLI    |

A diferencia de `bwrap` en Linux (que instala el gestor de paquetes del sistema), **Microsoft MXC**
está diseñado para entregarse como dependencia de paquete (`@microsoft/mxc-sdk`, MIT, firmado por
Microsoft), cuyo tarball incluye `bin/x64/wxc-exec.exe` y `bin/arm64/wxc-exec.exe`. Así los arneses
de Rorqual (`@rorqual/harness-node` vía `optionalDependencies` y `@rorqual/harness-deno` vía
`npm:@microsoft/mxc-sdk/package.json`) traen `wxc-exec.exe` listo tras instalar, sin compilar
binarios propios (**D238**), manteniendo `RORQUAL_MXC_EXEC` y `PATH` como overrides, con probe real
al arrancar y fallo cerrado si el sistema operativo no lo soporta (**D234**).

## 2. Punto de partida en Rorqual

Lo que ya existe y se reutiliza sin tocar el núcleo (`@rorqual/harness`):

- [`SandboxBackend`](../../rorqual/src/contracts.ts#L3847-L3866) y
  [`resolveContainment`](../../rorqual/src/capabilities/containment.ts#L91-L120): el núcleo solo
  espera `probeCommand()`, `enforcement(mode)`, `confine(spec, policy)` y `denialSignatures`.
- [`shell.ts`](../../rorqual/src/capabilities/shell.ts#L338-L365): autoriza antes de envolver,
  pasa `spec` + `roots` canónicos a `confine`, y clasifica `stderr` contra `denialSignatures` solo
  si `output.code !== 0`.
- [`check:no-host`](../../deno.json#L64): exige que `sandbox/mod.ts` y `sandbox/src/*.ts` no usen
  APIs de `Deno`, `Node` ni `Bun`.

Lo que hoy asume POSIX y hay que adaptar para Windows:

1. [`sandbox/src/inputs.ts`](../../sandbox/src/inputs.ts#L25-L59): `readAbsolutePath` exige
   `value.startsWith("/")` y `readWritableRoots` solo rechaza `"/"`.
2. [`sandbox/src/probe.ts`](../../sandbox/src/probe.ts#L58-L63): corta en `platform !== "linux"` y
   solo conoce una opción `binary`.
3. [`hosts/deno/bin.ts`](../../hosts/deno/bin.ts#L90),
   [`hosts/node/bin.ts`](../../hosts/node/bin.ts#L69) y
   [`hosts/node/bin-bun.ts`](../../hosts/node/bin-bun.ts#L67): solo leen `RORQUAL_BWRAP`.
4. [`hosts/deno/src/root.ts`](../../hosts/deno/src/root.ts#L60-L68) y
   [`hosts/node/src/root.ts`](../../hosts/node/src/root.ts#L56-L64): `SHELL_ENV` solo permite
   variables POSIX (`HOME`, `LANG`, `LC_ALL`, `PATH`, `TERM`, `TMPDIR`, `USER`).
5. [`rorqual/src/capabilities/shell.ts`](../../rorqual/src/capabilities/shell.ts#L272-L276): el
   filtrado de `envAllowlist` usa `Object.hasOwn(source, name)` (sensible a mayúsculas). En Windows,
   `process.env` y `Deno.env.toObject()` suelen devolver `Path` o `SystemRoot` en lugar de `PATH` o
   `SYSTEMROOT`, por lo que esas variables desaparecerían si el host no las normaliza.

## 3. Arquitectura propuesta: patrón de dos mitades

A diferencia de `bwrap` —que recibe toda la política por flags en `argv`—, `wxc-exec.exe` recibe un
**archivo `config.json` en disco** y necesita un directorio temporal privado creado para cada
invocación. Como `@rorqual/sandbox` no puede hacer I/O ni importar APIs de host (**D233**,
`check:no-host`), el backend se divide en dos mitades que mantienen el contrato intacto (el mismo
patrón validado en `dsh-sandbox-windows-mxc`):

```text
@rorqual/sandbox (100% puro; pasa check:no-host)
  ├── src/inputs.ts         ← validación de rutas POSIX y Win32
  ├── src/mxc.ts            ← buildMxcRequest(), quoteWin32Argv(),
  │                           mxcProbeCommand(), readMxcVerdict(), mxcBackend()
  └── src/probe.ts          ← despacha "win32" / "windows" al probe MXC

hosts/{deno,node}/ (código de host; ya puede tocar FS y procesos)
  ├── src/mxc-runner.ts     ← puente mínimo ejecutado con el runtime del host
  ├── src/root.ts           ← env Windows + wiring de containmentProbe
  └── bin.ts / bin-bun.ts   ← resuelve RORQUAL_MXC_EXEC y la invocación del runner
```

### Flujo por cada `shell.run()`

1. **`mxcBackend.confine(spec, policy)`** (puro y síncrono, dentro de `@rorqual/sandbox`):
   - Valida `spec.cwd` y `policy.writableRoots` con reglas Win32.
   - Devuelve un `ConfinedCommand` que invoca al `mxc-runner` del host con flags explícitos:
     ```text
     <runtime-del-host> <ruta/mxc-runner>
       --exec <ruta-a-wxc-exec.exe>
       --mode workspace-write
       --cwd C:\repo
       --writable C:\repo
       --contract 1.0.0
       -- <comando> <args…>
     ```
2. **`mxc-runner`** (subproceso efímero lanzado por el `CommandRunner` del host):
   - Re-valida los flags recibidos y construye el JSON llamando a `buildMxcRequest(...)` de
     `@rorqual/sandbox` (una sola fuente de verdad para la política).
   - Crea un directorio temporal privado fuera del workspace (en `%LOCALAPPDATA%\Temp\…`), rechaza
     arrancar si el temp ambiental apunta al workspace o vive dentro de él, escribe `request.json` y
     crea un subdirectorio `tmp/` que expone como `TEMP` y `TMP` al proceso hijo.
   - Ejecuta `wxc-exec.exe <request.json>` heredando `stdout`/`stderr` y espejando el código de
     salida.
   - Al terminar —o al recibir terminación/aborto del `CommandRunner`— elimina `request.json` y el
     directorio temporal privado.

### Por qué invocar `bin/<arch>/wxc-exec.exe` de `@microsoft/mxc-sdk` en vez de su API in-process

- **Preserva D233:** la API JS de `@microsoft/mxc-sdk/v1` ejecuta procesos directamente
  (`run`/`spawn`), lo que obligaría a reemplazar o decorar `CommandRunner` en cada host en lugar de
  usar el backend plugin de `containment.confine`.
- **Evita addons nativos en Deno y Bun:** aunque `@microsoft/mxc-sdk` v1.2.0 declara
  `node >= 24.0.0`, su API in-process carga `mxc_ffi.dll` vía `koffi` y depende de `node-pty`. Al
  consumir únicamente el ejecutable `bin/<arch>/wxc-exec.exe` empaquetado en `@microsoft/mxc-sdk`,
  Deno no necesita compilar scripts ni cargar FFI, Bun no depende de la compatibilidad de
  `koffi`/`node-pty`, y los tres hosts comparten exactamente la misma política y el mismo contrato
  de pruebas.

## 4. Política MXC `1.0.0`, rutas y entorno

### 4.1 Validación de rutas en [`sandbox/src/inputs.ts`](../../sandbox/src/inputs.ts)

Añadir validación específica para `win32`:

- Aceptar rutas absolutas locales con letra de unidad (`^[A-Za-z]:[\\/]`), normalizando separadores
  a `\`.
- **Rechazar raíces de volumen** (`C:\`, `C:/`, `\\?\C:\`), equivalente al rechazo de `"/"` en
  POSIX: montar la unidad entera como escribible anularía el sandbox.
- **Rechazar rutas UNC y de WSL** (`\\server\share`, `\\wsl.localhost\…`): `ProcessContainer` no
  confina volúmenes remotos ni 9P; debe fallar cerrado con motivo claro.

### 4.2 Decisiones de la política MXC (`buildMxcRequest`)

- **Backend concreto:** `processcontainer` con contrato versionado explícito (`version: "1.0.0"`),
  sin activar backends experimentales (`isolation_session`, `wslc`, `windows_sandbox`).
- **Modos:**
  - `workspace-write`: `writableRoots` + el directorio `tmp/` privado como `readwritePaths`; el
    resto según el tier de lectura (ver abajo).
  - `read-only`: sin `readwritePaths` (defensa en profundidad; `shell` ya bloquea procesos en este
    modo).
  - `full`: identidad sin envolver, igual que `bwrap`.
- **UI (`ui`):** MXC desactiva Win32k por defecto (`ui.disable: true`), lo que hace que PowerShell,
  Node y otros binarios Windows fallen al arrancar con `STATUS_DLL_INIT_FAILED` (`0xC0000142`). La
  política debe permitir inicialización básica de UI manteniendo clipboard e inyección de entrada
  denegados.
- **Sin mutación de DACL por defecto (`allowDaclMutation: false`):** el sandbox no debe dejar ACLs
  modificadas en el disco del usuario. Si un host requiere el tier de fallback que muta DACLs,
  falla cerrado en el probe salvo opt-in explícito futuro.
- **Sin `timeoutMs` en MXC:** el plazo sigue siendo propiedad de
  [`shell.ts`](../../rorqual/src/capabilities/shell.ts#L522-L525) vía `AbortSignal`, para que un
  vencimiento llegue siempre como `HarnessErrorCode.TIMEOUT` y no como un error opaco del ejecutor.
- **Red abierta por ahora (D235):** mantener el alcance de la Fase 16 (solo efectos de archivo).
  En el esquema `1.0.0` de MXC, omitir `network` equivale a `egress.default: "deny"`, por lo que el
  perfil declara explícitamente `network: { egress: { default: "allow" }, ingress: { default:
  "allow", hostLoopback: "allow" } }` junto a `processContainer.capabilities: ["internetClient",
  "privateNetworkClientServer"]` y `telemetry: { enabled: false }`. Cuando se aborde **P35**, basta
  con cambiar `egress.default` a `"deny"` sin rediseñar el backend.
- **Lecturas explícitas en tiers AppContainer:** en Windows 11 reciente, `BaseContainer` (PSEC
  nativo) conserva lecturas ambiente del sistema; si algún host opera en un tier sin lecturas
  ambiente, hay que incluir raíces mínimas de solo lectura (`C:\Windows`, `Program Files`,
  `writableRoots` y opcionalmente `readOnlyRoots` configurados por el despliegue).

### 4.3 Entorno de procesos en Windows

- MXC `ProcessContainer` **rechaza el arranque** si faltan `SYSTEMROOT` o `LOCALAPPDATA`. Además,
  los comandos en Windows necesitan `WINDIR`, `COMSPEC`, `PATHEXT`, `PATH`, `USERPROFILE`, `TEMP` y
  `TMP`.
- Los hosts (`hosts/deno/src/root.ts` y `hosts/node/src/root.ts`) deben aportar una allowlist de
  entorno apropiada en Windows y resolver el desajuste de mayúsculas/minúsculas de
  `Object.hasOwn(source, name)` en `shell.ts` (normalizando las claves del entorno en el puerto del
  host Windows o añadiendo coincidencia case-insensitive según `pathStyle`).

## 5. Protocolo de probe y fallo cerrado (D234)

El probe en Windows corre una vez al arrancar (en `probeSandbox`), con el mismo plazo de 5 s y en
dos pasos:

1. **Probe de capacidad del host:** ejecutar `wxc-exec.exe --probe` (sin crear contenedor) para
   comprobar que el binario existe, que el sistema soporta `ProcessContainer` nativo y que no exige
   preparación administrativa (`wxc-host-prep.exe`).
2. **Probe funcional de extremo a extremo:** ejecutar un comando mínimo en `read-only` (p. ej.
   `cmd.exe /c exit 0`) a través del `mxc-runner` con el contrato `1.0.0`. Esto atrapa también un
   desajuste de versión entre el esquema que emite Rorqual y un `wxc-exec.exe` más antiguo (por
   ejemplo `0.8.0`/`0.9.0`, que rechaza `1.0.0` por texto en `stderr`).

Solo si ambos pasos terminan con código `0`, `readMxcVerdict` devuelve `available: true`. Cualquier
fallo produce `unavailableVerdict("mxc", …)` con acción concreta (instalar `wxc-exec.exe` / apuntar
`RORQUAL_MXC_EXEC`, verificar Windows 11 24H2+, o actualizar la versión de MXC).

## 6. Clasificación de denegaciones (`denialSignatures`)

En Windows, una escritura denegada por el kernel produce `ERROR_ACCESS_DENIED` (código 5), con dos
problemas graves si se clasificara por texto del comando hijo:

1. **Localización y página de códigos:** `cmd.exe` y herramientas nativas imprimen mensajes en el
   idioma del sistema (`"Access is denied."`, `"Acceso denegado."`, etc.) y con frecuencia en
   página de códigos OEM (CP850/CP437) en lugar de UTF-8, mientras `shell.ts` decodifica `stderr`
   como UTF-8.
2. **Falsos positivos:** una firma genérica como `"Access is denied"` violaría el criterio de
   [`contracts.ts`](../../rorqual/src/contracts.ts#L3860-L3865).

**Solución con MXC:** activar la captura estructurada de denegaciones de MXC en modo bloqueo
(`captureDenials`) apuntando a un archivo dentro del directorio scratch efímero del `mxc-runner`.
Cuando el proceso hijo termina con `exitCode !== 0`, el `mxc-runner` lee ese JSON y, **solo si MXC
registró una denegación de archivo del kernel**, escribe en `stderr` una línea canónica propia:

```text
[rorqual-mxc: denied] <ruta u operación>
```

Así, `MXC_DENIAL_SIGNATURES` queda fijada a `["[rorqual-mxc: denied]"]`: independiente del idioma
del Windows, inmune a la página de códigos OEM y sin falsos positivos.

*(Si en una build concreta `captureDenials` no estuviera disponible, el probe debe decidir si falla
cerrado o degrada la clasificación; ver pregunta abierta **W4**.)*

## 7. Grado de contención honesto (D236) y criterio de activación

- **`enforcement` inicial: `"partial"`.** Aunque MXC aplica la frontera desde el kernel, conviene
  reportar `"partial"` en la v1 (misma postura que `dsh-sandbox-windows-mxc`) y documentar por qué
  en [`windows.md`](../windows.md) y [`confianza.md`](../confianza.md):
  - Los *hard links* de NTFS permiten que un mismo objeto de archivo tenga alias fuera de la raíz
    escribible.
  - El tier efectivo de lecturas (`BaseContainer` vs. AppContainer) depende de la build de Windows
    11.
  - La red sigue abierta (**D235**).
- **No activar en `probeSandbox` sin verificación real:** siguiendo el mismo criterio aplicado a
  [`seatbelt.ts`](../../sandbox/src/seatbelt.ts#L4-L8) (**P40**), el backend puede implementarse y
  cubrirse con pruebas unitarias desde Linux, pero `probeSandbox` no debe seleccionarlo por defecto
  en Windows hasta que exista una corrida verde de `smoke:containment` en un Windows 11 24H2+ real
  (máquina local o runner `windows-2025` de GitHub Actions).

## 8. Windows 10 y versiones anteriores a Windows 11 24H2

**Windows 10 no está soportado por MXC.** Su soporte estándar de Microsoft terminó en octubre de
2025 y carece de la primitiva `CreateProcessSecurityEnvironment` (PSEC) de Windows 11 24H2+. En
Windows 10 (y en Windows 11 anteriores a 24H2), el probe de MXC falla cerrado y solo queda
disponible `--execution-mode full`.

### Qué se puede hacer con Windows 10

Existen tres salidas posibles, con costes muy distintos:

1. **Salidas ya disponibles hoy (sin código nuevo — postura recomendada para v1):**
   - **WSL2 + `bwrap`:** ejecutar Rorqual dentro de WSL2, donde `bwrap` ya ofrece contención `full`
     sin cambios.
   - **Contenedor externo (Docker Desktop / Podman):** ejecutar el harness completo dentro de un
     contenedor ([`confianza.md`](../confianza.md#L125-L190)), o esperar al entorno por sesión de
     **P39** ([`contenedores.md`](contenedores.md)).
   - **Trabajo local de confianza:** `--execution-mode full` con aprobación por llamada y reglas
     persistentes (`enforcement: "none"`).
2. **Fallback con binario externo compatible (idea abierta — "un ejecutor que imite a MXC"):**
   - **Factibilidad técnica:** sí es viable. Las primitivas Win32 del prototipo *unelevated* de
     OpenAI Codex (`CreateRestrictedToken` con `DISABLE_MAX_PRIVILEGE | LUA_TOKEN | WRITE_RESTRICTED`
     + SID sintético + ACLs NTFS + `CreateJobObjectW` con `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`)
     funcionan desde Windows 7/10 **sin privilegios de administrador**. Un binario pequeño en Rust
     (~500–800 líneas) podría aceptar el mismo subconjunto del contrato JSON de MXC (`--probe` +
     `request.json`) para que el usuario lo instale aparte y lo apunte con una variable de entorno.
   - **Estado del ecosistema:** hoy **no existe** un binario open source listo para descargar que sea
     *drop-in* compatible con `wxc-exec.exe` en Windows 10; habría que compilarlo y mantenerlo
     (partiendo de `codex-rs/windows-sandbox-rs`, Apache-2.0, o de `agntcy/shadi` si se acepta
     AppContainer).
   - **Regla de honestidad si se llega a ofrecer (D234 / D236):** un fallback basado en
     `WRITE_RESTRICTED` **sí muta DACLs NTFS** en el workspace, no tiene `captureDenials` del kernel
     y deja escribibles carpetas *world-writable* si incluye `Everyone`. **Nunca debe reportarse
     como `backend: "mxc"`** ni activarse en silencio: debe exigir opt-in explícito (por ejemplo un
     backend o variable aparte que reporte su propio nombre, `win-acl`, y `enforcement: "partial"`).
3. **No invertir en un binario propio para Windows 10 mientras no haya demanda comprobada:**
   dado que Windows 10 ya está fuera de soporte estándar y compilar/firmar un `.exe` propio reabre
   la deuda de distribución **P38**, lo más prudente es fijar Windows 11 24H2+ como piso del sandbox
   nativo, documentar con claridad las salidas para Windows 10 y dejar el contrato abierto por si
   un usuario o un paquete comunitario aporta un `SandboxBackend` de fallback.

## 9. Plan sugerido en tres entregas

1. **Entrega 1 — Módulo puro y tests (verificable desde Linux):**
   - Extender [`sandbox/src/inputs.ts`](../../sandbox/src/inputs.ts) para `win32`.
   - Implementar `sandbox/src/mxc.ts` (`buildMxcRequest`, `quoteWin32Argv`, `mxcProbeCommand`,
     `readMxcVerdict`, `mxcBackend`) y `sandbox/tests/mxc.test.ts` con `FakeRunner`.
   - Verificar `deno task verify` y `deno task check:no-host` en verde.
2. **Entrega 2 — Puente `mxc-runner` y entorno Windows en hosts:**
   - Implementar `mxc-runner` en `hosts/node` y `hosts/deno` (sin importar `@rorqual/harness`; solo
     la parte pura de `@rorqual/sandbox` y APIs estándar del runtime).
   - Normalizar `SHELL_ENV` (y el matching case-insensitive) en Windows, y resolver
     `RORQUAL_MXC_EXEC` en los tres `bin*.ts`.
3. **Entrega 3 — Smoke real en Windows 11 24H2+ y activación:**
   - Extender [`examples/containment-smoke.ts`](../../examples/containment-smoke.ts) para Windows
     (escritura permitida en workspace, escritura bloqueada fuera con `[sandbox: mxc]`, fallo sin
     firma con exit code normal, `read-only` bloqueado y timeout que mata el árbol).
   - Correr en Windows 11 24H2+ real (o runner `windows-2025` en CI) y solo entonces conectar el
     branch `win32` en [`sandbox/src/probe.ts`](../../sandbox/src/probe.ts).

## 10. Preguntas abiertas

- **W1.** ¿`mxc-runner` vive dentro de cada host (`hosts/node`, `hosts/deno`) o en un paquete
  aparte `@rorqual/sandbox-mxc-runner` para no acoplar los bins?
- **W2 (resuelta por D321).** `@microsoft/mxc-sdk` (`^1.2.0`) se incluye en los arneses
  (`optionalDependencies` en `@rorqual/harness-node` e import de `package.json` en
  `@rorqual/harness-deno`) para que `wxc-exec.exe` venga listo en la instalación en Node, Bun y
  Deno. Orden de resolución: `RORQUAL_MXC_EXEC` → `@microsoft/mxc-sdk/bin/<arch>/wxc-exec.exe` →
  `PATH`.
- **W3.** En Deno, ¿cómo se documenta el conjunto mínimo de `--allow-run` y `--allow-write` en
  Windows para que `mxc-runner` pueda crear el temporal y lanzar `wxc-exec.exe`?
- **W4.** Si una build de Windows 11 soporta `ProcessContainer` pero no `captureDenials`, ¿el probe
  falla cerrado o permite arrancar sin firma de denegación (tratando la denegación como fallo
  normal del comando)?
- **W5.** ¿Fijamos el contrato en `1.0.0` estricto o permitimos configurar `RORQUAL_MXC_CONTRACT`
  para pruebas con ejecutores `0.9.0-alpha` / `1.1.0-alpha`?
- **W6.** ¿Cómo se configura `SHELL_COMMANDS` por defecto en Windows, donde `cat`, `ls`, `rm` o
  `sed` no existen fuera de Git Bash / MSYS2?
- **W7.** ¿Se incluye un job opt-in en GitHub Actions (`windows-2025`) para ejecutar el smoke de
  contención real con `wxc-exec.exe`?
- **W8.** Si aparece demanda real en Windows 10, ¿se documenta un contrato de binario externo
  compatible con `mxc-runner` (reportando `backend: "win-acl"`) o un `SandboxBackend` separado?

## 11. Relación con la deuda

- **P37 (backend de Windows):** esta propuesta es su diseño candidato para Windows 11 24H2+.
- **P38 (empaquetado de binarios):** queda evitada para Windows 11 al usar `wxc-exec.exe` como
  binario externo firmado por Microsoft; solo reaparecería si se construyera un binario propio para
  Windows 10.
- **P35 (red) y P36 (lecturas):** permanecen fuera de la v1 por **D235**, pero MXC facilita cerrar
  ambos en Windows sin cambiar de backend.
- **P39 (contenedores):** sigue siendo la vía recomendada si se busca contención unificada en
  Windows 10, Windows 11, macOS y Linux con aislamiento de red y lecturas.
- **P40 (Seatbelt en macOS):** comparte exactamente la misma regla de verificación: no montar en
  `probeSandbox` sin smoke real sobre el SO destino.
- **P44 (`fs` en Windows):** independiente del sandbox de procesos (preservación de DACL en
  reemplazo atómico y reintentos ante antivirus).

## 12. Referencias

- Microsoft Execution Containers (MXC): <https://github.com/microsoft/mxc> y
  <https://learn.microsoft.com/en-us/windows/apps/develop/mxc/>
- Integración de MXC como backend de `argv` en DSH:
  <https://github.com/whale4rain/dsh-sandbox-windows-mxc>
- Arquitectura del sandbox nativo de Windows en OpenAI Codex (*unelevated* y *elevated*):
  <https://openai.com/index/building-codex-windows-sandbox/>
- Anthropic Sandbox Runtime (`srt`, `srt-win` y backend MXC):
  <https://github.com/anthropics/sandbox-runtime>
