/**
 * Política de rutas compartida por las capacidades acotadas a roots.
 *
 * La 6.1 la escribió para `fs` y la 6.3 la reutiliza para validar el `cwd` de un proceso: en las
 * dos, una ruta pedida por quien consume la capacidad debe terminar dentro de un root declarado, y
 * las dos formas de salirse —un `..` léxico y un symlink— se rechazan igual. Vive aquí para que no
 * haya dos copias de la misma frontera que puedan divergir.
 *
 * Desde la Fase 2 de portabilidad la política **no consulta el host**: las reglas de la plataforma
 * (`posix` o `win32`) llegan por el puerto de rutas, que declara `pathStyle`. Una capacidad que no
 * lo recibe no compila, y un valor desconocido falla cerrado en vez de caer en POSIX en silencio.
 *
 * Resolución canónica (D89), en este orden:
 *
 * 1. Una ruta relativa se normaliza léxicamente; un `..` que sale por encima del punto de partida
 *    se rechaza con `outside_roots` aunque el destino no exista. Después se une a cada root **en
 *    orden de declaración** y gana el primer root donde la ruta canónica existe —un root donde un
 *    componente de la ruta es un archivo cuenta como «no existe» y cede al siguiente (F8)—, de modo
 *    que un root adicional sea alcanzable por nombre relativo y no solo por ruta absoluta.
 * 2. Una ruta absoluta debe caer dentro de algún root.
 * 3. `realPath` resuelve symlinks y el resultado se compara contra el root que lo produjo; un
 *    symlink que apunta fuera se rechaza con `outside_roots`. Ese chequeo canónico es la frontera
 *    real, porque un `..` y un symlink son dos formas del mismo escape.
 *
 * La escritura (M10) usa `locateTarget`, que aplica las mismas reglas a un destino que puede **no
 * existir**: si no existe, canoniza el directorio padre y conserva el nombre final. Un destino
 * existente se resuelve como en lectura, así que un symlink final que apunta fuera también se
 * rechaza; un padre inexistente o que no sea un directorio es `not_found`, porque `locateTarget` no
 * crea directorios. Para `mkdir` con padres existe `locateCreatable`, que canoniza el ancestro
 * existente más profundo y compone el resto.
 *
 * Los roots se canonicalizan una sola vez y se comprueban **solo cuando la resolución termina
 * bien**: cada root debe resolverse y ser un directorio, y un fallo no se memoriza, así que un root
 * creado después del primer intento se recoge sin remontar el provider (revisión de la 6.1, F1 y
 * F5).
 *
 * Las reglas de ruta de Windows solo se aplican con `pathStyle: "win32"`: en POSIX `C:/x` y `\x` son
 * nombres relativos legales (F9).
 *
 * La superficie del módulo es la que las capacidades usan —`PathStyle`, `PathPort`,
 * `RootResolution`, `createRootResolver`, `childPath` y `mapPortError`—; los ayudantes de
 * normalización y contención son detalle interno de la política, no una API para que cada capacidad
 * invente su variante.
 */
import { HarnessError, HarnessErrorCode } from "../errors.ts"

/** Semántica de rutas del host que ejecuta el harness. */
export type PathStyle = "posix" | "win32"

/**
 * Puerto mínimo que la resolución de roots necesita: saber qué semántica de rutas tiene el host,
 * resolver symlinks y distinguir un directorio. `LocalFileSystemPort` de `fs-local` lo satisface
 * estructuralmente y el puerto falso del `cwd` de `shell` solo tiene que implementar esto.
 *
 * `realPath` es obligatorio y no opcional: sin resolución canónica no se puede garantizar que la
 * ruta quede dentro de un root. Los errores que lance se traducen por **nombre** (`NotFound`,
 * `NotADirectory`, `PermissionDenied`, `NotCapable`, `FilesystemLoop`), así que un puerto falso
 * puede producirlos con cualquier error cuyo `name` sea el esperado.
 */
