// Builds site/data/library.json from sources/ (public syllabi), rules/ (rule profiles) and pipeline/votes/ (model runs).
// Deterministic: same inputs, same output. Run: node pipeline/build-library.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const json = p => JSON.parse(rd(p));
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const VERSION = '2026-12-05.1';
const PROMPT_VERSION = 'align-v1';

/** Numbered source lines. Block id = file letter + 1-based line number of the extracted text file. */
function blocksOf(dir, file, letter) {
  const p = `sources/${dir}/${file}`;
  if (!fs.existsSync(path.join(ROOT, p))) return [];
  return rd(p).split(/\r?\n/).map((t, i) => ({ id: `${letter}${i + 1}`, text: t.trim() })).filter(b => b.text && !b.text.startsWith('### '));
}
const between = (blocks, from, to) => { const a = blocks.findIndex(b => b.text === from), z = blocks.findIndex(b => b.text.startsWith(to)); return blocks.slice(a + 1, z); };
const find = (blocks, re) => blocks.find(b => re.test(b.text));
const kindOf = t => (/\breview\b/i.test(t) ? 'review' : /\b(exam|quiz|mid-term)\b/i.test(t) ? 'exam' : 'lecture');

// ---------- host courses (MIT OpenCourseWare) ----------

function hostCourse(dir, parse, hours) {
  const meta = json(`sources/${dir}/meta.json`);
  const s = blocksOf(dir, 'syllabus.txt', 's'), c = blocksOf(dir, 'calendar.txt', 'c');
  const units = parse(c);
  const pattern = s.filter(b => /^(Lectures|Recitations?|Studios|Tutorials):/.test(b.text));
  const lec = pattern.find(b => b.text.startsWith('Lectures:'));
  const teaching = units.filter(u => u.kind !== 'exam').length;
  return {
    id: dir, side: 'host', title: `${meta.course_number} ${meta.title}`, title_en: meta.title, course_number: `MIT ${meta.course_number}`,
    institution: 'Massachusetts Institute of Technology (MIT OpenCourseWare)', term: meta.term, instructors: meta.instructors, lang: 'en',
    credits: { value: null, note: 'The OCW pages do not state units.' },
    hours: { ...hours, sessions_listed: teaching, quote: lec.text, block: lec.id,
      basis: `${teaching} lecture sessions listed in the course calendar (in-class exams and the final are not counted).`,
      not_counted: pattern.filter(b => b !== lec).map(b => b.text).join('; ') || null },
    units, blocks: Object.fromEntries([...s, ...c].map(b => [b.id, b.text])),
    source: { url: meta.urls.syllabus, calendar_url: meta.urls.calendar, license: meta.license, license_url: meta.license_url, attribution: meta.attribution, fetched: meta.fetched_utc },
  };
}
const tableRows = c => c.filter(b => /^\d+ \| /.test(b.text)).map(b => { const [n, t] = b.text.split(' | '); return { id: `L${n}`, title: t.trim(), kind: kindOf(t), blocks: [b.id] }; });
const hosts = [
  hostCourse('host-mit-18-06', tableRows, { sessions_per_week: 3, stated_hours_per_session: 1, minutes_per_session: 60 }),
  hostCourse('host-mit-18-05', c => c.filter(b => /^(Class|Studio) \w+: /.test(b.text)).map(b => {
    const m = b.text.match(/^(Class|Studio) (\w+): (.*)$/);
    return { id: `${m[1][0]}${m[2]}`, title: m[3], kind: m[1] === 'Studio' ? 'lab' : kindOf(m[3]), blocks: [b.id] };
  }), { sessions_per_week: 2, minutes_per_session: 80 }),
  hostCourse('host-mit-6-041', tableRows, { sessions_per_week: 2, stated_hours_per_session: 1, minutes_per_session: 60 }),
  hostCourse('host-mit-14-01', c => c.filter(b => /^Lecture \d+: /.test(b.text)).map(b => { const m = b.text.match(/^Lecture (\d+): (.*)$/); return { id: `L${m[1]}`, title: m[2], kind: 'lecture', blocks: [b.id] }; }),
    { sessions_per_week: 2, stated_hours_per_session: 1, minutes_per_session: 60 }),
  hostCourse('host-mit-6-006', c => c.filter(b => /^\d+ \| Lecture/.test(b.text)).flatMap(b => b.text.split(' | ')[1].split(' // ').map(x => { const m = x.match(/^Lecture (\d+): (.*)$/); return { id: `L${m[1]}`, title: m[2], kind: kindOf(m[2]), blocks: [b.id] }; })),
    { sessions_per_week: 2, stated_hours_per_session: 1, minutes_per_session: 60 }),
];
// The 18.05 studios are labs, not lectures: they are alignment evidence but are not in the lecture-hour count.
{ const h = hosts[1]; const n = h.units.filter(u => u.kind === 'lecture' || u.kind === 'review').length; h.hours.sessions_listed = n; h.hours.basis = `${n} class sessions listed in the course calendar (Exam 1, Exam 2, the R quiz, the final and the Friday studios are not counted).`; }

