// The pre-public legal checklist (docs/legal/pre-public-checklist.md): what the code can prove.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../src/server.mjs';
import { loadRules } from '../src/gate.mjs';
import { upsertExpert, eraseUser, eraseBookingContact, eraseQuestionContact, insertQuestion } from '../src/db.mjs';
import { hashPassword } from '../src/auth.mjs';

const R = { capacity: 10_000, perMs: 60_000 };
const ADMIN_EMAIL = 'op@gemba.test';
const ADMIN_PASSWORD = 'a-long-enough-operator-password';
let app;
let base;

before(async () => {
  app = createApp({
    dbPath: ':memory:',
    rules: loadRules(),
    config: {
      port: 0, host: '127.0.0.1', dbPath: ':memory:', dataDir: 'data', adminToken: 'admin-token',
      limits: { askIp: R, askIdentity: R, signinIp: R, signinEmail: R, signupIp: R }, bankBin: '', bankAccount: '',
      llm: { enabled: false, base: '', model: '', key: '', timeoutMs: 1000 }
    }
  });
  upsertExpert(app.db, { slug: 'hung-qa', name: 'Hung', headline: 'Supervisor', topics: ['shift-management'], years: 20, rate_vnd: 800000, token: 'tok-hung' });
  upsertExpert(app.db, { slug: 'demo-e', name: 'Demo Expert', headline: 'Sample', topics: ['shift-management'], years: 5, rate_vnd: 500000, token: 'demo-hung-7f3a91' });
  app.rebuildIndex();
  app.db.prepare('insert into users (email, name, password_hash, role, status, created_at) values (?, ?, ?, ?, ?, ?)')
    .run(ADMIN_EMAIL, 'Operator', await hashPassword(ADMIN_PASSWORD), 'admin', 'active', new Date().toISOString());
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => app.server.close());

const cookieOf = (res) => (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).filter(Boolean).join('; ');
const post = (path, data = {}, cookie = '') => fetch(base + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(data).toString()
});
const get = async (path, cookie = '') => (await fetch(base + path, { redirect: 'manual', headers: cookie ? { cookie } : {} })).text();
const csrfOf = async (cookie) => /name="csrf" value="([^"]+)"/.exec(await get('/account', cookie))?.[1] ?? '';

// An <input type=checkbox name=consent> with no `checked` attribute and `required`.
function assertConsentBox(html, where) {
  const m = /<input[^>]*name="consent"[^>]*>/.exec(html);
  assert.ok(m, `${where}: has a consent checkbox`);
  assert.match(m[0], /type="checkbox"/, where);
  assert.match(m[0], /\brequired\b/, where);
  assert.doesNotMatch(m[0], /\bchecked\b/, `${where}: unchecked by default`);
  assert.match(m[0], /aria-describedby="[^"]*-policy/, `${where}: links the box to the policy sentence`);
  assert.match(html, /href="\/bao-mat"/, `${where}: links the privacy policy`);
  // The policy anchors sit in their own paragraph. Inside the <label> they measured as 16px tap
  // targets and the CI `ui` job failed every /signup and /experts row (light and dark, both widths).
  assert.match(html, /<p class="hint" id="[^"]+-policy">Tôi đã đọc <a href="\/bao-mat">/, `${where}: policy sentence is its own paragraph`);
  assert.ok(!/<label[^>]*>[^<]*<a href="\/bao-mat"/.test(html), `${where}: no link inside the label`);
}

test('every legal page renders, and the footer links to all four', async () => {
  for (const slug of ['dieu-khoan', 'bao-mat', 'khieu-nai', 'cookie']) {
    const res = await fetch(`${base}/${slug}`);
    assert.equal(res.status, 200, slug);
    assert.match(await res.text(), /<h1[^>]*>/, slug);
  }
  const home = await get('/');
  for (const slug of ['dieu-khoan', 'bao-mat', 'khieu-nai', 'cookie']) assert.match(home, new RegExp(`<footer[\\s\\S]*href="/${slug}"`), `footer links /${slug}`);
  assert.match(home, /id="operator-identity"/, 'the footer shows the operator identity');
  assert.match(await get('/bao-mat'), /\[TÊN DOANH NGHIỆP\]/, 'unset values keep the bracketed placeholder');
  assert.match(await get('/bao-mat'), /BẢN NHÁP/, 'the DRAFT banner is on until approved');
  assert.match(await get('/bao-mat'), /href="\/cookie"/, 'the privacy policy links the cookie policy');
});