export interface PathPort {
  /**
   * Reglas de ruta del host: separador, detección de ruta absoluta, contención por segmento y
   * normalización de `.`/`..`.
   *
   * Es una propiedad del puerto y no una opción del provider para que no haya dos fuentes de
   * verdad: quien resuelve rutas es quien sabe cómo se escriben en su host.
   */
  readonly pathStyle: PathStyle
  /** Resuelve symlinks y normaliza; lanza si la ruta no existe. */
  realPath(path: string): Promise<string>
  stat(path: string): Promise<{ readonly isDirectory: boolean }>
}

/** Resolución de un destino de escritura, que puede no existir todavía (M10). */
export interface TargetResolution {
  /**
   * Ruta canónica: la del archivo si existe —con sus symlinks resueltos— o la del directorio padre
   * canónico más el nombre final sin resolver.
   */
  readonly path: string
  readonly exists: boolean
}

/** Resolución de rutas de una capacidad acotada a roots. */
export interface RootResolution {
  /** Roots canónicos; se resuelven una sola vez y un fallo vuelve a intentarlo en la llamada siguiente. */
  roots(): Promise<readonly string[]>
  /** Resuelve la ruta pedida a su forma canónica, o lanza el error de política. */
  locate(requested: string): Promise<string>
  /**
   * Resuelve un **destino** de escritura. Aplica la misma contención que `locate`, pero admite que
   * el archivo no exista: en ese caso canoniza el directorio padre y conserva el nombre final.
   */
  locateTarget(requested: string): Promise<TargetResolution>
  /**
   * Resuelve un **directorio** que puede no existir, con sus padres ausentes (P13).
   *
   * Canoniza el ancestro existente más profundo —siguiendo symlinks y aplicando la contención— y
   * compone el resto de segmentos encima. `exists` dice si el directorio ya estaba ahí; crear los
   * padres queda en el llamador (`makeDir` recursivo).
   */
  locateCreatable(requested: string): Promise<TargetResolution>
}

/**
 * Construye la resolución de una lista de roots declarados.
 *
 * La lista se valida al construir el provider (no aquí): esta función recibe roots ya comprobados
 * como cadenas no vacías.
 */
