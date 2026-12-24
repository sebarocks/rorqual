# Versiones y migración

Guía de cambios de compatibilidad y migración entre releases de Rorqual. El detalle técnico por
release está en [`../CHANGELOG.md`](../CHANGELOG.md).

## Superficies y versionado

La política de compatibilidad distingue tres superficies:

| Superficie                    | Qué incluye                                                                                                                                                                                                                     | Política                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Núcleo estable**            | La librería publicada (`@rorqual/stroma`, `@rorqual/harness` y, cuando exista, `@rorqual/harness/agent`, los paquetes de plataforma, `@rorqual/providers` y `@rorqual/sandbox`) y los formatos persistentes de sesión y perfil. | Un `PATCH` es compatible. Una ruptura exige `MINOR`, aviso, documentación y migración cuando toque datos.                                                 |
| **Superficies de aplicación** | CLI, API HTTP/SSE, ACP y clientes web.                                                                                                                                                                                          | Conservan la política de compatibilidad de su superficie documentada; no forman parte del núcleo estable del SDK.                                         |
| **En evolución**              | El contrato y el kit A2UI y los subpaths de `@rorqual/webui`.                                                                                                                                                                   | Pueden cambiar con más frecuencia. Los cambios que afectan a consumidores se anuncian y se documentan, pero no se promete estabilidad de SDK sobre ellos. |

Todos los paquetes publicados de la familia comparten versión y se publican juntos; no hay versiones
independientes por paquete. La serie `0.MINOR.PATCH` sigue siendo el marco de trabajo y no hay una
fecha fijada para cambiar de esquema.

## De `0.2.2` a `0.3.0`

### Recorte de paneles de Ajustes en `@rorqual/webui` (rupturista)

`@rorqual/webui` se acota a primitivas gráficas mínimas (`.rq-*`), sistema de diseño/temas v2,
cliente headless (`@rorqual/webui/client`), Markdown opt-in y `createTabs` en
`@rorqual/webui/widgets`. Los paneles específicos de Ajustes salen del paquete y pasan a vivir en
cada cliente (`@rorqual/web-a2ui` y `@rorqual/web-basic`):

- **Eliminados de `@rorqual/webui/widgets`:** `createProviderPanel`, `providerDefaultReady`,
  `providerErrorMessage`, `renderThemePanel` y `createSettingsTabs` (reemplazar `createSettingsTabs`
  por `createTabs`).
- **Eliminados de `/lib/*` en `@rorqual/webui`:** `/lib/provider-panel.js`,
  `/lib/provider-settings.css`, `/lib/theme-settings.js`, `/lib/theme-settings.css`,
  `/lib/settings-window.css` y `/lib/settings-tabs.js`.
- **`@rorqual/webui/themes`** conserva `themeSourceLabel`, `activeThemeSummary`, `THEME_ROLES` y
  `THEME_IDS` sin cambios; `model-catalog.js` deja de re-exportar `createProviderPanel`.

No afecta a usuarios del CLI ni a datos persistentes.

### `--execution-mode` también fija el techo de ejecución

Anteriormente `--execution-mode` solo fijaba el default de las sesiones nuevas: un cliente
autenticado podía crear una sesión con un modo mayor. Ahora, si no se indica `--max-execution-mode`,
el techo del despliegue es el modo de ejecución resuelto. Arrancar con `--execution-mode read-only`
o `--execution-mode workspace-write` rechaza las peticiones explícitas que lo superan con
`403 mode_exceeds_ceiling` y bloquea las sesiones existentes con un modo mayor, sin modificar su
`.jsonl`.

- Sin flags el default sigue siendo `full` y no cambia nada.
- Para mantener un default bajo y permitir modos superiores, indica un techo explícito:
  `--execution-mode workspace-write --max-execution-mode full`.
- Un `--execution-mode` explícito por encima de `--max-execution-mode` es un error de uso con
  salida 2.
