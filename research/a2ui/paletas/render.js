/* Laboratorio de paletas · render
 *
 * Construye la lámina de contacto, las fichas, la tabla de Harmony y la
 * auditoría a partir de PALETTE_LAB. Sin dependencias ni build.
 */
(function () {
  "use strict";

  var LAB = window.PALETTE_LAB;
  var FAMS = LAB.FAMS;
  var ROLE_ORDER = LAB.ROLE_ORDER;
  var ROLE_LABEL = LAB.ROLE_LABEL;
  var contrast = LAB.contrast;

  var FEATURED = ["rorqual", "ghostty", "catppuccin", "harmony"];

  /* ---------- utilidades ------------------------------------------------ */

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function pct(ratio) {
    return ratio.toFixed(2).replace(".", ",");
  }

  function hex(c) {
    return String(c).toLowerCase();
  }

  function roleName(k) {
    return ROLE_LABEL[k] || k;
  }

  function styleFor(scene) {
    var parts = ROLE_ORDER.map(function (k) {
      return "--" + k + ":" + scene.roles[k];
    });
    if (scene.ansi) {
      scene.ansi.forEach(function (c, i) {
        parts.push("--a" + i + ":" + c);
      });
    }
    return parts.join(";");
  }

  function auditMap(scene) {
    var map = {};
    scene.audit.forEach(function (r) {
      map[r.key] = r;
    });
    return map;
  }

  function scoreClass(ratio, target) {
    if (ratio >= target) return "ok";
    return ratio >= target * 0.8 ? "warn" : "bad";
  }

  /* ---------- controles de sintaxis ------------------------------------- */

  function tileDots(scene) {
    if (scene.ansi) return scene.ansi;
    return ROLE_ORDER.slice(0, 16).map(function (k) {
      return scene.roles[k];
    });
  }

  function codeColors(scene) {
    if (scene.ansi) {
      return {
        key: "var(--a5)",
        fn: "var(--a4)",
        str: "var(--a2)",
        num: "var(--a3)",
        com: "var(--a8)",
        note: "ANSI sin retocar"
      };
    }
    return {
      key: "var(--accent)",
      fn: "var(--ink)",
      str: "var(--success)",
      num: "var(--warning)",
      com: "var(--muted)",
      note: "roles semánticos"
    };
  }

  var CODE = [
    '<span class="t-key">const</span> <span class="t-fn">elegir</span> = (<span class="t-var">vuelo</span>) =&gt; {',
    '  <span class="t-key">if</span> (<span class="t-var">vuelo</span>.<span class="t-fn">asiento</span> === <span class="t-str">"14A"</span>) {',
    '    <span class="t-key">return</span> <span class="t-num">1284</span> + <span class="t-num">42</span>;',
    "  }",
    '  <span class="t-com">// otro asiento</span>',
    '  <span class="t-key">return</span> <span class="t-var">vuelo</span>.<span class="t-fn">precio</span>;',
    "};"
  ];

  /* ---------- escena ----------------------------------------------------- */

  function sceneHTML(scene, opts) {
    opts = opts || {};
    var c = codeColors(scene);
    var a = auditMap(scene);
    var text = a.text,
      muted = a.muted,
      accent = a.accent,
      button = a.button,
      border = a.border;

    var ladder = ROLE_ORDER.map(function (k) {
      return (
        '<i style="background:' +
        scene.roles[k] +
        '" data-derived="' +
        (scene.native[k] ? "false" : "true") +
        '" title="' +
        roleName(k) +
        " · " +
        scene.roles[k] +
        '"></i>'
      );
    }).join("");

    var ansiStrip = "";
    if (scene.ansi) {
      ansiStrip =
        '<div class="strip-label">ANSI 0–15</div><div class="ansi">' +
        scene.ansi
          .map(function (col, i) {
            return (
              '<i style="background:' + col + '" title="ANSI ' + i + " · " + col + '"></i>'
            );
          })
          .join("") +
        "</div>";
    } else if (scene.ramps) {
      ansiStrip = scene.ramps
        .map(function (ramp) {
          var steps = LAB.DATA.harmony[ramp];
          if (!steps) return "";
          return (
            '<div class="strip-label">' +
            ramp +
            " · 50 → 950</div><div class=\"ramp\">" +
            Object.keys(steps)
              .map(function (step) {
                return (
                  '<i style="background:' +
                  steps[step] +
                  '" title="' +
                  ramp +
                  " " +
                  step +
                  " · " +
                  steps[step] +
                  '"></i>' 
                );
              })
              .join("") +
            "</div>"
          );
        })
        .join("");
    }

    var code = CODE.join("\n");

    return (
      '<div class="scene' +
      (opts.small ? " scene--small" : "") +
      '" data-mode="' +
      scene.mode +
      '" data-kind="' +
      scene.family.kind +
      '" data-temp="' +
      scene.family.temp +
      '" id="s-' +
      scene.family.id +
      "-" +
      scene.mode +
      '" style="' +
      styleFor(scene) +
      '">' +
      '<div class="scene-bar">' +
      '<span class="scene-mode">' +
      esc(scene.label) +
      "</span>" +
      '<span class="scene-source">' +
      esc(scene.source) +
      "</span>" +
      '<span class="scene-score ' +
      scoreClass(text.ratio, 4.5) +
      '">texto ' +
      pct(text.ratio) +
      "</span>" +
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
      '<div class="codepane-bar"><span>vuelo.ts</span><span class="dim">' +
      c.note +
      "</span></div>" +
      '<pre style="--ck:' +
      c.key +
      ";--cf:" +
      c.fn +
      ";--cs:" +
      c.str +
      ";--cn:" +
      c.num +
      ";--cc:" +
      c.com +
      '">' +
      markCode(code) +
      "</pre>" +
      "</div>" +
      "</div>" +
      '<div class="ladder" aria-hidden="true">' +
      ladder +
      "</div>" +
      '<div class="scene-foot">' +
      '<span class="metric"><b>' +
      pct(muted.ratio) +
      "</b> tenue</span>" +
      '<span class="metric"><b>' +
      pct(accent.ratio) +
      "</b> acento</span>" +
      '<span class="metric"><b>' +
      pct(button.ratio) +
      "</b> botón</span>" +
      '<span class="metric"><b>' +
      pct(border.ratio) +
      "</b> borde</span>" +
      '<span class="metric metric--wide">' +
      (scene.spec.explicit
        ? "roles de color nativos"
        : scene.adjustments.length + " de 4 roles de color ajustados") +
      "</span>" +
      "</div>" +
      ansiStrip +
      "</div>"
    );
  }

  function markCode(code) {
    return code
      .replace(/<span class="t-key">/g, '<span style="color:var(--ck)">')
      .replace(/<span class="t-fn">/g, '<span style="color:var(--cf);font-weight:600">')
      .replace(/<span class="t-str">/g, '<span style="color:var(--cs)">')
      .replace(/<span class="t-num">/g, '<span style="color:var(--cn)">')
      .replace(/<span class="t-com">/g, '<span style="color:var(--cc);font-style:italic">');
  }

  /* ---------- lámina de contacto ---------------------------------------- */

  function tileHTML(scene) {
    var a = auditMap(scene);
    var worst = LAB.worstTextRatio(scene.audit);
    var dots = tileDots(scene).slice(0, 16);
    return (
      '<a class="tile" href="#' +
      (scene.mode === "dark" ? "s-" + scene.family.id + "-dark" : "s-" + scene.family.id + "-light") +
      '" data-kind="' +
      scene.family.kind +
      '" data-temp="' +
      scene.family.temp +
      '" data-mode="' +
      scene.mode +
      '">' +
      '<span class="tile-head"><span class="tile-name">' +
      esc(scene.family.name) +
      '</span><span class="tile-variant">' +
      esc(scene.label) +
      "</span></span>" +
      '<span class="tile-sample" style="background:' +
      scene.roles.canvas +
      ";color:" +
      scene.roles.ink +
      '"><span class="tile-aa">Aa</span><span class="tile-mini" style="background:' +
      scene.roles.surface +
      ";border-color:" +
      scene.roles.border +
      '"><i style="background:' +
      scene.roles.accent +
      '"></i><i style="background:' +
      scene.roles["accent-weak"] +
      '"></i></span></span>' +
      '<span class="tile-dots">' +
      dots
        .map(function (col) {
          return '<i style="background:' + col + '"></i>';
        })
        .join("") +
      "</span>" +
      '<span class="tile-foot"><span>' +
      esc(scene.family.license) +
      '</span><span class="' +
      scoreClass(worst, 4.5) +
      '">peor ' +
      pct(worst) +
      "</span></span>" +
      "</a>"
    );
  }

  /* ---------- ficha ------------------------------------------------------ */

  function fichaHTML(fam) {
    var scenes = fam.variants.map(function (v) {
      return sceneHTML(v, { small: fam.variants.length > 1 });
    });
    var wide = fam.variants.length === 1;

    var rows = ROLE_ORDER.map(function (role) {
      var cells = fam.variants
        .map(function (v) {
          var derived = v.native[role] ? "" : '<span class="mark" title="derivado del tema">*</span>';
          return (
            '<td><span class="cell-swatch" style="background:' +
            v.roles[role] +
            '"></span><code>' +
            hex(v.roles[role]) +
            "</code>" +
            derived +
            "</td>"
          );
        })
        .join("");
      if (wide) cells += '<td class="cell-empty">—</td>';
      return "<tr><th>" + roleName(role) + " <code>--" + role + "</code></th>" + cells + "</tr>";
    }).join("");

    var heads = fam.variants
      .map(function (v) {
        return "<th>" + esc(v.mode === "light" ? "claro" : "oscuro") + "</th>";
      })
      .join("");
    if (wide) heads += '<th class="cell-empty">—</th>';

    var changes = [];
    fam.variants.forEach(function (v) {
      v.adjustments.forEach(function (adj) {
        changes.push(
          '<li><span class="mono">' +
            (v.mode === "light" ? "claro" : "oscuro") +
            " · " +
            roleName(adj.role) +
            "</span> " +
            adj.from +
            " <span class=\"dim\">(" +
            pct(adj.fromRatio) +
            ":1)</span> → " +
            adj.to +
            ' <span class="dim">(' +
            pct(adj.toRatio) +
            ":1)</span></li>"
        );
      });
    });

    var css = fam.variants
      .map(function (v) {
        return (
          "/* " +
          (v.mode === "light" ? "claro" : "oscuro") +
          " · " +
          v.source +
          " */\n:root[data-theme=\"" +
          v.mode +
          "\"] {\n" +
          ROLE_ORDER.map(function (role) {
            return "  --" + role + ": " + v.roles[role] + ";";
          }).join("\n") +
          "\n}"
        );
      })
      .join("\n\n");

    return (
      '<article class="ficha' +
      (fam.variants.length === 1 ? " ficha--wide" : "") +
      '" id="f-' +
      fam.id +
      '" data-kind="' +
      fam.kind +
      '" data-temp="' +
      fam.temp +
      '">' +
      '<header class="ficha-head">' +
      "<div>" +
      "<h3>" +
      esc(fam.name) +
      " " +
      '<span class="tag tag--' +
      fam.kind +
      '">' +
      (fam.kind === "sistema" ? "paleta de sistema" : fam.kind === "base" ? "línea base" : "tema de terminal") +
      "</span>" +
      '<span class="tag tag--temp">' +
      esc(fam.temp) +
      "</span>" +
      "</h3>" +
      '<p class="ficha-meta"><span class="mono">' +
      esc(fam.license) +
      "</span>" +
      (fam.url
        ? ' · <a href="' +
          fam.url +
          '" target="_blank" rel="noreferrer noopener">repo ↗</a>'
        : " · sin fuente externa") +
      "</p>" +
      "</div>" +
      "<p>" +
      esc(fam.note) +
      "</p>" +
      "</header>" +
      '<div class="scenes">' +
      scenes.join("") +
      "</div>" +
      '<div class="ficha-tail">' +
      '<details class="tokens"><summary>17 roles · hex y procedencia</summary>' +
      '<div class="tokens-body">' +
      '<table class="token-table"><thead><tr><th>rol</th>' +
      heads +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table>" +
      '<p class="tokens-note"><span class="mark">*</span> derivado: el autor del tema no publica ese rol de UI. Se calculó mezclando en OKLab y, si hacía falta, moviendo luminosidad hasta 4.5:1.</p>' +
      (changes.length
        ? '<ul class="changes">' + changes.join("") + "</ul>"
        : '<p class="tokens-note">Ningún color de la paleta necesitó reajuste de contraste; los cuatro roles de color son nativos.</p>') +
      "<pre class=\"css\">" +
      esc(css) +
      "</pre>" +
      "</div></details>" +
      "</div>" +
      "</article>"
    );
  }

  /* ---------- tabla Harmony --------------------------------------------- */

  function harmonyTable() {
    var base = FAMS[0];
    var light = base.variants[0],
      dark = base.variants[1];
    var rows = ROLE_ORDER.map(function (role) {
      var l = LAB.nearestHarmony(light.roles[role]);
      var d = LAB.nearestHarmony(dark.roles[role]);
      function cell(scene, near) {
        var tone = near.delta <= 0.02 ? "same" : near.delta <= 0.05 ? "close" : "off";
        return (
          '<td><span class="cell-swatch" style="background:' +
          scene.roles[role] +
          '"></span><code>' +
          scene.roles[role] +
          "</code></td>" +
          '<td>' +
          near.family +
          " " +
          near.step +
          ' <span class="dim">' +
          near.hex +
          "</span></td>" +
          '<td><span class="delta ' +
          tone +
          '">Δ ' +
          near.delta.toFixed(3).replace(".", ",") +
          "</span></td>"
        );
      }
      return (
        "<tr><th>" +
        roleName(role) +
        "</th>" +
        cell(light, l) +
        cell(dark, d) +
        "</tr>"
      );
    }).join("");

    return (
      "<table class=\"harmony-table\"><thead><tr>" +
      "<th>rol</th>" +
      '<th>actual claro</th><th>paso Harmony más cercano</th><th>Δ</th>' +
      '<th>actual oscuro</th><th>paso Harmony más cercano</th><th>Δ</th>' +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table>"
    );
  }

  /* ---------- auditoría -------------------------------------------------- */

  function auditTable() {
    var rows = [];
    FAMS.forEach(function (fam) {
      fam.variants.forEach(function (scene) {
        var map = auditMap(scene);
        rows.push({
          fam: fam.name,
          label: scene.label,
          mode: scene.mode,
          id: "s-" + fam.id + "-" + scene.mode,
          a: map,
          worst: LAB.worstTextRatio(scene.audit),
          adjustments: scene.adjustments.length
        });
      });
    });
    rows.sort(function (x, y) {
      return x.worst - y.worst;
    });

    var body = rows
      .map(function (r) {
        function td(key) {
          var item = r.a[key];
          return (
            '<td class="' + (item.pass ? "" : "bad") + '">' + pct(item.ratio) + "</td>"
          );
        }
        var bad = r.a.text.pass && r.a.muted.pass && r.a.accent.pass && r.a.button.pass && r.a.badge.pass;
        return (
          "<tr" +
          (bad ? "" : ' class="row-bad"') +
          '><td class="cell-name"><a href="#' +
          r.id +
          '">' +
          esc(r.fam) +
          "</a> <span class=\"dim\">" +
          esc(r.label) +
          "</span></td>" +
          '<td class="dim">' +
          (r.mode === "light" ? "claro" : "oscuro") +
          "</td>" +
          td("text") +
          td("muted") +
          td("accent") +
          td("button") +
          td("border") +
          td("badge") +
          '<td class="' +
          (r.adjustments >= 3 ? "warn" : r.adjustments === 0 ? "ok" : "dim") +
          '">' +
          r.adjustments +
          "/4</td></tr>"
        );
      })
      .join("");

    return (
      '<table class="audit-table"><thead><tr>' +
      "<th>familia</th><th>modo</th><th>texto</th><th>tenue</th><th>acento</th><th>botón</th><th>borde</th><th>insignia</th><th>ajustes</th>" +
      "</tr></thead><tbody>" +
      body +
      "</tbody></table>"
    );
  }

  /* ---------- resumen ---------------------------------------------------- */

  function summary() {
    var scenes = 0,
      adjusted = 0,
      adjustments = 0,
      passes = 0;
    FAMS.forEach(function (fam) {
      fam.variants.forEach(function (scene) {
        scenes++;
        adjustments += scene.adjustments.length;
        if (scene.adjustments.length) adjusted++;
        if (
          scene.audit.every(function (r) {
            return r.pass;
          })
        )
          passes++;
      });
    });
    var out = [
      ["familias", FAMS.length],
      ["externas", FAMS.length - 1],
      ["escenas", scenes],
      ["roles", ROLE_ORDER.length],
      ["con ajuste", adjusted + " de " + scenes],
      ["AA tras ajuste", passes + " de " + scenes]
    ];
    return out;
  }

  /* ---------- montaje ---------------------------------------------------- */

  function mount() {
    var contact = document.getElementById("contact");
    var featured = document.getElementById("fichas-featured");
    var more = document.getElementById("fichas-more");
    var harmony = document.getElementById("harmony-table");
    var audit = document.getElementById("audit-table");
    var facts = document.getElementById("facts");

    var tiles = [];
    FAMS.forEach(function (fam) {
      fam.variants.forEach(function (scene) {
        tiles.push(tileHTML(scene));
      });
    });
    contact.innerHTML = tiles.join("");

    var featFams = FAMS.filter(function (f) {
      return FEATURED.indexOf(f.id) >= 0;
    });
    var otherFams = FAMS.filter(function (f) {
      return FEATURED.indexOf(f.id) < 0;
    });
    featured.innerHTML = featFams.map(fichaHTML).join("");
    more.innerHTML = otherFams.map(fichaHTML).join("");

    harmony.innerHTML = harmonyTable();
    audit.innerHTML = auditTable();

    facts.innerHTML = summary()
      .map(function (row) {
        return (
          '<div class="fact"><dt>' +
          row[0] +
          "</dt><dd>" +
          row[1] +
          "</dd></div>"
        );
      })
      .join("");

    wireFilters();
  }

  /* ---------- filtros ---------------------------------------------------- */

  function wireFilters() {
    var state = { kind: "all", temp: "all" };
    var kindButtons = Array.prototype.slice.call(document.querySelectorAll("[data-filter-kind]"));
    var tempButtons = Array.prototype.slice.call(document.querySelectorAll("[data-filter-temp]"));
    var count = document.getElementById("filter-count");

    function apply() {
      var shown = 0;
      var all = document.querySelectorAll(".tile, .ficha");
      Array.prototype.forEach.call(all, function (el) {
        var kindOk = state.kind === "all" || el.getAttribute("data-kind") === state.kind;
        var tempOk = state.temp === "all" || el.getAttribute("data-temp") === state.temp;
        var visible = kindOk && tempOk;
        el.toggleAttribute("hidden", !visible);
        if (visible && el.classList.contains("ficha")) shown++;
      });
      if (count) count.textContent = shown + " fichas visibles";
      kindButtons.forEach(function (b) {
        b.setAttribute("aria-pressed", String(b.getAttribute("data-filter-kind") === state.kind));
      });
      tempButtons.forEach(function (b) {
        b.setAttribute("aria-pressed", String(b.getAttribute("data-filter-temp") === state.temp));
      });
    }

    kindButtons.forEach(function (b) {
      b.addEventListener("click", function () {
        state.kind = b.getAttribute("data-filter-kind");
        apply();
      });
    });
    tempButtons.forEach(function (b) {
      b.addEventListener("click", function () {
        state.temp = b.getAttribute("data-filter-temp");
        apply();
      });
    });

    var mark = document.getElementById("mark-derived");
    if (mark) {
      mark.addEventListener("change", function () {
        document.body.classList.toggle("mark-derived", mark.checked);
      });
    }
    apply();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
