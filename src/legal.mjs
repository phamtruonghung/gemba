// src/legal.mjs — who the operator is, as the legal pages and the footer state it.
//
// Nothing here is a legal fact. The product does not know the operator's company name, tax code or
// statute text; the operator types them in (`/admin/legal`) or sets an env var, and until they do the
// pages keep the bracketed placeholder. Precedence per field: saved setting, then env, then placeholder.

/** The revision label recorded next to a consent. Bump it when the privacy policy changes. */
export const CONSENT_VERSION = 'bao-mat-2026-12-draft';

export const LEGAL_FIELDS = {
  operator_name:   { label: 'Company name', env: 'GEMBA_OPERATOR_NAME', placeholder: '[TÊN DOANH NGHIỆP]' },
  operator_tax:    { label: 'Tax code (MST)', env: 'GEMBA_OPERATOR_TAX', placeholder: '[MST]' },
  operator_address:{ label: 'Address', env: 'GEMBA_OPERATOR_ADDRESS', placeholder: '[ĐỊA CHỈ]' },
  operator_email:  { label: 'Contact email', env: 'GEMBA_OPERATOR_EMAIL', placeholder: '[EMAIL]' },
  operator_hotline:{ label: 'Hotline', env: 'GEMBA_OPERATOR_HOTLINE', placeholder: '[HOTLINE]' },
  complaints_email:{ label: 'Complaints email', env: 'GEMBA_COMPLAINTS_EMAIL', placeholder: '[EMAIL KHIẾU NẠI]' },
  refund_deadline: { label: 'Refund deadline', env: 'GEMBA_REFUND_DEADLINE', placeholder: '[THỜI HẠN HOÀN TIỀN — luật sư xác nhận]' },
  retention_period:{ label: 'Retention period', env: 'GEMBA_RETENTION_PERIOD', placeholder: '[THỜI HẠN LƯU TRỮ — luật sư xác nhận]' },
  processors:      { label: 'Data processors (one per line)', env: 'GEMBA_PROCESSORS', placeholder: '[DANH SÁCH BÊN XỬ LÝ — cần bổ sung]', multiline: true },
  llm_provider:    { label: 'LLM provider / gateway that receives question text', env: 'GEMBA_LLM_PROVIDER', placeholder: '[NHÀ CUNG CẤP MÔ HÌNH — cần bổ sung]' }
};
export const LEGAL_KEYS = Object.keys(LEGAL_FIELDS);
const APPROVED_KEY = 'legal_approved';
const MAX_LEN = 600;

/** Every field with its saved value (or ''), plus `legal_approved`. Env is the fallback, not a copy. */
export function loadLegal(db, env = process.env) {
  const saved = {};
  try {
    for (const r of db.prepare('select key, value from settings').all()) saved[r.key] = String(r.value);
  } catch { /* an older database without the table: nothing saved */ }
  const out = {};
  for (const key of LEGAL_KEYS) out[key] = (saved[key] ?? '').trim() || String(env?.[LEGAL_FIELDS[key].env] ?? '').trim();
  const approved = saved[APPROVED_KEY] ?? env?.GEMBA_LEGAL_APPROVED ?? '';
  out.legal_approved = approved === '1' || approved === 'true';
  return out;
}

/** Write the legal fields from a form; returns the keys that changed (never the values). */
export function saveLegal(db, form) {
  const at = new Date().toISOString();
  const stmt = db.prepare(
    'insert into settings (key, value, updated_at) values (?, ?, ?) on conflict(key) do update set value = excluded.value, updated_at = excluded.updated_at'
  );
  const changed = [];
  const put = (key, value) => {
    const was = db.prepare('select value from settings where key = ?').get(key)?.value ?? '';
    if (was === value) return;
    stmt.run(key, value, at);
    changed.push(key);
  };
  for (const key of LEGAL_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(form ?? {}, key)) continue;
    put(key, String(form[key] ?? '').replace(/\r/g, '').trim().slice(0, MAX_LEN));
  }
  put(APPROVED_KEY, form?.legal_approved === '1' ? '1' : '0');
  return changed;
}

/** GEMBA_PUBLIC=1: hide demo practitioners and demo-origin notes from public pages. */
export const isPublicMode = (env = process.env) => ['1', 'true', 'yes'].includes(String(env?.GEMBA_PUBLIC ?? '').toLowerCase());
