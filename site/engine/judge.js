// Syllabus Passport — deterministic judgement engine.
// Pure functions, no I/O, no model calls. Runs unchanged in the browser and in node.
//
// Vocabulary
//   home course : the course the student must satisfy at their home university
//   host course : a course taken abroad
//   unit        : one row of the home syllabus' own topic list (the denominator)
//   cell        : the alignment result for one home unit against one host course
//   profile     : one university's written credit-transfer rule, as data
//
// Nothing here decides whether a university will recognise a course. The output is
// "meets / does not meet the written requirement under the counting method shown".

export const RELATIONS = ['equivalent', 'broader', 'narrower', 'partial', 'none'];
const FULL = new Set(['equivalent', 'broader']);      // host covers the whole home unit
const SOME = new Set(['narrower', 'partial']);        // host covers part of it

// ---------- rule profile access ----------

/** Read a parameter. Returns {state, value, quote, locator}; state is 'explicit' | 'not_stated' | 'our_reading'. */
export function param(profile, key) {
  const p = profile?.params?.[key];
  if (!p) return { key, state: 'not_stated', value: null, quote: null, locator: null };
  return { key, state: p.state, value: p.value ?? null, quote: p.quote_zh ?? null, locator: p.locator ?? null, gloss: p.gloss_en ?? null, qualifier: p.qualifier_zh ?? null };
}

// ---------- alignment → per-unit status ----------

/** Majority relation of one cell. A cell is {home_unit, votes:[{rel, host_units}], user?:{rel}}. */
export function resolveCell(cell) {
  if (cell.user) return { rel: cell.user.rel, agreed: true, by: 'user', host_units: cell.user.host_units ?? majorityHostUnits(cell, cell.user.rel) };
  const votes = cell.votes ?? [];
  if (votes.length === 0) return { rel: null, agreed: false, by: 'none', host_units: [] };
  const count = {};
  for (const v of votes) count[v.rel] = (count[v.rel] ?? 0) + 1;
  const top = Object.entries(count).sort((a, b) => b[1] - a[1] || RELATIONS.indexOf(a[0]) - RELATIONS.indexOf(b[0]))[0];
  const agreed = top[1] === votes.length;
  // Without a strict majority the cell has no relation; it can only count toward the upper bound.
  const rel = top[1] * 2 > votes.length ? top[0] : null;
  return { rel, agreed, by: 'model', host_units: rel ? majorityHostUnits(cell, rel) : [] };
}

function majorityHostUnits(cell, rel) {
  const seen = {};
  const voters = (cell.votes ?? []).filter(v => v.rel === rel);
  for (const v of voters) for (const u of v.host_units ?? []) seen[u] = (seen[u] ?? 0) + 1;
  return Object.keys(seen).filter(u => seen[u] * 2 > voters.length).sort();
}

/**
 * Status of one home unit given cells from one or more host courses (several when courses are combined).
 *  'covered'   — every vote agrees the host covers the whole unit (counts toward the lower bound)
 *  'possible'  — some evidence of coverage, not unanimous or only partial (upper bound only)
 *  'uncovered' — no host course covers it
 */
export function unitStatus(cells) {
  let best = 'uncovered';
  const support = [];
  for (const c of cells) {
    const r = resolveCell(c);
    const anyNonNone = (c.votes ?? []).some(v => v.rel && v.rel !== 'none') || (c.user && c.user.rel !== 'none');
    let s = 'uncovered';
    if (r.rel && FULL.has(r.rel) && r.agreed) s = 'covered';
    else if ((r.rel && (FULL.has(r.rel) || SOME.has(r.rel))) || (!c.user && anyNonNone)) s = 'possible';
    if (s !== 'uncovered') support.push({ host: c.host, rel: r.rel, agreed: r.agreed, by: r.by, host_units: r.host_units });
    if (s === 'covered' || (s === 'possible' && best === 'uncovered')) best = s;
  }
  return { status: best, support };
}

// ---------- coverage ----------

/** Teaching units only: exams, reviews and admin weeks are not content and are left out of the denominator. */
export function contentUnits(course) {
  return (course.units ?? []).filter(u => !u.kind || u.kind === 'lecture' || u.kind === 'lab');
}

