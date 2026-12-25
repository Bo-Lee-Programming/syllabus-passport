import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, coverage, resolveCell, hostHours, creditCheck, againstThreshold, makeItCount, diff } from '../site/engine/judge.js';

const P = (params) => ({ id: 'test', params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v === null ? { state: 'not_stated', value: null } : { state: 'explicit', value: v }])) });
const sjtu = P({ content_similarity_threshold: null, hours_per_credit: 16, minutes_per_class_hour: 45, many_host_to_one_home_allowed: null, prior_approval_required: true, converted_credits_must_not_be_lower: true });
const antai = P({ content_similarity_threshold: 0.7, hours_per_credit: 16, minutes_per_class_hour: 45, many_host_to_one_home_allowed: true, prior_approval_required: true, converted_credits_must_not_be_lower: true });
const zju = P({ content_similarity_threshold: 0.7, hours_per_credit: 16, minutes_per_class_hour: null, many_host_to_one_home_allowed: null, prior_approval_required: null });

const units = n => Array.from({ length: n }, (_, i) => ({ id: `U${i + 1}`, title: `Unit ${i + 1}`, hours: 4 }));
const home = (n = 10, credits = 3) => ({ id: 'home', title: 'Home', credits: { value: credits }, units: units(n) });
const host = (id, o = {}) => ({ id, title: id, hours: { sessions_per_week: 3, stated_hours_per_session: 1, minutes_per_session: 50, weeks: 15, ...o } });
const v = (rel, n = 3) => Array.from({ length: n }, () => ({ rel, host_units: ['H1'] }));
const align = (hostId, rels) => ({ host: hostId, cells: rels.map((r, i) => ({ home_unit: `U${i + 1}`, votes: Array.isArray(r) ? r.map(x => ({ rel: x, host_units: ['H1'] })) : v(r) })) });

test('three agreeing votes resolve; a split vote does not count toward the lower bound', () => {
  assert.deepEqual(resolveCell({ votes: v('equivalent') }).agreed, true);
  const split = resolveCell({ votes: [{ rel: 'equivalent' }, { rel: 'equivalent' }, { rel: 'none' }] });
  assert.equal(split.rel, 'equivalent');
  assert.equal(split.agreed, false);
  const three = resolveCell({ votes: [{ rel: 'equivalent' }, { rel: 'partial' }, { rel: 'none' }] });
  assert.equal(three.rel, null);
});

test('a user decision overrides the votes', () => {
  assert.equal(resolveCell({ votes: v('none'), user: { rel: 'equivalent' } }).by, 'user');
});

test('coverage bounds: full / partial / none / split', () => {
  const a = align('h', ['equivalent', 'broader', 'narrower', 'partial', 'none', ['equivalent', 'equivalent', 'none'], ['none', 'none', 'partial'], 'none', 'none', 'none']);
  const c = coverage(home(), [a]);
  assert.deepEqual(c.by_units, { lower: 2, upper: 6, total: 10 });
  assert.deepEqual(c.by_hours, { lower: 8, upper: 24, total: 40 });
});

test('exam and admin rows are left out of the denominator', () => {
  const h = home(4); h.units[3].kind = 'exam';
  assert.equal(coverage(h, [align('h', ['equivalent', 'equivalent', 'none', 'none'])]).by_units.total, 3);
});

test('threshold comparison uses exact fractions: 7 of 10 meets 70%', () => {
  assert.equal(againstThreshold({ lower: 7, upper: 7, total: 10 }, 0.7), 'meets');
  assert.equal(againstThreshold({ lower: 6, upper: 6, total: 10 }, 0.7), 'below');
  assert.equal(againstThreshold({ lower: 6, upper: 8, total: 10 }, 0.7), 'needs_confirmation');
  assert.equal(againstThreshold({ lower: 0, upper: 0, total: 0 }, 0.7), 'insufficient_evidence');
});

test('the SJTU worked example: 3 class hours a week for 12 weeks is 2.25 credits', () => {
  const hh = hostHours(host('h', { weeks: 12 }), sjtu);
  assert.equal(hh.nominal.class_hours, 36);
  assert.equal(creditCheck(36, 2, sjtu).converted, 2.25);
  assert.equal(creditCheck(36, 3, sjtu).ok, false);
});

test('the main scene: 3 × 50 min × 15 weeks — 45 nominal hours fall short of 3 credits, 2250 minutes reach them', () => {
  const hh = hostHours(host('h'), sjtu);
  assert.equal(hh.nominal.class_hours, 45);
  assert.equal(hh.minutes.class_hours, 50);
  assert.equal(creditCheck(45, 3, sjtu).ok, false);   // 45/16 = 2.8125
  assert.equal(creditCheck(50, 3, sjtu).ok, true);    // 50/16 = 3.125
  const j = judge(home(10, 3), [host('h')], [align('h', Array(10).fill('equivalent'))], antai, { prior_approval: true });
  assert.equal(j.hours, 'needs_confirmation');
  assert.equal(j.overall, 'needs_confirmation');
});

