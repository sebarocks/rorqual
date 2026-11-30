#!/usr/bin/env node
/* Genera el contrato de temas: temas.js (datos + procedencia) y temas.css.
 *
 * Uso:  node generar.mjs
 *
 * Fuente de verdad: datos.js + motor.js. No editar los archivos generados.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));

global.window = globalThis;
for (const file of ["datos.js", "motor.js"]) {
  vm.runInThisContext(fs.readFileSync(path.join(dir, file), "utf8"), { filename: file });
}

const M = globalThis.TEMAS_MOTOR;
const ROLE_ORDER = M.ROLE_ORDER;
const data = M.buildAll();

function pick(roles) {
  const out = {};
  for (const role of ROLE_ORDER) out[role] = roles[role];
  return out;
}

const themes = data.map(({ tema, adjusted }) => {
  const changes = [];
  for (const mode of ["light", "dark"]) {
    for (const change of adjusted[mode].changes) {
      changes.push({
        mode: mode === "light" ? "claro" : "oscuro",
        role: change.role,
        from: change.from,
        to: change.to,
        delta: Number(change.delta.toFixed(4)),
        reason: change.reason
      });
    }
  }
  return {
    id: tema.id,
    name: tema.name,
    flag: tema.flag || null,
    official: tema.official,
    basedOn: tema.basedOn,
    license: tema.license,
    url: tema.url,
    sourceLabel: tema.sourceLabel,
    note: tema.note,
    tokens: {
      light: pick(adjusted.light.roles),
      dark: pick(adjusted.dark.roles)
    },
    changes
  };
});

const payload = {
  contract: 2,
  version: "2.0.0",
  roles: ROLE_ORDER,
  themes
};

const header = `/* Rorqual · contrato de temas v2 · generado por generar.mjs.
 *
 * No editar a mano. Fuente: datos.js + motor.js.
 * Cada tema declara sus 18 roles por modo y la procedencia de la paleta.
 */`;

const json = JSON.stringify(payload, null, 2)
  .split("\n")
  .map((line, i) => (i === 0 ? line : "  " + line))
  .join("\n");

const js = `${header}
(function (root) {
  root.RORQUAL_TEMAS = ${json};
})(typeof globalThis !== "undefined" ? globalThis : this);
`;

function cssBlock(theme, mode) {
  const selector =
    mode === "dark"
      ? `:root[data-tema="${theme.id}"][data-theme="dark"]`
      : `:root[data-tema="${theme.id}"]:not([data-theme="dark"])`;
  const lines = ROLE_ORDER.map((role) => `  --${role}: ${theme.tokens[mode][role]};`).join("\n");
  return `${selector} {\n${lines}\n}`;
}

const cssHeader = `/* Rorqual · contrato de temas v2 · ${themes.length} temas · generado por generar.mjs.
 *
 * Solo color por rol. Las sombras, la densidad y la tipografía las pone el kit.
 * No editar a mano: regenerar con "node generar.mjs" y validar con "node verificar.mjs".
 */`;

const css = [
  cssHeader,
  ...themes.flatMap((theme) => [
    `/* ${theme.name} · ${
      theme.official
        ? "paleta propia"
        : `derivado no oficial de ${theme.basedOn.name} · ${theme.basedOn.author} · ${theme.basedOn.license}`
    } */`,
    cssBlock(theme, "light"),
    cssBlock(theme, "dark")
  ])
].join("\n\n");

fs.writeFileSync(path.join(dir, "temas.js"), js);
fs.writeFileSync(path.join(dir, "temas.css"), css + "\n");

const changes = themes.reduce((n, t) => n + t.changes.length, 0);
console.log(`contrato v${payload.version} · ${themes.length} temas · ${ROLE_ORDER.length} roles · ${changes} retoques`);
console.log(`temas.js  ${js.length} bytes`);
console.log(`temas.css ${css.length} bytes`);