export function createRootResolver(
  configuredRoots: readonly string[],
  port: PathPort,
): RootResolution {
  const rules = rulesOf(port.pathStyle)
  // Los roots se canonicalizan una sola vez y se memorizan: `realPath` es I/O y la lista no cambia
  // mientras viva el provider. Cada root debe resolverse y ser un directorio; un fallo no se
  // memoriza, así que el siguiente intento vuelve a consultar el puerto y un root creado después se
  // recoge sin remontar (F1/F5 de la revisión de la 6.1).
  let canonicalRoots: Promise<readonly string[]> | undefined
  const resolveRoots = (): Promise<readonly string[]> => {
    if (canonicalRoots === undefined) {
      canonicalRoots = Promise.all(
        configuredRoots.map(async (root) => {
          let canonical: string
          try {
            canonical = await port.realPath(root)
          } catch (error) {
            throw mapPortError(error, root)
          }
          let info: { readonly isDirectory: boolean }
          try {
            info = await port.stat(canonical)
          } catch (error) {
            throw mapPortError(error, root)
          }
          if (!info.isDirectory) {
            throw new HarnessError(
              HarnessErrorCode.INVALID_INPUT,
              `Root is not a directory: ${root}`,
            )
          }
          return canonical
        }),
      ).then(
        (roots) => roots,
        (error) => {
          canonicalRoots = undefined
          throw error
        },
      )
    }
    return canonicalRoots
  }

  /** Resuelve la ruta pedida a su forma canónica, o lanza el error de política. */
  const locate = async (requested: string): Promise<string> => {
    const canonicalRootList = await resolveRoots()
    if (rules.isAbsolute(requested)) {
      const canonical = await realPath(port, requested, requested)
      if (!canonicalRootList.some((root) => rules.isInside(root, canonical))) {
        throw outsideRoots(requested)
      }
      return canonical
    }

    // El escape léxico se rechaza sin consultar el puerto: no depende de que el destino exista.
    const relative = rules.normalize(requested)
    if (relative === undefined) throw outsideRoots(requested)

    for (const root of canonicalRootList) {
      const candidate = relative === "" ? root : `${root}${rules.sep}${relative}`
      let canonical: string
      try {
        canonical = await port.realPath(candidate)
      } catch (error) {
        // Solo «este root no contiene la ruta» habilita el siguiente root. `NotADirectory` cuenta
        // como tal —su prefijo es un archivo, así que la ruta no existe ahí (F8)—, pero un permiso
        // denegado no se enmascara.
        if (!isMissing(error)) throw mapPortError(error, requested)
        continue
      }
      if (!rules.isInside(root, canonical)) throw outsideRoots(requested)
      return canonical
    }
    throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${requested}`)
  }

  /**
   * Resuelve un destino de escritura, exista o no.
   *
   * Un destino existente se resuelve igual que en lectura, con sus symlinks resueltos: un enlace
   * final que apunte fuera se rechaza con `outside_roots` en vez de escribir a través de él. Un
   * destino ausente se compone del **padre canónico** y el nombre final, así que el padre debe
   * existir y ser un directorio; no se crean directorios (P13).
   */
  const locateTarget = async (requested: string): Promise<TargetResolution> => {
    const canonicalRootList = await resolveRoots()
    const resolve = (candidate: string): Promise<TargetResolution | undefined> =>
      resolveTarget(port, rules, candidate, requested)

    if (rules.isAbsolute(requested)) {
      const resolved = await resolve(requested)
      if (resolved !== undefined) {
        if (!canonicalRootList.some((root) => rules.isInside(root, resolved.path))) {
          throw outsideRoots(requested)
        }
        return resolved
      }
      throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${requested}`)
    }

    // Un `..` que sale del punto de partida no tiene destino legítimo, exista o no el archivo.
    const relative = rules.normalize(requested)
    if (relative === undefined) throw outsideRoots(requested)
    if (relative === "") {
      throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file path: ${requested}`)
    }

    // Un destino **existente** gana siempre: escribir `same.txt` debe apuntar al archivo que la
    // lectura encontraría en el primer root que lo tenga, no crear otro en el primer root. Sin
    // ninguno existente, gana el primer root cuyo padre exista, que es el primero de la lista.
    let fallback: TargetResolution | undefined
    for (const root of canonicalRootList) {
      const resolved = await resolve(`${root}${rules.sep}${relative}`)
      if (resolved === undefined) continue
      // Mismo criterio que en lectura: si el destino existe dentro de este root pero su forma
      // canónica se sale, es un escape y no una razón para probar el siguiente root.
      if (!rules.isInside(root, resolved.path)) throw outsideRoots(requested)
      if (resolved.exists) return resolved
      fallback ??= resolved
    }
    if (fallback !== undefined) return fallback
    throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${requested}`)
  }

  /**
   * Resuelve un directorio que puede no existir, con padres ausentes.
   *
   * Es la resolución de `mkdir` con padres: se canoniza el ancestro existente más profundo —con
   * symlinks resueltos y contención comprobada— y se le añaden los segmentos que faltan. Un
   * ancestro que es un archivo no deja crear nada debajo, igual que en `locateTarget`.
   */
  const locateCreatable = async (requested: string): Promise<TargetResolution> => {
    const canonicalRootList = await resolveRoots()
    if (rules.isAbsolute(requested)) {
      const absolute = rules.normalizeAbsolute(requested)
      const resolved = await resolveCreatable(port, rules, absolute, requested)
      if (resolved === undefined) {
        throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${requested}`)
      }
      if (!canonicalRootList.some((root) => rules.isInside(root, resolved.path))) {
        throw outsideRoots(requested)
      }
      return resolved
    }

    const relative = rules.normalize(requested)
    if (relative === undefined) throw outsideRoots(requested)
    for (const root of canonicalRootList) {
      const candidate = relative === "" ? root : `${root}${rules.sep}${relative}`
      const resolved = await resolveCreatable(port, rules, candidate, requested)
      if (resolved === undefined) continue
      if (!rules.isInside(root, resolved.path)) throw outsideRoots(requested)
      return resolved
    }
    throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${requested}`)
  }

  return { roots: resolveRoots, locate, locateTarget, locateCreatable }
}

