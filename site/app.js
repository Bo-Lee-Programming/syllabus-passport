// Syllabus Passport — workbench UI. No framework, no build step, no network calls after the library loads.
import { judge, makeItCount, diff, resolveCell, param, fmt, contentUnits } from './engine/judge.js';
import { buildOwn, SAMPLE } from './engine/own.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = x => `${Math.round(x * 1000) / 10}%`;

const VERDICT = {
  meets_written_requirements: 'Meets the written requirements',
  needs_confirmation: 'Needs confirmation',
  insufficient_evidence: 'Not enough evidence to count',
  does_not_meet: 'Does not meet the written requirements',
};
const VERDICT_SUB = 'Under the counting method shown below. The course instructor decides; this is not a decision by the university.';
const STATUS = { covered: 'covered', possible: 'disputed / partial', uncovered: 'not covered' };
const OUTCOME = { ok: 'met', fail: 'not met', ask: 'ask', todo: 'to do', evidence: 'evidence missing', info: 'note' };
const STATE = { explicit: 'stated in the rule', not_stated: 'rule is silent', our_reading: 'our reading' };
const REL = { equivalent: 'same content', broader: 'host covers more', narrower: 'host covers less', partial: 'partial overlap', none: 'no match' };
const RULE_LABEL = {
  content_similarity_threshold: 'Content overlap', hours_per_credit: 'Class hours and credits',
  many_host_to_one_home_allowed: 'Combining host courses', prior_approval_required: 'Prior approval',
};

let lib, S;
const store = { get() { try { return JSON.parse(localStorage.getItem('sp-state') || 'null'); } catch { return null; } }, set(v) { try { localStorage.setItem('sp-state', JSON.stringify(v)); } catch { /* private mode: state just does not persist */ } } };

init();

async function init() {
  try {
    lib = await (await fetch('data/library.json')).json();
  } catch (e) {
    $('#app').innerHTML = `<p class="card">The course library could not be loaded (${esc(e.message)}).</p>`;
    return;
  }
  lib.course = Object.fromEntries(lib.courses.map(c => [c.id, c]));
  lib.profile = Object.fromEntries(lib.profiles.map(p => [p.id, p]));
  lib.align = Object.fromEntries(lib.alignments.map(a => [`${a.home}|${a.host}`, a]));
  const saved = store.get();
  S = saved && saved.v === lib.generated?.version ? saved : fresh();
  S.view = 'plan';
  S.draft ??= {}; S.picks ??= {};
  if (S.own) installOwn(S.own);
  if (!lib.course[S.home] || !lib.profile[S.profile]) S = { ...fresh(), view: 'plan' };
  $('#notice').textContent = lib.generated?.notice ?? '';
  $('#foot-data').textContent = lib.generated?.footer ?? '';
  document.querySelector('.modes').addEventListener('click', e => { const b = e.target.closest('button[data-view]'); if (b) { S.view = b.dataset.view; render(); } });
  $('#app').addEventListener('click', onClick);
  $('#app').addEventListener('change', onChange);
  $('#app').addEventListener('input', e => { if (e.target.form?.id === 'own-form') { S.draft = readForm(e.target.form); save(); } });
  $('#app').addEventListener('submit', onSubmit);
  render();
}

function fresh() {
  const sc = lib.scenario;
  return { v: lib.generated?.version, profile: sc.profile, home: sc.home, hosts: [...sc.hosts], prior: !!sc.prior_approval, overrides: {}, sel: null, baseline: null, showOptions: false, draft: {}, picks: {}, own: null };
}

// ---------- the user's own pair ----------

const isOwn = () => S.home === 'own-home';
const readForm = f => ({ ...Object.fromEntries(new FormData(f)), prior: f.elements.prior.checked });
function installOwn(form) {
  const o = buildOwn(form);
  if (o.problems.length) return o.problems;
  lib.courses = [...lib.courses.filter(c => !c.own), o.home, o.host];
  lib.profiles = [...lib.profiles.filter(p => !p.own), o.profile];
  Object.assign(lib.course, { [o.home.id]: o.home, [o.host.id]: o.host });
  lib.profile[o.profile.id] = o.profile;
  lib.align[`${o.home.id}|${o.host.id}`] = o.alignment;
  return [];
}
function onSubmit(e) {
  if (e.target.id !== 'own-form') return;
  e.preventDefault();
  const form = readForm(e.target), problems = installOwn(form);
  if (problems.length) { $('#own-problems').textContent = problems.join(' '); return; }
  delete S.overrides['own-home|own-host'];
  Object.assign(S, { draft: form, own: form, picks: {}, home: 'own-home', hosts: ['own-host'], profile: 'own-rule', prior: false, baseline: null, showOptions: false, view: 'plan' });
  S.sel = contentUnits(lib.course['own-home'])[0].id;
  save(); render(); window.scrollTo(0, 0);
}

// ---------- derived state ----------

const homes = () => lib.courses.filter(c => c.side === 'home');
const hosts = () => lib.courses.filter(c => c.side === 'host');
const evaluated = (h, o) => !!lib.align[`${h}|${o}`];

