// Turns two pasted topic lists and a typed-in rule into the same shapes the library uses.
// Pure functions, no I/O, no model calls. Matching here is word overlap only, so a suggestion
// is never counted as "covered" until a person confirms it.

const STOP = new Set('a an and are as at by for from in into is its of on or the their to with via using introduction intro overview basic basics part topic topics chapter week lecture unit continued cont'.split(' '));
const NOT_CONTENT = /^(mid-?term|final|quiz|exam|review|holiday|no class|spring break|reading week|期中|期末|复习|複習|考试|考試)\b|(exam|quiz|midterm|考试|考試)\s*\d*$/i;

/** "Week 3: Vector spaces (4 h)" → {title: "Vector spaces", hours: 4}. */
export function parseLine(line) {
  let t = line.trim(), hours = null;
  t = t.replace(/^\s*(?:(?:week|wk|lecture|lec|unit|chapter|ch|topic|session|module)s?\.?\s*\d+(?:\s*[-–]\s*\d+)?|第\s*[\d一二三四五六七八九十]+\s*[周週章讲講节節]|\d+(?:\.\d+)*[.)、:]|[-*•])\s*[:：.)\-–、]?\s*/i, '');
  const h = t.match(/[\s,(（|[]+(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h|学时|學時|课时|課時)\s*[)）\]]?\s*$/i);
  if (h) { hours = Number(h[1]); t = t.slice(0, h.index); }
  return { title: t.replace(/[\s,;|]+$/, '').trim(), hours };
}

export function parseUnits(text) {
  const units = [], blocks = {};
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const { title, hours } = parseLine(raw);
    if (!title) return;
    const id = `L${i + 1}`;
    blocks[id] = raw.trim();
    units.push({ id, title, hours: hours || null, blocks: [id], kind: NOT_CONTENT.test(title) ? 'admin' : 'lecture' });
  });
  return { units, blocks };
}

/** Words of a heading: English words with simple endings removed; Chinese as pairs of characters. */
export function words(t) {
  const s = String(t).toLowerCase(), out = new Set();
  for (const w of s.match(/[a-zà-ÿ]+/g) ?? []) if (w.length > 1 && !STOP.has(w)) out.add(stem(w));
  for (const run of s.match(/[\u3400-\u9fff]+/g) ?? []) for (let i = 0; i < run.length - 1; i++) out.add(run.slice(i, i + 2));
  return out;
}
const stem = w => { const b = w.replace(/(ations?|ings?|ers?|es|s|ed|al)$/, ''); return b.length >= 4 ? b : w.length > 3 ? w.replace(/s$/, '') : w; };

/** Best host lines for one home unit. Rare words weigh more than words found all over the host list. */
export function suggest(unit, hostUnits, limit = 2) {
  const hw = hostUnits.map(h => words(h.title)), mine = words(unit.title);
  const weight = w => 1 / (1 + hw.filter(s => s.has(w)).length);
  const total = [...mine].reduce((s, w) => s + weight(w), 0);
  if (!total) return [];
  return hostUnits.map((h, i) => {
    const shared = [...mine].filter(w => hw[i].has(w));
    return { id: h.id, shared, score: shared.reduce((s, w) => s + weight(w), 0) / total };
  }).filter(x => x.score >= 0.25).sort((a, b) => b.score - a.score).slice(0, limit);
}

const num = v => { const n = Number(v); return v === '' || v == null || !Number.isFinite(n) || n <= 0 ? null : n; };