export function coverage(home, alignments) {
  const units = contentUnits(home);
  const rows = units.map(u => {
    const cells = alignments.map(a => {
      const c = (a.cells ?? []).find(x => x.home_unit === u.id);
      return c ? { ...c, host: a.host } : null;
    }).filter(Boolean);
    return { unit: u, ...unitStatus(cells) };
  });
  const hoursKnown = units.length > 0 && units.every(u => typeof u.hours === 'number' && u.hours > 0);
  const sum = (pred, w) => rows.filter(pred).reduce((s, r) => s + w(r), 0);
  const one = () => 1, hrs = r => r.unit.hours;
  const covered = r => r.status === 'covered', maybe = r => r.status !== 'uncovered';
  return {
    rows,
    by_units: { lower: sum(covered, one), upper: sum(maybe, one), total: units.length },
    weight_label: home.weight_label ?? null,
    by_hours: hoursKnown ? { lower: sum(covered, hrs), upper: sum(maybe, hrs), total: sum(() => true, hrs) } : null,
  };
}

const ratio = (n, d) => (d > 0 ? n / d : 0);

/** Compare a lower/upper interval with a threshold. Exact fractions, no rounding before comparison. */
export function againstThreshold(bounds, threshold) {
  if (!bounds || bounds.total === 0) return 'insufficient_evidence';
  if (ratio(bounds.lower, bounds.total) >= threshold) return 'meets';
  if (ratio(bounds.upper, bounds.total) < threshold) return 'below';
  return 'needs_confirmation';
}

// ---------- contact hours and credit arithmetic ----------

/**
 * Two readings of "class hours", both shown to the user with their working:
 *  nominal  — weekly class hours as the host states them × teaching weeks (the method in SJTU's own worked example)
 *  minutes  — total classroom minutes ÷ the rule's minutes-per-class-hour (a reading of the same clause's definition)
 */
export function hostHours(host, profile) {
  const h = host.hours ?? {};
  const mins = param(profile, 'minutes_per_class_hour');
  const out = { nominal: null, minutes: null, missing: [] };
  const weeks = h.weeks, perWeek = h.sessions_per_week, stated = h.stated_hours_per_session, m = h.minutes_per_session;
  // Number of class sessions: counted from the host's own calendar when it lists them, otherwise sessions per week × weeks.
  let n = null, how = '';
  if (typeof h.sessions_listed === 'number') { n = h.sessions_listed; how = `${n} class sessions listed in the calendar`; }
  else {
    if (typeof weeks !== 'number') out.missing.push('teaching weeks');
    if (typeof perWeek !== 'number') out.missing.push('sessions per week');
    if (typeof weeks === 'number' && typeof perWeek === 'number') { n = perWeek * weeks; how = `${perWeek} sessions/week × ${weeks} weeks = ${n} sessions`; }
  }
  if (n != null) {
    if (typeof stated === 'number') {
      const total = n * stated;
      out.nominal = { class_hours: total, working: `${how} × ${stated} h as stated = ${fmt(total)} class hours` };
    } else out.missing.push('stated hours per session');
    if (typeof m === 'number') {
      const totalMin = n * m;
      if (mins.value) {
        const total = totalMin / mins.value;
        out.minutes = { class_hours: total, working: `${how} × ${m} min = ${totalMin} min ÷ ${mins.value} min per class hour = ${fmt(total)} class hours`, rule_state: mins.state };
      } else {
        out.minutes = { class_hours: null, working: `${totalMin} classroom minutes; the rule does not say how long a class hour is`, rule_state: 'not_stated' };
      }
    } else out.missing.push('minutes per session');
  }
  return out;
}

export function fmt(x) { return Number.isInteger(x) ? String(x) : (Math.round(x * 100) / 100).toFixed(2).replace(/0$/, ''); }

/** Credits a number of class hours converts to, and whether that reaches the home course's credits. */
export function creditCheck(classHours, homeCredits, profile) {
  const hpc = param(profile, 'hours_per_credit');
  if (classHours == null || !hpc.value || typeof homeCredits !== 'number') return null;
  const converted = classHours / hpc.value;
  const need = homeCredits * hpc.value;
  return {
    converted, need_hours: need, ok: converted >= homeCredits,
    working: `${fmt(classHours)} ÷ ${hpc.value} = ${fmt(converted)} credits; the home course carries ${fmt(homeCredits)} (${fmt(need)} class hours)`,
  };
}

// ---------- the judgement ----------

/**
 * @param home         home course (structured)
 * @param hosts        one or more host courses proposed to replace it
 * @param alignments   [{host, cells}] — one per host course, aligned against `home`
 * @param profile      rule profile
 * @param ctx          {prior_approval: true|false|null}
 */
