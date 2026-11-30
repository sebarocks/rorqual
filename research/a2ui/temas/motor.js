/* Cinco temas para el kit · motor
 *
 * Cada tema parte de su paleta publicada ("Original") y recibe solo los ajustes
 * mínimos para cumplir el contrato de 18 roles:
 *   - tenue y acento: si no llegan a 4,5:1 sobre el lienzo, se mueve la
 *     luminosidad (o se usa otro paso publicado, como subtext1 de Catppuccin);
 *   - peligro como texto: si no llega a 4,5:1 sobre la superficie, se mueve la
 *     luminosidad; el relleno sólido usa --danger-ink, derivada por contraste;
 *   - borde: si no llega a 1,3:1, se reemplaza por un borde estructural a 1,35:1;
 *   - insignias: la tinta es --ink sobre el tinte del estado; el color vive en
 *     el fondo, no en el texto.
 *
 * Sin rampas externas: el color es el de cada familia.
 */
(function () {
  "use strict";

  var D = window.TEMAS_DATOS;

  /* ---------- espacio de color ---------------------------------------- */

  function hexToRgb(hex) {
    var h = String(hex).trim().replace(/^#/, "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }

  function rgbToHex(rgb) {
    return (
      "#" +
      rgb
        .map(function (v) {
          var c = Math.round(Math.min(1, Math.max(0, v)) * 255);
          return (c < 16 ? "0" : "") + c.toString(16);
        })
        .join("")
    );
  }

  function toLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function toGamma(c) {
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }

  function rgbToOklab(rgb) {
    var R = toLinear(rgb[0]),
      G = toLinear(rgb[1]),
      B = toLinear(rgb[2]);
    var l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    var m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    var s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return {
      L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
    };
  }

  function oklabToLinear(lab) {
    var l = lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b;
    var m = lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b;
    var s = lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b;
    var l3 = l * l * l,
      m3 = m * m * m,
      s3 = s * s * s;
    return [
      4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
      -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
      -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3
    ];
  }

  function inGamut(lin) {
    return lin.every(function (v) {
      return v >= -0.0001 && v <= 1.0001;
    });
  }

  function oklabToHex(lab) {
    var lin = oklabToLinear(lab);
    if (!inGamut(lin)) {
      var lo = 0,
        hi = 1,
        mid = 0;
      for (var i = 0; i < 26; i++) {
        mid = (lo + hi) / 2;
        lin = oklabToLinear({ L: lab.L, a: lab.a * mid, b: lab.b * mid });
        if (inGamut(lin)) lo = mid;
        else hi = mid;
      }
      lin = oklabToLinear({ L: lab.L, a: lab.a * lo, b: lab.b * lo });
    }
    return rgbToHex(lin.map(toGamma));
  }

  function toOklch(hex) {
    var lab = rgbToOklab(hexToRgb(hex));
    return { L: lab.L, C: Math.sqrt(lab.a * lab.a + lab.b * lab.b), h: Math.atan2(lab.b, lab.a) };
  }

  function fromOklch(lch) {
    var L = Math.min(1, Math.max(0, lch.L));
    return oklabToHex({ L: L, a: Math.cos(lch.h) * lch.C, b: Math.sin(lch.h) * lch.C });
  }

  function mix(hexA, hexB, t) {
    var A = rgbToOklab(hexToRgb(hexA)),
      B = rgbToOklab(hexToRgb(hexB));
    return oklabToHex({
      L: A.L + (B.L - A.L) * t,
      a: A.a + (B.a - A.a) * t,
      b: A.b + (B.b - A.b) * t
    });
  }

  function luminance(hex) {
    var rgb = hexToRgb(hex).map(toLinear);
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }

  function contrast(a, b) {
    var la = luminance(a),
      lb = luminance(b);
    var hi = Math.max(la, lb),
      lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }

  function delta(a, b) {
    var A = rgbToOklab(hexToRgb(a)),
      B = rgbToOklab(hexToRgb(b));
    return Math.sqrt(Math.pow(A.L - B.L, 2) + Math.pow(A.a - B.a, 2) + Math.pow(A.b - B.b, 2));
  }

  /* ---------- ajustes de contraste ------------------------------------- */

  function ensureContrast(hex, against, target) {
    var current = contrast(hex, against);
    if (current >= target) return hex;
    var base = toOklch(hex);
    var dir = luminance(against) < 0.18 ? 1 : -1;
    var best = { hex: hex, ratio: current };
    for (var i = 0; i < 170; i++) {
      var L = base.L + dir * 0.005 * (i + 1);
      if (L <= 0.001 || L >= 0.999) break;
      var cand = fromOklch({ L: L, C: base.C, h: base.h });
      var ratio = contrast(cand, against);
      if (ratio > best.ratio) best = { hex: cand, ratio: ratio };
      if (ratio >= target) return cand;
    }
    return best.hex;
  }

  function mixToContrast(bg, fg, target) {
    var lo = 0,
      hi = 1,
      best = bg;
    for (var i = 0; i < 26; i++) {
      var mid = (lo + hi) / 2;
      var cand = mix(bg, fg, mid);
      if (contrast(cand, bg) < target) lo = mid;
      else {
        best = cand;
        hi = mid;
      }
    }
    return best;
  }

  function bestInk(accent, bg, target) {
    var opts = luminance(bg) < 0.18 ? [bg, "#ffffff", "#000000"] : ["#ffffff", bg, "#000000"];
    var best = opts[0],
      bestRatio = 0;
    for (var i = 0; i < opts.length; i++) {
      var ratio = contrast(opts[i], accent);
      if (ratio >= target) return opts[i];
      if (ratio > bestRatio) {
        best = opts[i];
        bestRatio = ratio;
      }
    }
    return best;
  }

  /* ---------- roles y auditoría ---------------------------------------- */

  var ROLE_ORDER = [
    "canvas",
    "surface",
    "surface-2",
    "ink",
    "muted",
    "border",
    "border-strong",
    "accent",
    "accent-ink",
    "accent-weak",
    "danger",
    "danger-ink",
    "danger-weak",
    "warning",
    "warning-weak",
    "success",
    "success-weak",
    "focus"
  ];

  var ROLE_LABEL = {
    canvas: "lienzo",
    surface: "superficie",
    "surface-2": "superficie 2",
    ink: "texto",
    muted: "tenue",
    border: "borde",
    "border-strong": "borde fuerte",
    accent: "acento",
    "accent-ink": "tinta de acento",
    "accent-weak": "acento débil",
    danger: "peligro",
    "danger-ink": "tinta de peligro",
    "danger-weak": "peligro débil",
    warning: "aviso",
    "warning-weak": "aviso débil",
    success: "éxito",
    "success-weak": "éxito débil",
    focus: "foco"
  };

  var STATES = ["danger", "warning", "success"];

  function audit(roles, badgeRecipe) {
    var pairs = [
      ["text", "texto", "ink", "canvas", 4.5],
      ["muted", "tenue", "muted", "canvas", 4.5],
      ["accent", "acento", "accent", "canvas", 4.5],
      ["button", "botón", "accent-ink", "accent", 4.5],
      ["border", "borde", "border", "canvas", 1.3],
      ["danger-fill", "relleno", "danger-ink", "danger", 4.5],
      ["danger-text", "error", "danger", "surface", 4.5]
    ];
    var rows = pairs.map(function (p) {
      var ratio = contrast(roles[p[2]], roles[p[3]]);
      return { key: p[0], label: p[1], ratio: ratio, target: p[4], pass: ratio >= p[4] };
    });
    var badge = Math.min.apply(
      null,
      STATES.map(function (s) {
        return contrast(badgeRecipe === "ink" ? roles.ink : roles[s], roles[s + "-weak"]);
      })
    );
    rows.push({ key: "badge", label: "insignia", ratio: badge, target: 4.5, pass: badge >= 4.5 });
    return rows;
  }

  function countFails(rows) {
    return rows.filter(function (r) {
      return !r.pass;
    }).length;
  }

  function pct(n) {
    return n.toFixed(2).replace(".", ",");
  }

  function dlt(n) {
    return n.toFixed(3).replace(".", ",");
  }

  function scoreClass(ratio, target) {
    if (ratio >= target) return "ok";
    return ratio >= target * 0.8 ? "warn" : "bad";
  }

  /* ---------- construir original --------------------------------------- */

  function buildOriginal(tema, mode) {
    var light = mode === "light";
    var spec = tema.original[mode];
    var roles = {},
      native = {},
      names = {};

    if (spec.explicit) {
      ROLE_ORDER.forEach(function (k) {
        roles[k] = spec.explicit[k];
        native[k] = true;
      });
    } else {
      var a = spec.anchors;
      Object.keys(a).forEach(function (k) {
        roles[k] = a[k];
        native[k] = true;
        names[k] = (spec.names && spec.names[k]) || "publicado";
      });

      if (!roles.surface) roles.surface = light ? mix(roles.canvas, "#ffffff", 0.55) : mix(roles.canvas, roles.ink, 0.045);
      if (!roles["surface-2"]) roles["surface-2"] = light ? mix(roles.canvas, roles.ink, 0.05) : mix(roles.canvas, roles.ink, 0.085);
      if (!roles.muted) roles.muted = ensureContrast(mix(roles.ink, roles.canvas, 0.42), roles.canvas, 4.8);
      if (!roles.border) roles.border = mixToContrast(roles.canvas, roles.ink, light ? 1.35 : 1.45);
      if (!roles["border-strong"]) roles["border-strong"] = mixToContrast(roles.canvas, roles.ink, light ? 2.05 : 2.2);

      roles["accent-ink"] = bestInk(roles.accent, roles.canvas, 4.5);
      roles["accent-weak"] = light ? mix(roles.canvas, roles.accent, 0.09) : mix(roles.canvas, roles.accent, 0.16);
      STATES.forEach(function (s) {
        roles[s + "-weak"] = light ? mix(roles.canvas, roles[s], 0.08) : mix(roles.canvas, roles[s], 0.15);
      });
      roles.focus = roles.accent;
      roles["danger-ink"] = bestInk(roles.danger, roles.canvas, 4.5);

      ROLE_ORDER.forEach(function (k) {
        if (k in roles && !(k in native)) native[k] = false;
      });
    }

    var scene = {
      version: "original",
      mode: mode,
      tema: tema.id,
      roles: roles,
      native: native,
      names: names,
      audit: audit(roles, "state")
    };
    scene.fails = countFails(scene.audit);
    return scene;
  }

  /* ---------- construir ajustado --------------------------------------- */

  function buildAdjusted(orig, tema) {
    var light = orig.mode === "light";
    var roles = {};
    ROLE_ORDER.forEach(function (k) {
      roles[k] = orig.roles[k];
    });

    var changes = [];
    var fix = (tema.fix && tema.fix[orig.mode]) || {};

    function change(role, from, to, reason) {
      if (from === to) return;
      changes.push({ role: role, from: from, to: to, delta: delta(from, to), reason: reason });
    }

    if (fix.muted) {
      change("muted", roles.muted, fix.muted, fix.mutedReason || "otro paso publicado");
      roles.muted = fix.muted;
    }
    if (contrast(roles.muted, roles.canvas) < 4.5) {
      var muted = ensureContrast(roles.muted, roles.canvas, 4.8);
      change("muted", roles.muted, muted, "tenue a 4,8:1");
      roles.muted = muted;
    }
    if (contrast(roles.accent, roles.canvas) < 4.5) {
      var accent = ensureContrast(roles.accent, roles.canvas, 4.6);
      change("accent", roles.accent, accent, "acento a 4,6:1");
      roles.accent = accent;
    }
    if (contrast(roles.border, roles.canvas) < 1.3) {
      var border = mixToContrast(roles.canvas, roles.ink, 1.35);
      change("border", roles.border, border, "borde a 1,35:1");
      roles.border = border;
    }
    if (contrast(roles.danger, roles.surface) < 4.5) {
      var danger = ensureContrast(roles.danger, roles.surface, 4.6);
      change("danger", roles.danger, danger, "peligro a 4,6:1 sobre superficie");
      roles.danger = danger;
    }

    /* Si el acento no se movió, sus derivados se quedan como estaban. */
    if (roles.accent !== orig.roles.accent) {
      roles["accent-ink"] = bestInk(roles.accent, roles.canvas, 4.5);
      roles["accent-weak"] = light ? mix(roles.canvas, roles.accent, 0.09) : mix(roles.canvas, roles.accent, 0.16);
      roles.focus = roles.accent;
    } else {
      roles["accent-ink"] = orig.roles["accent-ink"];
      roles["accent-weak"] = orig.roles["accent-weak"];
      roles.focus = orig.roles.focus;
    }

    /* El peligro corregido arrastra su tinte y su tinta. */
    if (roles.danger !== orig.roles.danger) {
      roles["danger-weak"] = light ? mix(roles.canvas, roles.danger, 0.08) : mix(roles.canvas, roles.danger, 0.15);
      roles["danger-ink"] = bestInk(roles.danger, roles.canvas, 4.5);
    } else {
      roles["danger-weak"] = orig.roles["danger-weak"];
      roles["danger-ink"] = orig.roles["danger-ink"];
    }

    var scene = {
      version: "ajustado",
      mode: orig.mode,
      tema: tema.id,
      roles: roles,
      changes: changes,
      audit: audit(roles, "ink")
    };
    scene.fails = countFails(scene.audit);
    return scene;
  }

  /* ---------- definición de los cinco temas ---------------------------- */

  var TEMAS = [
    {
      id: "classic",
      name: "Rorqual Classic",
      official: true,
      basedOn: { name: "Rorqual", author: "Rorqual", license: "propia", url: "", variant: "tema del kit" },
      flag: "default",
      credit: "Rorqual · paleta propia",
      license: "propia",
      url: "",
      sourceLabel: "kit actual · 18 roles",
      note:
        "El tema del kit: papel cálido y verde petróleo. No necesitó retoques de color; lo único que cambia es la receta de insignia, que pasa a tinta sobre el tinte.",
      original: {
        light: { explicit: D.rorqual.light },
        dark: { explicit: D.rorqual.dark }
      }
    },
    {
      id: "zenbones",
      name: "Rorqual Zenbones",
      official: false,
      basedOn: { name: "Zenbones", author: "mcchrish", license: "MIT", url: "https://github.com/mcchrish/zenbones.nvim", variant: "default / dark" },
      credit: "derivado de Zenbones · mcchrish · MIT",
      license: "MIT",
      url: "https://github.com/mcchrish/zenbones.nvim",
      sourceLabel: "Zenbones · 7 colores base",
      note:
        "El tema de mcchrish, con su fondo de arena y sus acentos apagados. El original ya cumplía salvo una insignia: con tinta sobre el tinte no hay que tocar ningún color.",
      original: {
        light: {
          anchors: {
            canvas: D.zenbones.light.bg,
            ink: D.zenbones.light.fg,
            accent: D.zenbones.light.water,
            danger: D.zenbones.light.rose,
            warning: D.zenbones.light.wood,
            success: D.zenbones.light.leaf
          },
          names: { canvas: "bg", ink: "fg", accent: "water", danger: "rose", warning: "wood", success: "leaf" }
        },
        dark: {
          anchors: {
            canvas: D.zenbones.dark.bg,
            ink: D.zenbones.dark.fg,
            accent: D.zenbones.dark.water,
            danger: D.zenbones.dark.rose,
            warning: D.zenbones.dark.wood,
            success: D.zenbones.dark.leaf
          },
          names: { canvas: "bg", ink: "fg", accent: "water", danger: "rose", warning: "wood", success: "leaf" }
        }
      }
    },
    {
      id: "nord",
      name: "Rorqual Nord",
      official: false,
      basedOn: { name: "Nord", author: "Arctic Ice Studio (Sven Greb)", license: "MIT", url: "https://github.com/nordtheme/nord", variant: "16 colores; el claro es interpretación" },
      credit: "derivado de Nord · Arctic Ice Studio (Sven Greb) · MIT",
      license: "MIT",
      url: "https://github.com/nordtheme/nord",
      sourceLabel: "Nord · 16 colores",
      note:
        "El azul del norte. En claro el acento no llegaba a 4,5 y el borde era casi invisible; se oscurecen apenas y el borde pasa a 1,35:1. En oscuro solo cambiaba la insignia.",
      original: {
        light: {
          anchors: {
            canvas: D.nord.nord5,
            surface: D.nord.nord6,
            "surface-2": D.nord.nord4,
            ink: D.nord.nord0,
            muted: D.nord.nord3,
            border: D.nord.nord4,
            accent: D.nord.nord10,
            danger: D.nord.nord11,
            warning: D.nord.nord13,
            success: D.nord.nord14
          },
          names: { canvas: "nord5", surface: "nord6", "surface-2": "nord4", ink: "nord0", muted: "nord3", border: "nord4", accent: "nord10", danger: "nord11", warning: "nord13", success: "nord14" }
        },
        dark: {
          anchors: {
            canvas: D.nord.nord0,
            surface: D.nord.nord1,
            "surface-2": D.nord.nord2,
            ink: D.nord.nord6,
            border: D.nord.nord3,
            accent: D.nord.nord8,
            danger: D.nord.nord11,
            warning: D.nord.nord13,
            success: D.nord.nord14
          },
          names: { canvas: "nord0", surface: "nord1", "surface-2": "nord2", ink: "nord6", border: "nord3", accent: "nord8", danger: "nord11", warning: "nord13", success: "nord14" }
        }
      }
    },
    {
      id: "catppuccin",
      name: "Rorqual Catppuccin",
      official: false,
      basedOn: { name: "Catppuccin", author: "Catppuccin", license: "MIT", url: "https://github.com/catppuccin/catppuccin", variant: "Latte / Mocha" },
      credit: "derivado de Catppuccin · MIT",
      license: "MIT",
      url: "https://github.com/catppuccin/catppuccin",
      sourceLabel: { light: "Catppuccin · Latte", dark: "Catppuccin · Mocha" },
      note:
        "Latte y Mocha. Mocha ya cumplía salvo la insignia; Latte necesitaba el tenue (subtext1 en vez de subtext0) y un mauve apenas más oscuro. El resto queda igual.",
      original: {
        light: {
          anchors: {
            canvas: D.catppuccin.latte.mantle,
            surface: D.catppuccin.latte.base,
            "surface-2": D.catppuccin.latte.surface0,
            ink: D.catppuccin.latte.text,
            muted: D.catppuccin.latte.subtext0,
            border: D.catppuccin.latte.surface1,
            "border-strong": D.catppuccin.latte.surface2,
            accent: D.catppuccin.latte.mauve,
            danger: D.catppuccin.latte.red,
            warning: D.catppuccin.latte.yellow,
            success: D.catppuccin.latte.green
          },
          names: { canvas: "mantle", surface: "base", "surface-2": "surface0", ink: "text", muted: "subtext0", border: "surface1", "border-strong": "surface2", accent: "mauve", danger: "red", warning: "yellow", success: "green" }
        },
        dark: {
          anchors: {
            canvas: D.catppuccin.mocha.mantle,
            surface: D.catppuccin.mocha.base,
            "surface-2": D.catppuccin.mocha.surface0,
            ink: D.catppuccin.mocha.text,
            muted: D.catppuccin.mocha.subtext0,
            border: D.catppuccin.mocha.surface1,
            "border-strong": D.catppuccin.mocha.surface2,
            accent: D.catppuccin.mocha.mauve,
            danger: D.catppuccin.mocha.red,
            warning: D.catppuccin.mocha.yellow,
            success: D.catppuccin.mocha.green
          },
          names: { canvas: "mantle", surface: "base", "surface-2": "surface0", ink: "text", muted: "subtext0", border: "surface1", "border-strong": "surface2", accent: "mauve", danger: "red", warning: "yellow", success: "green" }
        }
      },
      fix: {
        light: { muted: D.catppuccin.latte.subtext1, mutedReason: "subtext1 en vez de subtext0" }
      }
    },
    {
      id: "rosepine",
      name: "Rorqual Rosé Pine",
      official: false,
      basedOn: { name: "Rosé Pine", author: "mvllow", license: "MIT", url: "https://github.com/rose-pine/rose-pine", variant: "Dawn / Moon" },
      credit: "derivado de Rosé Pine · mvllow · MIT",
      license: "MIT",
      url: "https://github.com/rose-pine/rose-pine",
      sourceLabel: { light: "Rosé Pine · Dawn", dark: "Rosé Pine · Moon" },
      note:
        "Dawn y Moon. Dawn necesitaba tenue y borde; Moon, un acento apenas más claro. No tiene verde: el éxito toma el foam y el aviso, el gold.",
      original: {
        light: {
          anchors: {
            canvas: D.rosepine.dawn.base,
            surface: D.rosepine.dawn.surface,
            "surface-2": D.rosepine.dawn.overlay,
            ink: D.rosepine.dawn.text,
            muted: D.rosepine.dawn.subtle,
            border: D.rosepine.dawn.overlay,
            accent: D.rosepine.dawn.pine,
            danger: D.rosepine.dawn.love,
            warning: D.rosepine.dawn.gold,
            success: D.rosepine.dawn.foam
          },
          names: { canvas: "base", surface: "surface", "surface-2": "overlay", ink: "text", muted: "subtle", border: "overlay", accent: "pine", danger: "love", warning: "gold", success: "foam" }
        },
        dark: {
          anchors: {
            canvas: D.rosepine.moon.base,
            surface: D.rosepine.moon.surface,
            "surface-2": D.rosepine.moon.overlay,
            ink: D.rosepine.moon.text,
            muted: D.rosepine.moon.subtle,
            border: D.rosepine.moon.overlay,
            accent: D.rosepine.moon.pine,
            danger: D.rosepine.moon.love,
            warning: D.rosepine.moon.gold,
            success: D.rosepine.moon.foam
          },
          names: { canvas: "base", surface: "surface", "surface-2": "overlay", ink: "text", muted: "subtle", border: "overlay", accent: "pine", danger: "love", warning: "gold", success: "foam" }
        }
      }
    }
  ];

  /* ---------- construcción --------------------------------------------- */

  function buildAll() {
    return TEMAS.map(function (tema) {
      var original = { light: buildOriginal(tema, "light"), dark: buildOriginal(tema, "dark") };
      var adjusted = { light: buildAdjusted(original.light, tema), dark: buildAdjusted(original.dark, tema) };
      return { tema: tema, original: original, adjusted: adjusted };
    });
  }

  /* ---------- render --------------------------------------------------- */

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch];
    });
  }

  function sceneStyle(roles) {
    return ROLE_ORDER.map(function (k) {
      return "--" + k + ":" + roles[k];
    }).join(";");
  }

  function sceneHTML(scene, tema) {
    var a = {};
    scene.audit.forEach(function (r) {
      a[r.key] = r;
    });
    var score = a.text;
    var metrics = ["muted", "accent", "button", "border", "danger-fill", "danger-text", "badge"]
      .map(function (k) {
        var r = a[k];
        return '<span class="metric ' + scoreClass(r.ratio, r.target) + '"><b>' + pct(r.ratio) + "</b> " + esc(r.label) + "</span>";
      })
      .join("");
    var ladder = ROLE_ORDER.map(function (k) {
      return '<i style="background:' + scene.roles[k] + '" title="' + esc(ROLE_LABEL[k]) + " · " + scene.roles[k] + '"></i>';
    }).join("");
    var meta = typeof tema.sourceLabel === "string" ? tema.sourceLabel : tema.sourceLabel[scene.mode];

    return (
      '<div class="scene" data-mode="' + scene.mode + '" id="esc-' + tema.id + "-" + scene.mode + '" style="' + sceneStyle(scene.roles) + '">' +
      '<div class="scene-bar">' +
      '<span class="scene-tag">tema</span>' +
      '<span class="scene-mode">' + (scene.mode === "light" ? "claro" : "oscuro") + "</span>" +
      '<span class="scene-meta">' + esc(meta) + "</span>" +
      '<span class="scene-score ' + scoreClass(score.ratio, score.target) + '">texto ' + pct(score.ratio) + "</span>" +
      "</div>" +
      '<div class="stage">' +
      '<div class="panel">' +
      '<div class="panel-head"><span class="scene-kicker">Vuelo</span><span class="chip chip--accent">Confirmado</span></div>' +
      '<p class="panel-title">Madrid → Tokio</p>' +
      '<p class="panel-body">14A · ventana · 12 h 40</p>' +
      '<div class="panel-actions"><span class="btn btn--primary">Elegir</span><span class="btn btn--ghost">Detalle</span></div>' +
      '<div class="field"><span class="field-label">Pasajero</span><span class="input">alex@rorqual.dev</span></div>' +
      '<div class="chips"><span class="chip chip--warning">Pendiente</span><span class="chip chip--danger">Cancelado</span><span class="chip">Sin seguro</span></div>' +
      '<div class="panel-list"><span>Equipaje</span><span class="dim">Incluido</span></div>' +
      "</div>" +
      '<div class="codepane">' +
      '<div class="codepane-bar"><span>vuelo.ts</span><span class="dim">roles semánticos</span></div>' +
      '<pre><code><span style="color:var(--accent)">const</span> <span style="color:var(--ink);font-weight:600">elegir</span> = (<span>vuelo</span>) =&gt; {\n' +
      '  <span style="color:var(--accent)">if</span> (vuelo.asiento === <span style="color:var(--success)">"14A"</span>) {\n' +
      "    <span style=\"color:var(--accent)\">return</span> <span style=\"color:var(--warning)\">1284</span> + <span style=\"color:var(--warning)\">42</span>;\n" +
      "  }\n" +
      '  <span style="color:var(--muted);font-style:italic">// otro asiento</span>\n' +
      "};</code></pre>" +
      "</div>" +
      "</div>" +
      '<div class="ladder" aria-hidden="true">' + ladder + "</div>" +
      '<div class="scene-foot">' + metrics + "</div>" +
      "</div>"
    );
  }

  function sourceStrip(tema) {
    var items = [];
    if (tema.id === "classic") {
      items = ROLE_ORDER.map(function (k) {
        return { hex: D.rorqual.light[k], name: k };
      });
    } else if (tema.id === "zenbones") {
      items = Object.keys(D.zenbones.light).map(function (k) {
        return { hex: D.zenbones.light[k], name: k };
      });
    } else if (tema.id === "nord") {
      items = Object.keys(D.nord).map(function (k) {
        return { hex: D.nord[k], name: k };
      });
    } else if (tema.id === "catppuccin") {
      items = Object.keys(D.catppuccin.latte).map(function (k) {
        return { hex: D.catppuccin.latte[k], name: k };
      });
    } else if (tema.id === "rosepine") {
      items = Object.keys(D.rosepine.dawn).map(function (k) {
        return { hex: D.rosepine.dawn[k], name: k };
      });
    }
    return (
      '<div class="fuente"><span class="fuente-label">fuente</span>' +
      items
        .map(function (it) {
          return '<i style="background:' + it.hex + '" title="' + esc(it.name) + " · " + it.hex + '"></i>';
        })
        .join("") +
      '<span class="fuente-count">' + items.length + " colores</span></div>"
    );
  }

  function changesList(scene, label) {
    if (!scene.changes.length) return "";
    return (
      '<div class="cambios-bloque"><h4>' + label + "</h4><ul class=\"cambios\">" +
      scene.changes
        .map(function (c) {
          return (
            "<li><b>" + ROLE_LABEL[c.role] + "</b> <code>" + c.from + "</code> → <code>" + c.to + "</code>" +
            ' <span class="delta ' + (c.delta <= 0.02 ? "same" : c.delta <= 0.06 ? "close" : "off") + '">Δ ' + dlt(c.delta) + "</span>" +
            ' <span class="dim">' + esc(c.reason) + "</span></li>"
          );
        })
        .join("") +
      "</ul></div>"
    );
  }

  function mapTable(item) {
    var rows = ROLE_ORDER.map(function (role) {
      var ol = item.original.light.roles[role],
        od = item.original.dark.roles[role];
      var al = item.adjusted.light.roles[role],
        ad = item.adjusted.dark.roles[role];
      var dl = delta(ol, al),
        dd = delta(od, ad);
      var changed = dl > 0.0001 || dd > 0.0001;
      function origCell(hex, scene) {
        var star = scene.native[role] ? "" : '<span class="mark" title="derivado">*</span>';
        var name = scene.native[role] ? scene.names[role] || "" : "derivado";
        return (
          '<td><span class="sw" style="background:' + hex + '"></span><code>' + hex + "</code>" + star +
          (name ? '<span class="step">' + esc(name) + "</span>" : "") +
          "</td>"
        );
      }
      function adjCell(hex, changedHere) {
        return (
          '<td><span class="sw" style="background:' + hex + '"></span><code>' + hex + "</code>" +
          (changedHere ? '<span class="step">ajustado</span>' : "") +
          "</td>"
        );
      }
      return (
        "<tr" + (changed ? ' class="row-changed"' : "") + "><th>" + ROLE_LABEL[role] + " <code>--" + role + "</code></th>" +
        origCell(ol, item.original.light) +
        adjCell(al, dl > 0.0001) +
        '<td class="delta ' + (dl <= 0.02 ? "same" : dl <= 0.06 ? "close" : "off") + '">Δ ' + dlt(dl) + "</td>" +
        origCell(od, item.original.dark) +
        adjCell(ad, dd > 0.0001) +
        '<td class="delta ' + (dd <= 0.02 ? "same" : dd <= 0.06 ? "close" : "off") + '">Δ ' + dlt(dd) + "</td></tr>"
      );
    }).join("");

    return (
      '<div class="table-wrap"><table class="mapa-table"><thead><tr>' +
      "<th>rol</th><th>original claro</th><th>ajustado claro</th><th>Δ</th>" +
      "<th>original oscuro</th><th>ajustado oscuro</th><th>Δ</th>" +
      "</tr></thead><tbody>" + rows + "</tbody></table></div>"
    );
  }

  function temaHTML(item) {
    var tema = item.tema;
    var origFails = item.original.light.fails + item.original.dark.fails;
    var adjFails = item.adjusted.light.fails + item.adjusted.dark.fails;
    var changes = item.adjusted.light.changes.length + item.adjusted.dark.changes.length;
    var flag = tema.flag ? '<span class="tag tag--flag">' + tema.flag + "</span>" : "";
    var badgeFails = [item.original.light, item.original.dark].filter(function (s) {
      var b = s.audit.filter(function (r) {
        return r.key === "badge";
      })[0];
      return !b.pass;
    }).length;

    var list = changesList(item.adjusted.light, "claro") + changesList(item.adjusted.dark, "oscuro");
    if (!list) list = '<p class="sin-cambios">Sin retoques de color: solo cambia la receta de insignia.</p>';

    return (
      '<article class="tema" id="tema-' + tema.id + '">' +
      '<header class="tema-head">' +
      "<div>" +
      "<h2>" + esc(tema.name) + " " + flag + "</h2>" +
      '<p class="credito">' + esc(tema.credit) + (tema.url ? ' · <a href="' + tema.url + '" target="_blank" rel="noreferrer noopener">repo ↗</a>' : "") + "</p>" +
      "</div>" +
      '<p class="tema-nota">' + esc(tema.note) + "</p>" +
      sourceStrip(tema) +
      "</header>" +
      '<div class="bloque">' +
      '<div class="bloque-head"><h3>Tema ajustado</h3>' +
      "<p>Original con los retoques mínimos. Los roles que la familia no define se derivan y se marcan con un asterisco; los cambios están en la tabla.</p>" +
      '<span class="veredicto ' + (adjFails ? "bad" : "ok") + '">' + adjFails + (adjFails === 1 ? " par bajo el contrato" : " pares bajo el contrato") + "</span></div>" +
      '<div class="scenes">' + sceneHTML(item.adjusted.light, tema) + sceneHTML(item.adjusted.dark, tema) + "</div>" +
      '<p class="badge-note">Insignias: tinta sobre el tinte. El color del estado vive en el fondo; ' +
      (badgeFails ? "eso corrige " + badgeFails + (badgeFails === 1 ? " insignia que fallaba" : " insignias que fallaban") + " en este tema." : "este tema ya las tenía bien.") +
      "</p>" +
      "</div>" +
      '<details class="mapa"><summary>Cambios sobre el original</summary>' +
      list +
      '<p class="nota-cambios">Lo que no aparece no se tocó. El original sumaba ' +
      origFails + (origFails === 1 ? " par" : " pares") + " bajo el contrato; el ajustado, " + adjFails + ".</p>" +
      mapTable(item) +
      "</details>" +
      "</article>"
    );
  }

  function comparisonTable(data) {
    var rows = data
      .map(function (item) {
        var origFails = item.original.light.fails + item.original.dark.fails;
        var adjFails = item.adjusted.light.fails + item.adjusted.dark.fails;
        var changes = item.adjusted.light.changes.length + item.adjusted.dark.changes.length;
        var touched = [];
        item.adjusted.light.changes.concat(item.adjusted.dark.changes).forEach(function (c) {
          var label = ROLE_LABEL[c.role];
          if (touched.indexOf(label) < 0) touched.push(label);
        });
        return (
          "<tr><td><a href=\"#tema-" + item.tema.id + "\">" + esc(item.tema.name) + "</a></td>" +
          '<td class="' + (changes ? "warn" : "ok") + '">' + changes + "</td>" +
          '<td class="' + (origFails ? "bad" : "ok") + '">' + origFails + "</td>" +
          '<td class="' + (adjFails ? "bad" : "ok") + '">' + adjFails + "</td>" +
          "<td>" + (touched.length ? esc(touched.join(", ")) : "—") + "</td></tr>"
        );
      })
      .join("");
    return (
      '<div class="table-wrap"><table class="comparativa"><thead><tr>' +
      "<th>tema</th><th>retoques</th><th>original</th><th>ajustado</th><th>qué se tocó</th>" +
      "</tr></thead><tbody>" + rows + "</tbody></table></div>"
    );
  }

  function creditTable() {
    var rows = [
      ["Rorqual Classic", "Rorqual", "propia", "—", "tema del kit, sin cambios de autor"],
      ["Rorqual Zenbones", "Zenbones · mcchrish", "MIT", "https://github.com/mcchrish/zenbones.nvim", "bg/fg, rose, leaf, wood, water, blossom"],
      ["Rorqual Nord", "Nord · Arctic Ice Studio (Sven Greb)", "MIT", "https://github.com/nordtheme/nord", "16 colores; la variante clara es interpretación, Nord no publica tema claro oficial"],
      ["Rorqual Catppuccin", "Catppuccin", "MIT", "https://github.com/catppuccin/catppuccin", "26 colores; Latte y Mocha"],
      ["Rorqual Rosé Pine", "Rosé Pine · mvllow", "MIT", "https://github.com/rose-pine/rose-pine", "Dawn y Moon; sin verde: éxito = foam, aviso = gold"]
    ];
    return (
      '<div class="table-wrap"><table class="credits"><thead><tr><th>tema</th><th>basado en</th><th>licencia</th><th>fuente</th><th>nota</th></tr></thead><tbody>' +
      rows
        .map(function (r) {
          var fuente =
            r[3].indexOf("http") === 0
              ? '<a href="' + r[3] + '" target="_blank" rel="noreferrer noopener">' + esc(r[3].replace("https://", "")) + "</a>"
              : esc(r[3]);
          return "<tr><td>" + esc(r[0]) + "</td><td>" + esc(r[1]) + "</td><td>" + esc(r[2]) + "</td><td>" + fuente + "</td><td>" + esc(r[4]) + "</td></tr>";
        })
        .join("") +
      "</tbody></table></div>"
    );
  }

  function mount() {
    var data = buildAll();
    var origFails = 0,
      adjFails = 0,
      changes = 0,
      badgeFixes = 0;
    data.forEach(function (item) {
      origFails += item.original.light.fails + item.original.dark.fails;
      adjFails += item.adjusted.light.fails + item.adjusted.dark.fails;
      changes += item.adjusted.light.changes.length + item.adjusted.dark.changes.length;
      [item.original.light, item.original.dark].forEach(function (s) {
        var b = s.audit.filter(function (r) {
          return r.key === "badge";
        })[0];
        if (!b.pass) badgeFixes++;
      });
    });

    document.getElementById("temas-lista").innerHTML = data.map(temaHTML).join("");
    document.getElementById("comparativa").innerHTML = comparisonTable(data);
    document.getElementById("credits").innerHTML = creditTable();

    var facts = [
      ["temas", data.length],
      ["escenas", data.length * 2],
      ["original", origFails + " pares"],
      ["ajustado", adjFails + " pares"],
      ["retoques", changes + " · " + badgeFixes + " insignias"]
    ];
    document.getElementById("facts").innerHTML = facts
      .map(function (f) {
        return '<div class="fact"><dt>' + esc(f[0]) + "</dt><dd>" + esc(String(f[1])) + "</dd></div>";
      })
      .join("");
  }

  window.TEMAS_MOTOR = { TEMAS: TEMAS, buildAll: buildAll, ROLE_ORDER: ROLE_ORDER, ROLE_LABEL: ROLE_LABEL };

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
    else mount();
  }
})();