/** Alignment with the user's own decisions applied. */
function alignmentFor(hostCourse) {
  const a = lib.align[`${S.home}|${hostCourse.id}`];
  if (!a) return { host: hostCourse.id, cells: [] };
  const ov = S.overrides[`${S.home}|${hostCourse.id}`] ?? {};
  return { ...a, cells: a.cells.map(c => {
    const pick = a.local && S.picks[c.home_unit];
    const base = pick ? { ...c, votes: [{ rel: 'partial', host_units: [pick], why: 'line chosen by you' }] } : c;
    if (!ov[c.home_unit]) return base;
    return { ...base, user: { rel: ov[c.home_unit], ...(a.local ? { host_units: ov[c.home_unit] === 'none' ? [] : base.votes[0].host_units } : {}) } };
  }) };
}
function current() {
  const home = lib.course[S.home], hs = S.hosts.map(id => lib.course[id]).filter(Boolean), profile = lib.profile[S.profile];
  const j = judge(home, hs, hs.map(alignmentFor), profile, { prior_approval: S.prior });
  return { home, hs, profile, j };
}

// ---------- events ----------

function onChange(e) {
  const t = e.target;
  if (t.id === 'sel-profile') S.profile = t.value;
  else if (t.id === 'sel-home') { S.home = t.value; S.hosts = hosts().filter(h => evaluated(S.home, h.id)).slice(0, 1).map(h => h.id); S.sel = null; S.baseline = null; if (isOwn()) S.profile = 'own-rule'; }
  else if (t.name === 'host') { S.hosts = [...document.querySelectorAll('input[name=host]:checked')].map(i => i.value); S.sel = null; }
  else if (t.id === 'chk-prior') S.prior = t.checked;
  else if (t.id === 'sel-line') { if (t.value) S.picks[t.dataset.unit] = t.value; else delete S.picks[t.dataset.unit]; }
  else return;
  save(); render();
}

function onClick(e) {
  const row = e.target.closest('tr.row');
  const b = e.target.closest('button[data-act]');
  if (b) {
    const a = b.dataset.act;
    if (a === 'options') S.showOptions = !S.showOptions;
    else if (a === 'baseline') S.baseline = snapshot();
    else if (a === 'clear-baseline') S.baseline = null;
    else if (a === 'reset') { S = { ...fresh(), view: S.view, own: S.own, draft: S.draft }; }
    else if (a === 'sample') { S.draft = { ...SAMPLE }; }
    else if (a === 'own') { S.view = 'own'; }
    else if (a === 'print') { window.print(); return; }
    else if (a === 'apply-add') { if (!S.baseline) S.baseline = snapshot(); S.hosts = [...S.hosts, b.dataset.course]; S.showOptions = false; }
    else if (a === 'decide') {
      const key = `${S.home}|${b.dataset.host}`;
      S.overrides[key] = { ...(S.overrides[key] ?? {}) };
      if (b.dataset.rel === 'clear') delete S.overrides[key][b.dataset.unit]; else {
        S.overrides[key][b.dataset.unit] = b.dataset.rel;
        if (isOwn()) { // move on to the next row that still needs an answer
          const next = current().j.coverage.rows.find(r => !S.overrides[key][r.unit.id]);
          if (next) S.sel = next.unit.id;
        }
      }
    } else if (a === 'copy') { navigator.clipboard?.writeText($('#' + b.dataset.target).textContent).then(() => { b.textContent = 'Copied'; }); return; }
    save(); render(); return;
  }
  if (row) { S.sel = row.dataset.unit; save(); render(); }
}

function snapshot() { const { j } = current(); return { j, hosts: [...S.hosts], profile: S.profile, home: S.home }; }
function save() { store.set({ ...S, baseline: null }); }

// ---------- rendering ----------

function render() {
  document.querySelectorAll('.modes button').forEach(b => b.classList.toggle('on', b.dataset.view === S.view));
  const app = $('#app');
  if (S.view === 'method') app.innerHTML = methodView();
  else if (S.view === 'packet') app.innerHTML = packetView();
  else if (S.view === 'own') app.innerHTML = ownView();
  else app.innerHTML = planView(S.view === 'review');
}

