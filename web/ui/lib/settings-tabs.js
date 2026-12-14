/**
 * Alias compatible de `createTabs` para la ventana de Ajustes (`@rorqual/webui`).
 *
 * La implementación general vive en `./tabs.js`; este módulo se conserva para no romper la ruta
 * `/lib/settings-tabs.js` en clientes existentes.
 */
export { createTabs as createSettingsTabs } from "./tabs.js"
