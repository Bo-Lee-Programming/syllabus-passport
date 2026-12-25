// html2text_zh.mjs -- minimal HTML -> text extractor for course pages (no dependencies).
// Usage: node html2text_zh.mjs <in.html> [more.html ...] [--encoding=utf-8] [--keep-chrome] > out.txt
// Output: one line per paragraph / heading / list item / table row (cells joined by ' | ').
// Characters are kept exactly as in the source (no Traditional/Simplified conversion, no translation).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', middot: '·',
  hellip: '…', mdash: '—', ndash: '–', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  times: '×', bull: '•', emsp: ' ', ensp: ' ', thinsp: ' ', reg: '®', deg: '°' };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return Object.hasOwn(NAMED, e.toLowerCase()) ? NAMED[e.toLowerCase()] : m;
  });
}

function dropElements(html, tags) {
  for (const t of tags) {
    html = html.replace(new RegExp('<' + t + '[\\s>][\\s\\S]*?</' + t + '\\s*>', 'gi'), '\n');
  }
  return html;
}

const inline = (s) => decodeEntities(s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ''))
  .replace(/[ \t\r\n 　]+/g, ' ').trim();

const ROW = '\u0001';
const BLOCK = /<\/?(p|div|section|article|aside|h[1-6]|li|ul|ol|dl|dt|dd|table|thead|tbody|tfoot|blockquote|pre|hr|figure|figcaption|main|details|summary|address)(\s[^>]*)?\/?>/gi;

export function htmlToText(html, { keepChrome = false } = {}) {
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  // tags whose attributes span several lines must not be cut by the line splitter below
  html = html.replace(/<[a-zA-Z\/][^<>]*>/g, (t) => t.replace(/\s+/g, ' '));
  html = dropElements(html, ['script', 'style', 'noscript', 'svg', 'template', 'select', 'textarea', 'iframe']);
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const main = html.match(/<main[\s>][\s\S]*<\/main\s*>/i);
  let body = main ? main[0] : (html.match(/<body[\s>][\s\S]*<\/body\s*>/i) || [html])[0];
  if (!keepChrome) body = dropElements(body, ['nav', 'header', 'footer', 'form', 'head']);
  // table rows -> single lines, cells joined by ' | '
  body = body.replace(/<tr[\s>][\s\S]*?<\/tr\s*>/gi, (row) => {
    const cells = [];
    const re = /<t[dh](?:\s[^>]*)?>([\s\S]*?)(?=<t[dh][\s>]|<\/tr)/gi;
    let m;
    while ((m = re.exec(row))) cells.push(inline(m[1]));
    return '\n' + ROW + cells.join(' | ') + '\n';
  });
  body = body.replace(/<br\s*\/?>/gi, '\n').replace(BLOCK, '\n');
  const lines = [];
  for (const raw of body.split('\n')) {
    const t = raw.startsWith(ROW) ? raw.slice(1).trim() : inline(raw);
    if (t && t.replace(/[| ]/g, '') !== '') lines.push(t);
  }
  return { title: title ? inline(title) : null, lines };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const enc = (args.find((a) => a.startsWith('--encoding=')) || '--encoding=utf-8').split('=')[1];
  const keepChrome = args.includes('--keep-chrome');
  const opt = (k) => { const a = args.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
  const from = opt('from'), to = opt('to');
  const files = args.filter((a) => !a.startsWith('--'));
  if (!files.length) {
    console.error('usage: node html2text_zh.mjs <in.html> [...] [--encoding=utf-8] [--keep-chrome]');
    process.exit(2);
  }
  const out = [];
  for (const f of files) {
    const html = new TextDecoder(enc).decode(fs.readFileSync(f));
    let { title, lines } = htmlToText(html, { keepChrome });
    // --from / --to: keep lines from the first line starting with <from> up to (not including)
    // the first later line starting with <to>. Only cuts navigation/footer; no line is rewritten.
    if (from) { const i = lines.findIndex((l) => l.startsWith(from)); if (i < 0) throw new Error('--from marker not found in ' + f); lines = lines.slice(i); }
    if (to) { const j = lines.findIndex((l, k) => k > 0 && l.startsWith(to)); if (j < 0) throw new Error('--to marker not found in ' + f); lines = lines.slice(0, j); }
    out.push('### FILE: ' + path.basename(f));
    if (title) out.push('### TITLE: ' + title);
    out.push(...lines, '');
  }
  process.stdout.write(out.join('\n'));
}