test('the cookie page names exactly the cookies the code sets', async () => {
  const html = await get('/cookie');
  for (const name of ['gemba_session', '__Host-gemba_session', 'gemba_claims', 'gemba_text', 'gemba_place']) assert.ok(html.includes(name), name);
  assert.match(html, /không dùng cookie theo dõi hay quảng cáo/);
});

test('the sign-up form has an unchecked consent box, and a POST without it is rejected with the input kept', async () => {
  assertConsentBox(await get('/signup'), '/signup');
  const res = await post('/signup', { name: 'Lan', email: 'lan@example.com', password: 'a sentence of ten' });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /value="lan@example.com"/, 'the email is kept');
  assert.match(html, /field-error/);
  assert.equal(app.db.prepare('select count(*) n from users where email = ?').get('lan@example.com').n, 0);
  const ok = await post('/signup', { consent: '1', name: 'Lan', email: 'lan@example.com', password: 'a sentence of ten' });
  assert.equal(ok.status, 303);
  const row = app.db.prepare('select consent_at, consent_version from users where email = ?').get('lan@example.com');
  assert.ok(row.consent_at && row.consent_version, 'consent timestamp and policy version are recorded');
});

test('ask-a-practitioner and the booking forms need consent, keep input, and record it', async () => {
  const asked = await post('/ask', { q: 'zzqx quark flux capacitor misaligned' });
  // The claim cookie is what makes this browser the question's owner, and only the owner's consent is
  // recorded on the row (a stranger forwarding someone else's question must not write their consent).
  const claim = cookieOf(asked);
  const ref = asked.headers.get('location').split('/').pop();
  const page = await get(`/q/${ref}`);
  assertConsentBox(page.slice(page.indexOf('/ask-expert')), 'ask-expert');
  assertConsentBox(page.slice(page.indexOf(`/q/${ref}/book`)), '/q/:ref/book');

  const noConsent = await post(`/q/${ref}/ask-expert`, { asker: 'Thu', contact: 'thu@example.com' });
  assert.equal(noConsent.status, 400);
  assert.match(await noConsent.text(), /value="thu@example.com"/);
  assert.equal(app.db.prepare('select status from questions where ref = ?').get(ref).status, 'open', 'not routed without consent');
  await post(`/q/${ref}/ask-expert`, { consent: '1', asker: 'Thu', contact: 'thu@example.com' }, claim);
  assert.ok(app.db.prepare('select consent_at from questions where ref = ?').get(ref).consent_at);

  const data = { expert: 'hung-qa', minutes: '45', starts_at: '2030-06-03 09:00', asker: 'A', contact: 'a@b.vn', topic: 'shift-management', agenda: 'my agenda' };
  const bad = await post(`/q/${ref}/book`, data);
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /my agenda/, 'the agenda is kept');
  const bad2 = await post('/book', data);
  assert.equal(bad2.status, 400);
  assert.match(await bad2.text(), /value="a@b.vn"/);
  assert.equal(app.db.prepare('select count(*) n from bookings').get().n, 0, 'no booking without consent');
  assertConsentBox(await get('/experts'), '/experts');
  const ok = await post('/book', { ...data, consent: '1' });
  assert.equal(ok.status, 303);
  const b = app.db.prepare('select consent_at, consent_version from bookings').get();
  assert.ok(b.consent_at && b.consent_version);
});

