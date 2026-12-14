# Windows — compatibilidad y funcionamiento

Este documento concentra el estado vigente, los requisitos, las decisiones aplicadas y las
limitaciones conocidas de Rorqual en **Windows**. Se irá ampliando a medida que se verifiquen y
cierren los distintos frentes de compatibilidad en esta plataforma.

> **Estado actual.** La contención nativa de procesos en Windows 11 24H2+ con **Microsoft MXC**
> (**D321**, cierra **P37**) está **implementada y verificada en Windows 11 24H2+ real**
> (`deno task smoke:containment` en verde, 16 comprobaciones). `wxc-exec.exe` viene incluido en los
> arneses vía `@microsoft/mxc-sdk` y se resuelve automáticamente. En Windows 10 y Windows 11 < 24H2
> el probe falla cerrado (`available: false`) y solo queda disponible `--execution-mode full`
> (`enforcement: "none"`).

## 1. Matriz de soporte (contención de procesos)

| Sistema operativo                         | Sandbox nativo (`workspace-write` / `read-only`) | Estado hoy                                                | Alternativas vigentes                                            |
| ----------------------------------------- | ------------------------------------------------ | --------------------------------------------------------- | ---------------------------------------------------------------- |
| **Windows 11 24H2 (build 26100) o mayor** | **Microsoft MXC** (`wxc-exec.exe`, **D321**)     | **Disponible y verificado** (`enforcement: "partial"`)    | WSL2 + `bwrap`, contenedor externo, o `--execution-mode full`    |
| **Windows 11 < 24H2**                     | **No disponible**                                | Falla cerrado (`available: false`)                         | Actualizar a 24H2+, WSL2 + `bwrap`, contenedor o `full`          |
| **Windows 10**                            | **No disponible**                                | Falla cerrado (`available: false`)                         | WSL2 + `bwrap`, contenedor externo, o `--execution-mode full`    |

## 2. Sandbox de procesos con Microsoft MXC (Windows 11 24H2+)

La dirección elegida e implementada para **P37** (**D321**) es el backend `mxc` en `@rorqual/sandbox`
apoyado en **Microsoft Execution Containers (MXC)** (`@microsoft/mxc-sdk`, licencia MIT, mantenido
y firmado por Microsoft). El diseño detallado vive en
[`mejoras/sandbox-windows-mxc.md`](mejoras/sandbox-windows-mxc.md).

### Cómo probarlo en una VM de Windows 11 24H2+

`wxc-exec.exe` viene incluido automáticamente dentro de `@microsoft/mxc-sdk` al instalar los
arneses (`@rorqual/harness-node` en Node/Bun y `@rorqual/harness-deno` en Deno/JSR): no hace falta
descargarlo a mano ni añadirlo a `PATH` (aunque `RORQUAL_MXC_EXEC` y `PATH` siguen sirviendo como
override).

Desde el repositorio en Windows 11 24H2+:

```powershell
deno task verify
deno task smoke:containment
```

*(Al ejecutar por primera vez en Deno, Deno cachea automáticamente `npm:@microsoft/mxc-sdk` y el
arnés resuelve `bin\<arch>\wxc-exec.exe` desde la caché npm de Deno o `node_modules`. Si se prueba
una build distinta de `wxc-exec.exe` o un esquema pre-1.0/experimental, se puede apuntar con
`RORQUAL_MXC_EXEC` y `RORQUAL_MXC_CONTRACT`.)*

### Por qué MXC

- **Sin privilegios de administrador** por ejecución ni creación de cuentas locales o reglas de
  Firewall: usa la primitiva nativa del kernel de Windows 11 24H2+ (`CreateProcessSecurityEnvironment`
  / `ProcessContainer`).
- **Listo de fábrica sin binarios propios (D238, D321):** Rorqual sigue distribuyendo solo
  TypeScript en JSR y npm, y consume el ejecutable oficial `bin/<arch>/wxc-exec.exe` empaquetado
  en `@microsoft/mxc-sdk` (sin cargar los bindings nativos `koffi`/`node-pty` del SDK en proceso).
  Orden de resolución: `RORQUAL_MXC_EXEC` → `@microsoft/mxc-sdk` → `PATH`.
- **Mismo contrato de núcleo (D233):** `@rorqual/sandbox` permanece puro (`check:no-host`) y un
  puente mínimo en cada host (`mxc-runner`) crea el `request.json` y el `%TEMP%` efímero para cada
  invocación.

### Requisitos del entorno

