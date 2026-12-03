// ponytail: console.log + non-blocking D1 audit_logs persistence for 5-year regulatory compliance
let _activeDb = null;
let _activeCtx = null;

export const bindAuditContext = (db, executionCtx) => {
  _activeDb = db || null;
  _activeCtx = executionCtx || null;
};

const SENSITIVE_KEY_RE = /pass(word)?|token|otp|secret|credential/i;

export function redactMeta(val) {
  if (!val || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(redactMeta);
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : redactMeta(v);
  }
  return out;
}

const log = (method, level, msg, meta) =>
  console[method](JSON.stringify({ level, message: msg, ...(redactMeta(meta) || {}), ts: new Date().toISOString() }));

const logger = {
  info:  (msg, meta) => log('log', 'info', msg, meta),
  warn:  (msg, meta) => log('warn', 'warn', msg, meta),
  error: (msg, meta) => log('error', 'error', msg, meta),
  debug: (msg, meta) => log('debug', 'debug', msg, meta),
};

export const auditLog = (action, details = {}) => {
  const safeDetails = redactMeta(details) || {};
  const ts = new Date().toISOString();
  logger.info(`[AUDIT] ${action}`, { audit: true, action, ...safeDetails });

  if (_activeDb && typeof _activeDb.batch === 'function') {
    try {
      const id = crypto.randomUUID();
      const cutoff5y = new Date(Date.now() - 1825 * 24 * 60 * 60 * 1000).toISOString();
      const work = _activeDb.batch([
        _activeDb.prepare(
          `CREATE TABLE IF NOT EXISTS audit_logs (
            id TEXT PRIMARY KEY,
            action TEXT NOT NULL,
            details TEXT DEFAULT '{}',
            created_at TEXT NOT NULL
          )`
        ),
        _activeDb.prepare('INSERT INTO audit_logs (id, action, details, created_at) VALUES (?, ?, ?, ?)')
          .bind(id, action, JSON.stringify(safeDetails), ts),
        _activeDb.prepare('DELETE FROM audit_logs WHERE created_at < ?').bind(cutoff5y),
      ]).catch(() => {});

      if (_activeCtx?.waitUntil) _activeCtx.waitUntil(work);
    } catch {}
  }
};

export default logger;
