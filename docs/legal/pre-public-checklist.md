# Pre-public legal checklist (Vietnam)

The 20 points reviewed before going public (personal-data law: Law 91/2025/QH15 and Decree 356/2025; consumer and e-commerce rules). **This is an engineering map, not legal advice.** No statute text, company name or tax code is asserted here; "operator" items need the operator or counsel. Operator values are set at `/admin/legal` (or the env var shown) and show a bracketed placeholder until set. `test/legal.test.mjs` re-checks the code-side points; re-run `npm test` after any change to a form, a cookie or a legal page.

| # | Point | Where the code satisfies it / what the operator must do |
|---|---|---|
| 1 | Operator identity published | Footer + every legal page, from `/admin/legal` (`GEMBA_OPERATOR_NAME/TAX/ADDRESS/EMAIL/HOTLINE`). **Operator:** supply the real values. |
| 2 | Contact and complaints channel | Hotline and complaints email in settings; `/khieu-nai`. **Operator:** supply them; counsel confirms response times. |
| 3 | Cookie policy | `/cookie` lists exactly the four cookies set (`src/auth.mjs`, `src/server.mjs`); no tracking or advertising cookies. Keep it in step if a cookie is added (the test checks the names). |
| 4 | Terms of use | `/dieu-khoan` (draft). **Counsel:** review and approve. |
| 5 | Privacy policy | `/bao-mat` (draft). **Counsel:** review and approve. |
| 6 | Consent at collection | Separate unchecked required checkbox on `/signup`, the practitioner/operator invitation form (`/invite/:token`), the ask-a-practitioner form, `/q/:ref/book`, and the per-expert form on `/experts`; the home ask box collects no contact, so it carries a one-line notice (`#ask-notice`) linking `/bao-mat` and naming the LLM provider instead. Accounts made by the CLI (`scripts/admin-create`) are operator-made and skip the form; the server rejects a POST without it (400, input kept). |
| 7 | Purpose stated at the contact field | One-line Vietnamese purpose under each contact field (`src/views.mjs`, `PURPOSE_*_VI`). |
| 8 | Data-subject rights | Account page "Delete my data" (`POST /account/delete`); self-service is refused (409, 'contact the operator', and an `erasure_request` event listed on `/admin/legal`) while the account has a pending/confirmed/paid booking, a refund owed and not yet sent, or (practitioner) an unpaid payout; operator erasure at `/admin/legal` (`POST /admin/erase`) for a user, question or booking shows the same warning and needs an explicit confirm; booking money rows kept without identity; audit event without erased values. A linked practitioner's own `experts` row is erased in the same transaction: name blanked, headline and bio cleared, status `erased` and the desk token rotated, so the profile disappears from `/experts` and the old desk link stops resolving (`test/public-mode.test.mjs`). Signed-out askers: `/bao-mat` section 6. **Operator:** answer emailed requests, and hand a desk that must stay live to another practitioner before erasing. |
| 9 | Processors and cross-border transfer | Privacy page names the LLM provider and processors from settings and says the provider may be outside Vietnam. No analytics are used. **Operator:** fill `llm_provider` and `processors`; counsel decides on any cross-border filing. |
| 10 | Content licences | `docs/legal/content-sources.md`. **Operator:** confirm each licence. |
| 11 | Demo data | `GEMBA_PUBLIC=1` hides demo practitioners and demo-origin notes and the "sample practitioner desk" link, in retrieval as well: the index is built after the mode is known and rebuilt if it changes, and question routing (`expertsForTopic`) filters demo rows too, so a public question is never routed to a demo practitioner. Visible demo practitioners carry a "Demo" label. **Operator:** set it on the public instance. |
| 12 | Draft banner | Shown on legal pages until "Legal pages approved" is ticked at `/admin/legal`. **Counsel:** approve first. |
| 13 | Refund and retention terms | `refund_deadline` and `retention_period` settings feed `/dieu-khoan` and `/bao-mat`. **Counsel:** decide the values. |
| 14 | Keyboard and focus | Every control on touched pages is a native element with a label. **Operator:** a manual pass on the deployed site. |
| 15 | Form labels and errors | Consent errors are `role="alert"`, linked by `aria-describedby`, and the box is `aria-invalid`. The policy sentence is its own paragraph (`p.hint`, linked by `aria-describedby`), so its links are read as text rather than measured as 16px tap targets by `scripts/ui-check.py`. |
| 16 | Language tags | Vietnamese legal text and consent lines carry `lang="vi"`. |
| 17 | Text size / contrast | Existing text-size preference; **operator:** check contrast on the deployed theme. |
| 18 | Payments | Bank transfer only; no card data is stored (`/bao-mat` section 5). **Operator:** confirm the e-commerce notification position with counsel. |
| 19 | Security of personal data | Session ids hashed, CSRF on signed-in forms, rate limits (`src/hardening.mjs`). **Operator:** backups and access control on the host. |
| 20 | Re-check on change | `test/legal.test.mjs` plus this table; update `CONSENT_VERSION` in `src/legal.mjs` when the privacy policy changes. |
