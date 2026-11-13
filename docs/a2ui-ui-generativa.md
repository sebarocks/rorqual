# A2UI como capa de UI: una propuesta

## Metadatos

| Campo     | Valor                                                                                                                              |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Estado    | **Idea.** No comprometida. No hay plan, entregas ni decisiones cerradas.                                                           |
| Ámbito    | Cliente web, superficies generadas por el agente y contribuciones de plugins a la UI.                                              |
| Relación  | Dirección de pluginización total (nivel 3), hoy no comprometida. El nivel 2 no depende de esta idea.                               |
| Sujeto    | Sustituir la UI monolítica por un renderer A2UI con catálogo propio y superficies declarativas.                                    |
| No toca   | Stroma, el núcleo, el modelo de sesión, el protocolo HTTP/SSE ni el perfil.                                                        |
| Evidencia | Lectura de la especificación A2UI v1.0 y del cliente actual. **Sin prototipo**; las capacidades descritas son hipótesis a validar. |

---

## 1. Qué se propone

Que la UI web de Rorqual deje de ser una aplicación que consume endpoints y pase a ser un **renderer
A2UI**: el agente y los plugins describen superficies en JSON, el renderer las dibuja con un
catálogo de componentes del producto, y las acciones vuelven al host como eventos. El cliente no
ejecuta código de UI de terceros; compone componentes registrados.

La frase corta: **la UI también es un contrato, no código de plugins**.

---

## 2. Por qué

Si la dirección es que cada funcionalidad sea un plugin, la UI no puede quedar fuera. Pero el modelo
de DSH —plugins de cliente con código React, slots y HMR— tiene dos costes que Rorqual no debería
asumir sin discutirlos:

- **Confianza:** el código del plugin corre en la página del usuario, con el origen de la app. El
  sandbox del cliente es «disciplina de API», no una frontera de seguridad.
- **Portabilidad:** un plugin de UI acoplado a React y al DOM no corre en CLI, TUI, móvil ni en un
  host sin navegador.

A2UI ataca los dos: el agente no inyecta HTML ni JS, compone con un catálogo; y el mismo catálogo
puede renderizarse en web, móvil, escritorio o TUI. Eso encaja mejor con la tesis de Rorqual que
copiar el modelo de DSH.

---

## 3. Qué es A2UI

