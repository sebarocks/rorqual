# API pública y contratos del SDK

| Campo        | Valor                                                                                                                                                                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Propuesta no comprometida.** No hay plan aprobado ni `D`; no se implementa ahora.                                                                                                                                                                  |
| Origen       | Posicionamiento SDK/harness-first (D325) y revisión de la superficie que hoy publica `@rorqual/harness`: un módulo raíz amplio, un subpath `./agent` decidido en D314 que todavía no existe y ausencia de una referencia curada de embebido.         |
| Ámbito       | Mapa de API pública, fachada `createAgent`, división de `contracts.ts` por dominio, documentación de API y prueba de contrato de exports.                                                                                                            |
| Decisiones   | Ninguna. Preguntas abiertas: **API1–API4**.                                                                                                                                                                                                          |
| Evidencia    | [`contracts.ts`](../../rorqual/src/contracts.ts), [`sessions.ts`](../../rorqual/src/sessions.ts), [`mod.ts`](../../rorqual/mod.ts), [`sdk.md`](sdk.md), [`decisiones.md`](../decisiones.md) (D314 y D325), [`metodologia.md`](../metodologia.md) §8. |
| Verificación | No aplica: no hay código.                                                                                                                                                                                                                            |

Hay dos problemas distintos y conviene no mezclarlos: el tamaño de `contracts.ts` complica el
mantenimiento, pero lo que frena a un consumidor es que **no existe una API pública delimitada y
documentada**. `@rorqual/harness` reexporta una superficie amplia y el consumidor no puede saber qué
parte es estable, cuál es interna y cómo se usa para embeber un agente.

La brecha es concreta: D314 decidió que `createAgent` viviera en `@rorqual/harness/agent`, pero ese
subpath y la fachada no existen todavía en el código; SDK-2, SDK-4, SDK-5 y SDK-7 siguen abiertas en
[`sdk.md`](sdk.md).

Esta nota propone el orden para cerrar esa brecha sin convertir la API pública en una copia de todo
el árbol interno.

---

## 1. API pública frente a contratos internos

La división que importa no es la de archivos, sino la de promesas:

| Capa                      | Qué incluye                                                                   | Qué promete                                                                |
| ------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **API pública del SDK**   | Conjunto pequeño de exports, con ejemplos y tipos pensados para el consumidor | Estabilidad y compatibilidad según D326; se documenta en `docs/` y en JSR. |
| **Contratos internos**    | Servicios, puertos y componentes que el código necesita compartir             | Sin promesa pública; pueden cambiar sin más ceremonia.                     |
| **Contratos por dominio** | División interna de `contracts.ts` en módulos                                 | Refactor sin cambio de comportamiento.                                     |

Un export que el proyecto necesita internamente no es por eso API pública. Si el consumidor no tiene
que conocerlo para crear y ejecutar un agente, no debería aparecer como superficie documentada.

---

## 2. Orden propuesto

1. **Mapa de API pública.** Fijar qué paquetes, subpaths y símbolos entran en la API pública del SDK
   y cuáles quedan internos. El mapa no es una lista exhaustiva de todos los exports: es la frontera
   de lo que se promete. En el núcleo inicial estarían `@rorqual/harness` y el futuro
   `@rorqual/harness/agent`, con las dependencias que el consumidor necesita para aportar su `Llm`,
   sus tools, su `Platform` y su política.
2. **Fachada `createAgent`.** Implementar el subpath `@rorqual/harness/agent` decidido en D314 y
   resolver con ella las preguntas SDK-2, SDK-4, SDK-5 y SDK-7. Es el primer caso real de consumidor de la API
   pública: si no se puede usar la fachada, el mapa todavía no está cerrado.
3. **Dividir `contracts.ts` por dominio** —agente, LLM, tools, sesiones, aprobación, contención,
   eventos, plataforma y capacidades—, manteniendo temporalmente un `contracts.ts` que reexporta
   para no romper las importaciones internas. El refactor no cambia comportamiento ni serialización.
   No se toca `sessions.ts` solo por su tamaño; puede seguir siendo un archivo grande mientras no
   impida una API pública clara o una modificación concreta.
4. **Documentación de API.** Añadir una referencia curada en `docs/` con ejemplos de embebido: crear
   un agente, aportar `Llm`, tools, sesión, aprobación y `Platform`, ciclos de vida y `dispose`,
   modelo de errores y subpaths por runtime. JSR puede quedar para la firma exhaustiva; la guía
   curada explica el uso y enlaza a ella.
5. **Prueba de contrato de API.** Fijar el conjunto de exports públicos y sus tipos esperados para
   que un cambio accidental de firma no pase sin actualizar documentación o aviso de compatibilidad.
   La prueba debe comprobar la superficie pública, no los contratos internos.