/**
 * Resuelve un candidato absoluto o lo declara ausente.
 *
 * `undefined` significa «ni el destino ni su padre existen en este candidato»: el llamador decide si
 * prueba otro root. Un permiso denegado o un ciclo no se enmascaran como ausencia.
 */
async function resolveTarget(
  port: PathPort,
  rules: PathRules,
  candidate: string,
  requested: string,
): Promise<TargetResolution | undefined> {
  try {
    return { path: await port.realPath(candidate), exists: true }
  } catch (error) {
    if (!isMissing(error)) throw mapPortError(error, requested)
  }
  const split = rules.splitTarget(candidate)
  if (split === undefined) {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file path: ${requested}`)
  }
  let directory: string
  try {
    directory = await port.realPath(split.directory)
  } catch (error) {
    if (!isMissing(error)) throw mapPortError(error, requested)
    return undefined
  }
  let info: { readonly isDirectory: boolean }
  try {
    info = await port.stat(directory)
  } catch (error) {
    throw mapPortError(error, requested)
  }
  if (!info.isDirectory) return undefined
  return { path: childPath(directory, split.name, port.pathStyle), exists: false }
}

/** Ruta absoluta de una entrada dentro de un directorio, sin resolver el nombre de la entrada. */
export function childPath(directory: string, name: string, style: PathStyle): string {
  const { sep } = rulesOf(style)
  return `${directory.endsWith(sep) ? directory : `${directory}${sep}`}${name}`
}

/**
 * Resuelve el ancestro existente más profundo de un candidato absoluto y compone el resto.
 *
 * `undefined` significa «no hay ancestro creable»: un componente existente que es un archivo, o una
 * ruta de la que no se puede bajar. Un permiso denegado o un ciclo no se enmascaran.
 */
async function resolveCreatable(
  port: PathPort,
  rules: PathRules,
  candidate: string,
  requested: string,
): Promise<TargetResolution | undefined> {
  let current = candidate
  const rest: string[] = []
  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth++) {
    let canonical: string
    try {
      canonical = await port.realPath(current)
    } catch (error) {
      if (!isMissing(error)) throw mapPortError(error, requested)
      const split = rules.splitTarget(current)
      if (split === undefined) return undefined
      rest.unshift(split.name)
      current = split.directory
      continue
    }
    let info: { readonly isDirectory: boolean }
    try {
      info = await port.stat(canonical)
    } catch (error) {
      throw mapPortError(error, requested)
    }
    // El candidato existe: el llamador decide si crearlo es un no-op o un error.
    if (rest.length === 0) return { path: canonical, exists: true }
    // Un componente existente que no es un directorio no deja crear nada debajo.
    if (!info.isDirectory) return undefined
    return {
      path: `${canonical}${canonical.endsWith(rules.sep) ? "" : rules.sep}${rest.join(rules.sep)}`,
      exists: false,
    }
  }
  return undefined
}

/** Reglas de una plataforma, validadas: un `pathStyle` desconocido no cae en POSIX en silencio. */
function rulesOf(style: PathStyle): PathRules {
  if (style !== "posix" && style !== "win32") {
    throw new TypeError(`unknown path style: ${String(style)}`)
  }
  return RULES[style]
}

interface PathRules {
  readonly sep: string
  /** ¿La ruta es absoluta en esta plataforma? */
  isAbsolute(path: string): boolean
  /** Contención por segmento: `/ws2` no está dentro de `/ws`. */
  isInside(root: string, target: string): boolean
  /**
   * Normaliza los segmentos `.` y `..` de una ruta relativa.
   *
   * Devuelve `undefined` si un `..` sale por encima del punto de partida, que es el único caso que
   * interesa rechazar: `sub/../file.txt` es legítimo y se resuelve a `file.txt`.
   */
  normalize(path: string): string | undefined
  /**
   * Normaliza una ruta **absoluta** colapsando `.` y `..` sin salir de su raíz.
   *
   * Es la normalización de un directorio que se va a crear: el candidato puede no existir, así que
   * no hay `realPath` que resuelva los segmentos.
   */
  normalizeAbsolute(path: string): string
  /**
   * Separa un destino absoluto en directorio padre y nombre final.
   *
   * Devuelve `undefined` si no hay separador o si el nombre es vacío, `.` o `..`: un destino tiene
   * un nombre propio, nunca el directorio o su padre.
   */
  splitTarget(path: string): { readonly directory: string; readonly name: string } | undefined
}

/** Las dos semánticas de ruta que el harness sabe interpretar. */
const RULES: Readonly<Record<PathStyle, PathRules>> = Object.freeze({
  posix: rulesFor("posix"),
  win32: rulesFor("win32"),
})

function rulesFor(style: PathStyle): PathRules {
  const win32 = style === "win32"
  const sep = win32 ? "\\" : "/"
  // Separadores de segmentos válidos en la plataforma: en POSIX la barra invertida es un nombre.
  const separators = win32 ? /[\\/]+/ : /\/+/
  return {
    sep,
    isAbsolute(path) {
      if (path.startsWith("/")) return true
      if (!win32) return false
      // Reglas de Windows (unidad `C:` y barra invertida inicial) solo en Windows: en POSIX
      // `C:/notes.txt` y `\notes.txt` son nombres relativos legales y resolverlos contra el CWD de
      // la capacidad sería un error de resolución (F9).
      return path.startsWith("\\") || /^[a-zA-Z]:[\\/]/.test(path)
    },
    isInside(root, target) {
      const [base, candidate] = win32 ? [root.toLowerCase(), target.toLowerCase()] : [root, target]
      if (candidate === base) return true
      return candidate.startsWith(base.endsWith(sep) ? base : `${base}${sep}`)
    },
    normalize(path) {
      const segments: string[] = []
      for (const segment of path.split(separators)) {
        if (segment === "" || segment === ".") continue
        if (segment === "..") {
          if (segments.length === 0) return undefined
          segments.pop()
          continue
        }
        segments.push(segment)
      }
      return segments.join(sep)
    },
    normalizeAbsolute(path) {
      // La unidad de Windows (`C:`) se conserva; el `..` no sale de la raíz, que es la misma regla
      // que la lectura aplica al colapsar segmentos.
      const drive = win32 ? /^([a-zA-Z]:)/.exec(path)?.[1] : undefined
      const rest = drive === undefined ? path : path.slice(drive.length)
      const segments: string[] = []
      for (const segment of rest.split(separators)) {
        if (segment === "" || segment === ".") continue
        if (segment === "..") {
          segments.pop()
          continue
        }
        segments.push(segment)
      }
      const body = segments.join(sep)
      if (drive !== undefined) return `${drive}${sep}${body}`
      return body === "" ? sep : `${sep}${body}`
    },
    splitTarget(path) {
      // En Windows el separador canónico es `\` pero un root puede traer `/`: se acepta el último
      // de los dos para no depender de cómo escribió la ruta quien llamó.
      const index = win32
        ? Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"))
        : path.lastIndexOf("/")
      if (index < 0) return undefined
      const name = path.slice(index + 1)
      if (name === "" || name === "." || name === "..") return undefined
      let directory = path.slice(0, index)
      // `C:\file` deja `C:` sin separador: el `realPath` del padre necesita la forma `C:\`.
      if (win32 && /^[a-zA-Z]:$/.test(directory)) directory = `${directory}${sep}`
      if (directory === "") directory = sep
      return { directory, name }
    },
  }
}

async function realPath(
  port: PathPort,
  path: string,
  requested: string,
): Promise<string> {
  try {
    return await port.realPath(path)
  } catch (error) {
    throw mapPortError(error, requested)
  }
}

/** Error estable para una ruta que sale de los roots declarados. */
function outsideRoots(path: string): HarnessError {
  return new HarnessError(
    HarnessErrorCode.OUTSIDE_ROOTS,
    `Path is outside the configured roots: ${path}`,
  )
}

/** Nombre de un error del puerto, que es la parte estable entre el puerto real y uno falso. */
function errorName(error: unknown): string {
  if (typeof error !== "object" || error === null || !("name" in error)) return ""
  const name = (error as { readonly name?: unknown }).name
  return typeof name === "string" ? name : ""
}

/** ¿El error significa «esta ruta no existe aquí», que es lo que habilita probar el root siguiente? */
function isMissing(error: unknown): boolean {
  const name = errorName(error)
  return name === "NotFound" || name === "NotADirectory"
}

/** Profundidad máxima del recorrido de ancestros; un filesystem patológico no cuelga el arranque. */
const MAX_ANCESTOR_DEPTH = 64

/**
 * Directorios desde `start` hasta su raíz, ambos incluidos, con el más cercano primero.
 *
 * Es el recorrido que comparten las instrucciones del proyecto (M8) y las skills (M24): quien
 * decide dónde parar —una frontera de proyecto, un presupuesto— es el consumidor.
 */
export function ancestorDirectories(start: string, style: PathStyle): readonly string[] {
  const directories: string[] = []
  let current = start.replace(/[\\/]+$/, "")
  if (current.length === 0) current = style === "posix" ? "/" : start
  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth++) {
    directories.push(current)
    const parent = parentPath(current, style)
    if (parent === undefined || parent === current) break
    current = parent
  }
  return directories
}

/** Directorio padre con la semántica del host; `undefined` en una raíz. */
export function parentPath(path: string, style: PathStyle): string | undefined {
  if (style === "posix") {
    if (path === "/") return undefined
    const index = path.lastIndexOf("/")
    return index <= 0 ? "/" : path.slice(0, index)
  }
  const normalized = path.replace(/\//g, "\\")
  if (/^[A-Za-z]:\\?$/.test(normalized)) return undefined
  const trimmed = normalized.replace(/\\+$/, "")
  const index = trimmed.lastIndexOf("\\")
  if (index === -1) return undefined
  if (/^[A-Za-z]:\\/.test(normalized) && index <= 2) return normalized.slice(0, 3)
  return index === 0 ? "\\" : trimmed.slice(0, index)
}

/** Traduce los errores conocidos del puerto a errores del harness; el resto pasa tal cual. */
export function mapPortError(error: unknown, path: string): unknown {
  const name = errorName(error)
  // `NotADirectory` se traduce como «no existe»: un prefijo que es un archivo hace que la ruta no
  // exista, que es lo que informa un puerto en memoria y lo que el contrato promete (F8).
  if (name === "NotFound" || name === "NotADirectory") {
    return new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`, { cause: error })
  }
  if (name === "PermissionDenied" || name === "NotCapable") {
    return new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Permission denied: ${path}`,
      { cause: error },
    )
  }
  // Una creación que compite con otro creador no es un fallo del host: es un conflicto de versión,
  // y el modelo lo resuelve leyendo y reintentando (M10b, D241).
  if (name === "AlreadyExists") {
    return new HarnessError(HarnessErrorCode.CONFLICT, `Already exists: ${path}`, {
      cause: error,
    })
  }
  // Un movimiento entre dispositivos no tiene una operación equivalente en el contrato: se dice, no
  // se simula copiando y borrando.
  if (name === "CrossDevice") {
    return new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `Moving a path across filesystems is not supported: ${path}`,
      { cause: error },
    )
  }
  // La lectura acotada del backend local (D242): el puerto corta antes de materializar el archivo y
  // el tope viaja en el error para que el mensaje lo diga.
  if (name === "TooLarge") {
    const maxBytes = (error as { readonly maxBytes?: unknown }).maxBytes
    const limit = typeof maxBytes === "number" ? `${maxBytes} bytes` : "the read limit"
    return new HarnessError(HarnessErrorCode.TOO_LARGE, `File exceeds ${limit}: ${path}`, {
      cause: error,
    })
  }
  // Lista blanca cerrada y decidida (F4/F9 de la revisión de la 6.1): un ciclo de symlinks es el
  // otro fallo real de resolución que no puede quedar sin `code`. Cualquier otro error del puerto se
  // propaga tal cual: no se finge un código estable para un fallo que la capacidad no entiende.
  if (name === "FilesystemLoop") {
    return new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `Path has a filesystem loop: ${path}`,
      { cause: error },
    )
  }
  return error
}