- **Windows 11 24H2 (build 26100) o superior** con soporte nativo de `ProcessContainer` (PSEC).
- **`@microsoft/mxc-sdk` instalado con el arnés** (por defecto en `@rorqual/harness-node` y
  `@rorqual/harness-deno`), o bien `wxc-exec.exe` en `PATH` / `RORQUAL_MXC_EXEC`.
- **Workspace en NTFS local:** rutas con letra de unidad (`C:\…`). Las rutas UNC (`\\server\share`)
  y de WSL (`\\wsl.localhost\…`) se rechazan en el borde.
- **Entorno mínimo del proceso hijo:** MXC exige `SYSTEMROOT` y `LOCALAPPDATA`, además de las
  variables habituales de Windows (`WINDIR`, `COMSPEC`, `PATHEXT`, `PATH`, `USERPROFILE`, `TEMP`,
  `TMP`).

### Comportamiento y límites de la frontera

- **Probe real al arrancar (D234):** se verifica el host (`wxc-exec.exe --probe`) y una ejecución
  real en `read-only` antes de anunciar disponibilidad. Si falta el binario, la versión de contrato
  no coincide o el host exige mutar DACLs / preparación administrativa, los modos confinados fallan
  cerrado.
- **Sin mutación de DACL por defecto:** `allowDaclMutation` queda desactivado para no alterar ACLs
  NTFS del workspace del usuario.
- **Grado reportado: `partial` (D236):** los *hard links* de NTFS pueden referenciar un mismo archivo
  fuera de una raíz autorizada, el tier de lecturas depende de la build de Windows 11 y la red queda
  abierta por **D235**.
- **Denegaciones deterministas:** se utiliza la captura estructurada de denegaciones de MXC en modo
  bloqueo (`captureDenials`) filtrando únicamente escrituras de archivo (descartando lecturas
  incidentales como `read C:\` y aperturas de directorio AppX con barra final `\`) para emitir la
  firma canónica `[rorqual-mxc: denied]`, independiente del idioma y de la página de códigos OEM de
  Windows.
- **Verificación real en Windows 11 24H2+:** `deno task smoke:containment` verificado en verde (16
  comprobaciones: reporte `workspace-write`/`partial`/`mxc`, escritura permitida en workspace,
  escritura bloqueada fuera con `[sandbox: mxc]`, `%TEMP%` aislado en AppContainer, fallo normal
  `exit 7` sin firma, `read-only` bloqueado y timeout matando el árbol).

## 3. Por qué Windows 10 no está disponible

**Windows 10 no dispone de sandbox nativo en Rorqual** (ni se planea mantener un binario nativo
propio para Windows 10 en la v1):

- Windows 10 alcanzó el fin de soporte estándar de Microsoft en **octubre de 2025**.
- No incorpora `CreateProcessSecurityEnvironment` (PSEC), la primitiva de kernel sobre la que opera
  MXC `ProcessContainer`.
- Un sandbox nativo en Windows 10 exigiría un ejecutor propio basado en `WRITE_RESTRICTED` + SID
  sintético + mutación de ACLs NTFS + Job Objects (o AppContainer), con costes de compilación,
  firma Authenticode, mantenimiento de **P38** y modificación de ACLs en disco.

### Qué hacer en Windows 10 hoy

1. **Contención real con `bwrap` vía WSL2:** ejecutar Rorqual dentro de WSL2, donde el backend Linux
   ya funciona con grado `full`.
2. **Contención externa por contenedor:** correr Rorqual completo dentro de Docker Desktop o Podman
   según la receta de [`confianza.md`](confianza.md#L125-L190) (o el futuro entorno por sesión de
   **P39** en [`mejoras/contenedores.md`](mejoras/contenedores.md)).
3. **Trabajo local de confianza:** arrancar con `--execution-mode full`, confiando en la allowlist de
   `shell`, las raíces de `fs` y la aprobación por llamada (el reporte declara `enforcement: "none"`
   de forma explícita).

La puerta para un fallback opcional en Windows 10 mediante un binario externo instalado por el
usuario (sin disfrazarlo de `mxc` en el reporte) queda analizada en
[`mejoras/sandbox-windows-mxc.md`](mejoras/sandbox-windows-mxc.md#L240-L279) (§8).

## 4. Referencias

- [`mejoras/sandbox-windows-mxc.md`](mejoras/sandbox-windows-mxc.md) — propuesta técnica detallada
  del backend MXC (**P37**).
- [`confianza.md`](confianza.md) — postura de confianza vigente y receta de contenedor.
- [`mejoras/contenedores.md`](mejoras/contenedores.md) — estudio de contenedores como entorno de
  sandbox (**P39**).