/** @returns {{home, host, alignment, profile, problems: string[]}} */
export function buildOwn(f) {
  const a = parseUnits(f.homeTopics), b = parseUnits(f.hostTopics);
  const teach = u => u.kind !== 'admin';
  const problems = [];
  if (!a.units.some(teach)) problems.push('Paste at least one topic for the home course.');
  if (!b.units.some(teach)) problems.push('Paste at least one topic for the course abroad.');
  const thr = num(f.threshold);
  if (thr > 100) problems.push('The overlap percentage cannot be more than 100.');
  const lang = t => (/[\u3400-\u9fff]/.test(t) ? 'zh' : 'en');
  const course = (id, side, title, uni, p, text) => ({ id, side, own: true, title, title_en: title, institution: uni || 'university not given', units: p.units, blocks: p.blocks, lang: lang(text), source: { attribution: 'Pasted by the user' } });
  const home = { ...course('own-home', 'home', f.homeTitle?.trim() || 'My home course', f.homeUni?.trim(), a, f.homeTopics ?? ''), credits: { value: num(f.credits) } };
  const host = {
    ...course('own-host', 'host', f.hostTitle?.trim() || 'My course abroad', f.hostUni?.trim(), b, f.hostTopics ?? ''),
    hours: { weeks: num(f.weeks), sessions_per_week: num(f.perWeek), minutes_per_session: num(f.minutes), stated_hours_per_session: num(f.stated) ?? (num(f.minutes) ? num(f.minutes) / 60 : null) },
  };
  const hostTeach = b.units.filter(teach);
  const alignment = {
    home: home.id, host: host.id, local: true,
    cells: a.units.filter(teach).map(u => {
      const s = suggest(u, hostTeach);
      return { home_unit: u.id, votes: [s.length ? { rel: 'partial', host_units: s.map(x => x.id), why: `shared words: ${[...new Set(s.flatMap(x => x.shared))].join(', ')}` } : { rel: 'none', host_units: [] }] };
    }),
  };
  const quote = f.ruleQuote?.trim() || null;
  const p = (value, q = null) => (value == null ? { state: 'not_stated', value: null } : { state: 'explicit', value, quote_zh: q, locator: q ? 'as pasted by you' : null });
  const profile = {
    id: 'own-rule', own: true, label: f.ruleName?.trim() || "My university's rule", name_zh: '', name_en: f.ruleName?.trim() || "My university's rule",
    issuer: f.homeUni?.trim() || '', status_note: 'Typed in by you.', source_url: '',
    params: {
      content_similarity_threshold: p(thr == null ? null : thr / 100, quote),
      hours_per_credit: p(num(f.hoursPerCredit)), minutes_per_class_hour: p(num(f.classMinutes)),
      converted_credits_must_not_be_lower: p(num(f.hoursPerCredit) ? true : null),
      prior_approval_required: p(f.prior ? true : null), many_host_to_one_home_allowed: p(null),
    },
  };
  return { home, host, alignment, profile, problems };
}

/** An invented pair, so the form can be tried without a syllabus at hand. */
export const SAMPLE = {
  homeTitle: 'Introductory Statistics (invented example)', homeUni: 'Home University', credits: '3',
  homeTopics: '1. Describing data: graphs and summary statistics (4 h)\n2. Probability rules (4 h)\n3. Random variables and distributions (6 h)\n4. The normal distribution (4 h)\n5. Sampling and the central limit theorem (6 h)\nMidterm exam\n6. Confidence intervals (6 h)\n7. Hypothesis testing (8 h)\n8. Linear regression (6 h)\n9. Analysis of variance (4 h)',
  hostTitle: 'Statistics I (invented example)', hostUni: 'Host University', weeks: '14', perWeek: '2', minutes: '90', stated: '',
  hostTopics: 'Week 1: Graphs and numerical summaries of data\nWeek 2: Rules of probability\nWeek 3: Conditional probability\nWeek 4-5: Discrete and continuous random variables\nWeek 6: Normal distribution\nWeek 7: Midterm\nWeek 8: Sampling distributions, central limit theorem\nWeek 9: Confidence intervals for means and proportions\nWeek 10-11: Tests of hypotheses\nWeek 12: Simple linear regression\nWeek 13: Bootstrap\nWeek 14: Review',
  ruleName: 'Example rule', threshold: '70', hoursPerCredit: '14', classMinutes: '50', prior: true, ruleQuote: '',
};