A2UI es un protocolo abierto de **UI generativa**: el agente envía un stream de mensajes JSON y un
renderer los dibuja con componentes nativos. La especificación v1.0 es la actual
([spec](https://a2ui.org/specification/v1.0-a2ui/), [quickstart](https://a2ui.org/quickstart/)).

- **Mensajes del agente al renderer:** `createSurface`, `updateComponents`, `updateDataModel`,
  `deleteSurface`; v1.0 añade funciones bidireccionales (`callRendererFunction`,
  `agentFunctionResponse`).
- **Mensajes del renderer al agente:** `action`, `callAgentFunction`, `rendererFunctionResponse`,
  `error`.
- **Catálogo:** componentes y funciones que el renderer registra. El agente solo puede usar lo que
  está en el catálogo. Es el guardrail, no el código.
- **Data binding:** `@path` y `@call`; `sendDataModel` devuelve el estado de la superficie junto a
  la acción.
- **Transporte:** agnóstico. AG-UI, A2A, MCP, SSE + JSON-RPC, WebSocket o REST.
- **Renderers:** React, Lit, Angular, Flutter, SwiftUI, Jetpack Compose y comunitarios (Svelte, Vue,
  TUI).

No es un framework de UI ni un sistema de plugins: es un contrato de composición y de eventos.

---

## 4. Arquitectura propuesta

```text
Plugin de host ──► registra superficie/acción en el host
Agente ──► tool render_ui (mensajes A2UI) ──► host valida contra catálogo
                                              │
                                              ▼
                                        SSE / stream
                                              │
                                              ▼
                                        Renderer A2UI
                                              │
                                        usuario interactúa
                                              │
                                              ▼
                                        action (POST)
                                              │
                                              ▼
                                   host ──► tool / aprobación ──► agente
```

Piezas propuestas:

- **`@rorqual/a2ui` (host):** tipos, validación de mensajes, catálogo, compilador y tool
  `render_ui`. No conoce el renderer.
- **`@rorqual/a2ui-renderer` (cliente):** renderer y catálogo base. Es código del producto, no un
  plugin.
- **Servicio `ui`:** los plugins registran superficies, acciones y, si se permite, catálogos. El
  agente los descubre como descubre una tool.
- **Acciones:** vuelven al host y se traducen a llamadas de tool; pasan por la autorización y la
  aprobación de siempre. La UI no es un canal para saltarse la política.
- **Transporte:** SSE para el stream (Rorqual ya lo tiene) y POST para acciones. A2UI no impone otro
  transporte.

La UI clásica (sesiones, ajustes, aprobaciones) puede convivir con las superficies A2UI. No hay que
reescribirla para empezar.

---

## 5. El catálogo como frontera de confianza

El catálogo es la pieza que hace que la propuesta sea segura:

- El agente solo puede componer componentes y funciones registrados.
- El renderer valida la superficie contra el catálogo antes de dibujar.
- Un componente desconocido se rechaza; no se interpreta HTML ni se evalúa JS.
- La aprobación de un plugin que aporta UI cubre su catálogo y sus acciones; la aprobación de una
  acción concreta sigue siendo la de la tool que invoca.

El límite honesto: **el catálogo declara componentes, pero alguien tiene que implementarlos**. Un
componente nuevo exige código en el renderer (producto) o código de cliente del plugin (y vuelves al
problema de DSH). La vía segura es un catálogo base del producto; los plugins aportan superficies y
acciones, no componentes nuevos. Si se permite un catálogo de plugin, el renderer debe registrar su
implementación y la aprobación debe cubrirla.

---

## 6. Plugins y superficies

Un plugin de host podría declarar:

```ts
interface UiContribution {
  readonly id: string
  readonly surfaces: readonly SurfaceSpec[]
  readonly actions: readonly ActionSpec[]
  readonly catalog?: string
}
```

- **Superficie:** una plantilla A2UI con su data model. El agente la instancia o la compone con
  otras.
- **Acción:** un nombre estable que el renderer puede enviar; el host la mapea a una tool con su
  política.
- **Catálogo:** opcional y, en la primera etapa, restringido al producto.

El plugin no trae UI code; trae declaraciones. El agente decide qué dibujar dentro de lo declarado.

---

## 7. Transporte y SPA/MPA

A2UI es transport-agnostic. A nivel de protocolo, SPA y MPA dan igual: el renderer recibe mensajes y
envía acciones. La diferencia práctica es el estado:

- **SPA o renderer persistente:** conserva las superficies y el streaming sin rehidratar. Es lo
  natural para una sesión de agente.
- **MPA:** cada navegación pierde las superficies; hay que recrearlas o rehidratarlas desde el host.

Por eso la propuesta favorece un renderer persistente, aunque no obliga a una SPA.

---

## 8. Qué resuelve

- **Confianza:** no hay código de UI de terceros en la página; hay componentes registrados.
- **Portabilidad:** el mismo catálogo se renderiza en web, móvil, escritorio o TUI.
- **Plugins:** la UI se vuelve declarativa; el plugin sigue siendo de host.
- **UI generativa:** el agente responde con interfaces, no solo texto.
- **Transporte:** SSE ya existe; no hay que inventar un RPC nuevo.
- **Aprobación:** el catálogo y las acciones son revisables; el diff es legible.

---

## 9. Qué no resuelve

- **Implementar componentes.** El catálogo es un contrato; el renderer necesita el componente.
- **UI compleja.** Un editor de código, un canvas o un drag&drop rico no se expresan solo con
  componentes declarativos. A2UI tiene funciones y componentes custom, pero la lógica vive en el
  renderer o en el agente.
- **Estado y versionado.** Una superficie vive en el renderer; si el catálogo cambia, las
  superficies viejas pueden romperse.
- **Seguridad de las acciones.** El catálogo limita qué se dibuja, no qué se ejecuta. La
  autorización sigue siendo la de la tool.
- **Plugins de UI con código.** Si un plugin necesita un componente nuevo, o el producto lo
  implementa o el plugin trae código de cliente.
- **A2UI en el núcleo.** El núcleo no debe conocer A2UI; es una capacidad de presentación.

---

## 10. Comparación con DSH

DSH pluginiza la UI: los bundles de cliente aportan código React, slots y HMR, y el agente puede
instalar bundles que cambian la interfaz. Es más potente para UI rica y más peligroso: el código de
terceros corre en la página. A2UI es lo contrario: menos potente para UI rica, más seguro y
portable, porque el agente solo compone.

No son la misma categoría. DSH pluginiza la UI; A2UI declara la UI. Para Rorqual, A2UI encaja mejor
con la dirección de plugins de host y con la portabilidad. Copiar el modelo de DSH obligaría a
aceptar su postura de confianza y su acoplamiento al navegador.

---

## 11. Relación con la pluginización

Para leer esta sección: **nivel 2** significa plugins de host con el perfil como unidad de
despliegue y aprobación humana; **nivel 3** significa composición de plugins declarativa, con el
perfil como lista y los modos como plugins. Ninguno de los dos está decidido en este documento.

- **Nivel 2 (plugins de host, perfil, aprobación):** no necesita A2UI. La UI puede seguir clásica y
  añadir una vista de extensiones. A2UI sería una idea para después.
- **Nivel 3 (todo es plugin, dirección no comprometida):** A2UI es una pieza natural. El catálogo es
  la composición de UI; el renderer es el producto; los plugins aportan superficies y acciones.
- **Independencia:** A2UI se puede prototipar con la API actual, sin esperar al nivel 3. Eso permite
  validar la idea sin comprometer la arquitectura de plugins.

---

## 12. Prototipo mínimo, si se decide validar

No es un plan; es un experimento acotado para decidir si la idea merece una fase.

1. Renderer A2UI mínimo (Lit o vanilla) en una página aparte.
2. Catálogo base de 6–8 componentes: texto, botón, tarjeta, lista, formulario, tabla.
3. Canal SSE para el stream y POST para acciones.
4. Tool `render_ui` en una sesión: el agente crea una superficie con la lista de mensajes y una
   tarjeta de aprobación.
5. Criterios de éxito: crear, actualizar y borrar una superficie; una acción vuelve al host y se
   ejecuta con la aprobación de siempre; el catálogo rechaza un componente no registrado; la UI
   clásica sigue funcionando.
6. Criterio de descarte: si la UI compleja que el producto necesita no se puede expresar sin código
   de cliente, A2UI no sustituye al modelo de DSH; solo lo complementa.

---

## 13. Preguntas abiertas

1. ¿A2UI para toda la UI o solo para superficies generadas y contribuciones de plugins?
2. ¿Los plugins pueden aportar componentes nuevos o solo superficies y acciones sobre el catálogo
   base?
3. ¿Qué renderer: React, Lit o vanilla? ¿Se acepta build y dependencias en el cliente?
4. ¿SSE + POST o WebSocket?
5. ¿Cómo se aprueba una superficie o una acción? ¿La aprobación del plugin cubre el catálogo y las
   acciones?
6. ¿Cómo se versiona el catálogo para que las superficies viejas no se rompan?
7. ¿Qué pasa con la UI actual: convivencia o reescritura?

---

## 14. No objetivos

- Reescribir toda la UI ahora.
- Plugins de cliente con código arbitrario.
- Sustituir la API por A2UI.
- Meter A2UI en el núcleo o en Stroma.
- Elegir un renderer definitivo antes del prototipo.
- Prometer A2UI en CLI o TUI en la primera etapa.

---

## 15. Evidencia

A2UI:

- [Especificación v1.0](https://a2ui.org/specification/v1.0-a2ui/).
- [Quickstart](https://a2ui.org/quickstart/).
- [Conceptos: mensajes, catálogos, data binding, acciones](https://a2ui.org/concepts/overview/).

Rorqual:

- [`README.md`](../README.md) — el cliente web es estático y sin build.
- [`docs/guia-uso.md`](guia-uso.md) — REST + SSE, modos `serve` y `web`, y token.
- [`docs/lanzador.md`](lanzador.md) — modos y puertos.
- [`docs/modelo-extensiones.md`](modelo-extensiones.md) — artefactos, perfil y aprobación.
- [`docs/plugin-first.md`](plugin-first.md) — qué es un plugin y qué queda en el núcleo.

DSH (contraste):

- [`packages/client/`](../research/deepseek-harness/packages/client/) — plugins de cliente, slots y
  HMR.
- [`packages/extensions/`](../research/deepseek-harness/packages/extensions/) — runner dinámico y
  mitad cliente.
- [`plugin-manager`](../research/deepseek-harness/packages/boot/plugin-manager/README.md) — bundles
  y aprobación.
