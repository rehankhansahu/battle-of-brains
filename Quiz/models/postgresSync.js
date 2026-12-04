import pg from 'pg';

const { Pool } = pg;

let pool = null;
let schemaReadyPromise = null;
let lastPgError = null;
let lastPgOkAt = null;
let warnedMissingDbUrl = false;

const readDatabaseUrl = () =>
  String(process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || '').trim();

export function getPostgresPool() {
  if (pool) return pool;
  const connStr = readDatabaseUrl();
  if (!connStr) {
    if (!warnedMissingDbUrl) {
      warnedMissingDbUrl = true;
      console.warn('ℹ️ DATABASE_URL not set — running with local database.json storage.');
    }
    return null;
  }
  const useSsl = !connStr.includes('localhost') && !connStr.includes('127.0.0.1');
  pool = new Pool({
    connectionString: connStr,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  pool.on('error', (err) => {
    lastPgError = { message: err.message, at: new Date().toISOString() };
    console.warn('⚠️ Neon Postgres pool error:', err.message);
  });
  return pool;
}

export async function ensurePostgresSchema() {
  const p = getPostgresPool();
  if (!p) return false;
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await p.query(`
        CREATE TABLE IF NOT EXISTS bob_kv_state (
          key TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS bob_participants (
          id TEXT PRIMARY KEY,
          student_id TEXT,
          email TEXT,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_bob_participants_sid ON bob_participants (UPPER(student_id));
        CREATE INDEX IF NOT EXISTS idx_bob_participants_email ON bob_participants (LOWER(email));
        CREATE TABLE IF NOT EXISTS bob_attempts (
          id TEXT PRIMARY KEY,
          quiz_id TEXT,
          student_id TEXT,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_bob_attempts_sid ON bob_attempts (UPPER(student_id));
        CREATE INDEX IF NOT EXISTS idx_bob_attempts_qid ON bob_attempts (quiz_id);
      `);
      lastPgOkAt = new Date().toISOString();
      lastPgError = null;
      return true;
    })().catch((err) => {
      schemaReadyPromise = null;
      lastPgError = { message: err.message, at: new Date().toISOString() };
      console.warn('⚠️ Neon Postgres schema init failed:', err.message);
      return false;
    });
  }
  return schemaReadyPromise;
}

function recordOk() {
  lastPgOkAt = new Date().toISOString();
  lastPgError = null;
}

function recordErr(label, err) {
  lastPgError = { message: `${label}: ${err.message}`, at: new Date().toISOString() };
  console.warn(`⚠️ Neon Postgres ${label}:`, err.message);
}

export function getSupabaseServerClient() {
  return getPostgresPool();
}

export function getSupabaseConfigStatus() {
  const url = readDatabaseUrl();
  return {
    urlSet: Boolean(url),
    serviceKeySet: Boolean(url),
    serviceKeyIsPublicKey: false,
    missing: url ? [] : ['DATABASE_URL'],
    lastSyncError: lastPgError,
    lastSyncOkAt: lastPgOkAt,
    backend: url ? 'neon_postgres' : 'local_json',
  };
}

export function noteSettingValue() {
  // No-op: Neon queries are fast and direct.
}

