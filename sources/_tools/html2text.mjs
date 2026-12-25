// html2text.mjs -- deterministic HTML -> plain text for MIT OCW course pages.
// Usage: node html2text.mjs <input.html> <output.txt> [--whole]
// Takes the content of <main id="course-content-section"> (falls back to <main>, then <body>),
// drops scripts/styles/navigation, and writes one line per paragraph / heading / list item / table row.
// Table cells are joined with ' | '; separate paragraphs / list items inside one cell are joined with ' // '. No dependencies.
import { readFileSync, writeFileSync } from 'node:fs';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '\u2019', lsquo: '\u2018',
  rdquo: '\u201D', ldquo: '\u201C', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', times: '\u00D7',
  reg: '\u00AE', copy: '\u00A9', trade: '\u2122', deg: '\u00B0', minus: '\u2212', middot: '\u00B7',
  le: '\u2264', ge: '\u2265', ne: '\u2260', infin: '\u221E', rarr: '\u2192', larr: '\u2190', pi: '\u03C0',
  lambda: '\u03BB', sigma: '\u03C3', mu: '\u03BC', theta: '\u03B8', alpha: '\u03B1', beta: '\u03B2',
  eacute: '\u00E9', ouml: '\u00F6', uuml: '\u00FC', frac12: '\u00BD', sect: '\u00A7', bull: '\u2022', shy: '' };

function decode(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return Object.prototype.hasOwnProperty.call(ENT, e) ? ENT[e] : m;
  });
}
const inline = (s) => decode(s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).replace(/[\s\u00A0]+/g, ' ').trim();

// A table cell can hold several paragraphs / list items; keep them apart with ' // '.
const cell = (c) => c.replace(/<br\s*\/?>|<\/?(p|li|div|ul|ol)\b[^>]*>/gi, '\u0002').split('\u0002').map(inline).filter(Boolean).join(' // ');

export function html2text(html, whole = false) {
  let h = html.replace(/\r\n?/g, '\n');
  if (!whole) {
    let m = h.match(/<main\b[^>]*id="course-content-section"[^>]*>([\s\S]*?)<\/main>/i)
         || h.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)
         || h.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    if (m) h = m[1];
    // Pages without <main> (e.g. the OCW terms page): keep from the first <h1> to the footer.
    if (m && !/<main/i.test(html)) {
      const a = h.search(/<h1/i), b = h.search(/<footer/i);
      if (a >= 0) h = h.slice(a, b > a ? b : undefined);
    }
  }
  h = h.replace(/<!--[\s\S]*?-->/g, '')
       .replace(/<(script|style|noscript|svg|nav|header|footer|template)\b[\s\S]*?<\/\1>/gi, '');
  // Tables: one line per row, cells joined with ' | '.
  h = h.replace(/<table\b[\s\S]*?<\/table>/gi, (t) => {
    const rows = [];
    for (const r of t.match(/<tr\b[\s\S]*?<\/tr>/gi) || []) {
      const cells = (r.match(/<t[hd]\b[\s\S]*?<\/t[hd]>/gi) || []).map(cell);
      if (cells.some((c) => c !== '')) rows.push(cells.join(' | '));
    }
    return '\u0001' + rows.map((x) => '\u0000' + x).join('\u0001') + '\u0001';
  });
  // Source line breaks inside a block are not paragraph breaks.
  h = h.replace(/\n/g, ' ').replace(/\u0001/g, '\n');
  // Block-level boundaries become line breaks.
  h = h.replace(/<br\s*\/?>/gi, '\n')
       .replace(/<\/?(p|div|section|article|h[1-6]|li|ul|ol|dl|dt|dd|blockquote|pre|hr|figure|figcaption|iframe|details|summary)\b[^>]*>/gi, '\n');
  const out = [];
  for (const line of h.split('\n')) {
    const t = line[0] === '\u0000' ? line.slice(1) : inline(line);
    if (t) out.push(t);
  }
  return out.join('\n') + '\n';
}

if (process.argv[1] && process.argv[1].split(String.fromCharCode(92)).join('/').endsWith('html2text.mjs')) {
  const [inp, outp, flag] = process.argv.slice(2);
  if (!inp || !outp) { console.error('usage: node html2text.mjs <in.html> <out.txt> [--whole]'); process.exit(2); }
  writeFileSync(outp, html2text(readFileSync(inp, 'utf8'), flag === '--whole'), 'utf8');
}