test('operator values come from settings, and approval removes the draft banner', async () => {
  const op = cookieOf(await post('/admin/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }));
  const csrf = await csrfOf(op);
  const saved = await post('/admin/legal', { csrf, operator_name: 'Công ty Thử Nghiệm', llm_provider: 'ExampleGateway', processors: 'Host A\nMail B', legal_approved: '1' }, op);
  assert.equal(saved.status, 303);
  const html = await get('/bao-mat');
  assert.match(html, /Công ty Thử Nghiệm/);
  assert.match(html, /ExampleGateway/);
  assert.match(html, /<li>Host A<\/li>/);
  assert.doesNotMatch(html, /BẢN NHÁP/);
  assert.match(html, /\[MST\]/, 'a value still unset keeps its placeholder');
  await post('/admin/legal', { csrf }, op);
});

test('erasure strips identity, keeps the money row, and the audit log has no erased values', async () => {
  const signup = await post('/signup', { consent: '1', name: 'Quân', email: 'quan@example.com', password: 'a sentence of ten' });
  const cookie = cookieOf(signup);
  const user = app.db.prepare('select id from users where email = ?').get('quan@example.com');
  const csrf = await csrfOf(cookie);
  const bk = await post('/book', { consent: '1', csrf, expert: 'hung-qa', minutes: '45', starts_at: '2030-07-03 09:00', asker: 'Quân', contact: 'quan@example.com', topic: 'shift-management', agenda: 'secret agenda' }, cookie);
  const bref = bk.headers.get('location').split('/').pop();
  // Self-service refuses while the booking is open, tells the user to contact the operator, and logs a request.
  const refused = await post('/account/delete', { csrf, confirm: '1' }, cookie);
  assert.equal(refused.status, 409);
  assert.match(await refused.text(), /contact the operator/);
  assert.equal(app.db.prepare('select status from users where id = ?').get(user.id).status, 'active', 'nothing was erased');
  const reqEvent = app.db.prepare("select * from events where kind = 'erasure_request'").get();
  assert.ok(reqEvent.detail.includes(bref) && !reqEvent.detail.includes('quan@'), 'the request names the booking, not the person');
  const op = cookieOf(await post('/admin/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }));
  assert.match(await get('/admin/legal', op), new RegExp(`erasure-requests[\\s\\S]*${bref}`), 'the operator sees the request');
  // Admin erasure warns first, and needs an explicit confirm.
  const opCsrf = await csrfOf(op);
  const warned = await post('/admin/erase', { csrf: opCsrf, scope: 'user', target: String(user.id) }, op);
  assert.equal(warned.status, 409);
  assert.match(await warned.text(), /still needed for open financial items/);
  assert.equal(app.db.prepare('select status from users where id = ?').get(user.id).status, 'active');
  // Once the booking is settled (cancelled with no refund owed), the user can delete their own data.
  app.db.prepare("update bookings set status = 'cancelled', refund_vnd = 0 where ref = ?").run(bref);
  const del = await post('/account/delete', { csrf, confirm: '1' }, cookie);
  assert.equal(del.status, 303);
  const u = app.db.prepare('select * from users where id = ?').get(user.id);
  assert.equal(u.email, `erased-${user.id}@erased.invalid`);
  assert.equal(u.status, 'erased');
  const b = app.db.prepare('select * from bookings where ref = ?').get(bref);
  assert.ok(!b.contact.includes('quan') && !b.asker.includes('Quân') && b.agenda === '');
  assert.ok(b.price_vnd > 0 && b.payout_vnd > 0);
  const events = app.db.prepare("select * from events where kind = 'erasure'").all().map((e) => `${e.ref} ${e.detail}`).join('\n');
  assert.match(events, /scope=user/);
  assert.doesNotMatch(events, /quan@example|Quân|secret agenda/);
  assert.equal((await post('/signin', { email: 'quan@example.com', password: 'a sentence of ten' })).status === 303, false, 'cannot sign in after erasure');
});

test('an operator erases a question or booking contact for a signed-out asker', async () => {
  const q = insertQuestion(app.db, { text: 'a question', asker: 'Ghost', contact: 'ghost@example.com' });
  const out = eraseQuestionContact(app.db, q.ref, { actor: 'op' });
  assert.ok(out.ok);
  const row = app.db.prepare('select asker, contact, erased_at from questions where ref = ?').get(q.ref);
  assert.deepEqual([row.asker, row.contact], ['', '']);
  assert.ok(row.erased_at);
  assert.equal(eraseBookingContact(app.db, 'B-none').ok, false);
  assert.equal(eraseUser(app.db, 99999).ok, false);
});

test('a cancelled booking with a refund owed blocks self-service deletion until it is refunded; admin can confirm past it', async () => {
  const cookie = cookieOf(await post('/signup', { consent: '1', name: 'Hà', email: 'ha@example.com', password: 'a sentence of ten' }));
  const csrf = await csrfOf(cookie);
  const id = app.db.prepare('select id from users where email = ?').get('ha@example.com').id;
  const bk = await post('/book', { consent: '1', csrf, expert: 'hung-qa', minutes: '45', starts_at: '2030-08-03 09:00', asker: 'Hà', contact: 'ha@example.com', topic: 'shift-management' }, cookie);
  const ref = bk.headers.get('location').split('/').pop();
  app.db.prepare("update bookings set status = 'cancelled', refund_vnd = price_vnd, refunded_at = null where ref = ?").run(ref);
  assert.equal((await post('/account/delete', { csrf, confirm: '1' }, cookie)).status, 409);
  const op = cookieOf(await post('/admin/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }));
  const opCsrf = await csrfOf(op);
  assert.equal((await post('/admin/erase', { csrf: opCsrf, scope: 'user', target: String(id), confirm: '1' }, op)).status, 303);
  assert.equal(app.db.prepare('select status from users where id = ?').get(id).status, 'erased');
  assert.equal(app.db.prepare('select price_vnd > 0 as ok from bookings where ref = ?').get(ref).ok, 1, 'money kept');
});

test('an unpaid payout blocks a practitioner from deleting their own data', async () => {
  const { erasureBlockers, createUser, linkExpertUser, expertByToken } = await import('../src/db.mjs');
  const u = createUser(app.db, { email: 'prac@example.com', name: 'Prac', password_hash: 'x', role: 'expert' });
  const expert = expertByToken(app.db, 'tok-hung');
  linkExpertUser(app.db, expert.id, u.id);
  app.db.prepare("insert into bookings (ref, expert_id, asker, contact, starts_at, minutes, price_vnd, fee_vnd, payout_vnd, status, created_at) values ('B-PAY1', ?, 'x', 'x', '2030-01-01T00:00:00Z', 45, 100, 25, 75, 'completed', ?)").run(expert.id, new Date().toISOString());
  assert.ok(erasureBlockers(app.db, u.id).some((b) => b.includes('B-PAY1: payout not yet paid')));
  app.db.prepare("update bookings set payout_paid_at = ? where ref = 'B-PAY1'").run(new Date().toISOString());
  assert.ok(!erasureBlockers(app.db, u.id).some((b) => b.includes('payout not yet paid')));
});

test('invite acceptance needs consent and records it; the home ask box carries a notice, not a contact field', async () => {
  const { createInvite } = await import('../src/db.mjs');
  createInvite(app.db, { token: 'inv-consent', email: 'inv@example.com', name: 'Inv', expertId: null, role: 'expert', createdBy: 'op' });
  assertConsentBox(await get('/invite/inv-consent'), '/invite');
  const data = { name: 'Inv', password: 'a-long-enough-password', password2: 'a-long-enough-password' };
  const bad = await post('/invite/inv-consent', data);
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /value="Inv"/, 'input kept');
  assert.equal(app.db.prepare('select count(*) n from users where email = ?').get('inv@example.com').n, 0);
  assert.equal((await post('/invite/inv-consent', { ...data, consent: '1' })).status, 303);
  const row = app.db.prepare('select consent_at, consent_version from users where email = ?').get('inv@example.com');
  assert.ok(row.consent_at && row.consent_version);
  const home = await get('/');
  const ask = home.slice(home.indexOf('id="ask"'), home.indexOf('</form>', home.indexOf('id="ask"')));
  assert.doesNotMatch(ask, /name="contact"/, 'the home ask box collects no contact');
  assert.match(ask, /id="ask-notice"[^>]*>[\s\S]*href="\/bao-mat"/);
});
