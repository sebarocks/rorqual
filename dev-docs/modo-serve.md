# `serve` y `web-basic`: la superficie como plugins

| Campo      | Valor                                                                                                                                                                                                                                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado     | **Implementado (M18.1, D179; `web-basic` operable en M19, D181).** Decisiones 1–5 y A cerradas y registradas. `serve` y `web-basic` son composiciones de plugins; el corte provisional de `web-basic` se cerró con enlace de lanzamiento, cliente básico y catálogo único. El roster `plugins.ui` no se compromete (D180). |
| Ámbito     | La superficie HTTP del harness, el lanzador, los hosts y el cliente web.                                                                                                                                                                                                                                                   |
| Sujeto     | Reescribir `serve` como una composición de plugins sobre un sustrato mínimo, sin runtime privilegiado, y separar el cliente en una composición hermana `web-basic`.                                                                                                                                                        |
| No toca    | `@rorqual/stroma`, el modelo de sesión, el formato `.jsonl`, los paths y el JSON del contrato HTTP, los puertos de plataforma y el nivel 3.                                                                                                                                                                                |
| Sustituye  | [`serve-plugin-first.md`](serve-plugin-first.md) y [`cliente-web-borrador.md`](archive/cliente-web-borrador.md), que quedan superados.                                                                                                                                                                                     |
| Decisiones | **1.** `serve` sin cliente; `web-basic` como composición hermana. **2.** Cookie de navegador en `web-basic`, bearer en `serve`, `none` solo explícito. **3.** El contrato HTTP actual se conserva. **4.** Fence de confianza siempre montado (opción A). **5.** Roster por inyección de índice.                            |
| Evidencia  | DSH: carrier sin auth ni CORS, identidad en un plugin que registra sus rutas, autorización en otro plugin y SPA en el asiento fallback.                                                                                                                                                                                    |

## 1. Principio

**Todo lo que se ejecuta es un plugin; lo único que no lo es, es lo que decide qué se ejecuta.**

El cliente básico vive en `web/basic/` y el modo se llama `web-basic`; `web-a2ui` reutiliza este
carrier y sirve su cliente en `web/a2ui/` (D289, D290).

El enunciado tiene dos mitades y las dos importan:

- **El 100% de lo ejecutable es plugin.** Rutas, identidad, autorización, fence, formato de la
  respuesta, límites, assets y observación se aportan con plugins que la composición puede
  reemplazar u omitir, con un comportamiento definido cuando faltan.
- **El 0% de lo que decide es plugin.** La composición —qué plugins se montan y en qué orden— es
  código. No es un privilegio del transporte: es lo que hace que la palabra «plugin» signifique
  algo. Si el ensamblaje fuera un plugin, no habría plugins: habría un único programa que se
  configura a sí mismo.

El diseño se escribió en el **nivel 2**: el perfil elige una composición registrada, fija sus
opciones declaradas e instala artefactos que **añaden** plugins de superficie; no cambia los
componentes internos de la composición, ni su orden de admisión, ni el carrier. Con el nivel 3
vigente, el plan del perfil gobierna el montaje (A1/A2) y `serve` sigue siendo un modo de D219.

## 2. La frontera nivel 2 / nivel 3

| Pregunta                                  | Nivel 2 (este diseño)                      | Nivel 3                       |
| ----------------------------------------- | ------------------------------------------ | ----------------------------- |
| ¿Quién elige qué plugins se montan?       | La composición, en código                  | El perfil                     |
| ¿Quién fija el orden de admisión?         | La composición, como valor                 | El perfil                     |
| ¿Quién elige el carrier?                  | La composición                             | El perfil o un artefacto      |
| ¿Qué puede añadir un artefacto de perfil? | Plugins de superficie con acceso declarado | También el carrier y el orden |
| ¿El cliente es un plugin instalable?      | No: es otra composición                    | Sí                            |

La tabla se lee en una dirección: **lo que se ejecuta es reemplazable; lo que elige, no.** Ahí se
acaba el nivel 2, y ahí empieza el 3.

## 3. El sustrato (el 20%)

No es un residuo ni deuda: es la gramática que hace que «plugin» signifique algo. Cinco piezas, y
ninguna es comportamiento de `serve`.

