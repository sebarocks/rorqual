# Cliente web: borrador

> **Histórico.** No comprometido; superado por [`../modo-serve.md`](../modo-serve.md). Se conserva
> como historia de la discusión del cliente.

## Metadatos

| Campo        | Valor                                                                                              |
| ------------ | -------------------------------------------------------------------------------------------------- |
| Estado       | **Histórico y no comprometido.** El roster de cliente (camino 1) no se tomó en **D180**: el cliente es producto y básico desde M19 (D181). |
| Superado por | [`modo-serve.md`](../modo-serve.md): diseño vigente de `serve` y `web`.                               |
| Ámbito       | La cara visible: shell, regiones, roster de plugins, renderizado y extensiones de cliente.         |
| No toca      | Servidor, transporte HTTP/SSE y modelo de sesión. Solo describe lo que el cliente esperaría.       |
| Evidencia    | Lectura del cliente actual y de DSH/OpenCode. Sin prototipo.                         |

---

## 1. Punto de partida

El cliente actual se retira: no arranca (falta `web/lib/streaming.js` en los mapas de assets) y su
smoke está roto. Este documento no lo arregla; describe el siguiente, que se escribirá **después**
de que `serve` quede como dice [`serve-plugin-first.md`](../serve-plugin-first.md).

Lo que **no** se reescribe es el transporte: la reanudación con `lastSeq`/`since`, el transcript
canónico de `run.message`, el texto en vuelo de `run.delta` y las aprobaciones de un solo uso ya
están bien y sobreviven. Se reescribe la presentación.

## 2. Principios

1. **El shell es producto, no plugin.** Como en DSH, el frontend es ensamblaje y no se configura por
   fila. Lo extensible son las regiones y lo que se monta en ellas.
2. **La UI por defecto son los primeros plugins.** Markdown, diffs, tarjetas de tool y aprobaciones
   se escriben contra el mismo contrato que usa un tercero, no como ramas del shell.
3. **Sin build.** Módulos ES servidos por el host; nada de JSX, bundler ni CSS modules. Un plugin de
   cliente es un módulo que el navegador importa.
4. **El contrato viene del servidor.** Vista de sesión, eventos y roster. El cliente no inventa
   estado del agente.
5. **Confianza por instalación.** El código del plugin corre en la página, en el mismo realm, sin
   fence (descartado). La aprobación es la barrera; el reporte de capacidades informa.

## 3. Regiones

Propuesta, no cerrada. Un plugin declara en qué región se monta y qué props recibe.

| Región                | Qué se monta                     | Recibe                           |
| --------------------- | -------------------------------- | -------------------------------- |
| `shell.top`           | Indicadores, acciones globales   | sesión activa, estado del stream |
| `sidebar.above`       | Acciones de sesiones             | lista de sesiones, selección     |
| `sidebar.below`       | Paneles auxiliares (uso, reglas) | detalle de la sesión activa      |
| `conversation.header` | Contexto del turno               | sesión, uso, compactación        |
| `message.actions`     | Copiar, citar, feedback          | item del transcript              |
| `tool.card`           | Tarjeta por tool                 | llamada, resultado, estado       |
| `tool.detail`         | Detalle expandido                | llamada, resultado, metadatos    |
| `approval.panel`      | Detalle de la solicitud          | `ApprovalRequest` y capacidades  |
| `composer.above`      | Banners, cola, contexto          | run activo, borrador             |
| `composer.actions`    | Botones junto a Enviar           | sesión, run                      |
| `status.bar`          | Estado de conexión y de run      | `connection`, `run`, `usage`     |

Un plugin ocupa una región; no reemplaza el shell. El orden dentro de una región se declara y es
estable.

## 4. El roster

El host sirve un manifiesto construido por la composición (o por el contexto de perfil, cuando el
plan de `serve` lo habilite):

```json
{ "rev": "...", "plugins": [{ "id": "...", "url": "/plugins/<id>/client.js", "inject": ["..."] }] }
```

El shell lo carga, resuelve `inject` y monta cada plugin. El host no ejecuta nada: solo sirve
archivos. Esto sustituye al mapa fijo de assets triplicado que hay hoy.

Sin manifiesto no hay plugins de cliente: el cliente funciona con el shell y los built-ins.

## 5. La UI por defecto como plugins

Estos son los primeros ocupantes del contrato, y por eso el contrato se valida con ellos:

- **Markdown** en los mensajes, con escape por construcción.
- **Código** con resaltado acotado, sin dependencias.
- **Diff** para resultados de escritura y edición.
- **ANSI/terminal** para `bash` y `run_command`.
- **Tarjeta de tool** genérica como fallback, siempre disponible.
- **Aprobaciones** con `kind`, `summary`, detalle y capacidades declaradas.
- **Sesiones, composer, uso y estado** como paneles del shell.

Si alguno se escribe como plugin, un tercero puede reemplazarlo; si no, el contrato no sirve.

## 6. Contrato de un plugin de cliente

- Exporta `mount(ctx)` y, opcionalmente, `unmount()`.
- Recibe `container` (su región), `props` (datos del contrato) y servicios del shell (`api`,
  `events`, `state`, `approve`, `openSession`).
- Devuelve datos a través de esos servicios; no muta el estado del shell ni el DOM de otras
  regiones.
- No puede saltarse la aprobación: las acciones vuelven al host por las rutas de siempre.
- Su código es de confianza una vez instalado: mismo realm, sin contención.

## 7. Seguridad y confianza

Un plugin de cliente malicioso controla la página. No hay fence y no se va a prometer. Lo único
honesto es que la instalación sea explícita: la aprobación muestra qué regiones ocupa y el reporte
de capacidades, aunque el navegador no pueda aplicarlas. El cliente no es un canal para saltarse la
política del host.

## 8. Ideas no comprometidas

- Exportar la sesión a un HTML autocontenido (modelo de pi).
- Búsqueda en el transcript, enlaces directos `#/s/<id>`, atajos y paleta.
- Adjuntos e imágenes (requiere contrato del servidor).
- Tema claro y varios idiomas.
- A2UI como capa generativa: idea aparte, en [`a2ui/ui-generativa.md`](../a2ui/ui-generativa.md).

Nada de esto entra en el primer corte.

## 9. Preguntas abiertas

1. ¿Los built-ins son plugins reemplazables o internos del shell?
2. ¿El roster es por perfil, por sesión o global del despliegue?
3. ¿Cómo se versiona un plugin de cliente y qué pasa si rompe el shell?
4. ¿Puede un plugin ocupar la misma región que otro y con qué orden?
5. ¿Un plugin se sirve como archivo del artefacto, como paquete, o ambos?
6. ¿El cliente debe funcionar sin extensiones, solo con shell y built-ins? (Debe.)
7. ¿Qué pasa al recargar con un run vivo? (El transporte ya lo resuelve; la UI debe no perderlo.)

## 10. Relación

- **[`serve-plugin-first.md`](../serve-plugin-first.md):** define el contrato de superficie y el roster
  que este documento consume.
- **D131 / [`plugin-first.md`](../plugin-first.md):** el cliente es presentación; la directriz aplica
  la misma regla que en el servidor.
- **DSH:** el modelo de roster, regiones y shell es suyo; se copia la forma, no el build ni la
  postura de confianza.
- **pi:** el export HTML es una idea de artefacto compatible con un cliente sin build.