async function putKv(key, value) {
  const p = getPostgresPool();
  if (!p) return false;
  try {
    await ensurePostgresSchema();
    await p.query(
      `INSERT INTO bob_kv_state (key, value, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, JSON.stringify(value ?? null)]
    );
    recordOk();
    return true;
  } catch (err) {
    recordErr(`putKv(${key})`, err);
    return false;
  }
}

async function getKv(key) {
  const p = getPostgresPool();
  if (!p) return null;
  try {
    await ensurePostgresSchema();
    const res = await p.query('SELECT value FROM bob_kv_state WHERE key = $1', [key]);
    recordOk();
    return res.rows[0] ? res.rows[0].value : null;
  } catch (err) {
    recordErr(`getKv(${key})`, err);
    return undefined;
  }
}

export async function getSettingsUpdatedAt() {
  const p = getPostgresPool();
  if (!p) return undefined;
  try {
    await ensurePostgresSchema();
    const res = await p.query(`SELECT key, updated_at FROM bob_kv_state WHERE key <> 'snapshot'`);
    recordOk();
    const map = {};
    for (const row of res.rows) {
      map[row.key] = new Date(row.updated_at).toISOString();
    }
    return map;
  } catch (err) {
    recordErr('getSettingsUpdatedAt', err);
    return undefined;
  }
}

export async function getSnapshotUpdatedAt() {
  const p = getPostgresPool();
  if (!p) return null;
  try {
    await ensurePostgresSchema();
    const res = await p.query(`SELECT updated_at FROM bob_kv_state WHERE key = 'snapshot'`);
    recordOk();
    return res.rows[0] ? new Date(res.rows[0].updated_at).getTime() : null;
  } catch (err) {
    recordErr('getSnapshotUpdatedAt', err);
    return undefined;
  }
}

export async function syncParticipantToSupabase(participant) {
  const p = getPostgresPool();
  if (!p || !participant || !participant.id) return false;
  try {
    await ensurePostgresSchema();
    await p.query(
      `INSERT INTO bob_participants (id, student_id, email, data, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET
         student_id = EXCLUDED.student_id,
         email = EXCLUDED.email,
         data = EXCLUDED.data,
         updated_at = NOW()`,
      [
        String(participant.id),
        participant.studentId ? String(participant.studentId).trim().toUpperCase() : null,
        participant.email ? String(participant.email).trim().toLowerCase() : null,
        JSON.stringify(participant),
      ]
    );
    recordOk();
    return true;
  } catch (err) {
    recordErr('syncParticipant', err);
    return false;
  }
}

export async function getParticipantFromSupabase({ id, studentId, email } = {}) {
  const p = getPostgresPool();
  if (!p) return null;
  try {
    await ensurePostgresSchema();
    if (id) {
      const r = await p.query('SELECT data FROM bob_participants WHERE id = $1 LIMIT 1', [String(id)]);
      if (r.rows[0]) { recordOk(); return r.rows[0].data; }
    }
    if (studentId) {
      const r = await p.query('SELECT data FROM bob_participants WHERE UPPER(student_id) = UPPER($1) LIMIT 1', [String(studentId).trim()]);
      if (r.rows[0]) { recordOk(); return r.rows[0].data; }
    }
    if (email) {
      const r = await p.query('SELECT data FROM bob_participants WHERE LOWER(email) = LOWER($1) LIMIT 1', [String(email).trim()]);
      if (r.rows[0]) { recordOk(); return r.rows[0].data; }
    }
    recordOk();
    return null;
  } catch (err) {
    recordErr('getParticipant', err);
    return null;
  }
}

export async function loadParticipantsFromSupabase() {
  const p = getPostgresPool();
  if (!p) return null;
  try {
    await ensurePostgresSchema();
    const res = await p.query('SELECT data FROM bob_participants ORDER BY updated_at DESC');
    recordOk();
    return res.rows.map((r) => r.data).filter(Boolean);
  } catch (err) {
    recordErr('loadParticipants', err);
    return null;
  }
}

export async function deleteParticipantsFromSupabase(ids = []) {
  const p = getPostgresPool();
  if (!p || !Array.isArray(ids) || ids.length === 0) return false;
  try {
    await ensurePostgresSchema();
    await p.query('DELETE FROM bob_participants WHERE id = ANY($1::text[])', [ids.map(String)]);
    recordOk();
    return true;
  } catch (err) {
    recordErr('deleteParticipants', err);
    return false;
  }
}

export async function deleteAllParticipantsFromSupabase() {
  const p = getPostgresPool();
  if (!p) return false;
  try {
    await ensurePostgresSchema();
    await p.query('DELETE FROM bob_participants');
    recordOk();
    return true;
  } catch (err) {
    recordErr('deleteAllParticipants', err);
    return false;
  }
}

export function toAttemptRowData(attempt) {
  if (!attempt || !attempt.id) return null;
  const copy = { ...attempt };
  delete copy.allocatedQuestions;
  return copy;
}

export async function upsertAttemptRows(attempts = []) {
  const p = getPostgresPool();
  if (!p || !Array.isArray(attempts) || attempts.length === 0) return true;
  try {
    await ensurePostgresSchema();
    for (const a of attempts) {
      const row = toAttemptRowData(a);
      if (!row) continue;
      await p.query(
        `INSERT INTO bob_attempts (id, quiz_id, student_id, data, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET
           quiz_id = EXCLUDED.quiz_id,
           student_id = EXCLUDED.student_id,
           data = EXCLUDED.data,
           updated_at = NOW()`,
        [
          String(row.id),
          row.quizId ? String(row.quizId) : null,
          row.studentId ? String(row.studentId).trim().toUpperCase() : null,
          JSON.stringify(row),
        ]
      );
    }
    recordOk();
    return true;
  } catch (err) {
    recordErr('upsertAttemptRows', err);
    return false;
  }
}

export async function loadAttemptRows() {
  const p = getPostgresPool();
  if (!p) return null;
  try {
    await ensurePostgresSchema();
    const res = await p.query('SELECT data FROM bob_attempts ORDER BY updated_at DESC');
    recordOk();
    return res.rows.map((r) => r.data).filter(Boolean);
  } catch (err) {
    recordErr('loadAttemptRows', err);
    return null;
  }
}

export async function loadAttemptRowById(attemptId) {
  const p = getPostgresPool();
  if (!p || !attemptId) return null;
  try {
    await ensurePostgresSchema();
    const res = await p.query('SELECT data FROM bob_attempts WHERE id = $1 LIMIT 1', [String(attemptId)]);
    recordOk();
    return res.rows[0] ? res.rows[0].data : null;
  } catch (err) {
    recordErr('loadAttemptRowById', err);
    return null;
  }
}

export async function loadAttemptRowsForStudent(studentId) {
  const p = getPostgresPool();
  if (!p || !studentId) return null;
  try {
    await ensurePostgresSchema();
    const res = await p.query(
      'SELECT data FROM bob_attempts WHERE UPPER(student_id) = UPPER($1) ORDER BY updated_at DESC',
      [String(studentId).trim()]
    );
    recordOk();
    return res.rows.map((r) => r.data).filter(Boolean);
  } catch (err) {
    recordErr('loadAttemptRowsForStudent', err);
    return null;
  }
}

export async function syncDbToSupabase(db, { snapshotOnly = false } = {}) {
  const p = getPostgresPool();
  if (!p || !db) return false;
  try {
    await ensurePostgresSchema();
    const snap = { ...db };
    delete snap.participants;
    delete snap.attempts;
    await putKv('snapshot', snap);
    if (!snapshotOnly) {
      if (Array.isArray(db.participants) && db.participants.length > 0) {
        for (const part of db.participants) {
          await syncParticipantToSupabase(part);
        }
      }
      if (Array.isArray(db.attempts) && db.attempts.length > 0) {
        await upsertAttemptRows(db.attempts);
      }
    }
    recordOk();
    return true;
  } catch (err) {
    recordErr('syncDb', err);
    return false;
  }
}

export async function loadDbFromSupabase({ subAdmins, adminCreds, adminSession, subjects, quizzes, questionBank } = {}) {
  const p = getPostgresPool();
  if (!p) return null;
  try {
    await ensurePostgresSchema();
    const snap = await getKv('snapshot');
    if (!snap || typeof snap !== 'object') return null;
    const [parts, attempts] = await Promise.all([
      loadParticipantsFromSupabase(),
      loadAttemptRows(),
    ]);
    const out = { ...snap };
    if (Array.isArray(parts)) out.participants = parts;
    if (Array.isArray(attempts)) out.attempts = attempts;
    if (Array.isArray(subAdmins)) out.subAdmins = subAdmins;
    if (adminCreds) {
      if (adminCreds.adminEmail) out.adminEmail = adminCreds.adminEmail;
      if (adminCreds.adminPasswordHash) out.adminPasswordHash = adminCreds.adminPasswordHash;
    }
    if (adminSession && Object.prototype.hasOwnProperty.call(adminSession, 'sessionId')) {
      out.activeAdminSessionId = adminSession.sessionId || null;
    }
    if (Array.isArray(subjects)) out.subjects = subjects;
    if (Array.isArray(quizzes)) out.quizzes = quizzes;
    if (questionBank && Array.isArray(questionBank.questions)) {
      out.questions = questionBank.questions;
      out.publishedQuestions = questionBank.publishedQuestions || [];
    }
    recordOk();
    return out;
  } catch (err) {
    recordErr('loadDb', err);
    return null;
  }
}

export async function syncScheduleToSupabase(schedule) {
  return putKv('schedule', schedule || {});
}

export async function getScheduleFromSupabase() {
  return getKv('schedule');
}

export async function syncSubAdminsToSupabase(subAdmins) {
  return putKv('sub_admins', Array.isArray(subAdmins) ? subAdmins : []);
}

export async function getSubAdminsFromSupabase() {
  const v = await getKv('sub_admins');
  return Array.isArray(v) ? v : null;
}

export async function syncAdminCredentialsToSupabase(creds) {
  return putKv('admin_credentials', creds || {});
}

export async function getAdminCredentialsFromSupabase() {
  const v = await getKv('admin_credentials');
  return v && typeof v === 'object' ? v : null;
}

export async function syncAdminSessionToSupabase(session) {
  return putKv('admin_session', session || {});
}

export async function getAdminSessionFromSupabase() {
  const v = await getKv('admin_session');
  return v && typeof v === 'object' ? v : null;
}

export async function syncSubjectsToSupabase(subjects) {
  return putKv('subjects', { list: Array.isArray(subjects) ? subjects : [] });
}

export async function getSubjectsFromSupabase() {
  const v = await getKv('subjects');
  if (Array.isArray(v)) return v;
  return v && Array.isArray(v.list) ? v.list : null;
}

export async function syncQuizzesToSupabase(quizzes) {
  return putKv('quizzes', { list: Array.isArray(quizzes) ? quizzes : [] });
}

export async function getQuizzesFromSupabase() {
  const v = await getKv('quizzes');
  if (Array.isArray(v)) return v;
  return v && Array.isArray(v.list) ? v.list : null;
}

export async function syncAiProviderConfigToSupabase(cfg) {
  return putKv('ai_provider_config', cfg || null);
}

export async function getAiProviderConfigFromSupabase() {
  return getKv('ai_provider_config');
}

export async function syncStudentMenuVisibilityToSupabase(vis) {
  return putKv('student_menu_visibility', vis || {});
}

export async function getStudentMenuVisibilityFromSupabase() {
  return getKv('student_menu_visibility');
}

export async function syncQuestionBankToSupabase(questions, publishedQuestions = []) {
  return putKv('question_bank', {
    questions: Array.isArray(questions) ? questions : [],
    publishedQuestions: Array.isArray(publishedQuestions) ? publishedQuestions : [],
  });
}

export async function getQuestionBankFromSupabase() {
  return getKv('question_bank');
}

// Seed Neon on first boot if snapshot doesn't exist yet
export async function initNeonPostgresSeed(localDb) {
  const p = getPostgresPool();
  if (!p) return false;
  const ok = await ensurePostgresSchema();
  if (!ok) return false;
  try {
    const existingSnap = await getKv('snapshot');
    if (!existingSnap && localDb) {
      await syncDbToSupabase(localDb, { snapshotOnly: false });
      await Promise.all([
        syncAdminCredentialsToSupabase({
          adminEmail: localDb.adminEmail || 'admincui',
          adminPasswordHash: localDb.adminPasswordHash || null,
        }),
        syncSubjectsToSupabase(localDb.subjects || []),
        syncQuizzesToSupabase(localDb.quizzes || []),
        syncQuestionBankToSupabase(localDb.questions || [], localDb.publishedQuestions || []),
        syncScheduleToSupabase(localDb.schedule || {}),
        syncStudentMenuVisibilityToSupabase(localDb.studentMenuVisibility || {}),
      ]);
      console.log('✅ Seeded Neon PostgreSQL with initial database state.');
    }
    return true;
  } catch (err) {
    recordErr('initSeed', err);
    return false;
  }
}