export function judge(home, hosts, alignments, profile, ctx = {}) {
  const findings = [];
  const add = (key, outcome, text, extra = {}) => findings.push({ key, outcome, text, rule: param(profile, key), ...extra });

  // 1. Structural rules.
  if (hosts.length > 1) {
    const m = param(profile, 'many_host_to_one_home_allowed');
    if (m.value === true) add('many_host_to_one_home_allowed', 'ok', `Combining ${hosts.length} host courses for one home course is allowed.`);
    else if (m.value === false) add('many_host_to_one_home_allowed', 'fail', 'This rule does not allow several host courses to replace one home course.');
    else add('many_host_to_one_home_allowed', 'ask', 'The document does not say whether several host courses may replace one home course.');
  }
  const prior = param(profile, 'prior_approval_required');
  if (prior.value === true) {
    if (ctx.prior_approval === true) add('prior_approval_required', 'ok', 'Prior approval is required and has been obtained.');
    else add('prior_approval_required', 'todo', 'Prior approval is required before enrolling.');
  } else if (prior.state === 'not_stated') {
    add('prior_approval_required', 'info', 'The document does not mention prior approval.');
  }

  // 2. Content coverage.
  const cov = coverage(home, alignments);
  const thr = param(profile, 'content_similarity_threshold');
  let content;
  if (cov.by_units.total === 0) {
    content = 'insufficient_evidence';
    add('content_similarity_threshold', 'evidence', 'The home syllabus has no topic list, so coverage cannot be counted.');
  } else if (typeof thr.value === 'number') {
    const u = againstThreshold(cov.by_units, thr.value);
    const h = cov.by_hours ? againstThreshold(cov.by_hours, thr.value) : null;
    content = h && h !== u ? 'needs_confirmation' : u;
    add('content_similarity_threshold', { meets: 'ok', below: 'fail', needs_confirmation: 'ask', insufficient_evidence: 'evidence' }[content],
      coverageText(cov, thr.value) + (thr.qualifier ? ` The document qualifies the figure with “${thr.qualifier}” (generally): it is a guide figure, and the instructor may judge otherwise.` : ''), { by_units: u, by_hours: h });
  } else {
    content = 'no_numeric_threshold';
    add('content_similarity_threshold', 'info', `${coverageText(cov, null)} This rule sets no number; the wording is qualitative and the course instructor decides.`);
  }

  // 3. Hours and credits. Host class hours add up across combined courses.
  const hh = hosts.map(h => ({ host: h.id, ...hostHours(h, profile) }));
  const homeCredits = home.credits?.value;
  const total = k => (hh.every(x => x[k]?.class_hours != null) ? hh.reduce((s, x) => s + x[k].class_hours, 0) : null);
  const nominal = creditCheck(total('nominal'), homeCredits, profile);
  const minutes = creditCheck(total('minutes'), homeCredits, profile);
  const missing = [...new Set(hh.flatMap(x => x.missing))];
  const floor = param(profile, 'converted_credits_must_not_be_lower');
  let hours;
  if (floor.value !== true) {
    hours = 'not_required';
    add('hours_per_credit', 'info', 'This document does not require the converted credits to reach the home course credits. The hours are shown for information.', { nominal, minutes, per_host: hh, floor });
  } else if (!nominal && !minutes) {
    hours = 'insufficient_evidence';
    add('hours_per_credit', 'evidence', missing.length ? `Cannot compute class hours: the host syllabus does not state ${missing.join(', ')}.` : 'Cannot compute class hours from the documents provided.');
  } else if (nominal && minutes && nominal.ok !== minutes.ok) {
    hours = 'needs_confirmation';
    add('hours_per_credit', 'ask', 'The two readings of "class hour" disagree. Ask the academic office which one applies.', { nominal, minutes, per_host: hh, floor });
  } else {
    const ok = (nominal ?? minutes).ok;
    hours = ok ? 'meets' : 'below';
    const unstated = hh.some(x => x.minutes?.rule_state === 'not_stated');
    add('hours_per_credit', ok ? 'ok' : 'fail', ok ? 'Converted credits reach the home course credits.' : 'Converted credits fall short of the home course credits.', { nominal, minutes, per_host: hh, minutes_unstated: unstated, floor });
  }

  // 4. Overall. Fail beats ask beats evidence; a qualitative rule can never give a flat "meets".
  const outcomes = findings.map(f => f.outcome);
  let overall;
  if (outcomes.includes('fail')) overall = 'does_not_meet';
  else if (outcomes.includes('evidence')) overall = 'insufficient_evidence';
  else if (outcomes.includes('ask') || content === 'no_numeric_threshold') overall = 'needs_confirmation';
  else overall = 'meets_written_requirements';

  return { overall, content, hours, coverage: cov, findings, home: home.id, hosts: hosts.map(h => h.id), profile: profile.id };
}

