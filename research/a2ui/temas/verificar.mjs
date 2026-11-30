#!/usr/bin/env node
/* Valida el contrato de temas contra sus invariantes.
 *
 * Uso:  node verificar.mjs
 *
 * Comprueba estructura, metadata, formato de color, contraste y que el CSS
 * generado coincida con los tokens declarados en temas.js.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));

global.window = globalThis;
vm.runInThisContext(fs.readFileSync(path.join(dir, "temas.js"), "utf8"), { filename: "temas.js" });

const T = globalThis.RORQUAL_TEMAS;
const errors = [];
const check = (ok, message) => {
  if (!ok) errors.push(message);
};

function rgb(hex) {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}
function linear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function lum(hex) {
  const [r, g, b] = rgb(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const la = lum(a);
  const lb = lum(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

const EXPECTED = ["classic", "zenbones", "nord", "catppuccin", "rosepine"];
const STATES = ["danger", "warning", "success"];

check(T && T.contract === 2, "contract debe ser 2");
check(typeof T?.version === "string" && /^\d+\.\d+\.\d+$/.test(T.version), "version debe ser semver");
check(Array.isArray(T?.roles) && T.roles.length === 18, "roles debe tener 18 entradas");
check(new Set(T?.roles).size === 18, "roles no debe repetir");
check(Array.isArray(T?.themes) && T.themes.length === EXPECTED.length, "deben ser 5 temas");
check(JSON.stringify(T?.themes?.map((t) => t.id)) === JSON.stringify(EXPECTED), "ids o orden de temas inesperado");

const css = fs.readFileSync(path.join(dir, "temas.css"), "utf8");
const kit = fs.readFileSync(path.join(dir, "../kit/index.html"), "utf8");

for (const theme of T?.themes ?? []) {
  check(typeof theme.name === "string" && theme.name.startsWith("Rorqual "), `${theme.id}: nombre inválido`);
  check(typeof theme.official === "boolean", `${theme.id}: official debe ser booleano`);
  check(theme.basedOn && typeof theme.basedOn.author === "string", `${theme.id}: falta basedOn.author`);
  check(theme.basedOn?.license === theme.license, `${theme.id}: license no coincide con basedOn`);
  check(theme.basedOn?.url === theme.url, `${theme.id}: url no coincide con basedOn`);
  check(theme.id === "classic" ? theme.official === true : theme.official === false, `${theme.id}: official inconsistente`);
  check(Array.isArray(theme.changes), `${theme.id}: changes debe ser un arreglo`);

  for (const mode of ["light", "dark"]) {
    const roles = theme.tokens?.[mode];
    check(!!roles, `${theme.id}/${mode}: faltan tokens`);
    if (!roles) continue;
    check(JSON.stringify(Object.keys(roles).sort()) === JSON.stringify([...T.roles].sort()), `${theme.id}/${mode}: roles incompletos`);

    for (const role of T.roles) {
      check(/^#[0-9a-f]{6}$/.test(roles[role] ?? ""), `${theme.id}/${mode}: ${role} no es hex minúscula`);
    }
    if (!T.roles.every((role) => /^#[0-9a-f]{6}$/.test(roles[role] ?? ""))) continue;

    check(roles.focus === roles.accent, `${theme.id}/${mode}: focus debe ser accent`);

    const text = contrast(roles.ink, roles.canvas);
    const muted = contrast(roles.muted, roles.canvas);
    const accent = contrast(roles.accent, roles.canvas);
    const button = contrast(roles["accent-ink"], roles.accent);
    const border = contrast(roles.border, roles.canvas);
    const badge = Math.min(...STATES.map((s) => contrast(roles.ink, roles[`${s}-weak`])));
    const dangerFill = contrast(roles["danger-ink"], roles.danger);
    const dangerText = contrast(roles.danger, roles.surface);

    check(text >= 4.5, `${theme.id}/${mode}: texto ${text.toFixed(2)} < 4.5`);
    check(muted >= 4.5, `${theme.id}/${mode}: tenue ${muted.toFixed(2)} < 4.5`);
    check(accent >= 4.5, `${theme.id}/${mode}: acento ${accent.toFixed(2)} < 4.5`);
    check(button >= 4.5, `${theme.id}/${mode}: botón ${button.toFixed(2)} < 4.5`);
    check(border >= 1.3, `${theme.id}/${mode}: borde ${border.toFixed(2)} < 1.3`);
    check(badge >= 4.5, `${theme.id}/${mode}: insignia ${badge.toFixed(2)} < 4.5`);
    check(dangerFill >= 4.5, `${theme.id}/${mode}: relleno de peligro ${dangerFill.toFixed(2)} < 4.5`);
    check(dangerText >= 4.5, `${theme.id}/${mode}: error ${dangerText.toFixed(2)} < 4.5`);

    const selector =
      mode === "dark"
        ? `:root[data-tema="${theme.id}"][data-theme="dark"]`
        : `:root[data-tema="${theme.id}"]:not([data-theme="dark"])`;
    const start = css.indexOf(selector);
    check(start >= 0, `${theme.id}/${mode}: falta el bloque CSS`);
    if (start >= 0) {
      const open = css.indexOf("{", start);
      const close = css.indexOf("}", open);
      const block = css.slice(open, close);
      for (const role of T.roles) {
        check(block.includes(`--${role}: ${roles[role]};`), `${theme.id}/${mode}: CSS no coincide en --${role}`);
      }
    }

    console.log(
      `${theme.id.padEnd(11)} ${mode.padEnd(5)} texto ${text.toFixed(2)} tenue ${muted.toFixed(2)} acento ${accent.toFixed(2)} botón ${button.toFixed(2)} borde ${border.toFixed(2)} relleno ${dangerFill.toFixed(2)} error ${dangerText.toFixed(2)} insignia ${badge.toFixed(2)}`
    );
  }
}

check(kit.includes('data-tema="classic"'), "el kit no declara data-tema por defecto");
check(kit.includes('href="../temas/temas.css"'), "el kit no carga temas.css");
check(kit.includes('src="../temas/temas.js"'), "el kit no carga temas.js");
check(kit.includes('id="tema"'), "el kit no tiene selector de paleta");
check(kit.includes("var(--danger-ink)"), "el kit no usa --danger-ink en el relleno de peligro");
check(kit.includes("--danger-ink:"), "el kit no declara --danger-ink en sus tokens");

if (errors.length) {
  console.error(`\n${errors.length} error(es):`);
  for (const error of errors) console.error(`  · ${error}`);
  process.exit(1);
}

const changes = T.themes.reduce((n, t) => n + t.changes.length, 0);
console.log(`\nOK · contrato ${T.contract} · tokens v${T.version} · ${T.themes.length} temas × 2 modos × ${T.roles.length} roles · ${changes} retoques`);
