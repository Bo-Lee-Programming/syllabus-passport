import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, parseUnits, suggest, buildOwn, SAMPLE } from '../site/engine/own.js';
import { judge } from '../site/engine/judge.js';

test('numbering and hours are read from a pasted line', () => {
  assert.deepEqual(parseLine('Week 3: Vector spaces (4 h)'), { title: 'Vector spaces', hours: 4 });
  assert.deepEqual(parseLine('2.1) Elimination, 1.5 hours'), { title: 'Elimination', hours: 1.5 });
  assert.deepEqual(parseLine('第3周：向量空间（4学时）'), { title: '向量空间', hours: 4 });
  assert.deepEqual(parseLine('3D geometry'), { title: '3D geometry', hours: null });
  assert.deepEqual(parseLine('Week 4-5: Limits'), { title: 'Limits', hours: null });
});

test('exam and review lines are not content, topics that mention them are', () => {
  const kinds = parseUnits('Limits\nMidterm\nFinal exam\nReview\n\nReviewing evidence in court').units.map(u => u.kind);
  assert.deepEqual(kinds, ['lecture', 'admin', 'admin', 'admin', 'lecture']);
});

test('unrelated topics get no suggestion; Chinese headings match Chinese headings', () => {
  const hosts = parseUnits('Hypothesis tests\n向量空间与子空间').units;
  assert.equal(suggest({ title: 'Medieval trade routes' }, hosts).length, 0);
  assert.equal(suggest({ title: '向量空间' }, hosts)[0].id, 'L2');
  assert.equal(suggest({ title: 'Hypothesis testing' }, hosts)[0].id, 'L1');
});

test('suggestions never count as covered until confirmed', () => {
  const o = buildOwn(SAMPLE);
  assert.deepEqual(o.problems, []);
  const j = judge(o.home, [o.host], [o.alignment], o.profile, {});
  assert.equal(j.coverage.by_units.lower, 0);
  assert.ok(j.coverage.by_units.upper >= 7);
  assert.equal(j.overall, 'needs_confirmation');
  const yes = { ...o.alignment, cells: o.alignment.cells.map(c => (c.votes[0].rel === 'none' ? c : { ...c, user: { rel: 'equivalent' } })) };
  assert.equal(judge(o.home, [o.host], [yes], o.profile, { prior_approval: true }).overall, 'meets_written_requirements');
});

test('an empty rule stays silent and empty lists are reported', () => {
  assert.equal(buildOwn({}).problems.length, 2);
  const o = buildOwn({ homeTopics: 'Limits', hostTopics: 'Limits' });
  assert.equal(o.profile.params.content_similarity_threshold.state, 'not_stated');
  assert.equal(judge(o.home, [o.host], [o.alignment], o.profile, {}).overall, 'needs_confirmation');
});
