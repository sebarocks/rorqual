/* Laboratorio de paletas · núcleo
 *
 * Todo el cálculo vive acá: conversión de color (OKLab/OKLCH), derivación de
 * roles de UI a partir de un tema ANSI de 16 colores, contraste WCAG 2.2 y
 * distancia perceptual. Sin DOM: se puede probar en Node.
 *
 * La regla es una sola para todas las familias de terminal: se conservan los
 * hex del autor y se derivan superficies, bordes y estados con mezclas en
 * OKLab. Cuando un valor no llega a 4.5:1 sobre el fondo, se mueve la
 * luminosidad (no el tono) hasta el objetivo, y queda marcado como derivado.
 */
(function (root) {
  "use strict";

  var D = root.PALETTE_DATA;

  /* ---------- espacio de color ---------------------------------------- */

  function hexToRgb(hex) {
    var h = String(hex).trim().replace(/^#/, "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255
    ];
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
    return Math.sqrt(
      Math.pow(A.L - B.L, 2) + Math.pow(A.a - B.a, 2) + Math.pow(A.b - B.b, 2)
    );
  }

  /* ---------- ajuste de contraste -------------------------------------- */

  function ensureContrast(hex, against, target) {
    var current = contrast(hex, against);
    if (current >= target) return hex;
    var base = toOklch(hex);
    var darkBg = luminance(against) < 0.18;
    var dirs = darkBg ? [1, -1] : [-1, 1];
    var best = { hex: hex, ratio: current };
    for (var d = 0; d < dirs.length; d++) {
      var L = base.L;
      for (var i = 0; i < 200; i++) {
        L += dirs[d] * 0.005;
        if (L <= 0.001 || L >= 0.999) break;
        var cand = fromOklch({ L: L, C: base.C, h: base.h });
        var ratio = contrast(cand, against);
        if (ratio > best.ratio) best = { hex: cand, ratio: ratio };
        if (ratio >= target) return cand;
      }
    }
    return best.hex;
  }

  /* Mezcla bg→fg hasta alcanzar un contraste objetivo. Monótona, así que se
     puede resolver por bisección. Sirve para definir bordes por contraste y no
     por porcentaje: en fondos negros, un 18% de blanco sigue siendo invisible. */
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

  function norm(hex) {
    return String(hex).toLowerCase();
  }

  /* ---------- derivación ------------------------------------------------ */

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
    "danger-weak": "peligro débil",
    warning: "aviso",
    "warning-weak": "aviso débil",
    success: "éxito",
    "success-weak": "éxito débil",
    focus: "foco"
  };

  var ACCENT_TARGET = 4.6;
  var STATE_TARGET_LIGHT = 5.2; // margen para que la insignia (texto sobre su tinte) siga en 4.5
  var STATE_TARGET_DARK = 6;
  var MUTED_TARGET = 4.8;

  function deriveFromTheme(spec) {
    var theme = D.themes[spec.theme];
    if (!theme) throw new Error("tema desconocido: " + spec.theme);
    var light = spec.mode === "light";
    var bg = theme.bg,
      fg = theme.fg,
      ansi = theme.ansi;
    var roles = {},
      native = {},
      adjustments = [];

    roles.canvas = bg;
    native.canvas = true;
    roles.ink = fg;
    native.ink = true;

    roles.surface = light ? mix(bg, "#ffffff", 0.55) : mix(bg, fg, 0.045);
    roles["surface-2"] = light ? mix(bg, fg, 0.05) : mix(bg, fg, 0.085);
    native.surface = false;
    native["surface-2"] = false;

    var mutedBase = mix(fg, bg, 0.42);
    roles.muted = ensureContrast(mutedBase, bg, MUTED_TARGET);
    native.muted = false;

    roles.border = mixToContrast(bg, fg, light ? 1.35 : 1.45);
    roles["border-strong"] = mixToContrast(bg, fg, light ? 2.05 : 2.2);
    native.border = false;
    native["border-strong"] = false;

    var accentBase = spec.accentHex || ansi[spec.accent];
    var accentBaseRatio = contrast(accentBase, bg);
    roles.accent = ensureContrast(accentBase, bg, ACCENT_TARGET);
    native.accent = norm(roles.accent) === norm(accentBase);
    if (!native.accent) {
      adjustments.push({
        role: "accent",
        from: accentBase,
        to: roles.accent,
        fromRatio: accentBaseRatio,
        toRatio: contrast(roles.accent, bg)
      });
    }

    roles["accent-ink"] = bestInk(roles.accent, bg, 4.5);
    native["accent-ink"] = false;
    roles["accent-weak"] = light
      ? mix(bg, roles.accent, 0.085)
      : mix(bg, roles.accent, 0.16);
    native["accent-weak"] = false;

    /* En oscuro se usan los ANSI brillantes (9/11/10): son los que el autor
       pensó para texto sobre fondo oscuro y evita empujar el color base. */
    var defaults = light
      ? { danger: 1, warning: 3, success: 2 }
      : { danger: 9, warning: 11, success: 10 };
    var states = [
      ["danger", spec.danger != null ? spec.danger : defaults.danger],
      ["warning", spec.warning != null ? spec.warning : defaults.warning],
      ["success", spec.success != null ? spec.success : defaults.success]
    ];
    states.forEach(function (pair) {
      var role = pair[0],
        idx = pair[1];
      var base = typeof idx === "string" ? idx : ansi[idx];
      var baseRatio = contrast(base, bg);
      var fixed = ensureContrast(base, bg, light ? STATE_TARGET_LIGHT : STATE_TARGET_DARK);
      roles[role] = fixed;
      native[role] = norm(fixed) === norm(base);
      if (!native[role]) {
        adjustments.push({
          role: role,
          from: base,
          to: fixed,
          fromRatio: baseRatio,
          toRatio: contrast(fixed, bg)
        });
      }
      roles[role + "-weak"] = light ? mix(bg, fixed, 0.08) : mix(bg, fixed, 0.13);
      native[role + "-weak"] = false;
    });

    roles.focus = roles.accent;
    native.focus = true;

    return { roles: roles, native: native, adjustments: adjustments };
  }

  function explicitScene(spec) {
    var roles = {};
    ROLE_ORDER.forEach(function (role) {
      roles[role] = spec.explicit[role];
    });
    var native = {};
    ROLE_ORDER.forEach(function (role) {
      native[role] = true;
    });
    return { roles: roles, native: native, adjustments: [] };
  }

  function buildScene(spec) {
    var out = spec.explicit ? explicitScene(spec) : deriveFromTheme(spec);
    out.spec = spec;
    out.label = spec.label;
    out.mode = spec.mode;
    out.source = spec.source || "";
    out.ansi = spec.explicit ? null : D.themes[spec.theme].ansi;
    out.ramps = spec.ramps || null;
    out.audit = auditRoles(out.roles);
    return out;
  }

  /* ---------- auditoría ------------------------------------------------ */

  var AUDIT_PAIRS = [
    { key: "text", label: "texto", fg: "ink", bg: "canvas", target: 4.5 },
    { key: "muted", label: "tenue", fg: "muted", bg: "canvas", target: 4.5 },
    { key: "accent", label: "acento", fg: "accent", bg: "canvas", target: 4.5 },
    { key: "button", label: "botón", fg: "accent-ink", bg: "accent", target: 4.5 },
    { key: "border", label: "borde", fg: "border", bg: "canvas", target: 1.3 }
  ];

  function auditRoles(roles) {
    var rows = AUDIT_PAIRS.map(function (p) {
      var ratio = contrast(roles[p.fg], roles[p.bg]);
      return {
        key: p.key,
        label: p.label,
        ratio: ratio,
        target: p.target,
        pass: ratio >= p.target
      };
    });
    var badge = Math.min(
      contrast(roles.danger, roles["danger-weak"]),
      contrast(roles.warning, roles["warning-weak"]),
      contrast(roles.success, roles["success-weak"])
    );
    rows.push({
      key: "badge",
      label: "insignia",
      ratio: badge,
      target: 4.5,
      pass: badge >= 4.5
    });
    return rows;
  }

  function worstTextRatio(audit) {
    return audit
      .filter(function (r) {
        return r.key !== "border";
      })
      .reduce(function (min, r) {
        return Math.min(min, r.ratio);
      }, Infinity);
  }

  /* ---------- Harmony: paso más cercano -------------------------------- */

  function nearestHarmony(hex) {
    var best = null;
    Object.keys(D.harmony).forEach(function (family) {
      Object.keys(D.harmony[family]).forEach(function (step) {
        var candidate = D.harmony[family][step];
        var d = delta(hex, candidate);
        if (!best || d < best.delta) {
          best = { family: family, step: step, hex: candidate, delta: d };
        }
      });
    });
    return best;
  }

  /* ---------- metadatos de familias ------------------------------------ */

  var H = function (family, step) {
    return D.harmony[family][step];
  };

  var FAMS = [
    {
      id: "rorqual",
      name: "Rorqual actual",
      kind: "base",
      temp: "cálido",
      license: "propia",
      url: "",
      note:
        "El tema del kit. Papel cálido y verde petróleo: la referencia contra la que se mide todo lo demás. Coincide paso por paso con Harmony (ver §05).",
      variants: [
        { label: "claro", mode: "light", explicit: D.current.light, source: "kit/index.html" },
        { label: "oscuro", mode: "dark", explicit: D.current.dark, source: "kit/index.html" }
      ]
    },
    {
      id: "ghostty",
      name: "Ghostty",
      kind: "terminal",
      temp: "frío",
      license: "MIT",
      url: "https://github.com/ghostty-org/ghostty",
      note:
        "El default oscuro de Ghostty usa el juego ANSI de Tomorrow Night sobre un fondo #282c34, más claro que el original. No trae default claro: eso lo decide el sistema.",
      variants: [
        {
          label: "oscuro",
          mode: "dark",
          theme: "ghostty-dark",
          accent: 6,
          source: "Ghostty Default Style Dark"
        }
      ]
    },
    {
      id: "catppuccin",
      name: "Catppuccin",
      kind: "terminal",
      temp: "neutro",
      license: "MIT",
      url: "https://github.com/catppuccin/catppuccin",
      note:
        "26 colores con nombre y cuatro variantes. Acá va el azul, el acento más seguro para producto: el mauve de la marca vive fuera de los 16 ANSI.",
      variants: [
        { label: "Latte", mode: "light", theme: "catppuccin-latte", accent: 4, source: "Catppuccin Latte" },
        { label: "Mocha", mode: "dark", theme: "catppuccin-mocha", accent: 4, source: "Catppuccin Mocha" }
      ]
    },
    {
      id: "harmony",
      name: "Harmony",
      kind: "sistema",
      temp: "cálido",
      license: "MIT",
      url: "https://github.com/evilmartians/harmony",
      note:
        "No es un tema de terminal: es una paleta de UI con 11 escalones por familia, contraste parejo dentro de cada escalón y salida OKLCH/P3. Acá, Stone como neutro y Cyan como acento.",
      variants: [
        {
          label: "claro",
          mode: "light",
          explicit: {
            canvas: H("Stone", "100"),
            surface: H("Stone", "50"),
            "surface-2": H("Stone", "200"),
            ink: H("Stone", "950"),
            muted: H("Stone", "700"),
            border: H("Stone", "300"),
            "border-strong": H("Stone", "400"),
            accent: H("Cyan", "700"),
            "accent-ink": H("Stone", "50"),
            "accent-weak": H("Cyan", "100"),
            danger: H("Red", "700"),
            "danger-weak": H("Red", "100"),
            warning: H("Amber", "700"),
            "warning-weak": H("Amber", "100"),
            success: H("Emerald", "700"),
            "success-weak": H("Emerald", "100"),
            focus: H("Cyan", "700")
          },
          source: "Harmony · Stone + Cyan",
          ramps: ["Stone", "Cyan"]
        },
        {
          label: "oscuro",
          mode: "dark",
          explicit: {
            canvas: H("Stone", "950"),
            surface: H("Stone", "900"),
            "surface-2": H("Stone", "800"),
            ink: H("Stone", "50"),
            muted: H("Stone", "500"),
            border: H("Stone", "800"),
            "border-strong": H("Stone", "700"),
            accent: H("Cyan", "400"),
            "accent-ink": H("Stone", "950"),
            "accent-weak": H("Cyan", "900"),
            danger: H("Red", "500"),
            "danger-weak": H("Red", "900"),
            warning: H("Yellow", "400"),
            "warning-weak": H("Yellow", "900"),
            success: H("Emerald", "400"),
            "success-weak": H("Emerald", "900"),
            focus: H("Cyan", "400")
          },
          source: "Harmony · Stone + Cyan",
          ramps: ["Stone", "Cyan"]
        }
      ]
    },
    {
      id: "flexoki",
      name: "Flexoki",
      kind: "sistema",
      temp: "cálido",
      license: "MIT",
      url: "https://github.com/kepano/flexoki",
      note:
        "Papel cálido e tintas saturadas, con 600+ tonos pensados para UI y código. El más cercano al papel actual sin salir de una rampa publicada.",
      variants: [
        { label: "claro", mode: "light", theme: "flexoki-light", accent: 6, source: "Flexoki Light" },
        { label: "oscuro", mode: "dark", theme: "flexoki-dark", accent: 6, source: "Flexoki Dark" }
      ]
    },
    {
      id: "rosepine",
      name: "Rosé Pine",
      kind: "terminal",
      temp: "neutro",
      license: "MIT",
      url: "https://github.com/rose-pine/rose-pine",
      note:
        "Malva y pino sobre rosa pálido. No tiene verde: el éxito toma su foam azulado y el aviso, su oro. El semáforo pierde lectura.",
      variants: [
        { label: "Dawn", mode: "light", theme: "rosepine-dawn", accent: 2, success: 4, source: "Rosé Pine Dawn" },
        { label: "Moon", mode: "dark", theme: "rosepine-moon", accent: 2, success: 4, source: "Rosé Pine Moon" }
      ]
    },
    {
      id: "melange",
      name: "Melange",
      kind: "terminal",
      temp: "cálido",
      license: "MIT",
      url: "https://github.com/savq/melange-nvim",
      note:
        "Café, cobre y azul humo: la versión terminal de la misma idea de papel cálido, pero con croma más bajo y acentos menos evidentes.",
      variants: [
        { label: "claro", mode: "light", theme: "melange-light", accent: 6, source: "Melange Light" },
        { label: "oscuro", mode: "dark", theme: "melange-dark", accent: 6, source: "Melange Dark" }
      ]
    },
    {
      id: "kanagawa",
      name: "Kanagawa",
      kind: "terminal",
      temp: "neutro",
      license: "MIT",
      url: "https://github.com/rebelot/kanagawa.nvim",
      note:
        "Tinta sumi y azul ola sobre papel. Literario y quieto: el acento se lee bien, pero los estados necesitan más contraste que el original.",
      variants: [
        { label: "Lotus", mode: "light", theme: "kanagawa-lotus", accent: 4, source: "Kanagawa Lotus" },
        { label: "Wave", mode: "dark", theme: "kanagawa-wave", accent: 4, source: "Kanagawa Wave" }
      ]
    },
    {
      id: "zenbones",
      name: "Zenbones",
      kind: "terminal",
      temp: "neutro",
      license: "MIT",
      url: "https://github.com/zenbones-theme/zenbones",
      note:
        "Neutros casi monocromos y acentos desaturados. Casi sin color: el acento aparece recién cuando hace falta, y por eso el resultado se siente más tipográfico que cromático.",
      variants: [
        { label: "claro", mode: "light", theme: "zenbones-light", accent: 4, source: "Zenbones Light" },
        { label: "oscuro", mode: "dark", theme: "zenbones-dark", accent: 4, source: "Zenbones Dark" }
      ]
    },
    {
      id: "selenized",
      name: "Selenized",
      kind: "terminal",
      temp: "neutro",
      license: "MIT",
      url: "https://github.com/jan-warchol/selenized",
      note:
        "La corrección de Solarized: tres fondos, contraste calibrado y una variante por condición de luz. El más honesto en legibilidad.",
      variants: [
        { label: "claro", mode: "light", theme: "selenized-light", accent: 4, source: "Selenized Light" },
        { label: "oscuro", mode: "dark", theme: "selenized-dark", accent: 4, source: "Selenized Dark" }
      ]
    },
    {
      id: "everforest",
      name: "Everforest",
      kind: "terminal",
      temp: "cálido",
      license: "MIT",
      url: "https://github.com/sainnhe/everforest",
      note:
        "Verde bosque apagado. El más suave de la lista y el que más ajuste necesita: ningún ANSI llega a 4.5 sobre el papel, así que el acento se oscurece bastante.",
      variants: [
        { label: "claro", mode: "light", theme: "everforest-light", accent: 4, source: "Everforest Light Med" },
        { label: "oscuro", mode: "dark", theme: "everforest-dark", accent: 4, source: "Everforest Dark Med" }
      ]
    },
    {
      id: "gruvbox",
      name: "Gruvbox",
      kind: "terminal",
      temp: "cálido",
      license: "MIT",
      url: "https://github.com/morhetz/gruvbox",
      note:
        "Retro cálido, texto de alto contraste y acentos saturados. En claro el azul petróleo es el único que aguanta como acento sin retoque fuerte.",
      variants: [
        { label: "claro", mode: "light", theme: "gruvbox-light", accent: 4, source: "Gruvbox Light" },
        { label: "oscuro", mode: "dark", theme: "gruvbox-dark", accent: 12, source: "Gruvbox Dark" }
      ]
    },
    {
      id: "nord",
      name: "Nord",
      kind: "terminal",
      temp: "frío",
      license: "MIT",
      url: "https://github.com/nordtheme/nord",
      note:
        "Frost y grises fríos. Elegante de noche, flojo de día: el acento claro hay que bajarlo mucho para que sea legible.",
      variants: [
        { label: "claro", mode: "light", theme: "nord-light", accent: 4, source: "Nord Light" },
        { label: "oscuro", mode: "dark", theme: "nord-dark", accent: 6, source: "Nord" }
      ]
    },
    {
      id: "modus",
      name: "Modus",
      kind: "sistema",
      temp: "neutro",
      license: "GPL-3.0",
      url: "https://github.com/protesilaos/modus-themes",
      note:
        "Accesibilidad como premisa: 7:1 en texto por diseño y variantes para daltonismo. El extremo opuesto a Everforest en contraste.",
      variants: [
        { label: "Operandi", mode: "light", theme: "modus-operandi", accent: 4, source: "Modus Operandi" },
        { label: "Vivendi", mode: "dark", theme: "modus-vivendi", accent: 4, source: "Modus Vivendi" }
      ]
    }
  ];

  FAMS.forEach(function (fam) {
    fam.variants = fam.variants.map(function (v) {
      var scene = buildScene(v);
      scene.family = fam;
      return scene;
    });
  });

  root.PALETTE_LAB = {
    FAMS: FAMS,
    ROLE_ORDER: ROLE_ORDER,
    ROLE_LABEL: ROLE_LABEL,
    AUDIT_PAIRS: AUDIT_PAIRS,
    contrast: contrast,
    delta: delta,
    mix: mix,
    hexToRgb: hexToRgb,
    toOklch: toOklch,
    fromOklch: fromOklch,
    luminance: luminance,
    nearestHarmony: nearestHarmony,
    worstTextRatio: worstTextRatio,
    DATA: D
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
