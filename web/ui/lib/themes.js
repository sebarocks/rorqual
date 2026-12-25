/* Rorqual · contrato de temas v2 (`@rorqual/webui`).
 *
 * `RORQUAL_TEMAS`: roles, seis paletas con su procedencia, sus tokens y sus retoques. Lo consume
 * cualquier cliente web sobre `@rorqual/webui`. El contrato está en `dev-docs/a2ui/kit.md` y los
 * selectores, en `themes.css`.
 */
(function (root) {
  root.RORQUAL_TEMAS = {
    "contract": 2,
    "version": "2.1.0",
    "roles": [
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
    ],
    "themes": [
      {
        "id": "classic",
        "name": "Rorqual Classic",
        "flag": "default",
        "official": true,
        "basedOn": {
          "name": "Rorqual",
          "author": "Rorqual",
          "license": "propia",
          "url": "",
          "variant": "tema del kit"
        },
        "license": "propia",
        "url": "",
        "sourceLabel": "kit actual · 18 roles",
        "note": "El tema del kit: papel cálido y verde petróleo. No necesitó retoques de color; lo único que cambia es la receta de insignia, que pasa a tinta sobre el tinte.",
        "tokens": {
          "light": {
            "canvas": "#f6f4ef",
            "surface": "#fffdf8",
            "surface-2": "#f0ede5",
            "ink": "#1b1a17",
            "muted": "#6a665d",
            "border": "#ddd7ca",
            "border-strong": "#c4bdae",
            "accent": "#0e6b5a",
            "accent-ink": "#ffffff",
            "accent-weak": "#e2f1ec",
            "danger": "#a2352b",
            "danger-ink": "#ffffff",
            "danger-weak": "#f7e5e2",
            "warning": "#8a5a00",
            "warning-weak": "#fbf0d9",
            "success": "#1f6b3a",
            "success-weak": "#e2f2e7",
            "focus": "#0e6b5a"
          },
          "dark": {
            "canvas": "#121310",
            "surface": "#1b1d19",
            "surface-2": "#23261f",
            "ink": "#f1eee6",
            "muted": "#a9a498",
            "border": "#34382f",
            "border-strong": "#4a4f42",
            "accent": "#5ac7b0",
            "accent-ink": "#0c201b",
            "accent-weak": "#17362f",
            "danger": "#e88377",
            "danger-ink": "#121310",
            "danger-weak": "#3a211e",
            "warning": "#e0b25c",
            "warning-weak": "#33290f",
            "success": "#7fce9a",
            "success-weak": "#16301f",
            "focus": "#5ac7b0"
          }
        },
        "changes": []
      },
      {
        "id": "zenbones",
        "name": "Rorqual Zenbones",
        "flag": null,
        "official": false,
        "basedOn": {
          "name": "Zenbones",
          "author": "mcchrish",
          "license": "MIT",
          "url": "https://github.com/mcchrish/zenbones.nvim",
          "variant": "default / dark"
        },
        "license": "MIT",
        "url": "https://github.com/mcchrish/zenbones.nvim",
        "sourceLabel": "Zenbones · 7 colores base",
        "note": "El tema de mcchrish, con su fondo de arena y sus acentos apagados. El original ya cumplía salvo una insignia: con tinta sobre el tinte no hay que tocar ningún color.",
        "tokens": {
          "light": {
            "canvas": "#f0edec",
            "surface": "#f8f7f6",
            "surface-2": "#e5e3e2",
            "ink": "#2c363c",
            "muted": "#62676b",
            "border": "#cecece",
            "border-strong": "#a5a8aa",
            "accent": "#286486",
            "accent-ink": "#ffffff",
            "accent-weak": "#dee0e3",
            "danger": "#a8334c",
            "danger-ink": "#ffffff",
            "danger-weak": "#ecdede",
            "warning": "#944927",
            "warning-weak": "#e9dfdc",
            "success": "#4f6c31",
            "success-weak": "#e2e2dc",
            "focus": "#286486"
          },
          "dark": {
            "canvas": "#1c1917",
            "surface": "#221f1d",
            "surface-2": "#272523",
            "ink": "#b4bdc3",
            "muted": "#848789",
            "border": "#373635",
            "border-strong": "#515152",
            "accent": "#6099c0",
            "accent-ink": "#1c1917",
            "accent-weak": "#272b2e",
            "danger": "#de6e7c",
            "danger-ink": "#1c1917",
            "danger-weak": "#362524",
            "warning": "#b77e64",
            "warning-weak": "#302722",
            "success": "#819b69",
            "success-weak": "#2a2a22",
            "focus": "#6099c0"
          }
        },
        "changes": []
      },
      {
        "id": "nord",
        "name": "Rorqual Nord",
        "flag": null,
        "official": false,
        "basedOn": {
          "name": "Nord",
          "author": "Arctic Ice Studio (Sven Greb)",
          "license": "MIT",
          "url": "https://github.com/nordtheme/nord",
          "variant": "16 colores; el claro es interpretación"
        },
        "license": "MIT",
        "url": "https://github.com/nordtheme/nord",
        "sourceLabel": "Nord · 16 colores",
        "note": "El azul del norte. En claro el acento no llegaba a 4,5 y el borde era casi invisible; se oscurecen apenas y el borde pasa a 1,35:1. En oscuro solo cambiaba la insignia.",
        "tokens": {
          "light": {
            "canvas": "#e5e9f0",
            "surface": "#eceff4",
            "surface-2": "#d8dee9",
            "ink": "#2e3440",
            "muted": "#4c566a",
            "border": "#c5cad2",
            "border-strong": "#9fa4ae",
            "accent": "#476993",
            "accent-ink": "#ffffff",
            "accent-weak": "#d6dde8",
            "danger": "#a94e58",
            "danger-ink": "#ffffff",
            "danger-weak": "#e2dce3",
            "warning": "#ebcb8b",
            "warning-weak": "#e6e7e8",
            "success": "#a3be8c",
            "success-weak": "#e0e6e8",
            "focus": "#476993"
          },
          "dark": {
            "canvas": "#2e3440",
            "surface": "#3b4252",
            "surface-2": "#434c5e",
            "ink": "#eceff4",
            "muted": "#9ca1aa",
            "border": "#4c566a",
            "border-strong": "#626772",
            "accent": "#88c0d0",
            "accent-ink": "#2e3440",
            "accent-weak": "#3c4855",
            "danger": "#f7949b",
            "danger-ink": "#2e3440",
            "danger-weak": "#4a424d",
            "warning": "#ebcb8b",
            "warning-weak": "#47494c",
            "success": "#a3be8c",
            "success-weak": "#3e474c",
            "focus": "#88c0d0"
          }
        },
        "changes": [
          {
            "mode": "claro",
            "role": "accent",
            "from": "#5e81ac",
            "to": "#476993",
            "delta": 0.0811,
            "reason": "acento a 4,6:1"
          },
          {
            "mode": "claro",
            "role": "border",
            "from": "#d8dee9",
            "to": "#c5cad2",
            "delta": 0.0619,
            "reason": "borde a 1,35:1"
          },
          {
            "mode": "claro",
            "role": "danger",
            "from": "#bf616a",
            "to": "#a94e58",
            "delta": 0.0648,
            "reason": "peligro a 4,6:1 sobre superficie"
          },
          {
            "mode": "oscuro",
            "role": "danger",
            "from": "#bf616a",
            "to": "#f7949b",
            "delta": 0.1652,
            "reason": "peligro a 4,6:1 sobre superficie"
          }
        ]
      },
      {
        "id": "catppuccin",
        "name": "Rorqual Catppuccin",
        "flag": null,
        "official": false,
        "basedOn": {
          "name": "Catppuccin",
          "author": "Catppuccin",
          "license": "MIT",
          "url": "https://github.com/catppuccin/catppuccin",
          "variant": "Latte / Mocha"
        },
        "license": "MIT",
        "url": "https://github.com/catppuccin/catppuccin",
        "sourceLabel": {
          "light": "Catppuccin · Latte",
          "dark": "Catppuccin · Mocha"
        },
        "note": "Latte y Mocha. Mocha ya cumplía salvo la insignia; Latte necesitaba el tenue (subtext1 en vez de subtext0) y un mauve apenas más oscuro. El resto queda igual.",
        "tokens": {
          "light": {
            "canvas": "#e6e9ef",
            "surface": "#eff1f5",
            "surface-2": "#ccd0da",
            "ink": "#4c4f69",
            "muted": "#5c5f77",
            "border": "#bcc0cc",
            "border-strong": "#acb0be",
            "accent": "#8535eb",
            "accent-ink": "#ffffff",
            "accent-weak": "#dcdbf0",
            "danger": "#d20f39",
            "danger-ink": "#ffffff",
            "danger-weak": "#e8dbe0",
            "warning": "#df8e1d",
            "warning-weak": "#e6e2e1",
            "success": "#40a02b",
            "success-weak": "#d9e4e0",
            "focus": "#8535eb"
          },
          "dark": {
            "canvas": "#181825",
            "surface": "#1e1e2e",
            "surface-2": "#313244",
            "ink": "#cdd6f4",
            "muted": "#a6adc8",
            "border": "#45475a",
            "border-strong": "#585b70",
            "accent": "#cba6f7",
            "accent-ink": "#181825",
            "accent-weak": "#302c42",
            "danger": "#f38ba8",
            "danger-ink": "#181825",
            "danger-weak": "#342837",
            "warning": "#f9e2af",
            "warning-weak": "#343238",
            "success": "#a6e3a1",
            "success-weak": "#2a3237",
            "focus": "#cba6f7"
          }
        },
        "changes": [
          {
            "mode": "claro",
            "role": "muted",
            "from": "#6c6f85",
            "to": "#5c5f77",
            "delta": 0.0552,
            "reason": "subtext1 en vez de subtext0"
          },
          {
            "mode": "claro",
            "role": "accent",
            "from": "#8839ef",
            "to": "#8535eb",
            "delta": 0.0105,
            "reason": "acento a 4,6:1"
          }
        ]
      },
      {
        "id": "rosepine",
        "name": "Rorqual Rosé Pine",
        "flag": null,
        "official": false,
        "basedOn": {
          "name": "Rosé Pine",
          "author": "mvllow",
          "license": "MIT",
          "url": "https://github.com/rose-pine/rose-pine",
          "variant": "Dawn / Moon"
        },
        "license": "MIT",
        "url": "https://github.com/rose-pine/rose-pine",
        "sourceLabel": {
          "light": "Rosé Pine · Dawn",
          "dark": "Rosé Pine · Moon"
        },
        "note": "Dawn y Moon. Dawn necesitaba tenue y borde; Moon, un acento apenas más claro. No tiene verde: el éxito toma el foam y el aviso, el gold.",
        "tokens": {
          "light": {
            "canvas": "#faf4ed",
            "surface": "#fffaf3",
            "surface-2": "#f2e9e1",
            "ink": "#464261",
            "muted": "#6c6885",
            "border": "#d9d3d4",
            "border-strong": "#b0abb6",
            "accent": "#286983",
            "accent-ink": "#ffffff",
            "accent-weak": "#e7e7e3",
            "danger": "#a95970",
            "danger-ink": "#ffffff",
            "danger-weak": "#f4e7e2",
            "warning": "#ea9d34",
            "warning-weak": "#f9ede0",
            "success": "#56949f",
            "success-weak": "#edece7",
            "focus": "#286983"
          },
          "dark": {
            "canvas": "#232136",
            "surface": "#2a273f",
            "surface-2": "#393552",
            "ink": "#e0def4",
            "muted": "#908caa",
            "border": "#393552",
            "border-strong": "#58566c",
            "accent": "#4595b6",
            "accent-ink": "#232136",
            "accent-weak": "#2a3249",
            "danger": "#eb6f92",
            "danger-ink": "#232136",
            "danger-weak": "#3e2d43",
            "warning": "#f6c177",
            "warning-weak": "#3e3742",
            "success": "#9ccfd8",
            "success-weak": "#33384c",
            "focus": "#4595b6"
          }
        },
        "changes": [
          {
            "mode": "claro",
            "role": "muted",
            "from": "#797593",
            "to": "#6c6885",
            "delta": 0.0451,
            "reason": "tenue a 4,8:1"
          },
          {
            "mode": "claro",
            "role": "border",
            "from": "#f2e9e1",
            "to": "#d9d3d4",
            "delta": 0.0681,
            "reason": "borde a 1,35:1"
          },
          {
            "mode": "claro",
            "role": "danger",
            "from": "#b4637a",
            "to": "#a95970",
            "delta": 0.0339,
            "reason": "peligro a 4,6:1 sobre superficie"
          },
          {
            "mode": "oscuro",
            "role": "accent",
            "from": "#3e8fb0",
            "to": "#4595b6",
            "delta": 0.0196,
            "reason": "acento a 4,6:1"
          }
        ]
      },
      {
        "id": "radiocity",
        "name": "Rorqual Radio City",
        "flag": null,
        "official": false,
        "attribution": "Inspirado en Radio CITTSB - Sebarocks",
        "basedOn": {
          "name": "Radio CITTSB",
          "author": "Sebarocks",
          "license": "propia",
          "url": "https://github.com/sebarocks/radio-cittsb",
          "variant": "paleta pastel; el oscuro conserva bloques amarillo, cian y lima"
        },
        "license": "propia",
        "url": "https://github.com/sebarocks/radio-cittsb",
        "sourceLabel": "Radio CITTSB · 6 colores base",
        "note": "Paleta pastel de mantequilla, cian, menta, agua, azul cielo y coral. En claro se oscurecen tinta, acento, borde y peligro para WCAG AA; en oscuro se mantiene la separación cromática en tres bloques (oro oscuro, cian petróleo y verde lima profundo) con los cinco colores vivos originales sin retoques.",
        "tokens": {
          "light": {
            "canvas": "#fefdca",
            "surface": "#d6f2f1",
            "surface-2": "#d6f9b5",
            "ink": "#1e3a56",
            "muted": "#45607c",
            "border": "#abc8cc",
            "border-strong": "#86a2be",
            "accent": "#3d6c9f",
            "accent-ink": "#ffffff",
            "accent-weak": "#c3e4f2",
            "danger": "#b54347",
            "danger-ink": "#ffffff",
            "danger-weak": "#fadcd9",
            "warning": "#855a00",
            "warning-weak": "#f7efb0",
            "success": "#2e6b27",
            "success-weak": "#d6f9b5",
            "focus": "#3d6c9f"
          },
          "dark": {
            "canvas": "#292610",
            "surface": "#103238",
            "surface-2": "#1b3b17",
            "ink": "#f5f9f2",
            "muted": "#a5dee5",
            "border": "#354a4f",
            "border-strong": "#4a6370",
            "accent": "#70a1d7",
            "accent-ink": "#0f1c2b",
            "accent-weak": "#1a3d61",
            "danger": "#f47c7c",
            "danger-ink": "#211011",
            "danger-weak": "#542024",
            "warning": "#fefdca",
            "warning-weak": "#474014",
            "success": "#d6f9b5",
            "success-weak": "#22461c",
            "focus": "#70a1d7"
          }
        },
        "changes": [
          {
            "mode": "claro",
            "role": "ink",
            "from": "#70a1d7",
            "to": "#1e3a56",
            "delta": 0.3569,
            "reason": "tinta principal legible sobre amarillo y cian"
          },
          {
            "mode": "claro",
            "role": "border",
            "from": "#a5dee5",
            "to": "#abc8cc",
            "delta": 0.0581,
            "reason": "borde desaturado y suave a 1,5:1 sobre superficie"
          },
          {
            "mode": "claro",
            "role": "border-strong",
            "from": "#70a1d7",
            "to": "#86a2be",
            "delta": 0.0445,
            "reason": "borde fuerte menos saturado"
          },
          {
            "mode": "claro",
            "role": "accent",
            "from": "#70a1d7",
            "to": "#3d6c9f",
            "delta": 0.1743,
            "reason": "acento a 4,6:1 sobre superficie y blanco"
          },
          {
            "mode": "claro",
            "role": "danger",
            "from": "#f47c7c",
            "to": "#b54347",
            "delta": 0.1822,
            "reason": "peligro a 4,6:1 sobre superficie y blanco"
          }
        ]
      }
    ]
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