// ---------- home courses (Chinese-language open courseware) ----------

function homeBase(dir) {
  const meta = json(`sources/${dir}/meta.json`);
  const s = blocksOf(dir, 'syllabus.txt', 's');
  const cr = find(s, /學分/);
  const url = Array.isArray(meta.urls) ? meta.urls[0] : Object.values(meta.urls)[0];
  return { meta, s, course: {
    id: dir, side: 'home', title: meta.title, title_en: meta.title_en, institution: meta.institution.replace(/（NYCU OCW；.*）$/, '（NYCU OpenCourseWare）'), term: meta.term, instructors: meta.instructors, lang: 'zh-Hant',
    credits: { value: Number(cr.text.match(/(\d+)\s*學分/)[1]), quote: cr.text, block: cr.id },
    hours: { note: 'The course page states no weekly or total hours.' },
    blocks: Object.fromEntries(s.map(b => [b.id, b.text])),
    source: { url, license: meta.license, license_url: meta.license_url, license_quote: meta.license_quote, attribution: meta.attribution, fetched: meta.fetched_utc },
  } };
}
/** Merge consecutive lecture titles that are parts of one topic; the weight is the number of lectures. */
function mergeLectures(lines, keyOf, titleOf) {
  const units = [];
  for (const b of lines) {
    const key = keyOf(b.text), last = units[units.length - 1];
    if (last && last.key === key) { last.blocks.push(b.id); last.hours += 1; }
    else units.push({ key, id: `U${units.length + 1}`, title: titleOf(b.text), hours: 1, kind: 'lecture', blocks: [b.id] });
  }
  return units.map(({ key, ...u }) => u);
}

const homes = [];
{ // Linear algebra, NTU: 68 lectures
  const { s, course } = homeBase('home-ntu-linear-algebra-102S207');
  const strip = t => t.replace(/\s*\(\d+\)$/, '').trim();
  const alias = { 'Basis and Dimension': 'Basis and DimensionⅡ' };   // the page lists part 3 of Ⅱ without the numeral
  const norm = t => { const k = strip(t); return (alias[k] ?? k).replace(/Ⅰ/, ' I').replace(/Ⅱ/, ' II'); };
  course.units = mergeLectures(between(s, '資源下載', '本月點閱'), norm, norm);
  course.weight_label = 'lectures';
  course.unit_basis = 'The 68 lectures listed on the course page, with numbered parts of the same topic merged into one unit. Weight = number of lectures.';
  homes.push(course);
}
{ // Statistics, NTU: the syllabus' own Chinese topic list
  const { s, course } = homeBase('home-ntu-statistics-102S113');
  const b = find(s, /^使學生瞭解統計的正確觀念/);
  const list = b.text.match(/包括(.+?)。/)[1].split('，');
  const gloss = ['Descriptive statistics', 'Probability', 'Discrete random variables', 'Continuous random variables', 'Normal distribution', 'Sampling distributions', 'Point and interval estimation', 'Hypothesis testing', 't-tests', 'Chi-square tests', 'One-way analysis of variance', 'Correlation and regression', 'Nonparametric methods'];
  if (list.length !== gloss.length) throw new Error(`statistics topic list has ${list.length} items`);
  course.units = list.map((t, i) => ({ id: `U${i + 1}`, title: t.trim(), gloss_en: gloss[i], kind: 'lecture', blocks: [b.id], mark: t.trim() }));
  course.unit_basis = 'The 13 topics named in the course objectives (課程目標), in the syllabus\' own words. The page gives no hours per topic.';
  homes.push(course);
}
{ // Principles of economics, NTU: 40 lectures keyed by textbook chapter
  const { s, course } = homeBase('home-ntu-econ-principles-102S116');
  const key = t => (t.match(/\(Ch\.(\d+)\)/) ?? [])[0] ?? t.replace(/\s*\([\d-]+\)$/, '');
  const title = t => t.replace(/\s*\((I|II|III)\)/g, '').replace(/\s*\(\d+-\d+\)$/, '').replace(/ \(III\) - /, ' - ');
  course.units = mergeLectures(between(s, '資源下載', '本月點閱'), key, title);
  for (const u of course.units) { if (u.title === 'Introduction') u.kind = 'admin'; if (u.title === '微積分') u.gloss_en = 'Calculus (refresher)'; }
  course.weight_label = 'lectures';
  course.unit_basis = 'The 40 lectures listed on the course page, merged by textbook chapter. The opening lecture is not counted. Weight = number of lectures.';
  homes.push(course);
}
{ // Data structures, NYCU: nine chapters, weeks from the course calendar
  const { s, course } = homeBase('home-nycu-data-structures-101');
  const cal = s.filter(b => /^第.+週 \| \d\d\/\d\d/.test(b.text));
  course.units = s.filter(b => /^單元.+ \| /.test(b.text)).map((b, i) => {
    const t = b.text.split(' | ')[1].trim();
    const weeks = cal.filter(w => w.text.split(' | ')[2].trim().toLowerCase().startsWith(t.toLowerCase().slice(0, 6)));
    return { id: `U${i + 1}`, title: t, hours: weeks.length, kind: 'lecture', blocks: [b.id, ...weeks.map(w => w.id)] };
  });
  course.weight_label = 'weeks';
  course.unit_basis = 'The nine chapters in the syllabus table (課程章節). Weight = number of weeks each chapter has in the course calendar.';
  homes.push(course);
}

