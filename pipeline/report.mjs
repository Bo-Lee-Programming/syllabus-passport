// Prints the outcome of every evaluated pair under every rule profile. Run: node pipeline/report.mjs
import fs from 'node:fs';
import { judge, makeItCount } from '../site/engine/judge.js';
const lib = JSON.parse(fs.readFileSync(new URL('../site/data/library.json', import.meta.url), 'utf8'));
const C = Object.fromEntries(lib.courses.map(c => [c.id, c]));
const A = (h, o) => lib.alignments.find(a => a.home === h && a.host === o) ?? { host: o, cells: [] };
const combos = lib.alignments.map(a => [a.home, [a.host]]);
const byHome = {}; for (const a of lib.alignments) (byHome[a.home] ??= []).push(a.host);
for (const [h, os] of Object.entries(byHome)) if (os.length > 1) combos.push([h, os]);
for (const [h, os] of combos) {
  console.log(`\n${C[h].title_en} ← ${os.map(o => C[o].course_number).join(' + ')}`);
  for (const p of lib.profiles) {
    const j = judge(C[h], os.map(o => C[o]), os.map(o => A(h, o)), p, { prior_approval: true });
    const u = j.coverage.by_units, w = j.coverage.by_hours;
    console.log(`  ${p.id.padEnd(22)} ${j.overall.padEnd(28)} units ${u.lower}-${u.upper}/${u.total}${w ? ` weighted ${w.lower}-${w.upper}/${w.total}` : ''} | ${j.findings.map(f => `${f.key.split('_')[0]}:${f.outcome}`).join(' ')}`);
    if (p.id === 'sjtu-antai-guide') {
      const m = makeItCount(C[h], os.map(o => C[o]), lib.courses.filter(c => c.side === 'host' && lib.alignments.some(a => a.home === h && a.host === c.id)), o => A(h, o.id), p, { prior_approval: true });
      for (const o of m.options) console.log(`      option: ${o.action} → ${o.result?.overall ?? '-'} | ${o.text.slice(0, 110)}`);
      const hf = j.findings.find(f => f.key === 'hours_per_credit');
      console.log(`      hours A: ${hf.nominal?.working ?? '-'} | B: ${hf.minutes?.working ?? '-'}`);
    }
  }
}
