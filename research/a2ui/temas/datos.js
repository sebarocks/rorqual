/* Paletas originales de los cinco temas, sin pasar por los ANSI de Ghostty.
 *
 * Catppuccin: palette.json oficial (Latte y Mocha).
 * Nord: nord.scss oficial (16 colores).
 * Zenbones: base HSLuv del tema (bg, fg, rose, leaf, wood, water, blossom).
 * Rosé Pine: palette.json oficial (Dawn y Moon).
 * Rorqual: tokens actuales del kit.
 *
 * Los roles que una familia no define (superficie, borde, tenue) se derivan en
 * motor.js con una regla mecánica y se marcan con *.
 */
(function (root) {
  root.TEMAS_DATOS = {
    catppuccin: {"latte":{"rosewater":"#dc8a78","flamingo":"#dd7878","pink":"#ea76cb","mauve":"#8839ef","red":"#d20f39","maroon":"#e64553","peach":"#fe640b","yellow":"#df8e1d","green":"#40a02b","teal":"#179299","sky":"#04a5e5","sapphire":"#209fb5","blue":"#1e66f5","lavender":"#7287fd","text":"#4c4f69","subtext1":"#5c5f77","subtext0":"#6c6f85","overlay2":"#7c7f93","overlay1":"#8c8fa1","overlay0":"#9ca0b0","surface2":"#acb0be","surface1":"#bcc0cc","surface0":"#ccd0da","base":"#eff1f5","mantle":"#e6e9ef","crust":"#dce0e8"},"mocha":{"rosewater":"#f5e0dc","flamingo":"#f2cdcd","pink":"#f5c2e7","mauve":"#cba6f7","red":"#f38ba8","maroon":"#eba0ac","peach":"#fab387","yellow":"#f9e2af","green":"#a6e3a1","teal":"#94e2d5","sky":"#89dceb","sapphire":"#74c7ec","blue":"#89b4fa","lavender":"#b4befe","text":"#cdd6f4","subtext1":"#bac2de","subtext0":"#a6adc8","overlay2":"#9399b2","overlay1":"#7f849c","overlay0":"#6c7086","surface2":"#585b70","surface1":"#45475a","surface0":"#313244","base":"#1e1e2e","mantle":"#181825","crust":"#11111b"}},
    nord: {"nord0":"#2e3440","nord1":"#3b4252","nord2":"#434c5e","nord3":"#4c566a","nord4":"#d8dee9","nord5":"#e5e9f0","nord6":"#eceff4","nord7":"#8fbcbb","nord8":"#88c0d0","nord9":"#81a1c1","nord10":"#5e81ac","nord11":"#bf616a","nord12":"#d08770","nord13":"#ebcb8b","nord14":"#a3be8c","nord15":"#b48ead"},
    zenbones: {"light":{"bg":"#f0edec","fg":"#2c363c","rose":"#a8334c","leaf":"#4f6c31","wood":"#944927","water":"#286486","blossom":"#88507d"},"dark":{"bg":"#1c1917","fg":"#b4bdc3","rose":"#de6e7c","leaf":"#819b69","wood":"#b77e64","water":"#6099c0","blossom":"#b279a7"}},
    rosepine: {"dawn":{"base":"#faf4ed","surface":"#fffaf3","overlay":"#f2e9e1","muted":"#9893a5","subtle":"#797593","text":"#464261","love":"#b4637a","gold":"#ea9d34","rose":"#d7827e","pine":"#286983","foam":"#56949f","iris":"#907aa9"},"moon":{"base":"#232136","surface":"#2a273f","overlay":"#393552","muted":"#6e6a86","subtle":"#908caa","text":"#e0def4","love":"#eb6f92","gold":"#f6c177","rose":"#ea9a97","pine":"#3e8fb0","foam":"#9ccfd8","iris":"#c4a7e7"}},
    rorqual: {"light":{"canvas":"#f6f4ef","surface":"#fffdf8","surface-2":"#f0ede5","ink":"#1b1a17","muted":"#6a665d","border":"#ddd7ca","border-strong":"#c4bdae","accent":"#0e6b5a","accent-ink":"#ffffff","accent-weak":"#e2f1ec","danger":"#a2352b","danger-ink":"#ffffff","danger-weak":"#f7e5e2","warning":"#8a5a00","warning-weak":"#fbf0d9","success":"#1f6b3a","success-weak":"#e2f2e7","focus":"#0e6b5a"},"dark":{"canvas":"#121310","surface":"#1b1d19","surface-2":"#23261f","ink":"#f1eee6","muted":"#a9a498","border":"#34382f","border-strong":"#4a4f42","accent":"#5ac7b0","accent-ink":"#0c201b","accent-weak":"#17362f","danger":"#e88377","danger-ink":"#121310","danger-weak":"#3a211e","warning":"#e0b25c","warning-weak":"#33290f","success":"#7fce9a","success-weak":"#16301f","focus":"#5ac7b0"}}
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