// ---------- pairs, votes ----------

const PAIRS = [
  ['home-ntu-linear-algebra-102S207', 'host-mit-18-06'],
  ['home-ntu-statistics-102S113', 'host-mit-18-05'],
  ['home-ntu-statistics-102S113', 'host-mit-6-041'],
  ['home-ntu-econ-principles-102S116', 'host-mit-14-01'],
  ['home-nycu-data-structures-101', 'host-mit-6-006'],
];
const courses = [...homes, ...hosts], byId = Object.fromEntries(courses.map(c => [c.id, c]));
const pairInput = ([h, o]) => ({
  home: h, host: o,
  home_course: `${byId[h].title} (${byId[h].title_en}), ${byId[h].institution}`,
  host_course: `${byId[o].title}, ${byId[o].term}`,
  home_units: byId[h].units.filter(u => u.kind === 'lecture' || u.kind === 'lab').map(u => ({ id: u.id, title: u.title })),
  host_units: byId[o].units.filter(u => u.kind === 'lecture' || u.kind === 'lab').map(u => ({ id: u.id, title: u.title })),
});
// Seeded shuffle, so each run sees the host units in a different, reproducible order.
function shuffled(arr, seed) { let x = parseInt(sha(seed).slice(0, 8), 16); const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { x = (x * 1664525 + 1013904223) >>> 0; const j = x % (i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }

const VOTES = 3;
fs.mkdirSync(path.join(ROOT, 'pipeline/votes'), { recursive: true });
for (let n = 1; n <= VOTES; n++) {
  const input = PAIRS.map(pairInput).map(p => ({ ...p, host_units: shuffled(p.host_units, `${p.home}|${p.host}|${n}`) }));
  fs.writeFileSync(path.join(ROOT, `pipeline/votes/input-${n}.json`), JSON.stringify(input, null, 1));
}
const runs = [];
for (let n = 1; n <= VOTES; n++) { const p = `pipeline/votes/vote-${n}.json`; if (fs.existsSync(path.join(ROOT, p))) runs.push(json(p)); }
const RELS = new Set(['equivalent', 'broader', 'narrower', 'partial', 'none']);
const problems = [];
const alignments = runs.length ? PAIRS.map(pair => {
  const inp = pairInput(pair), hostIds = new Set(inp.host_units.map(u => u.id));
  const cells = inp.home_units.map(u => ({
    home_unit: u.id,
    votes: runs.map((run, i) => {
      const p = (run.pairs ?? []).find(x => x.home === inp.home && x.host === inp.host);
      const c = p?.cells?.find(x => x.home_unit === u.id);
      if (!c) { problems.push(`run ${i + 1}: no cell for ${inp.home} ${u.id} vs ${inp.host}`); return null; }
      if (!RELS.has(c.rel)) { problems.push(`run ${i + 1}: bad relation "${c.rel}" at ${inp.home} ${u.id}`); return null; }
      const hu = (c.host_units ?? []).filter(id => hostIds.has(id));
      if (hu.length !== (c.host_units ?? []).length) problems.push(`run ${i + 1}: unknown host unit id dropped at ${inp.home} ${u.id} vs ${inp.host}`);
      // Back-check: a claimed match must point at a real host line; a match with no line is downgraded to "none".
      const rel = c.rel !== 'none' && hu.length === 0 ? 'none' : c.rel;
      if (rel !== c.rel) problems.push(`run ${i + 1}: match without a host line downgraded at ${inp.home} ${u.id}`);
      return { rel, host_units: rel === 'none' ? [] : hu, why: String(c.why ?? '').slice(0, 240) };
    }).filter(Boolean),
  }));
  return { home: inp.home, host: inp.host, cells, provenance: { model: 'Claude (Anthropic), claude-fable-5-2', date: runs.map(r => r.date).filter(Boolean)[0] ?? null, prompt_version: PROMPT_VERSION, input_hash: sha(JSON.stringify(inp)), runs: runs.length } };
}) : [];

// ---------- stability figures, computed from the votes ----------

let stability = null;
if (alignments.length) {
  const all = alignments.flatMap(a => a.cells).filter(c => c.votes.length === VOTES);
  const unanimous = all.filter(c => new Set(c.votes.map(v => v.rel)).size === 1).length;
  const cls = r => (r === 'none' ? 0 : r === 'equivalent' || r === 'broader' ? 2 : 1);
  const sameClass = all.filter(c => new Set(c.votes.map(v => cls(v.rel))).size === 1).length;
  stability = `Across ${all.length} home-unit × host-course cells in this library, all ${VOTES} runs gave the same relation in ${unanimous} (${Math.round(unanimous / all.length * 100)}%) and the same coverage class (covered / partial / none) in ${sameClass} (${Math.round(sameClass / all.length * 100)}%). Cells where the runs disagree are shown as disputed. This measures agreement between runs, not correctness.`;
}

// ---------- rule profiles ----------

const profiles = ['sjtu-antai-guide', 'sjtu-university-2026', 'zju-2012'].map(id => {
  const p = json(`rules/${id}.json`);
  if (id === 'sjtu-antai-guide') p.params.content_similarity_threshold.qualifier_zh = '一般为';
  p.label = { 'sjtu-antai-guide': 'SJTU Antai College guide (college level)', 'sjtu-university-2026': 'Shanghai Jiao Tong University rule (2026)', 'zju-2012': 'Zhejiang University measures (2012)' }[id];
  p.name_en = p.name_en.replace(/\s*\(unofficial[^)]*\)/i, '');
  return p;
});

const library = {
  generated: {
    version: VERSION,
    votes: VOTES,
    notice: 'Demonstration library: public course pages and public rule documents. An illustrative pairing, not any student\'s record. The rule profiles are our unofficial reading.',
    footer: 'Course text: MIT OpenCourseWare (CC BY-NC-SA 4.0), NTU OpenCourseWare (CC BY-NC-SA 3.0 TW), NYCU OpenCourseWare (CC BY-NC-SA). Rule documents quoted from the universities\' public pages. Data in this library is shared under CC BY-NC-SA 4.0.',
    sample_note: 'Every course below is a real public course page, quoted line by line with its line number. Home-side courses come from Taiwanese open courseware because it is the Chinese-language source we found with an explicit open licence; they are paired here with mainland universities\' written rules purely to demonstrate the method. No pairing in this library describes a real student or a real application. MIT course pages do not state units, so host credits are never used.',
    precompute_note: `Unit matching was run ahead of time, ${VOTES} independent runs per pair with the host units in a different seeded order each run, and stored with the model name, date, prompt version and a hash of the input. Nothing in the page calls a model. A claimed match that points at no host line is downgraded to "no match" by code.`,
    stability,
    disclosures: [
      'Generative AI: Claude (Anthropic) was used to write code, to transcribe the three rule documents into profiles (every quote was then machine-checked against the saved source text), and to run the unit matching stored in this library.',
      'Third-party content: course pages from MIT OpenCourseWare, National Taiwan University OpenCourseWare and National Yang Ming Chiao Tung University OpenCourseWare, used under their Creative Commons BY-NC-SA licences with attribution; rule documents from the public websites of Shanghai Jiao Tong University and Zhejiang University, quoted for commentary.',
      'No frameworks, fonts, trackers or third-party scripts. No data leaves the browser.',
      'Not affiliated with or endorsed by any university named here.',
    ],
  },
  scenario: { profile: 'sjtu-antai-guide', home: 'home-ntu-linear-algebra-102S207', hosts: ['host-mit-18-06'], prior_approval: false },
  profiles, courses, alignments,
};
fs.mkdirSync(path.join(ROOT, 'site/data'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'site/data/library.json'), JSON.stringify(library));

for (const c of courses) console.log(c.id.padEnd(36), `${c.units.length} units`, c.side === 'host' ? `| ${c.hours.sessions_listed} sessions | ${c.hours.quote}` : `| ${c.credits.value} credits | counted ${c.units.filter(u => u.kind === 'lecture').length}`);
console.log(`alignments: ${alignments.length} pairs from ${runs.length} runs; library ${Math.round(fs.statSync(path.join(ROOT, 'site/data/library.json')).size / 1024)} KB`);
if (stability) console.log(stability);
if (problems.length) { console.log(`\n${problems.length} problem(s):`); for (const p of problems.slice(0, 40)) console.log(' -', p); }