| # | Pieza                                 | Qué es                                                    | Por qué no puede ser plugin                                                                  | Qué garantiza                                    |
| - | ------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 1 | Contrato de componente                | `inject` / `provide` / `optional` / `apply` / efectos     | Es la definición de «plugin»: un plugin se describe en términos de esto                      | Que dos plugins compongan sin conocerse          |
| 2 | Motor de composición                  | Activación, dependencias y retirada LIFO de Stroma        | Decide cuándo existe un plugin; si fuera reemplazable, el orden de existencia sería política | Que retirar un plugin revierta sus efectos       |
| 3 | Regla de arranque                     | Grafo requerido; si falta una key, no arranca y la nombra | Convierte la ausencia en error, no en default                                                | Que no exista un modo «sin identidad por olvido» |
| 4 | Contratos de superficie e interceptor | Tipos y reglas de §4.2 y §4.3                             | Son la gramática de la superficie: sin ellos no hay rutas ni admisión componibles            | Que ninguna ruta exista sin declarar su acceso   |
| 5 | Puertos de plataforma                 | Socket y bind, reloj, filesystem                          | El sustrato no puede nombrar un host                                                         | Portabilidad                                     |

Stroma ya da la pieza 1 y el motor de la 2. Lo nuevo son el contrato de superficie y el de
interceptor: tipos y reglas, no runtime. Ese es todo el «núcleo» del diseño, y no ejecuta nada.

## 4. Los tres contratos

Los tres son sustrato. El primero es de Stroma; el diseño añade el segundo y el tercero.

### 4.1 Componente (el plugin)

```ts
interface Component {
  /** Keys que consume; su ausencia impide la activación. */
  readonly inject: readonly DependencyKey[]
  /** Keys que puede usar si están; su ausencia no impide la activación. */
  readonly optional?: readonly DependencyKey[]
  /** Keys que puede publicar. */
  readonly provide: readonly DependencyKey[]
  /** Instala los efectos; devuelve un iterador cuyos valores son sus inversos. */
  readonly apply: (ctx: Context, config: unknown) => EffectIterator | Promise<EffectIterator>
}
```

Reglas:

1. **Efecto con inverso.** Cada valor que emite `apply` es el inverso de la etapa que acaba de
   completarse. Registrar una ruta es `yield () => unregister()`; retirar el plugin la retira.
2. **Reversión LIFO.** La retirada revierte en orden inverso, y un inverso que falla no impide los
   demás.
3. **Un proveedor por key.** Publicar una key ya provista falla de forma atómica
   (`PROVIDER_CONFLICT`); no hay `last-wins` implícito.
4. **Fallo cerrado por dependencia.** Un componente con `inject` insatisfecho queda `PENDING` y su
   `unresolved` nombra las keys que faltan: no se activa a medias ni con un default.
5. **Opcional es explícito.** Una key en `optional` se lee con `get(key, false)`; su ausencia no
   impide la activación y el plugin decide qué hace sin ella.
6. **Sin estado global.** Todo efecto se instala a través del Context; nada vive fuera del árbol.

Ese contrato es lo que hace que «el 100% es plugin» no sea una aspiración: un plugin es exactamente
lo que se puede montar, desmontar y revertir.

### 4.2 Superficie

```ts
/** Hechos del listener que el carrier publica y la admisión consume. */
interface HttpFacts {
  readonly host: string // literal del bind; el carrier rechaza wildcard
  readonly port: number
}

/** Quién puede llamar una ruta. Obligatorio: una ruta sin acceso no se registra. */
type Access = "public" | "principal" | { readonly policy: string }

interface HttpRequestContext {
  readonly facts: HttpFacts
  readonly params: Readonly<Record<string, string>>
  readonly principal?: Principal
  readonly signal: AbortSignal
}

interface HttpRoute {
  readonly method: string
  readonly path: string
  readonly access: Access
  readonly handler: (request: Request, ctx: HttpRequestContext) => Promise<Response>
}

/** El carrier es un plugin; esto es su contrato. */
interface HttpCarrier {
  readonly facts: HttpFacts
  register(route: HttpRoute): () => void
  upgrade(path: string, handler: UpgradeHandler): () => void
  fallback(responder: Responder): () => void
  read(request: Request, principal?: Principal): Promise<Response>
  listen(): Promise<Address>
  close(): Promise<void>
}
```

`Principal`, `Responder`, `UpgradeHandler` y `Address` pertenecen al mismo contrato; sus campos se
fijan en la entrega de contratos y no en este documento.

Reglas:

1. **Declaración total.** Una ruta declara su `access`; no hay forma de registrarla sin declararlo,
   ni en el tipo ni en el arranque.
2. **Hechos del listener.** El carrier publica `host` y `port`; sin ellos la admisión no puede
   implementar el fence ni atar una cookie a la autoridad.