function planView(reviewer) {
  const { home, hs, profile, j } = current();
  const opts = S.showOptions ? makeItCount(home, hs, hosts().filter(h => evaluated(home.id, h.id)), alignmentFor, profile, { prior_approval: S.prior }) : null;
  const d = S.baseline && S.baseline.home === S.home ? diff(S.baseline.j, j) : null;
  return `
  <p class="hint">
    <span><b>1</b> Click a row to read both syllabi side by side.</span>
    <span><b>2</b> Switch the rule to see which clause changes the result.</span>
    <span><b>3</b> Press “Make it count” for the smallest change that closes the gap.</span>
    <button class="link" data-act="own">Check your own two courses</button>
  </p>
  <section class="setup">
    <div class="card"><h2><span class="step">1</span>Home course to replace</h2>
      <select id="sel-home">${homes().map(c => `<option value="${esc(c.id)}"${c.id === S.home ? ' selected' : ''}>${esc(c.title_en || c.title)}</option>`).join('')}</select>
      <div class="zh">${home.own ? '' : `${esc(home.title)} · `}${esc(home.institution)}</div>
      <ul class="facts"><li>${home.credits?.value != null ? `${fmt(home.credits.value)} credits` : 'credits not stated'} · ${contentUnits(home).length} teaching units in its own syllabus</li></ul>
    </div>
    <div class="card"><h2><span class="step">2</span>Host course(s) taken abroad</h2>
      <div class="hostlist">${hosts().map(h => {
        const ev = evaluated(home.id, h.id);
        return `<label class="${ev ? '' : 'off'}"><input type="checkbox" name="host" value="${esc(h.id)}"${S.hosts.includes(h.id) ? ' checked' : ''}${ev ? '' : ' disabled'}> <span>${esc(h.title)}${ev ? '' : ` <span class="small">— ${h.own ? 'compared only with your own home course' : 'not evaluated'}</span>`}</span></label>`;
      }).join('')}</div>
    </div>
    <div class="card"><h2><span class="step">3</span>Written rule</h2>
      <select id="sel-profile">${lib.profiles.map(p => `<option value="${esc(p.id)}"${p.id === S.profile ? ' selected' : ''}>${esc(p.label ?? p.name_en)}</option>`).join('')}</select>
      <div class="zh">${(profile.own ? [] : [profile.name_zh, profile.name_en]).map(esc).join(' · ')}</div>
      <ul class="facts">
        <li>${esc(profile.issuer ?? '')}${profile.issued_date ? ` · issued ${esc(profile.issued_date)}` : ''}${profile.effective_date ? ` · in force ${esc(profile.effective_date)}` : ''}</li>
        <li title="${esc(profile.status_note ?? '')}">${esc((profile.status_note ?? '').split(/(?<=\.) /)[0])}</li>
        ${profile.source_url ? `<li><a href="${esc(profile.source_url)}" target="_blank" rel="noopener">source document</a> · unofficial reading</li>` : ''}
      </ul>
      <label class="small"><input type="checkbox" id="chk-prior"${S.prior ? ' checked' : ''}> I already have the instructor's prior approval</label>
    </div>
  </section>

  <section class="verdict ${j.overall}">
    <div><div class="big">${VERDICT[j.overall]}</div></div>
    <div class="actions">
      ${reviewer ? '' : `<button class="primary" data-act="options">${S.showOptions ? 'Hide options' : 'Make it count'}</button>`}
      ${S.baseline ? '<button data-act="clear-baseline">Clear comparison</button>' : '<button data-act="baseline">Save as plan A</button>'}
      <button data-act="reset">Reset</button>
    </div>
    <div class="sub">${VERDICT_SUB}${hs.length === 0 ? ' No host course is selected.' : ''}</div>
  </section>

  ${d ? diffCard(d, home) : ''}
  ${opts ? optionsCard(opts) : ''}

  <section class="cols">
    <div>
      <div class="card" style="margin-bottom:14px">
        <h2>Coverage of the home syllabus</h2>
        ${home.own ? '<p class="small own-note"><b>Nothing counts as covered until you confirm it.</b> The suggested lines come from words the two lists share. Open each row, check the line and answer.</p>' : ''}
        ${coverageHead(j, profile)}
        ${matrix(j, home)}
      </div>
      <div class="card">
        <h2>Rule by rule</h2>
        ${j.findings.map(f => finding(f)).join('')}
      </div>
    </div>
    <div class="card evidence">
      <h2>${reviewer ? 'Review this row' : 'Evidence'}</h2>
      ${evidence(j, home, hs, reviewer)}
    </div>
  </section>`;
}

function coverageHead(j, profile) {
  const u = j.coverage.by_units, h = j.coverage.by_hours, thr = param(profile, 'content_similarity_threshold');
  if (!u.total) return '<p class="muted">This syllabus has no topic list to count against.</p>';
  const bar = (b, label) => `<div class="small"><b>${label}</b> ${fmt(b.lower)} of ${fmt(b.total)} fully covered (${pct(b.lower / b.total)})${b.upper > b.lower ? `, up to ${fmt(b.upper)} (${pct(b.upper / b.total)}) if disputed rows are accepted` : ''}
    <div class="bar"><i style="width:${(b.upper / b.total) * 100}%"></i><b style="width:${(b.lower / b.total) * 100}%"></b>${typeof thr.value === 'number' ? `<s style="left:${thr.value * 100}%"></s>` : ''}</div></div>`;
  return `${bar(u, 'By units:')}${h ? bar(h, `Weighted by ${j.coverage.weight_label ?? 'teaching hours'}:`) : '<p class="small muted">The home syllabus gives no hours per unit, so there is no weighted count.</p>'}
    <p class="small muted">${typeof thr.value === 'number' ? `The mark on each bar is the written threshold (${pct(thr.value)}). The rule does not say how overlap is measured; these two counts are our method.` : 'This rule gives no number for overlap, so no line is drawn.'}</p>`;
}