test('a rule that does not define the class hour only gets the nominal reading', () => {
  const hh = hostHours(host('h'), zju);
  assert.equal(hh.minutes.class_hours, null);
  const j = judge(home(10, 3), [host('h')], [align('h', Array(10).fill('equivalent'))], zju);
  assert.equal(j.hours, 'not_required');   // this profile states no credit floor
  assert.equal(j.overall, 'meets_written_requirements');
  const strict = { ...zju, params: { ...zju.params, converted_credits_must_not_be_lower: { state: 'explicit', value: true } } };
  assert.equal(judge(home(10, 3), [host('h')], [align('h', Array(10).fill('equivalent'))], strict).overall, 'does_not_meet');
});

test('sessions counted from the calendar: 36 one-hour lectures are 36 nominal hours or 48 class hours of 45 minutes', () => {
  const hh = hostHours({ id: 'h', hours: { sessions_listed: 36, stated_hours_per_session: 1, minutes_per_session: 60 } }, sjtu);
  assert.equal(hh.nominal.class_hours, 36);
  assert.equal(hh.minutes.class_hours, 48);
  assert.equal(creditCheck(36, 3, sjtu).ok, false);
  assert.equal(creditCheck(48, 3, sjtu).ok, true);
});

test('same pair, three rule profiles, different outcomes', () => {
  const h = host('h', { stated_hours_per_session: 1.5, minutes_per_session: 80, sessions_per_week: 2, weeks: 16 }); // 48 nominal hours
  const a = align('h', [...Array(8).fill('equivalent'), 'none', 'none']);
  assert.equal(judge(home(), [h], [a], antai, { prior_approval: true }).overall, 'meets_written_requirements');
  assert.equal(judge(home(), [h], [a], antai).findings.find(f => f.key === 'prior_approval_required').outcome, 'todo');
  assert.equal(judge(home(), [h], [a], sjtu, { prior_approval: true }).overall, 'needs_confirmation'); // no numeric threshold
  assert.equal(judge(home(), [h], [a], zju).overall, 'meets_written_requirements');
});

test('combining courses is checked against the rule', () => {
  const a = align('h1', Array(10).fill('equivalent')), b = align('h2', Array(10).fill('none'));
  const no = P({ content_similarity_threshold: 0.7, hours_per_credit: 16, minutes_per_class_hour: 45, many_host_to_one_home_allowed: false, converted_credits_must_not_be_lower: true });
  assert.equal(judge(home(), [host('h1'), host('h2')], [a, b], no).overall, 'does_not_meet');
  const j = judge(home(), [host('h1'), host('h2')], [a, b], zju);
  assert.equal(j.findings.find(f => f.key === 'many_host_to_one_home_allowed').outcome, 'ask');
});

test('missing teaching weeks gives insufficient evidence, not a guess', () => {
  const j = judge(home(), [host('h', { weeks: undefined })], [align('h', Array(10).fill('equivalent'))], antai, { prior_approval: true });
  assert.equal(j.hours, 'insufficient_evidence');
  assert.equal(j.overall, 'insufficient_evidence');
});

test('make it count: adding a second course closes the gap where combining is allowed', () => {
  const h1 = host('h1', { stated_hours_per_session: 1.5, minutes_per_session: 80, sessions_per_week: 2, weeks: 16 });
  const h2 = host('h2', { stated_hours_per_session: 1.5, minutes_per_session: 80, sessions_per_week: 2, weeks: 16 });
  const al = { h1: align('h1', [...Array(5).fill('equivalent'), ...Array(5).fill('none')]), h2: align('h2', [...Array(5).fill('none'), ...Array(5).fill('equivalent')]) };
  const r = makeItCount(home(), [h1], [h1, h2], h => al[h.id], antai, { prior_approval: true });
  assert.equal(r.base.overall, 'does_not_meet');
  const add = r.options.find(o => o.action === 'add');
  assert.equal(add.course, 'h2');
  assert.equal(add.result.overall, 'meets_written_requirements');
});

test('make it count: confirming the fewest disputed units', () => {
  const h1 = host('h1', { stated_hours_per_session: 1.5, minutes_per_session: 80, sessions_per_week: 2, weeks: 16 });
  const a = align('h1', [...Array(6).fill('equivalent'), 'partial', 'partial', 'none', 'none']);
  const r = makeItCount(home(), [h1], [h1], () => a, antai, { prior_approval: true });
  assert.equal(r.base.overall, 'needs_confirmation');
  const c = r.options.find(o => o.action === 'confirm');
  assert.equal(c.cost, 1);
  assert.equal(c.result.overall, 'meets_written_requirements');
});

test('diff after dropping a course lists the units that lost coverage', () => {
  const h1 = host('h1'), h2 = host('h2');
  const a = align('h1', [...Array(5).fill('equivalent'), ...Array(5).fill('none')]), b = align('h2', [...Array(5).fill('none'), ...Array(5).fill('equivalent')]);
  const before = judge(home(), [h1, h2], [a, b], antai, { prior_approval: true });
  const after = judge(home(), [h1], [a], antai, { prior_approval: true });
  const d = diff(before, after);
  assert.equal(d.units.length, 5);
  assert.ok(d.units.every(u => u.from === 'covered' && u.to === 'uncovered'));
  assert.equal(d.changed, true);
});
