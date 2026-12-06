// GEMBA_PUBLIC is a promise to the visitor: no demo fixtures in retrieval, and no demo identity on a
// routed question or a public profile. The legal tests asserted the pages and the forms; nothing
// exercised public mode at all, which is how an index built before setPublicMode() and an
// unfiltered expertsForTopic() shipped. Every test here runs with public mode on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.mjs';
import { loadRules } from '../src/gate.mjs';
import * as dbm from '../src/db.mjs';

const LIMITS = {
  askPerHour: 50, askPerHourAnon: 50, askPerDayAnon: 50,
  questionsPerWindow: 1000, runsPerHour: 1000, analysesPerHour: 1000,
  windowMs: 60 * 60 * 1000, dayMs: 24 * 60 * 60 * 1000
};

let app;
const config = () => ({
  port: 0, host: '127.0.0.1', dataDir: mkdtempSync(join(tmpdir(), 'gemba-public-')),
  baseUrl: 'http://127.0.0.1:0', publicUrl: 'http://127.0.0.1:0',
  adminUser: '', adminPass: '', adminToken: '', sessionSecret: 'x'.repeat(32),
  llm: { mode: 'off', baseUrl: '', apiKey: '', model: '', timeoutMs: 1000 },
  llmBaseUrl: '', llmApiKey: '', llmModel: '', llmTimeoutMs: 1000, llmMaxTokens: 400,
  operatorEmail: '', mailFrom: '', smtpUrl: '', resendKey: '', outboxEnabled: false,
  publicMode: true, trustProxy: false, limits: LIMITS, now: () => Date.now()
});

before(async () => {
  app = createApp({ dbPath: ':memory:', config: config(), rules: loadRules(), fetchImpl: null });
  const demoId = dbm.upsertExpert(app.db, { slug: 'demo-zorblat', name: 'DemoExpertZed', token: 'demo-tok-z', topics: ['demo-line'], accept_questions: 1 });
  dbm.upsertNote(app.db, { slug: 'demo-zorblat-handover', expert_id: demoId, title: 'Zorblat handover demo', topic: 'demo-line', body: 'Zorblat flux capacitor demo body that must never be answered.', status: 'published', gate: 'ok', origin: 'demo' });
  dbm.upsertNote(app.db, { slug: 'real-handover', title: 'Real shift handover', topic: 'shift-management', body: 'A real practitioner handover on the line.', status: 'published', gate: 'ok', origin: 'seed' });
  app.rebuildIndex();
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  config.port = app.server.address().port;
  config.baseUrl = `http://127.0.0.1:${config.port}`;
  config.publicUrl = config.baseUrl;
});

after(() => { app?.shutdown?.(); });

const base = () => config.baseUrl;

test('public mode builds the index without demo-origin notes', () => {
  const slugs = app.index().docs.map((d) => d.note.slug);
  assert.ok(!slugs.some((s) => s.startsWith('demo-')), `demo note in the index: ${slugs.join(', ')}`);
  assert.ok(slugs.includes('real-handover'), 'the real note is still indexed');
  const origins = app.db.prepare("select distinct origin from notes where status = 'published'").all().map((r) => r.origin);
  assert.ok(origins.includes('demo'), 'the demo row exists — this is the filter, not an empty corpus');
});

test('/api/ask in public mode neither retrieves nor quotes a demo note', async () => {
  const res = await fetch(`${base()}/api/ask`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'zorblat flux capacitor demo body' })
  });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.ok(!out.hits.some((h) => h.slug.startsWith('demo-')), `demo hit: ${JSON.stringify(out.hits)}`);
  assert.ok(!String(out.answer ?? '').includes('Zorblat'), `the answer quotes the demo body: ${out.answer}`);
  const page = await (await fetch(`${base()}/q/${out.ref}`)).text();
  assert.ok(!page.includes('Zorblat'), '/q/:ref renders the demo text');
});

test('public mode routes to no demo expert, and says nobody rather than routing to nobody', () => {
  const q = dbm.insertQuestion(app.db, { text: 'who can help on demo-line?', topic: 'demo-line' });
  assert.equal(dbm.expertsForTopic(app.db, 'demo-line').length, 0, 'the demo expert is not routable');
  const r = app.escalate(q.ref, 'visitor@example.com');
  assert.ok(r?.nobody, `routed to a demo expert: ${JSON.stringify(r)}`);
  const row = dbm.questionByRef(app.db, q.ref);
  assert.equal(row.status, 'open');
  assert.equal(row.expert_id, null, 'no expert was stamped on the public question');
  const names = app.db.prepare("select detail from events where kind = 'escalate' and ref = ?").all(q.ref).map((e) => e.detail).join('\n');
  assert.ok(!/DemoExpertZed|demo-zorblat/.test(names), `demo identity in the routing event: ${names}`);
  // Sanity: the filter is the mode, not the data — with public mode off the demo expert is routable.
  dbm.setPublicMode(false);
  assert.ok(dbm.expertsForTopic(app.db, 'demo-line').length > 0, 'private mode still routes the fixture');
  dbm.setPublicMode(true);
});

test('erasing a practitioner takes the profile and the desk off the public surface', async () => {
  const user = dbm.createUser(app.db, { email: 'prac@example.com', name: 'Nguyen Van Prac', password_hash: 'x', role: 'expert' });
  const expert = dbm.upsertExpert(app.db, { slug: 'prac-desk', name: 'Nguyen Van Prac', token: 'tok-prac', headline: 'Line lead', bio: 'Five years on the line', topics: ['shift-management'], accept_questions: 1 });
  const id = typeof expert === 'number' ? expert : expert.id;
  assert.ok(dbm.linkExpertUser(app.db, id, user.id));
  assert.ok((await (await fetch(`${base()}/experts`)).text()).includes('Nguyen Van Prac'), 'live before erasure');

  const out = dbm.eraseUser(app.db, user.id, { actor: 'self' });
  assert.ok(out.ok);
  assert.equal(out.experts, 1, 'the desk row was rewritten');

  const row = app.db.prepare('select * from experts where id = ?').get(id);
  assert.equal(row.name, '[đã xóa]');
  assert.equal(row.headline, '');
  assert.equal(row.bio, '');
  assert.notEqual(row.status, 'active', 'the desk is off the public surface');
  assert.equal(dbm.expertByToken(app.db, 'tok-prac'), undefined, 'the old desk link no longer resolves');
  assert.ok(!dbm.listExperts(app.db).some((e) => e.id === id), 'the erased practitioner is not listed');
  assert.ok(!(await (await fetch(`${base()}/experts`)).text()).includes('Nguyen Van Prac'), 'the name is gone from the page');

  const detail = app.db.prepare("select detail from events where kind = 'erasure' order by id desc limit 1").get().detail;
  assert.match(detail, /experts=1/);
  assert.doesNotMatch(detail, /Nguyen Van Prac|Five years|Line lead/, 'the event names fields, not values');
});

test('the home ask box stores no hand-posted contact without consent', async () => {
  const res = await fetch(`${base()}/ask`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ q: 'a question with a contact smuggled in', contact: 'smuggled@example.com' }),
    redirect: 'manual'
  });
  assert.equal(res.status, 303);
  const ref = res.headers.get('location').split('/q/').pop();
  const row = dbm.questionByRef(app.db, ref);
  assert.equal(row.contact, '', 'no contact is collected on a form that carries no consent box');
  assert.equal(row.consent_at, null);
});
