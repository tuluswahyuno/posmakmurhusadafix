'use strict';
const fs = require('fs');
const path = require('path');
const dir = path.join(path.dirname(require.resolve('lucide-static/package.json')), 'icons');
const cache = new Map();
/** Ikon Lucide inline (SVG). */
function icon(name, cls = '') {
  const key = name + '|' + cls;
  if (cache.has(key)) return cache.get(key);
  let svg = '';
  try {
    svg = fs.readFileSync(path.join(dir, `${name}.svg`), 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\s(width|height)="24"/g, '')
      .replace('<svg', `<svg aria-hidden="true" class="icon ${cls}"`)
      .replace(/\n\s*/g, ' ').trim();
  } catch (_) { svg = ''; }
  cache.set(key, svg);
  return svg;
}
module.exports = { icon };