3. **Registro con inverso y unicidad.** `register` devuelve el desregistro; dos rutas con el mismo
   `method` y `path` son un error de composición; hay un solo fallback y un upgrade por path.
4. **Lectura en proceso.** `read` devuelve la respuesta que la misma URL tendría por HTTP, para un
   principal que admite quien llama; sirve al propio shell sin abrir un socket.
5. **Ciclo de vida.** `listen` ata el socket; `close` deja de aceptar, aborta `signal` y espera a
   las conexiones.

### 4.3 Interceptor

```ts
type AdmissionOutcome =
  | { readonly kind: "allow"; readonly principal?: Principal }
  | { readonly kind: "deny"; readonly code: HarnessErrorCode; readonly message: string }
  | { readonly kind: "response"; readonly response: Response }

interface Interceptor {
  readonly key: string
  before?(request: Request, facts: HttpFacts): AdmissionOutcome | Promise<AdmissionOutcome>
  after?(request: Request, response: Response): Response | Promise<Response>
}
```

Reglas:

1. **Guarda en orden.** `before` corre en el orden de `pipeline`; el primer `deny` o `response`
   corta la admisión y los siguientes no se ejecutan.
2. **El principal viaja.** Un `allow` puede aportar el `principal`; los eslabones siguientes lo ven
   y el handler lo recibe en su contexto.
3. **Decoración en inverso.** `after` corre en orden inverso sobre la respuesta final, incluidos
   denies y errores: ahí viven CORS, `Vary`, caché y cabeceras.
4. **Veredicto, no sobre.** Un interceptor no escribe el cuerpo del error: devuelve un veredicto y
   `http.wire` lo pinta.
5. **Posición no negociable.** Un interceptor no conoce su lugar; lo fija `pipeline`, que escribe la
   composición.
6. **No hay `next`.** Un eslabón no puede olvidarse de continuar ni llamar dos veces: la lista es la
   secuencia.

Un orden que se justifica solo:

```ts
const pipeline = ["cors", "trust", "identity", "access", "limits"]
```

`cors` va primero en `before` —el preflight se contesta antes de autenticar— y último en `after`
—las cabeceras se añaden a la respuesta final, sea un 200, un 403 o un 500—. Sin `cors` montado, la
lista empieza en `trust`.

## 5. El comportamiento (el 80%)

Todo lo demás es plugin, en cuatro familias. La columna «si falta» es lo que convierte esto en un
diseño y no en una lista de deseos.

### 5.1 Superficie: qué responde

| Key             | Qué aporta                                                                            | Si falta                            |
| --------------- | ------------------------------------------------------------------------------------- | ----------------------------------- |
| `http`          | Carrier: bind, compresión, tabla de rutas, fallback, `read`, ciclo de vida            | No hay superficie: no arranca       |
| `sessions.api`  | Rutas del contrato de sesión, más `GET /execution-modes` y `GET /models` para el alta | Sin API de sesiones; el resto sigue |
| `approvals.api` | Rutas de aprobación                                                                   | Sin aprobación por HTTP             |
| `rules.api`     | Rutas de reglas persistentes                                                          | Sin reglas                          |
| `events.sse`    | Stream de eventos                                                                     | Sin streaming                       |
| `assets.ui`     | SPA estática en el asiento fallback                                                   | Sin UI                              |
| `plugins.ui`    | Roster por inyección de índice y ruta de bundles (no comprometido, D180)              | Sin plugins de cliente              |
| `health`        | Ruta de vida                                                                          | Sin ruta de vida                    |
| `upgrade.ws`    | Rutas de upgrade (WebSocket)                                                          | Sin mux                             |

Cada una inyecta `http` y registra sus rutas en su `apply`, con la desinstalación como efecto. El
contrato HTTP actual —paths y JSON— es independiente del diseño: cabe entero dentro de
`sessions.api` sin cambiar un byte.

### 5.2 Admisión: quién llama y qué puede

| Key             | Qué aporta                                                 | Si falta                                        |
| --------------- | ---------------------------------------------------------- | ----------------------------------------------- |
| `http.trust`    | Fence: `Host`, `Origin`, `sec-fetch-site`, `trustedHosts`  | Solo loopback; con bind no loopback, no arranca |
| `http.identity` | Principal: bearer, cookie o `none` explícito               | Las rutas `principal` no se activan             |
| `http.access`   | Política por principal y ruta (owner, o roles y bindings)  | Las rutas `principal` deniegan: fallo cerrado   |
| `http.limits`   | Cuota por credencial, cubeta de fallos y límites de cuerpo | Sin límites, y la composición lo declara        |