function matrix(j, home) {
  return `<table class="matrix"><thead><tr><th>#</th><th>Home unit</th><th>${esc(cap(home.weight_label ?? 'hours'))}</th><th>Status</th></tr></thead><tbody>
  ${j.coverage.rows.map((r, i) => {
    const user = r.support.some(s => s.by === 'user') || isUserNone(r.unit.id);
    return `<tr class="row${S.sel === r.unit.id ? ' sel' : ''}" data-unit="${esc(r.unit.id)}" tabindex="0">
      <td class="n">${i + 1}</td>
      <td>${r.unit.gloss_en ? `${esc(r.unit.gloss_en)}<span class="gloss-tag" title="Machine translation of the heading. Not evidence.">machine gloss</span><div class="zh" lang="zh">${esc(r.unit.title)}</div>` : esc(r.unit.title)}</td>
      <td class="n">${r.unit.hours != null ? fmt(r.unit.hours) : '—'}</td>
      <td><span class="chip ${r.status}${user ? ' user' : ''}">${home.own && r.status === 'possible' && !user ? 'to confirm' : STATUS[r.status]}</span>${user ? `<div class="small muted">${home.own ? 'answered by you' : 'set by reviewer'}</div>` : ''}</td></tr>`;
  }).join('')}
  </tbody></table>
  ${home.units.length > j.coverage.rows.length ? `<p class="small muted">${home.units.length - j.coverage.rows.length} row(s) of the syllabus (exams, review, administration) are not counted.</p>` : ''}`;
}
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const isUserNone = unit => S.hosts.some(h => (S.overrides[`${S.home}|${h}`] ?? {})[unit]);

function finding(f) {
  const r = f.rule;
  const work = [];
  if (f.nominal) work.push(`<div>Reading A · hours as the host states them: ${esc(f.per_host.map(x => x.nominal?.working).filter(Boolean).join(' + '))} → ${esc(f.nominal.working)} → <b>${f.nominal.ok ? 'enough' : 'short'}</b></div>`);
  if (f.minutes) work.push(`<div>Reading B · classroom minutes: ${esc(f.per_host.map(x => x.minutes?.working).filter(Boolean).join(' + '))} → ${esc(f.minutes.working)} → <b>${f.minutes.ok ? 'enough' : 'short'}</b></div>`);
  else if (f.per_host?.some(x => x.minutes?.rule_state === 'not_stated')) work.push(`<div>Reading B · classroom minutes: ${esc(f.per_host.map(x => x.minutes?.working).filter(Boolean).join(' + '))}</div>`);
  for (const x of f.per_host ?? []) {
    const h = lib.course[x.host]?.hours ?? {};
    if (h.quote) work.push(`<div>${esc(lib.course[x.host].course_number)} states: “${esc(h.quote)}” <span class="bid">${esc(h.block ?? '')}</span>. ${esc(h.basis ?? '')}${h.not_counted ? ` Not counted: ${esc(h.not_counted)}.` : ''}</div>`);
  }
  if (f.floor?.quote && f.floor.quote !== r.quote) work.push(`<div lang="zh">${esc(f.floor.quote)} <span class="bid">${esc(f.floor.locator ?? '')}</span></div>`);
  return `<div class="finding">
    <div class="head"><span class="chip ${f.outcome}">${OUTCOME[f.outcome]}</span><b>${esc(RULE_LABEL[f.key] ?? f.key)}</b><span class="state ${r.state}">${STATE[r.state]}</span></div>
    <div>${esc(f.text)}</div>
    ${work.length ? `<div class="work">${work.join('')}</div>` : ''}
    ${r.quote ? `<blockquote class="rule" lang="zh">${esc(r.quote)}<cite>${esc(r.locator ?? '')}${r.gloss ? ` — ${esc(r.gloss)}` : ''}</cite></blockquote>` : ''}
  </div>`;
}

