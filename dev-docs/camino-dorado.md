# Camino dorado de D325

| Campo    | Valor                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------- |
| Estado   | **Vigente.** Protocolo manual de verificación de D325.                                                  |
| Ámbito   | Recorrido de `web-a2ui` en Deno, Node y Bun y evidencia del dogfooding.                                 |
| Decisión | [`decisiones.md`](decisiones.md) (D325).                                                                |
| Regla    | La verificación es manual: no se automatiza el recorrido ni se exige ejecución de pruebas desde la web. |
| Revisión | 2026-12-22.                                                                                             |

Este protocolo concreta la puerta de D325. Se cumple cuando el recorrido se completa de forma manual
en Deno, Node y Bun, con un cambio real en Rorqual y con registro de las fricciones. El modelo no es
determinista, así que el recorrido de extremo a extremo no se usa como prueba automatizada. Los
smokes existentes (`smoke:web-onboarding-cdp`, `smoke:web`, `smoke:acp`) siguen como diagnóstico
opcional y no son requisito de esta puerta.

## Antes de empezar

- Empieza cada runtime con un estado limpio de Rorqual: sin proveedores configurados ni sesiones
  previas. Así el onboarding es real y una prueba no arrastra datos del runtime anterior.
- Instala el CLI publicado y confirma su versión con `--version`. Si `master` tiene cambios sin
  publicar, la evidencia corresponde al artefacto instalado; anota la versión y repite el recorrido
  en el release siguiente si cambia el camino.
- Ejecuta el cliente desde la raíz de un checkout de Rorqual: la sesión trabaja sobre ese
  repositorio y el cambio real queda ahí. Si quieres aislar el cambio, usa un worktree o un clon.
- No se necesita navegador headless ni `.dsh`; el recorrido se hace en el navegador normal.
- P62 no es requisito de esta puerta. La allowlist de `shell` no necesita incluir el runner de
  pruebas.

## Instalación y arranque

Los comandos de instalación son los de las guías de uso. Después de instalar, ejecuta el cliente
desde la raíz de tu copia de Rorqual.

### Deno

```bash
deno install -g -n rorqual \
  --allow-env --allow-net --allow-read --allow-write --allow-run \
  jsr:@rorqual/harness-deno/bin
cd ~/rorqual
rorqual web-a2ui
```

### Node

```bash
npm install -g @rorqual/harness-node
cd ~/rorqual
rorqual web-a2ui
```

### Bun

```bash
bun add -g @rorqual/harness-node
cd ~/rorqual
rorqual-bun web-a2ui
```

Comprueba la versión con `rorqual --version` (en Bun, `rorqual-bun --version`). Los instaladores
avisan si falta el directorio de bins en el `PATH`; agrégalo antes de ejecutar. Como Deno y Node
usan el mismo nombre de bin `rorqual`, desinstala el runtime anterior antes de instalar el siguiente
o usa entornos separados. Puedes agregar `--port 0` si el puerto por defecto está ocupado. El bin
imprime la URL y un enlace de lanzamiento de un solo uso.

## Recorrido

1. **Arranque limpio y onboarding.** Abre la URL impresa en el navegador normal. Si no hay
   proveedor, el cliente debe ofrecer configurarlo desde la web. En Ajustes → Proveedores elige
   “Agregar proveedor”, completa plantilla, identificador, credencial y endpoint, pulsa “Agregar y
   conectar” y elige el modelo predeterminado. Cierra Ajustes.

2. **Modelo, modo y perfil.** El modelo queda elegido en Ajustes. Para que las aprobaciones se
   muestren, detén el servidor y edita el perfil sembrado en
   `~/.config/rorqual/profiles/a2ui/profile.json` (o en la ruta de configuración de tu home XDG):

   ```json
   {
     "v": 2,
     "plugins": [{ "id": "a2ui" }],
     "mode": "web-a2ui",
     "capabilities": { "approval": { "auto": false } }
   }
   ```

   Si el archivo todavía no existe, arranca una vez el cliente y detén el proceso para que se
   siembre. Reinicia desde la misma carpeta, abre la nueva URL, pulsa “Nueva”, elige
   `workspace-write` y crea la sesión. El perfil aplicado es `a2ui` por defecto.

3. **Tarea real.** Pide al agente que lea un archivo, aplique el cambio real y resuma el resultado
   con una superficie A2UI. Verifica streaming, tool calls, las tarjetas de aprobación con “Permitir
   una vez” o “Denegar” y al menos una superficie generada con `render_ui`.

4. **Cancelar, recargar y reiniciar.** Manda una tarea larga y pulsa “Detener”. Recarga la página y
   confirma que el historial sigue. Detén el proceso, reinicia desde la misma carpeta, abre la URL
   nueva y reabre la sesión desde la barra lateral. El historial y las superficies deben seguir.

5. **Ver los cambios desde la web.** Confirma que los tool calls de lectura y edición y el resultado
   del cambio se entienden en la interfaz sin abrir una terminal. La terminal solo se usa para
   arrancar, detener o reiniciar el servidor.

6. **Cambio real y fricciones.** Deja el cambio real en el checkout y anota cualquier error,
   bloqueo, texto confuso o paso manual que hayas necesitado.

Repite los seis pasos en Deno, Node y Bun, partiendo de un estado limpio en cada uno.

## Evidencia

Registra por runtime:

- bin y versión del CLI usados;
- resultado de cada uno de los seis pasos;
- errores exactos, respuestas HTTP y excepciones de JavaScript;
- usuario o home usado;
- archivos del cambio real y resumen del resultado;
- fricciones encontradas.

## Fuera de la puerta

- Pruebas automatizadas de extremo a extremo del recorrido.
- `smoke:web-onboarding-cdp` y los demás smokes como criterio de aceptación.
- Ejecución de pruebas desde la web.
- Resolver P62 para poder cerrar D325.
- Paridad visual, móvil o componentes A2UI que no bloqueen el recorrido.