Cada key de esta familia aporta un interceptor con la misma key; `pipeline` los ordena.
`http.identity` y `http.access` son keys, no implementaciones: `bearerIdentityComponent`,
`cookieIdentityComponent`, `noneIdentityComponent`, `ownerAccessComponent` y `policyAccessComponent`
comparten key y la composición elige una. Dos proveedores de la misma key no arrancan.

### 5.3 Protocolo: cómo se escribe la respuesta

| Key         | Qué aporta                                                                     | Si falta                           |
| ----------- | ------------------------------------------------------------------------------ | ---------------------------------- |
| `http.wire` | Sobre de error, mapa código→estado, content types, HEAD, 405, ETag, compresión | No arranca: el formato es contrato |
| `http.cors` | Cabeceras y preflight para orígenes de terceros                                | Solo mismo origen                  |

`http.wire` no es un interceptor: es el renderizador que el carrier usa para todo veredicto y todo
error. `http.cors` sí lo es, y no se monta en el producto: con `web-basic` sirviendo la SPA desde el
mismo carrier no hay origen cruzado. Existe para un cliente de terceros.

### 5.4 Observación

| Key            | Qué aporta                                       | Si falta                 |
| -------------- | ------------------------------------------------ | ------------------------ |
| `http.observe` | Un evento por petición atendida y por denegación | Sin auditoría, declarado |

### 5.5 Exposición

El bind y el puerto son configuración del carrier, no un plugin: son los hechos que el resto
consume. El carrier rechaza un bind wildcard al arrancar; el operador elige un literal concreto. Esa
decisión hace que `trustedHosts` signifique algo.

## 6. La composición como valor

El 80% no se cablea a mano: se declara. La composición es código; dentro de ella, la superficie y el
orden de admisión son valores.

```ts
const serve = compose({
  plugins: [
    carrierComponent({ host, port }),
    trustComponent({ hosts }),
    bearerIdentityComponent({ token }),
    ownerAccessComponent(),
    limitsComponent({ perCredential, bodyBytes }),
    jsonWireComponent(),
    auditObserverComponent(),
    sessionRoutesComponent(),
    approvalRoutesComponent(),
    rulesRoutesComponent(),
    sseComponent(),
    healthComponent(),
  ],
  // Lo escribe la composición; ningún plugin elige su posición.
  pipeline: ["trust", "identity", "access", "limits"],
})
```

Y una ruta es una declaración, no un handler suelto:

```ts
http.register({
  method: "POST",
  path: "/sessions/:id/runs",
  access: "principal",
  handler: async (request, { params, principal, signal }) => { … },
})
```

Las garantías dejan de vivir en un runtime y pasan a tres sitios verificables: la declaración, el
grafo y el orden. **No hay un runtime que ejecute identidad, cuota y CORS; hay un carrier genérico
que corre una lista ordenada de interceptores que la composición eligió.**

## 7. Invariantes de arranque

Son reglas del sustrato, no ramas del despacho. Si alguna falla, el proceso no arranca y el error
nombra la key o el campo.

1. Toda key inyectada existe; si falta una, no arranca y `unresolved` la nombra.
2. Toda ruta declara `access`; sin declaración no se registra.
3. Una ruta `principal` o con `policy` exige `http.identity` y `http.access` en `pipeline`.
4. Toda key de `pipeline` tiene un interceptor montado, y todo interceptor montado está en
   `pipeline`: ninguno queda fuera de la secuencia.
5. `http.wire` es obligatorio: el formato de la respuesta es contrato.
6. `http.trust` se monta **siempre** (decisión A); el bind no lo activa ni lo desactiva.
7. Bind no loopback exige `trustedHosts` no vacíos; si falta, no arranca.
8. `identity.none` exige loopback y fence; es un plugin de desarrollo, nunca una bandera.
9. No se admiten dos rutas con el mismo `method` y `path`, ni dos fallbacks, ni dos proveedores de
   la misma key.
10. Una ruta registrada desde un artefacto de perfil declara su `access`, y ese valor entra en el
    manifiesto que se aprueba por hash.

El invariante 10 no vive en el validador de composición —las rutas de un artefacto no existen cuando
la composición se valida— sino en dos puntos de ejecución: `carrier.register` rechaza una ruta sin
`access` (`assertSurfaceRoute`), y el host de superficie verifica el hash del módulo contra la
versión del índice antes de importarlo. El `mount` declarado en la tarjeta es el que corre;
cambiarlo exige la misma autoridad que instalar, porque el índice es la declaración vigente.