function evidence(j, home, hs, reviewer) {
  const row = j.coverage.rows.find(r => r.unit.id === S.sel);
  if (!row) return '<p class="muted">Select a row on the left. You will see the home syllabus line, the host syllabus lines it was matched to, every model vote, and you can overrule any of it.</p>';
  const u = row.unit;
  const homeBlocks = (u.blocks ?? []).map(b => blockP(home, b, u.mark)).join('') || `<p>${esc(u.title)}</p>`;
  return `<h3>${esc(u.gloss_en || u.title)}</h3>
  <div class="zh" lang="zh" style="color:var(--muted)">${esc(u.title)}${u.hours != null ? ` · ${fmt(u.hours)} ${esc(home.weight_label ?? 'hours')}` : ''}</div>
  ${hs.map(h => {
    const a = alignmentFor(h), cell = a.cells.find(c => c.home_unit === u.id);
    if (!cell) return `<p class="muted small">${esc(h.title)}: this pair was not evaluated.</p>`;
    const r = resolveCell(cell);
    const hostUnits = [...new Set((cell.votes ?? []).flatMap(v => v.host_units ?? []))].map(id => h.units.find(x => x.id === id)).filter(Boolean);
    const cur = (S.overrides[`${S.home}|${h.id}`] ?? {})[u.id];
    return `<div style="margin-top:12px">
      <div class="small"><b>${esc(h.title)}</b> — ${a.local && r.by !== 'user' ? (r.rel === 'none' ? 'no shared words found' : 'suggested line, not confirmed') : r.rel ? esc(REL[r.rel]) : 'votes split'}${a.local ? '' : r.by === 'user' ? ' (set by reviewer)' : r.agreed ? ' (all votes agree)' : ' (votes disagree)'}</div>
      <div class="pair">
        <div class="src"><h4>Home syllabus</h4>${homeBlocks}</div>
        <div class="src"><h4>Host syllabus</h4>${hostUnits.length ? hostUnits.map(x => (x.blocks ?? []).map(b => blockP(h, b)).join('') || `<p>${esc(x.title)}</p>`).join('') : '<p class="muted">No matching line was found.</p>'}</div>
      </div>
      ${a.local ? `<label class="small pick">Line in the course abroad
        <select id="sel-line" data-unit="${esc(u.id)}"><option value="">${S.picks[u.id] ? 'Back to the suggestion' : 'Choose another line'}</option>${contentUnits(h).map(x => `<option value="${esc(x.id)}"${S.picks[u.id] === x.id ? ' selected' : ''}>${esc(x.title)}</option>`).join('')}</select></label>
      <p class="small muted">${esc(cell.votes[0].why ?? 'Pick the line yourself if the topic goes by another name.')}</p>` : `<details${reviewer ? ' open' : ''}><summary>Provenance: ${cell.votes?.length ?? 0} independent model runs</summary>
        <div class="votes">${(cell.votes ?? []).map((v, i) => `<span class="chip ${v.rel === 'none' ? 'uncovered' : v.rel === 'equivalent' || v.rel === 'broader' ? 'covered' : 'possible'}" title="${esc(v.why ?? '')}">run ${i + 1}: ${esc(REL[v.rel] ?? v.rel)}</span>`).join('')}</div>
        ${(cell.votes ?? []).filter(v => v.why).map((v, i) => `<div class="small muted">run ${i + 1}: ${esc(v.why)}</div>`).join('')}
        <div class="small muted">${esc(provenance(a))}</div>
      </details>`}
      <div class="decide" role="group" aria-label="Your decision">
        <span class="small muted" style="align-self:center">${a.local ? 'Your answer:' : reviewer ? 'Reviewer decision:' : 'Overrule:'}</span>
        ${[['equivalent', 'Agree: covered'], ['partial', 'Doubt: partial'], ['none', 'Disagree: not covered']].map(([rel, label]) => `<button data-act="decide" data-host="${esc(h.id)}" data-unit="${esc(u.id)}" data-rel="${rel}" class="${cur === rel ? 'on' : ''}">${label}</button>`).join('')}
        ${cur ? `<button data-act="decide" data-host="${esc(h.id)}" data-unit="${esc(u.id)}" data-rel="clear">${a.local ? 'Clear answer' : 'Back to model result'}</button>` : ''}
      </div>
    </div>`;
  }).join('') || '<p class="muted">No host course is selected.</p>'}`;
}

function blockP(course, id, mark) {
  const t = course.blocks?.[id];
  if (!t) return '';
  const body = mark && t.includes(mark) ? t.split(mark).map(esc).join(`<mark>${esc(mark)}</mark>`) : esc(t);
  return `<p lang="${esc(course.lang || 'en')}"><span class="bid">${esc(id)}</span>${body}</p>`;
}
function provenance(a) { const p = a.provenance ?? {}; return [p.model && `model: ${p.model}`, p.date && `run on ${p.date}`, p.prompt_version && `prompt ${p.prompt_version}`, p.input_hash && `input ${String(p.input_hash).slice(0, 12)}`].filter(Boolean).join(' · '); }

function optionsCard({ base, options }) {
  if (base.overall === 'meets_written_requirements') return '<section class="card" style="margin-bottom:14px"><h2>Make it count</h2><p>Nothing to close: the written requirements are already met under this counting method.</p></section>';
  return `<section class="card" style="margin-bottom:14px"><h2>Make it count</h2>
    <p class="small muted">Every option below was found by trying each change against the selected rule and the courses in this library. It is not a prediction of the faculty's decision.</p>
    ${options.length ? `<ol class="options">${options.map(o => `<li>${esc(o.text)}${o.result ? ` → <span class="chip ${chipFor(o.result.overall)}">${VERDICT[o.result.overall]}</span>` : ''}${o.action === 'add' ? ` <button data-act="apply-add" data-course="${esc(o.course)}">Try it</button>` : ''}${o.action === 'confirm' ? ' <span class="small muted">(open those rows and record the instructor’s answer)</span>' : ''}</li>`).join('')}</ol>` : '<p>No single change within this library closes the gap under this rule.</p>'}
  </section>`;
}
const chipFor = o => ({ meets_written_requirements: 'ok', needs_confirmation: 'ask', insufficient_evidence: 'ask', does_not_meet: 'fail' }[o]);