- Los modos por encima del techo aparecen con `available: false` en `GET /execution-modes`, que
  publica además el campo `ceiling`.

El formato de sesión no cambia y no hay migración de datos.

## De `0.2.1` a `0.2.2`

### Permisos portables del CLI en Deno

Desde `0.2.2`, la instalación global del CLI usa las cinco categorías de permisos
(`--allow-env --allow-net --allow-read --allow-write --allow-run`) en vez de listas fijas de rutas y
binarios. Si ya tenías una instalación global, reinstálala con el comando de
[`uso-deno.md`](uso-deno.md#instalación-global); los datos existentes no cambian.

## De `0.1.x` a `0.2.0`

### 1. Clientes web incluidos en el CLI

En `0.1.x`, `@rorqual/web-basic` y `@rorqual/web-a2ui` se instalaban por separado como addons
opcionales. A partir de `0.2.0` vienen incluidos directamente en `@rorqual/harness-deno` y
`@rorqual/harness-node`, y los assets compartidos viven en `@rorqual/webui`.

- **Si instalaste el CLI de forma global:** actualiza solo el paquete del arnés y retira las
  instalaciones globales separadas de `@rorqual/web-basic`, `@rorqual/web-a2ui` y el cierre manual
  que hacía falta en npm:

  ```bash
  # Node
  npm uninstall -g @rorqual/web-basic @rorqual/web-a2ui @rorqual/harness @rorqual/launcher @rorqual/stroma
  npm install -g @rorqual/harness-node

  # Bun
  bun remove -g @rorqual/web-basic @rorqual/web-a2ui
  bun add -g @rorqual/harness-node

  # Deno (reinstala la versión y fija los permisos portables actuales)
  deno install -g -f -n rorqual \
    --allow-env --allow-net --allow-read --allow-write --allow-run \
    jsr:@rorqual/harness-deno/bin
  ```

- **Si usas `@rorqual/harness` como librería:** sigue sin depender de ningún paquete web.
- **API retirada:** se retiran el descubrimiento dinámico de addons (`discoverAddons`,
  `WEB_ADDON_SPECS`, `mergeModes`) y el export `mode` de `@rorqual/web-basic` y `@rorqual/web-a2ui`.
  Los dos paquetes pasan a exportar únicamente sus assets estáticos (`assets`, `WebAsset`,
  `version`).

### 2. Directorios XDG y migración desde `~/.rorqual`

En `0.1.x`, todo el estado vivía bajo `~/.rorqual`. A partir de `0.2.0`, las instalaciones nuevas
separan configuración, datos y caché según XDG Base Directory (y `%APPDATA%` / `%LOCALAPPDATA%` en
Windows):

- **Configuración** (`~/.config/rorqual`): `profiles/`, `credentials.json`, `providers.json`,
  `AGENTS.md`.
- **Datos** (`~/.local/share/rorqual`): `sessions/`, `extensions/`, `rules/`, `skills/`.
- **Caché** (`~/.cache/rorqual`): `providers/<id>/models.json`.

**Tus datos de `0.1.x` no se pierden ni se mueven en silencio:**

1. Si ya tienes `~/.rorqual` con datos y todavía no existe ningún directorio XDG de Rorqual, `0.2.0`
   sigue usando `~/.rorqual` e imprime un aviso en `stderr`.
2. Cuando quieras pasar a XDG, revisa primero el plan y luego ejecuta la migración:

   ```bash
   rorqual migrate-home --dry-run
   rorqual migrate-home
   ```

3. `migrate-home` copia cada entrada conocida a su raíz XDG, falla sin escribir nada si detecta
   colisiones en el destino y conserva `~/.rorqual` intacto como respaldo hasta que decidas
   borrarlo.
4. Si prefieres un solo directorio en lugar de XDG, fija `RORQUAL_HOME=/ruta/deseada`: prevalece
   sobre todas las raíces.