## 8. Las dos composiciones

`serve` deja de tener cliente. Hay dos composiciones hermanas sobre el mismo catálogo de plugins:

|                     | `serve`                                                              | `web-basic`                            |
| ------------------- | -------------------------------------------------------------------- | -------------------------------------- |
| Superficie          | `sessions.api`, `approvals.api`, `rules.api`, `events.sse`, `health` | Lo mismo más `assets.ui`               |
| Identidad           | Bearer en `Authorization`                                            | Cookie de navegador                    |
| Canje de credencial | No aplica                                                            | Token de lanzamiento → cookie, una vez |
| Origen              | Cliente de script, `curl`, SDK                                       | El de la API (mismo origen)            |
| CORS                | No se monta                                                          | No se monta                            |
| `--ui`              | No existe                                                            | No existe                              |

El flujo de `web-basic` es el de un enlace, no el de una credencial en la página: el host imprime
una URL con un token de lanzamiento de un solo uso, `GET /auth/launch` la cambia por una cookie
`HttpOnly` y redirige a `/`. En ese flujo el cliente nunca ve el token, nunca lo guarda y no hay
`sessionStorage`. `serve` conserva el bearer para que `curl` y un SDK sigan siendo triviales.

Con `web-basic` en el mismo origen, `http.cors` no se monta; con él desaparecen el segundo puerto,
el mapa de assets triplicado por host y la allowlist de orígenes del producto.

**Estado implementado (M19).** El corte provisional de M18.1 quedó cerrado: `web-basic` monta el
enlace de lanzamiento, el cliente es de dos paneles y de mismo origen —sin formulario de token ni
base URL—, el catálogo de assets es uno solo para los tres arneses y la CSP ya no abre destinos
externos. Queda fuera del producto, y **no comprometido**, el roster `plugins.ui`: es el camino 1
del replanteo, que no se tomó (D180). El camino 2 —superficie por perfil, S3-lite— está implementado
en M20 (D182).

## 9. Seguridad y confianza

La superficie separa cuatro ejes que antes vivían en un solo componente:

| Eje        | Pregunta                     | Quién responde                          |
| ---------- | ---------------------------- | --------------------------------------- |
| Exposición | ¿quién alcanza el socket?    | Config del carrier: literal y puerto    |
| Fence      | ¿es un navegador confundido? | `http.trust`                            |
| Identidad  | ¿quién llama?                | `http.identity`: bearer, cookie, `none` |
| Acceso     | ¿qué puede hacer?            | `http.access`: owner o política         |

### 9.1 El fence

Se monta siempre y decide **antes** de la identidad. Comprueba cuatro cosas:

1. `Host`: se acepta el literal de loopback, el literal del bind, o una entrada de `trustedHosts`.
2. `Origin`: si viene, su autoridad coincide con la del `Host`.
3. `sec-fetch-site: cross-site` se rechaza.
4. `trustedHosts` se valida al arrancar; una entrada mal formada no llega a atender.

| Atacante                             | ¿Alcanza el puerto? | Qué lo frena                                                  |
| ------------------------------------ | ------------------- | ------------------------------------------------------------- |
| Página en otro origen (CSRF)         | Sí, vía loopback    | Fence (`Origin` ≠ `Host`), `SameSite=Strict` y CORS para leer |
| DNS rebinding                        | Sí                  | Fence (`Host` no es loopback, ni el bind, ni `trustedHosts`)  |
| Proceso local malicioso              | Sí                  | Nada del fence: forja cabeceras. Solo la identidad            |
| Host en la red (bind no loopback)    | Sí                  | Identidad y red; el fence es necesario e insuficiente         |
| Plugin de cliente malicioso en la UI | Sí, mismo origen    | No hay fence posible: controla la página                      |

**El fence nunca establece identidad.** Cierra el camino del navegador, no el de quien habla HTTP a
mano. Por eso se monta siempre: en loopback es donde el navegador confundido vive, y en no loopback
es la condición mínima para que el resto signifique algo.

### 9.2 Cookie y bearer

- La cookie se ata a la autoridad (host y puerto); es `HttpOnly`, `Path=/` y `SameSite=Strict`.
- El bearer viaja en `Authorization` y no se canjea: `serve` no emite cookies.
- `identity.none` existe para pruebas, exige loopback y fence, y se declara en código.