function diffCard(d, home) {
  const title = id => { const u = home.units.find(x => x.id === id); return u ? (u.gloss_en || u.title) : id; };
  return `<section class="card" style="margin-bottom:14px"><h2>Compared with plan A</h2>
    ${d.changed ? `<p><span class="chip ${chipFor(d.overall.from)}">${VERDICT[d.overall.from]}</span> → <span class="chip ${chipFor(d.overall.to)}">${VERDICT[d.overall.to]}</span></p>
    <ul class="difflist">
      ${d.units.map(u => `<li>${esc(title(u.unit))}: ${STATUS[u.from] ?? '—'} → <b>${STATUS[u.to] ?? '—'}</b></li>`).join('')}
      ${d.rules.map(r => `<li>${esc(RULE_LABEL[r.key] ?? r.key)}: ${OUTCOME[r.from] ?? 'not applicable'} → <b>${OUTCOME[r.to] ?? 'not applicable'}</b></li>`).join('')}
    </ul>` : '<p class="muted">No difference from plan A yet. Change the host courses, the rule, or a row decision.</p>'}
  </section>`;
}

// ---------- packet (print) ----------

function packetView() {
  const { home, hs, profile, j } = current();
  const refs = [];
  const ref = (course, id) => { const k = `${course.id}:${id}`; let i = refs.findIndex(r => r.k === k); if (i < 0) { refs.push({ k, course, id }); i = refs.length - 1; } return `[${i + 1}]`; };
  const rows = j.coverage.rows.map((r, i) => {
    const hr = (r.unit.blocks ?? []).map(b => ref(home, b)).join(' ');
    const sup = r.support.map(s => { const h = lib.course[s.host]; return `${esc(h.course_number || h.title)}: ${esc(REL[s.rel] ?? 'votes split')}${s.by === 'user' ? ' (reviewer)' : s.agreed ? '' : ' (disputed)'} ${s.host_units.map(id => (h.units.find(x => x.id === id)?.blocks ?? []).map(b => ref(h, b)).join(' ')).join(' ')}`; }).join('<br>');
    return `<tr><td>${i + 1}</td><td><span lang="zh">${esc(r.unit.title)}</span>${r.unit.gloss_en ? `<br><span class="small">${esc(r.unit.gloss_en)} <i>(machine gloss)</i></span>` : ''} <span class="ref">${hr}</span></td><td>${r.unit.hours != null ? fmt(r.unit.hours) : '—'}</td><td>${STATUS[r.status]}</td><td>${sup || '—'}</td></tr>`;
  }).join('');
  const email = priorApprovalEmail(home, hs, profile, j);
  return `<div class="printbar"><button data-act="copy" data-target="email">Copy the pre-approval email</button><button class="primary" data-act="print">Print / save as PDF</button></div>
  <article class="packet">
    <h1>Course correspondence statement · 课程对照说明</h1>
    <p class="small">Prepared with Syllabus Passport on ${new Date().toISOString().slice(0, 10)}. <b>This is a comparison prepared by the student, not a decision.</b> Recognition is decided by the course instructor and the home faculty. 本件为学生准备的对照说明，不构成认定；认定以任课教师和学院决定为准。</p>

    <h3>1. Summary · 汇总</h3>
    <table>
      <tr><th>Home course · 拟转换课程</th><td><span lang="zh">${esc(home.title)}</span>${home.title_en && home.title_en !== home.title ? ` (${esc(home.title_en)})` : ''}, ${esc(home.institution)}${home.credits?.value != null ? `, ${fmt(home.credits.value)} credits` : ''}</td></tr>
      <tr><th>Host course(s) · 交流学校课程</th><td>${hs.map(h => `${esc(h.title)}, ${esc(h.institution)}`).join('<br>') || '—'}</td></tr>
      <tr><th>Rule applied · 依据文件</th><td>${profile.name_zh ? `<span lang="zh">${esc(profile.name_zh)}</span> (${esc(profile.name_en)})` : esc(profile.name_en)}${profile.issued_date ? `, ${esc(profile.issued_date)}` : ''}. ${profile.own ? 'Entered by the student.' : 'Unofficial reading.'} ${esc(profile.source_url)}</td></tr>
      <tr><th>Result under this counting method</th><td><b>${VERDICT[j.overall]}</b></td></tr>
    </table>

    <h3>2. Rule by rule · 逐条对照</h3>
    <table><tr><th>Rule</th><th>Result</th><th>Working</th><th>Rule text</th></tr>
    ${j.findings.map(f => `<tr><td>${esc(RULE_LABEL[f.key] ?? f.key)}</td><td>${OUTCOME[f.outcome]}</td><td>${esc(f.text)}${f.nominal ? `<br>A: ${esc(f.nominal.working)}` : ''}${f.minutes ? `<br>B: ${esc(f.minutes.working)}` : ''}</td><td>${f.rule.quote ? `<span lang="zh">${esc(f.rule.quote)}</span> <span class="small">(${esc(f.rule.locator ?? '')})</span>` : `<i>${STATE[f.rule.state]}</i>`}</td></tr>`).join('')}</table>

    <h3>3. Unit-by-unit coverage · 知识单元对照</h3>
    <table><tr><th>#</th><th>Home unit</th><th>Hours</th><th>Status</th><th>Host evidence</th></tr>${rows}</table>

    <h3>4. Evidence still missing · 尚缺材料</h3>
    ${evidenceGaps(j, hs)}

    <h3>5. Source excerpts · 原文摘录</h3>
    <table><tr><th>Ref</th><th>Document</th><th>Line</th></tr>
    ${refs.map((r, i) => `<tr><td class="ref">[${i + 1}]</td><td>${esc(r.course.course_number || r.course.title)} · ${esc(r.id)}</td><td lang="${esc(r.course.lang || 'en')}">${esc(r.course.blocks?.[r.id] ?? '')}</td></tr>`).join('')}</table>
    <p class="small">Sources: ${[home, ...hs].map(c => `${esc(c.title)} — ${esc(c.source?.attribution ?? '')} ${esc(c.source?.url ?? '')}`).join('; ')}</p>

    <div class="sign"><div>Reviewer notes (informal, unsigned) · 审核人意见草稿（非正式、未签章）</div><div>Date · 日期</div></div>
    <p class="small">Does not replace the university's own credit-recognition form or its online approval. 不代替学校的学分认定表或系统内审批。</p>

    <h3>Pre-approval email (draft)</h3>
    <pre id="email" style="white-space:pre-wrap;font:13px/1.5 var(--sans);border:1px solid var(--line);border-radius:6px;padding:10px">${esc(email)}</pre>
  </article>`;
}