function coverageText(cov, thr) {
  const u = cov.by_units, h = cov.by_hours;
  const pct = x => `${Math.round(x * 1000) / 10}%`;
  let s = `${u.lower} of ${u.total} home units fully covered (${pct(ratio(u.lower, u.total))})`;
  if (u.upper > u.lower) s += `, up to ${u.upper} if the ${u.upper - u.lower} disputed or partial unit(s) are accepted (${pct(ratio(u.upper, u.total))})`;
  if (h) s += `; weighted by ${cov.weight_label ?? 'teaching hours'} ${fmt(h.lower)}–${fmt(h.upper)} of ${fmt(h.total)}`;
  if (thr != null) s += `. Written threshold: ${pct(thr)}.`; else s += '.';
  return s;
}

// ---------- "Make it count": smallest change that flips the outcome ----------

/**
 * Exhaustive search within the selected rule and the candidate list. Not a prediction of the university's decision.
 * Actions tried, cheapest first:
 *   confirm  — ask the instructor to confirm k disputed/partial units (k minimal)
 *   add      — combine one more candidate host course
 *   evidence — supply a missing fact (teaching weeks, session length, topic list)
 */
export function makeItCount(home, hosts, candidates, alignmentFor, profile, ctx = {}) {
  const base = judge(home, hosts, hosts.map(alignmentFor), profile, ctx);
  const options = [];
  if (base.overall === 'meets_written_requirements') return { base, options };
  const better = j => rank(j.overall) < rank(base.overall);

  // (a) confirm disputed units, fewest first, largest teaching hours first.
  const disputed = base.coverage.rows.filter(r => r.status === 'possible')
    .sort((a, b) => (b.unit.hours ?? 0) - (a.unit.hours ?? 0));
  for (let k = 1; k <= disputed.length; k++) {
    const picked = disputed.slice(0, k);
    const patched = hosts.map(alignmentFor).map(a => ({ ...a, cells: a.cells.map(c => picked.some(p => p.unit.id === c.home_unit && p.support.some(s => s.host === a.host)) ? { ...c, user: { rel: 'equivalent' } } : c) }));
    const j = judge(home, hosts, patched, profile, ctx);
    // Worth listing when it lifts the overall result, or settles the content rule even if another rule is still open.
    if (better(j) || (j.content === 'meets' && base.content !== 'meets')) { options.push({ action: 'confirm', cost: k, units: picked.map(p => p.unit.id), result: j, text: `Ask the instructor to confirm ${k} unit(s): ${picked.map(p => p.unit.title).join('; ')}` }); break; }
  }

  // (b) add one more host course.
  for (const c of candidates) {
    if (hosts.some(h => h.id === c.id)) continue;
    const hs = [...hosts, c];
    const j = judge(home, hs, hs.map(alignmentFor), profile, ctx);
    if (better(j)) options.push({ action: 'add', cost: 10, course: c.id, result: j, text: `Also take ${c.title} and apply with both courses together` });
  }

  // (c) missing evidence.
  for (const f of base.findings.filter(f => f.outcome === 'evidence')) {
    options.push({ action: 'evidence', cost: 5, key: f.key, result: null, text: `Get the missing document: ${f.text}` });
  }
  for (const f of base.findings.filter(f => f.outcome === 'ask' && f.key !== 'content_similarity_threshold')) {
    options.push({ action: 'ask', cost: 2, key: f.key, result: null, text: f.text });
  }
  options.sort((a, b) => a.cost - b.cost || rank(a.result?.overall) - rank(b.result?.overall));
  return { base, options };
}

const ORDER = ['meets_written_requirements', 'needs_confirmation', 'insufficient_evidence', 'does_not_meet'];
function rank(o) { const i = ORDER.indexOf(o); return i < 0 ? ORDER.length : i; }

// ---------- plan diff ----------

/** What changed between two judgements of the same home course (for example after dropping a host course). */
export function diff(before, after) {
  const st = j => Object.fromEntries(j.coverage.rows.map(r => [r.unit.id, r.status]));
  const a = st(before), b = st(after);
  const units = Object.keys({ ...a, ...b }).filter(id => a[id] !== b[id]).map(id => ({ unit: id, from: a[id] ?? null, to: b[id] ?? null }));
  const fo = j => Object.fromEntries(j.findings.map(f => [f.key, f.outcome]));
  const fa = fo(before), fb = fo(after);
  const rules = Object.keys({ ...fa, ...fb }).filter(k => fa[k] !== fb[k]).map(k => ({ key: k, from: fa[k] ?? null, to: fb[k] ?? null }));
  return { overall: { from: before.overall, to: after.overall }, units, rules, changed: before.overall !== after.overall || units.length > 0 || rules.length > 0 };
}