### 9.3 Lo que no se promete

Un plugin de superficie corre en el proceso y ve los servicios de la composición: la aprobación por
hash es la única barrera. Un plugin de cliente controla su página. Y el modelo de confianza del
harness —cuánto contiene cada modo de ejecución— sigue en
[`confianza.md`](../dev-docs/confianza.md): este documento no lo cambia.

## 10. Evidencia y relación

El patrón se validó leyendo DSH, que ya tiene la forma:

| Pieza en DSH           | Qué hace                                                     | Qué se copia                               |
| ---------------------- | ------------------------------------------------------------ | ------------------------------------------ |
| `host/webserver`       | Carrier: rutas, upgrade, fallback, `readResource`, índice    | La forma: carrier plugin, sin auth ni CORS |
| `client/connection`    | Identidad de navegador y fence; registra `/api` y `/connect` | Identidad como plugin dueño de sus rutas   |
| `api/remote-access`    | Autorización por principal, roles y bindings                 | Separación entre identidad y acceso        |
| `host/frontend-static` | SPA en el asiento fallback, en el mismo origen               | Mismo origen y roster por inyección        |

No se copia Cordis, ni la composición en YAML, ni el nivel 3, ni el modelo de plugins de cliente con
código arbitrario. La composición sigue siendo código en el lanzador y las extensiones siguen siendo
artefactos de perfil aprobados por hash.

## 11. Lo que cambia, lo que no y lo que queda abierto

**Se retira.** El runtime HTTP como pieza única (`httpComponent` y su `HttpRuntime` de 895 líneas
con rutas, auth, CORS, cuota y sobre de error), `--ui`, el segundo puerto y la allowlist de orígenes
del producto. El mapa de assets triplicado se retiró en M19; desde D312 cada cliente publica su
tabla en un paquete (`@rorqual/web-basic`, `@rorqual/web-a2ui`) y el arnés las compone con
`mergeWebAssets` (`rorqual/src/web-assets.ts`).

**Se conserva.** Los paths y el JSON del contrato HTTP, el modelo de sesión y su formato, los
puertos de plataforma, el REPL y la CLI. El paquete del harness deja de ser un runtime y pasa a ser
**catálogo de plugins y contratos**.

**Implementado (M18.1).** Contratos y validador de los 9 invariantes (`http-validate.ts`); carrier,
wire y `health`; las superficies de sesión, aprobación y reglas; la admisión (`trust`, identidad
bearer/cookie/`none`, acceso y cuota); CORS y observación; las composiciones `serve` y `web-basic`;
y la retirada completa de la implementación anterior (cierre de P21). La entrega se registró en
[`development-log.md`](development-log.md) como **D179**.

**Cerrado (M19): `web-basic` operable.** El corte provisional se terminó de pagar: enlace de
lanzamiento de un solo uso (`GET /auth/launch`), cliente básico de dos paneles y de mismo origen
—sin token, sin base URL y sin `sessionStorage`—, catálogo único de assets para los tres arneses,
CSP de mismo origen y CORS fuera de `web-basic`. La entrega se registró como **D181**. Al cerrar el
catálogo apareció el fallo que dejaba la página en blanco: `app.js` importaba `lib/streaming.js` y
ningún host lo servía; el smoke ahora comprueba cada import contra el catálogo.

**Implementado (M20): superficie por perfil (S3-lite, D182).** Un artefacto con `mount: "profile"`
corre una sola vez por proceso en el árbol del proceso y registra rutas en el carrier; `serve` y
`web-basic` montan el host después del carrier y el host de sesión lo omite. La aprobación muestra
el `mount` y el índice lo guarda; el efecto llega en el siguiente arranque, sin HMR. La prueba va de
punta a punta: `smoke:surface` levanta `serve` con un socket real, el artefacto montado responde su
ruta y una ruta que nadie registró sigue siendo 404 con el sobre.

**Decidido (D180): el replanteo es una bifurcación, y se toma el camino 2.** Los dos caminos no son
etapas: son dos mecanismos de extensión distintos, y el roster no era prerrequisito del contexto de
perfil (el roster puede leer el índice desde la composición). Se toma la **superficie por perfil
(S3-lite)**: un artefacto con `mount: "profile"` corre una vez por proceso y registra rutas en el
carrier. El **camino 1 (roster `plugins.ui`) no se compromete**; el cliente es producto, no host de
plugins. Siguen sin consumidor real `policy` y `Principal` en `http.observe`.