function evidenceGaps(j, hs) {
  const gaps = j.findings.filter(f => ['evidence', 'ask', 'todo'].includes(f.outcome)).map(f => `<li>${esc(RULE_LABEL[f.key] ?? f.key)}: ${esc(f.text)}</li>`);
  for (const h of hs) for (const need of ['syllabus', 'weekly schedule', 'timetable showing meeting times', 'grading scheme', 'official transcript with grade scale']) if (h.evidence && h.evidence[need] === false) gaps.push(`<li>${esc(h.title)}: ${need} not on file</li>`);
  return gaps.length ? `<ul>${gaps.join('')}</ul>` : '<p>Nothing outstanding under this rule.</p>';
}

function priorApprovalEmail(home, hs, profile, j) {
  const asks = j.findings.filter(f => f.outcome === 'ask').map(f => `- ${f.text}`);
  const u = j.coverage.by_units;
  if (home.own) return `Dear Professor,

I plan to take the following course abroad and apply to have it recognised as "${home.title}":
${hs.map(h => `- ${h.title}, ${h.institution}`).join('\n') || '- (none selected)'}

I compared the two topic lists. Of the ${u.total} teaching units in the home syllabus, I marked ${u.lower} as fully covered${u.upper > u.lower ? ` and ${u.upper - u.lower} as partial or still open` : ''}. The unit-by-unit comparison is attached.

Could you please confirm:
${asks.length ? asks.join('\n') : '- whether the content is close enough for recognition.'}

The attachment is my own comparison and not a decision by the university. Thank you.`;
  return `老师您好：

我本学期在${hs[0]?.institution ?? '交流学校'}交流，计划以下列课程申请转换《${home.title}》：
${hs.map(h => `- ${h.title}`).join('\n') || '- （未选择）'}

按《${profile.name_zh}》对照两份教学大纲：《${home.title}》大纲列出的 ${u.total} 个教学单元中，${u.lower} 个在对方大纲中有完整对应${u.upper > u.lower ? `，另有 ${u.upper - u.lower} 个为部分对应或存疑` : ''}。逐单元对照和原文摘录见附件。

想请您确认：
${asks.length ? asks.map(a => a.replace(/^- /, '- ')).join('\n') : '- 上述课程在内容上是否可以认定为相近。'}

附件为我自己准备的对照说明，不代表学校的认定意见。谢谢老师。`;
}

// ---------- own course form ----------