El orden no es arbitrario: dividir `contracts.ts` antes de decidir el mapa produce una
reorganización interna que no resuelve el problema del consumidor. La fachada y el mapa obligan a
decidir qué parte del archivo es realmente pública.

---

## 3. Preguntas abiertas

### API1 — ¿Cuál es el mapa exacto de la API pública?

¿Qué exports de `@rorqual/harness` se prometen y cuáles quedan internos? ¿Basta con el módulo raíz y
`./agent`, o hay más subpaths que un consumidor debe importar? El mapa debe distinguir lo que se
documenta como SDK de lo que solo comparten los paquetes del repositorio.

### API2 — ¿La fachada `createAgent` absorbe las preguntas SDK-2, SDK-4, SDK-5 y SDK-7?

¿La implementación de `createAgent` se hace resolviendo esas preguntas en el mismo trabajo, o la
fachada sale con un alcance mínimo y las preguntas siguen en [`sdk.md`](sdk.md)? Conviene que el
primer consumidor de la API pública sea la fachada y no una API que después haya que reorganizar.

### API3 — ¿Dónde vive la referencia de API pública?

¿Una guía curada en `docs/` con enlaces a la documentación automática de JSR, o solo la página
generada por JSR? La propuesta recomienda `docs/` para el recorrido de embebido y JSR para la firma
exhaustiva. También queda por decidir si la referencia lleva ejemplos ejecutables.

### API4 — ¿La prueba de contrato de API bloquea `verify` o solo el release?

La prueba es barata y debería correr en cada cambio si el mecanismo de exportación es estable; si
necesita herramientas externas, puede quedar en la verificación de release. Debe fallar cuando
cambia la superficie pública, no cuando se mueve un tipo interno.

---

## 4. Criterios si se aprueba

- Existe un mapa de API pública escrito, con los paquetes, subpaths y símbolos que se prometen.
- `@rorqual/harness/agent` existe, exporta `createAgent` y compila en Deno, Node y Bun.
- `contracts.ts` queda dividido por dominio con un barrel de compatibilidad; `deno task verify` sale
  en 0 y no cambia comportamiento ni formato.
- Hay una guía de embebido en `docs/` con al menos un ejemplo completo, y la referencia de JSR queda
  enlazada.
- La prueba de contrato de API detecta un cambio de export o de firma pública no declarado.
- Ningún contrato interno se convierte en API pública solo porque otro paquete del repo lo necesite.

---

## 5. Fuera de alcance

- Documentar todos los tipos internos o convertir cada export del repositorio en API pública.
- Prometer estabilidad de A2UI o de `@rorqual/webui`; esas superficies siguen en evolución según
  D326.
- Reescribir la implementación de los servicios o cambiar el formato de sesión.
- Un cliente HTTP, un protocolo remoto o un generador de SDK distintos de la librería ya publicada.
- Dividir `sessions.ts` u otros archivos por su tamaño sin una razón de contrato o de uso.

---

## 6. Coste y riesgos

- **Coste.** Mediano: mapa de API, fachada `createAgent`, refactor mecánico de `contracts.ts` con
  tests, guía de embebido y prueba de exports. La mayor parte del coste está en decidir la
  superficie pública, no en mover archivos.
- **Riesgos.**
  - **Congelar la superficie equivocada:** documentar como estable un export que después estorba.
    Mitigación: empezar por el recorrido real de `createAgent` y mantener el resto como interno.
  - **Ruido en el refactor:** importaciones internas rotas o revisión enorme. Mitigación: barrel de
    reexportación y cambios sin comportamiento en un corte propio.
  - **Deriva entre documentos y exports:** la guía promete algo que la API ya no ofrece. Mitigación:
    prueba de contrato de API y revisión de la guía en cada cambio de superficie.
  - **Convertir el SDK en una copia del harness completo:** exponer todo el árbol porque “alguien
    podría necesitarlo”. Mitigación: la API pública se define por consumidores reales y ejemplos.

---

## 7. Relación

- [`sdk.md`](sdk.md) — D314 y las preguntas SDK-2, SDK-4, SDK-5 y SDK-7 sobre la fachada `createAgent`.
- [`../decisiones.md`](../decisiones.md) — D325 (SDK-first y camino dorado) y D326 (núcleo estable y
  versionado en bloque).
- [`../metodologia.md`](../metodologia.md) — compatibilidad, deprecación y superficies públicas.
- [`../deuda.md`](../deuda.md) — deuda del registro que pueda abrir o cerrar este trabajo.