function ownView() {
  const d = S.draft ?? {}, v = k => esc(d[k] ?? '');
  const field = (k, label, attrs = '') => `<label class="f">${label}<input name="${k}" value="${v(k)}" ${attrs}></label>`;
  const n = 'type="number" min="0" step="any" inputmode="decimal"';
  return `<form id="own-form" class="own" novalidate>
    <div class="card own-top"><div><h1>Check your own two courses</h1>
      <p>Paste one topic per line from each syllabus and type in your university's rule. Everything stays in this browser.</p></div>
      <button type="button" data-act="sample">Fill in an example</button></div>
    <div class="setup">
      <fieldset class="card"><legend><span class="step">1</span>Course at home</legend>
        ${field('homeTitle', 'Course name')}${field('homeUni', 'University')}${field('credits', 'Credits', n)}
        <label class="f">Topics, one per line<textarea name="homeTopics" rows="11" placeholder="1. Vectors and matrices (4 h)&#10;2. Linear systems (2 h)">${v('homeTopics')}</textarea></label>
        <p class="small muted">Hours in brackets are optional. Exam and review lines are left out.</p></fieldset>
      <fieldset class="card"><legend><span class="step">2</span>Course abroad</legend>
        ${field('hostTitle', 'Course name')}${field('hostUni', 'University')}
        <div class="f3">${field('weeks', 'Weeks', n)}${field('perWeek', 'Classes a week', n)}${field('minutes', 'Minutes a class', n)}</div>
        <label class="f">Topics, one per line<textarea name="hostTopics" rows="11" placeholder="Week 1: Geometry of linear equations&#10;Week 2: Elimination">${v('hostTopics')}</textarea></label></fieldset>
      <fieldset class="card"><legend><span class="step">3</span>Your university's rule</legend>
        ${field('ruleName', 'Name of the document')}
        ${field('threshold', 'Content overlap needed (%)', n)}${field('hoursPerCredit', 'Class hours for one credit', n)}${field('classMinutes', 'Minutes in one class hour', n)}
        <label class="chk"><input type="checkbox" name="prior"${d.prior ? ' checked' : ''}> Approval is needed before enrolling</label>
        <label class="f">Sentence from the rule (optional)<textarea name="ruleQuote" rows="3">${v('ruleQuote')}</textarea></label>
        <p class="small muted">Leave a box empty if the document does not say. It will be shown as “rule is silent”.</p></fieldset>
    </div>
    <p id="own-problems" class="own-problems" role="alert"></p>
    <button class="primary big">Compare the two courses</button>
  </form>`;
}

// ---------- method ----------

function methodView() {
  const g = lib.generated ?? {};
  return `<article class="card prose">
  <h1>Method, limits and disclosures</h1>
  <h3>What the model does, and what code does</h3>
  <table>
    <tr><th>Step</th><th>Done by</th><th>How it is checked</th></tr>
    <tr><td>Split each syllabus into numbered lines</td><td>Code</td><td>Deterministic</td></tr>
    <tr><td>Extract units, credits, meeting pattern</td><td>Language model</td><td>Every field points to a numbered line; numbers must be found in that line</td></tr>
    <tr><td>Match each home unit to host units</td><td>Language model, ${esc(g.votes ?? 3)} independent runs with the host units in a different order each time</td><td>Runs that disagree are shown as “disputed” and count only toward the upper bound</td></tr>
    <tr><td>Count coverage, convert hours, apply the rule</td><td>Code</td><td>Unit tests in the repository; every number shows its working</td></tr>
    <tr><td>“Make it count”</td><td>Code</td><td>Exhaustive search over the selected rule and the courses in this library</td></tr>
  </table>
  <h3>How overlap is counted</h3>
  <p>The denominator is the home syllabus' own list of teaching units; exams and administrative weeks are left out. A unit is <b>covered</b> only when every run agrees that a host course teaches all of it. A unit that some runs matched, or that is matched only in part, is <b>disputed</b>. We report a lower bound (covered only) and an upper bound (covered plus disputed), by number of units and, when the home syllabus states hours per unit, by teaching hours.</p>
  <p><b>The rules we read do not define how similarity is measured.</b> Where a rule gives a number (for example 70%), we compare both bounds with it: lower bound at or above the line reads “meets”, upper bound below the line reads “does not meet”, anything in between reads “needs confirmation”. Where a rule gives only wording, no result is drawn from the count.</p>
  <h3>Two readings of a class hour</h3>
  <p>Reading A multiplies the weekly class hours as the host states them by the teaching weeks, which is how the worked example in one of the rules does it. Reading B divides the actual classroom minutes by the rule's minutes per class hour. When the two readings disagree, the tool says so and does not choose.</p>
  <h3>Your own courses</h3>
  <p>For lists you paste yourself, no model is involved. Code compares the words in the headings and suggests up to two lines from the course abroad. A suggestion counts only toward the upper bound. It counts as covered after you confirm it. The text stays in this browser.</p>
  <h3>What this tool does not do</h3>
  <ul>
    <li>It does not decide or predict recognition. Instructors and faculties decide.</li>
    <li>It does not know rules that are not in the document it was given. A parameter the document does not state is shown as “rule is silent”, never filled with a default.</li>
    <li>It does not read scanned documents. Syllabi are taken as text.</li>
    <li>It does not convert grades.</li>
    <li>The machine glosses of Chinese headings are for readers who do not read Chinese. They are not evidence.</li>
  </ul>
  <h3>Sample data</h3>
  <p>${esc(g.sample_note ?? '')}</p>
  <table><tr><th>Course</th><th>Source and licence</th></tr>${lib.courses.filter(c => !c.own).map(c => `<tr><td>${esc(c.title)}${c.title_en && c.title_en !== c.title ? ` (${esc(c.title_en)})` : ''}</td><td>${esc(c.source?.attribution ?? '')} · ${esc(c.source?.license ?? '')} · <a href="${esc(c.source?.url ?? '#')}" target="_blank" rel="noopener">source</a></td></tr>`).join('')}</table>
  <h3>Precomputation and stability</h3>
  <p>${esc(g.precompute_note ?? '')}</p>
  ${g.stability ? `<p>${esc(g.stability)}</p>` : ''}
  <h3>Disclosures</h3>
  <ul>${(g.disclosures ?? []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
  </article>`;
}
