import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

// SECURITY INVARIANT:
// The server MUST authenticate with SUPABASE_SERVICE_ROLE_KEY (never an anon/publishable VITE_ key).
// Tables including app_state_backup, competition_settings, participants, questions, quiz_attempts,
// scoring_events, results, and buzzer_events store sensitive credentials, answers, and PII and MUST NEVER
// receive anon/public RLS policies. Only the server service role (which bypasses RLS) may access them.
let supabaseClient = null;
let warnedMissingSupabaseConfig = false;
// Last error from a cloud write (message only, never data) — shown to admins
let lastCloudSyncError = null;
let lastCloudSyncOkAt = null;

// The project URL is not secret, so the public VITE_ name is accepted as a fallback
const readSupabaseUrl = () => String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
const readServiceRoleKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

// A public (anon / publishable) key in the secret slot cannot write once RLS is locked down
function keyLooksPublic(key) {
  if (!key) return false;
  if (key.startsWith('sb_publishable_')) return true;
  if (key.startsWith('sb_secret_')) return false;
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
      return payload && payload.role && payload.role !== 'service_role';
    } catch {
      return false;
    }
  }
  return false;
}

// Why cloud sync is (not) working, without revealing any secret values
export function getSupabaseConfigStatus() {
  const url = readSupabaseUrl();
  const key = readServiceRoleKey();
  const missing = [];
  if (!url) missing.push('SUPABASE_URL');
  if (!key) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  return {
    urlSet: Boolean(url),
    serviceKeySet: Boolean(key),
    serviceKeyIsPublicKey: keyLooksPublic(key),
    missing,
    lastSyncError: lastCloudSyncError,
    lastSyncOkAt: lastCloudSyncOkAt,
  };
}

const SUPABASE_FETCH_TIMEOUT_MS = 15000;

function timedSupabaseFetch(input, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Supabase request timed out after ${SUPABASE_FETCH_TIMEOUT_MS}ms`));
  }, SUPABASE_FETCH_TIMEOUT_MS);

  const parentSignal = init?.signal;
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  });
}

export function getSupabaseServerClient() {
  return null;
}

/**
 * Map local participant object to Supabase schema row
 */
export function mapParticipantToSupabaseRow(p) {
  if (!p) return null;
  return {
    id: p.id,
    student_id: p.studentId || p.student_id || p.id,
    full_name: p.fullName || p.full_name || 'Participant',
    email: p.email || null,
    phone: p.phone || p.mobile || null,
    department: p.department || 'Computer Science',
    degree_program: p.degreeProgram || 'BS Computer Science',
    semester: p.semester || '4th Semester',
    university_name: p.universityName || 'COMSATS University Islamabad',
    campus: p.campus || 'Islamabad Campus',
    region: p.region || 'Federal Capital',
    password_hash: p.passwordHash || null,
    registration_status: p.registrationStatus || p.status || 'Pending',
    status: p.status || p.registrationStatus || 'Pending',
    role: p.role || 'Participant',
    rules_accepted: p.rulesAccepted !== false,
    registered_at: p.registeredAt || new Date().toISOString(),
    admin_notes: p.adminNotes || null,
    raw_data: p,
    updated_at: new Date().toISOString()
  };
}

/**
 * Map Supabase row back to application participant object
 */
export function mapSupabaseRowToParticipant(row) {
  if (!row) return null;
  const raw = row.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {};
  const regStatus = row.registration_status || row.status || raw.registrationStatus || 'Pending';
  return {
    ...raw,
    id: row.id || raw.id,
    studentId: row.student_id || raw.studentId || row.id,
    fullName: row.full_name || raw.fullName || 'Participant',
    email: row.email || raw.email || null,
    phone: row.phone || raw.phone || raw.mobile || null,
    mobile: row.phone || raw.mobile || raw.phone || null,
    department: row.department || raw.department || 'Computer Science',
    degreeProgram: row.degree_program || raw.degreeProgram || 'BS Computer Science',
    semester: row.semester || raw.semester || '4th Semester',
    universityName: row.university_name || raw.universityName || 'COMSATS University Islamabad',
    campus: row.campus || raw.campus || 'Islamabad Campus',
    region: row.region || raw.region || 'Federal Capital',
    passwordHash: row.password_hash || raw.passwordHash || null,
    registrationStatus: regStatus,
    status: row.status || (regStatus === 'Approved' ? 'Verified' : regStatus),
    role: row.role || raw.role || 'Participant',
    rulesAccepted: row.rules_accepted !== false,
    registeredAt: row.registered_at || raw.registeredAt || new Date().toISOString(),
    adminNotes: row.admin_notes || raw.adminNotes || null,
  };
}

/**
 * Quote a value for a PostgREST filter so commas, dots or parentheses in it can't break the query.
 * (ilike without * wildcards acts as a case-insensitive equality check.)
 */
function pgQuote(value) {
  const clean = String(value || '').replace(/["\\*]/g, '');
  return `"${clean}"`;
}

/**
 * Load every row of the Supabase participants table, mapped to app participant objects.
 * Returns null when Supabase is unavailable or the query fails (so callers keep their copy).
 */
export async function loadParticipantsFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('participants')
      .select('*')
      .order('registered_at', { ascending: false });
    if (error || !Array.isArray(data)) return null;
    return data.map(mapSupabaseRowToParticipant).filter(Boolean);
  } catch (err) {
    console.warn('⚠️ Supabase participants load error:', err.message);
    return null;
  }
}

/**
 * Delete participants (by id or student_id) from Supabase in batches. Returns an error message or null.
 */
export async function deleteParticipantsFromSupabase(ids = []) {
  const client = getSupabaseServerClient();
  if (!client) return null;
  const clean = [...new Set(ids.map((x) => String(x || '').trim()).filter(Boolean))];
  if (clean.length === 0) return null;
  try {
    const CHUNK_SIZE = 100;
    for (let i = 0; i < clean.length; i += CHUNK_SIZE) {
      const batch = clean.slice(i, i + CHUNK_SIZE);
      const list = batch.map(pgQuote).join(',');
      const { error } = await client
        .from('participants')
        .delete()
        .or(`id.in.(${list}),student_id.in.(${list})`);
      if (error) return error.message;
    }
    return null;
  } catch (err) {
    return err.message;
  }
}

/**
 * Delete all participants from Supabase. Returns an error message or null.
 */
export async function deleteAllParticipantsFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { error } = await client
      .from('participants')
      .delete()
      .neq('id', '');
    return error ? error.message : null;
  } catch (err) {
    return err.message;
  }
}

/**
 * Read only the last-updated time of the app snapshot (cheap check before a full reload).
 */
export async function getSnapshotUpdatedAt() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('app_state_backup')
      .select('updated_at')
      .eq('key', 'latest_full_snapshot')
      .maybeSingle();
    // undefined = the request failed (slow network/timeout); null = there is no snapshot yet
    if (error) return undefined;
    if (!data || !data.updated_at) return null;
    return new Date(data.updated_at).getTime() || null;
  } catch {
    return undefined;
  }
}

/**
 * Look up a single student participant directly in Supabase participants table
 */
// One tiny query (keys + timestamps only, no values) so a refresh downloads only the settings that changed.
// Returns { key: ms|null } or undefined when the request failed.
export const REFRESHED_SETTING_KEYS = [
  'sub_admins', 'admin_credentials', 'subjects', 'quizzes', 'question_bank',
  'ai_provider_config', 'student_menu_visibility',
];
export async function getSettingsUpdatedAt() {
  const client = getSupabaseServerClient();
  if (!client) return undefined;
  try {
    const { data, error } = await client
      .from('competition_settings')
      .select('key, updated_at')
      .in('key', REFRESHED_SETTING_KEYS);
    if (error || !Array.isArray(data)) return undefined;
    const out = {};
    for (const row of data) {
      if (row && row.key) out[row.key] = row.updated_at ? new Date(row.updated_at).getTime() || 0 : 0;
    }
    return out;
  } catch {
    return undefined;
  }
}

// Settings written by the full-DB sync are re-written only when this instance's value really changed
// (each blind re-write cost disk IO and could push an old copy over a newer one from another instance)
const settingValueHashes = new Map();
function hashSettingValue(value) {
  try {
    return crypto.createHash('sha1').update(JSON.stringify(value === undefined ? null : value)).digest('hex');
  } catch {
    return '';
  }
}
export function noteSettingValue(key, value) {
  settingValueHashes.set(key, hashSettingValue(value));
}
function settingChanged(key, value) {
  return settingValueHashes.get(key) !== hashSettingValue(value);
}

// The snapshot is re-read by every server instance after each write, so keep it lean:
// old logs/notifications are trimmed and question text inside attempts is rebuilt from the bank on load.
const SNAPSHOT_LIMITS = {
  auditLogs: 200,
  scoringEvents: 100,
  emailOutbox: 150,
  buzzerEvents: 200,
  documentSecurityLogs: 200,
};
const NOTIFICATIONS_PER_STUDENT = 25;
const NOTIFICATIONS_TOTAL = 600;
export function slimSnapshotForCloud(db) {
  if (!db || typeof db !== 'object') return db;
  const slim = { ...db };
  for (const [field, limit] of Object.entries(SNAPSHOT_LIMITS)) {
    if (Array.isArray(slim[field]) && slim[field].length > limit) slim[field] = slim[field].slice(0, limit);
  }
  if (Array.isArray(slim.notifications) && slim.notifications.length > NOTIFICATIONS_PER_STUDENT) {
    const perStudent = new Map();
    const kept = [];
    for (const n of slim.notifications) {
      if (!n) continue;
      const k = String(n.studentId || '');
      const c = perStudent.get(k) || 0;
      if (c >= NOTIFICATIONS_PER_STUDENT) continue;
      perStudent.set(k, c + 1);
      kept.push(n);
      if (kept.length >= NOTIFICATIONS_TOTAL) break;
    }
    slim.notifications = kept;
  }
  if (Array.isArray(slim.attempts)) {
    slim.attempts = slim.attempts.map((a) => {
      if (!a || !Array.isArray(a.allocatedQuestions)) return a;
      const ids = Array.isArray(a.allocatedQuestionIds) && a.allocatedQuestionIds.length > 0
        ? a.allocatedQuestionIds
        : a.allocatedQuestions.map((q) => q && q.id).filter(Boolean);
      if (ids.length === 0) return a;
      const { allocatedQuestions, ...rest } = a;
      return { ...rest, allocatedQuestionIds: ids };
    });
  }
  return slim;
}

export async function getParticipantFromSupabase({ id, studentId, email, identifier }) {
  const client = getSupabaseServerClient();
  if (!client) return null;

  try {
    const cleanId = String(id || '').trim();
    const cleanSid = String(studentId || '').trim();
    const cleanEmail = String(email || '').trim();
    const cleanIdent = String(identifier || '').trim();

    const clauses = [];
    if (cleanSid) clauses.push(`student_id.ilike.${pgQuote(cleanSid)}`, `id.ilike.${pgQuote(cleanSid)}`);
    if (cleanId) clauses.push(`id.ilike.${pgQuote(cleanId)}`, `student_id.ilike.${pgQuote(cleanId)}`);
    if (cleanEmail) clauses.push(`email.ilike.${pgQuote(cleanEmail)}`);
    if (cleanIdent) {
      clauses.push(
        `student_id.ilike.${pgQuote(cleanIdent)}`,
        `email.ilike.${pgQuote(cleanIdent)}`,
        `id.ilike.${pgQuote(cleanIdent)}`
      );
    }

    const uniqueClauses = [...new Set(clauses)];
    if (uniqueClauses.length === 0) return null;

    const { data, error } = await client
      .from('participants')
      .select('*')
      .or(uniqueClauses.join(','))
      .limit(1)
      .maybeSingle();

    if (error || !data) return null;
    return mapSupabaseRowToParticipant(data);
  } catch (err) {
    console.warn('⚠️ Supabase participant lookup error:', err.message);
    return null;
  }
}

/**
 * Sync competition schedule directly to Supabase competition_settings
 */
export async function syncScheduleToSupabase(schedule) {
  const client = getSupabaseServerClient();
  if (!client || !schedule) return false;
  try {
    const { error } = await client
      .from('competition_settings')
      .upsert({
        key: 'schedule',
        value: schedule,
        updated_at: new Date().toISOString()
      }, { onConflict: 'key' });
    return !error;
  } catch {
    return false;
  }
}

/**
 * Read competition schedule directly from Supabase competition_settings
 */
export async function getScheduleFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('competition_settings')
      .select('value')
      .eq('key', 'schedule')
      .maybeSingle();
    if (!error && data && data.value && typeof data.value === 'object') {
      return data.value;
    }
  } catch {}
  return null;
}

/**
 * Sync sub-admins directly to Supabase competition_settings (key: 'sub_admins')
 * Isolated from full-snapshot writes so unrelated serverless instances never overwrite sub-admins.
 */
export async function syncSubAdminsToSupabase(subAdmins) {
  const client = getSupabaseServerClient();
  if (!client || !Array.isArray(subAdmins)) return false;
  try {
    const { error } = await client
      .from('competition_settings')
      .upsert({
        key: 'sub_admins',
        value: { list: subAdmins },
        updated_at: new Date().toISOString()
      }, { onConflict: 'key' });
    if (error) {
      console.warn('⚠️ Supabase sub_admins sync warning:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('⚠️ Error syncing sub_admins to Supabase:', err.message);
    return false;
  }
}

/**
 * Read sub-admins directly from Supabase competition_settings (key: 'sub_admins')
 */
export async function getSubAdminsFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('competition_settings')
      .select('value')
      .eq('key', 'sub_admins')
      .maybeSingle();
    if (!error && data && data.value && Array.isArray(data.value.list)) {
      return data.value.list;
    }
  } catch (err) {
    console.warn('⚠️ Could not load sub_admins from Supabase:', err.message);
  }
  return null;
}

/**
 * Sync super admin email & passwordHash to Supabase competition_settings (key: 'admin_credentials')
 */
export async function syncAdminCredentialsToSupabase({ adminEmail, adminPasswordHash }) {
  const client = getSupabaseServerClient();
  if (!client) return false;
  try {
    const { error } = await client
      .from('competition_settings')
      .upsert({
        key: 'admin_credentials',
        value: {
          adminEmail: adminEmail || 'admin@comsats.edu.pk',
          adminPasswordHash: adminPasswordHash || null,
        },
        updated_at: new Date().toISOString()
      }, { onConflict: 'key' });
    if (error) {
      console.warn('⚠️ Supabase admin_credentials sync warning:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('⚠️ Error syncing admin_credentials to Supabase:', err.message);
    return false;
  }
}

/**
 * Read super admin credentials from Supabase competition_settings (key: 'admin_credentials')
 */
export async function getAdminCredentialsFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('competition_settings')
      .select('value')
      .eq('key', 'admin_credentials')
      .maybeSingle();
    if (!error && data && data.value && typeof data.value === 'object') {
      return data.value;
    }
  } catch (err) {
    console.warn('⚠️ Could not load admin_credentials from Supabase:', err.message);
  }
  return null;
}

/**
 * Sync subjects catalog directly to Supabase competition_settings (key: 'subjects')
 */
export async function syncSubjectsToSupabase(subjects) {
  const client = getSupabaseServerClient();
  if (!client || !Array.isArray(subjects)) return false;
  try {
    const { error } = await client
      .from('competition_settings')
      .upsert({
        key: 'subjects',
        value: { list: subjects },
        updated_at: new Date().toISOString()
      }, { onConflict: 'key' });
    if (error) {
      console.warn('⚠️ Supabase subjects sync warning:', error.message);
      return false;
    }
    noteSettingValue('subjects', { list: subjects });
    return true;
  } catch (err) {
    console.warn('⚠️ Error syncing subjects to Supabase:', err.message);
    return false;
  }
}

/**
 * Read subjects catalog directly from Supabase competition_settings (key: 'subjects')
 */
export async function getSubjectsFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('competition_settings')
      .select('value')
      .eq('key', 'subjects')
      .maybeSingle();
    if (!error && data && data.value && Array.isArray(data.value.list)) {
      return data.value.list;
    }
  } catch (err) {
    console.warn('⚠️ Could not load subjects from Supabase:', err.message);
  }
  return null;
}

/**
 * Sync quizzes list directly to Supabase competition_settings (key: 'quizzes')
 */
export async function syncQuizzesToSupabase(quizzes) {
  const client = getSupabaseServerClient();
  if (!client || !Array.isArray(quizzes)) return false;
  try {
    const { error } = await client
      .from('competition_settings')
      .upsert({
        key: 'quizzes',
        value: { list: quizzes },
        updated_at: new Date().toISOString()
      }, { onConflict: 'key' });
    if (error) {
      console.warn('⚠️ Supabase quizzes sync warning:', error.message);
      return false;
    }
    noteSettingValue('quizzes', { list: quizzes });
    return true;
  } catch (err) {
    console.warn('⚠️ Error syncing quizzes to Supabase:', err.message);
    return false;
  }
}

/**
 * Read quizzes list directly from Supabase competition_settings (key: 'quizzes')
 */
export async function getQuizzesFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('competition_settings')
      .select('value')
      .eq('key', 'quizzes')
      .maybeSingle();
    if (!error && data && data.value && Array.isArray(data.value.list)) {
      return data.value.list;
    }
  } catch (err) {
    console.warn('⚠️ Could not load quizzes from Supabase:', err.message);
  }
  return null;
}

/**
 * Sync encrypted AI provider config to Supabase competition_settings (key: 'ai_provider_config')
 */
export async function syncAiProviderConfigToSupabase(config) {
  const client = getSupabaseServerClient();
  if (!client) return false;
  try {
    const { error } = await client
      .from('competition_settings')
      .upsert({
        key: 'ai_provider_config',
        value: config || null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'key' });
    return !error;
  } catch {
    return false;
  }
}

export async function getAiProviderConfigFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return undefined;
  try {
    const { data, error } = await client
      .from('competition_settings')
      .select('value')
      .eq('key', 'ai_provider_config')
      .maybeSingle();
    if (!error && data) return data.value;
  } catch {}
  return undefined;
}

/**
 * Sync student portal menu visibility settings to competition_settings (key: 'student_menu_visibility')
 */
export async function syncStudentMenuVisibilityToSupabase(visibility) {
  const client = getSupabaseServerClient();
  if (!client || !visibility || typeof visibility !== 'object') return false;
  try {
    const { error } = await client
      .from('competition_settings')
      .upsert({
        key: 'student_menu_visibility',
        value: visibility,
        updated_at: new Date().toISOString()
      }, { onConflict: 'key' });
    if (error) {
      console.warn('⚠️ Supabase student menu visibility sync warning:', error.message);
      return false;
    }
    noteSettingValue('student_menu_visibility', visibility);
    return true;
  } catch (err) {
    console.warn('⚠️ Error syncing student menu visibility:', err.message);
    return false;
  }
}

export async function getStudentMenuVisibilityFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('competition_settings')
      .select('value')
      .eq('key', 'student_menu_visibility')
      .maybeSingle();
    if (!error && data && data.value && typeof data.value === 'object') return data.value;
  } catch {}
  return null;
}

/**
 * Sync an individual student participant directly to Supabase participants table
 */
export async function syncParticipantToSupabase(participant) {
  const client = getSupabaseServerClient();
  if (!client || !participant) return false;

  try {
    const row = mapParticipantToSupabaseRow(participant);
    if (!row) return false;

    const { error } = await client
      .from('participants')
      .upsert(row, { onConflict: 'id' });

    if (error) {
      console.warn('⚠️ Supabase participants table sync warning:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('⚠️ Error syncing participant to Supabase:', err.message);
    return false;
  }
}

/**
 * Sync question bank (questions & publishedQuestions) directly to Supabase competition_settings (key: 'question_bank')
 * Isolated from full-snapshot writes so unrelated serverless instances never revert deleted/imported questions.
 */
export async function syncQuestionBankToSupabase(questions, publishedQuestions = []) {
  const client = getSupabaseServerClient();
  if (!client || !Array.isArray(questions)) return false;
  try {
    const nowIso = new Date().toISOString();
    const { error } = await client
      .from('competition_settings')
      .upsert({
        key: 'question_bank',
        value: {
          questions,
          publishedQuestions: Array.isArray(publishedQuestions) ? publishedQuestions : [],
        },
        updated_at: nowIso,
      }, { onConflict: 'key' });
    if (error) {
      lastCloudSyncError = { message: String(error.message || 'Question bank sync failed').slice(0, 300), at: nowIso };
      console.warn('⚠️ Supabase question_bank sync warning:', error.message);
      return false;
    }
    lastCloudSyncOkAt = nowIso;
    return true;
  } catch (err) {
    lastCloudSyncError = { message: String(err?.message || 'Question bank sync failed').slice(0, 300), at: new Date().toISOString() };
    console.warn('⚠️ Error syncing question_bank to Supabase:', err.message);
    return false;
  }
}

/**
 * Read question bank directly from Supabase competition_settings (key: 'question_bank')
 */
export async function getQuestionBankFromSupabase() {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('competition_settings')
      .select('value')
      .eq('key', 'question_bank')
      .maybeSingle();
    if (!error && data && data.value && Array.isArray(data.value.questions)) {
      return {
        questions: data.value.questions,
        publishedQuestions: Array.isArray(data.value.publishedQuestions) ? data.value.publishedQuestions : [],
      };
    }
  } catch (err) {
    console.warn('⚠️ Could not load question_bank from Supabase:', err.message);
  }
  return null;
}

/**
 * Load the latest application database snapshot from Supabase.
 * Accepts optional prefetched values to avoid duplicate competition_settings queries during refresh.
 */
export async function loadDbFromSupabase(prefetched = null) {
  const client = getSupabaseServerClient();
  if (!client) return null;

  try {
    const p = prefetched && typeof prefetched === 'object' ? prefetched : {};
    const [
      snapRes,
      schedRes,
      subAdminsRes,
      adminCredsRes,
      subjectsRes,
      quizzesRes,
      questionBankRes,
    ] = await Promise.all([
      client
        .from('app_state_backup')
        .select('data')
        .eq('key', 'latest_full_snapshot')
        .maybeSingle(),
      p.schedule !== undefined
        ? Promise.resolve({ data: { value: p.schedule } })
        : client.from('competition_settings').select('value').eq('key', 'schedule').maybeSingle(),
      p.subAdmins !== undefined
        ? Promise.resolve({ data: { value: { list: p.subAdmins } } })
        : client.from('competition_settings').select('value').eq('key', 'sub_admins').maybeSingle(),
      p.adminCreds !== undefined
        ? Promise.resolve({ data: { value: p.adminCreds } })
        : client.from('competition_settings').select('value').eq('key', 'admin_credentials').maybeSingle(),
      p.subjects !== undefined
        ? Promise.resolve({ data: { value: { list: p.subjects } } })
        : client.from('competition_settings').select('value').eq('key', 'subjects').maybeSingle(),
      p.quizzes !== undefined
        ? Promise.resolve({ data: { value: { list: p.quizzes } } })
        : client.from('competition_settings').select('value').eq('key', 'quizzes').maybeSingle(),
      p.questionBank !== undefined
        ? Promise.resolve({ data: { value: p.questionBank } })
        : client.from('competition_settings').select('value').eq('key', 'question_bank').maybeSingle(),
    ]);

    const { data, error } = snapRes;
    const schedData = schedRes?.data;
    const subAdminsData = subAdminsRes?.data;
    const adminCredsData = adminCredsRes?.data;
    const subjectsData = subjectsRes?.data;
    const quizzesData = quizzesRes?.data;
    const questionBankData = questionBankRes?.data;

    if (!error && data && data.data && typeof data.data === 'object') {
      const restored = data.data;
      if (schedData && schedData.value && typeof schedData.value === 'object') {
        restored.schedule = { ...(restored.schedule || {}), ...schedData.value };
      }
      if (subAdminsData && subAdminsData.value && Array.isArray(subAdminsData.value.list)) {
        restored.subAdmins = subAdminsData.value.list;
      }
      if (adminCredsData && adminCredsData.value && typeof adminCredsData.value === 'object') {
        if (adminCredsData.value.adminEmail) restored.adminEmail = adminCredsData.value.adminEmail;
        if (adminCredsData.value.adminPasswordHash) restored.adminPasswordHash = adminCredsData.value.adminPasswordHash;
      }
      if (subjectsData && subjectsData.value && Array.isArray(subjectsData.value.list)) {
        restored.subjects = subjectsData.value.list;
      }
      if (quizzesData && quizzesData.value && Array.isArray(quizzesData.value.list)) {
        restored.quizzes = quizzesData.value.list;
      }
      if (questionBankData && questionBankData.value && Array.isArray(questionBankData.value.questions)) {
        restored.questions = questionBankData.value.questions;
        restored.publishedQuestions = Array.isArray(questionBankData.value.publishedQuestions)
          ? questionBankData.value.publishedQuestions
          : [];
      }
      console.log('✅ Loaded database state snapshot from Supabase cloud!');
      return restored;
    }
  } catch (err) {
    console.warn('⚠️ Could not load snapshot from Supabase:', err.message);
  }
  return null;
}

/**
 * Sync in-memory DB snapshot, participants, and active events to Supabase in background
 */
export async function syncDbToSupabase(db, updatedAtIso, { snapshotOnly = false } = {}) {
  const client = getSupabaseServerClient();
  if (!client || !db) return;

  try {
    // 1. Persist master backup snapshot
    try {
      const { error: snapErr } = await client
        .from('app_state_backup')
        .upsert({
          key: 'latest_full_snapshot',
          data: slimSnapshotForCloud(db),
          updated_at: updatedAtIso || new Date().toISOString()
        }, { onConflict: 'key' });
      if (snapErr) {
        lastCloudSyncError = { message: String(snapErr.message || 'Snapshot write failed').slice(0, 300), at: new Date().toISOString() };
        console.warn('⚠️ Supabase snapshot upsert warning:', snapErr.message);
      } else {
        lastCloudSyncError = null;
        lastCloudSyncOkAt = new Date().toISOString();
      }
    } catch (err) {
      lastCloudSyncError = { message: String(err?.message || 'Snapshot write failed').slice(0, 300), at: new Date().toISOString() };
    }

    if (snapshotOnly) return;

    // Participants are not bulk-upserted here: a stale server copy would revert admin edits
    // and bring back deleted students. Single writes go through syncParticipantToSupabase().

    // 3. Sync dynamic competition settings (schedule, buzzer state, details, subjects, quizzes) in parallel,
    //    but only the ones whose value changed on this instance
    const settingsWrites = [];
    const nowIso = new Date().toISOString();
    const queueSetting = (key, value) => {
      if (!settingChanged(key, value)) return;
      settingsWrites.push(
        Promise.resolve(
          client.from('competition_settings').upsert({ key, value, updated_at: nowIso }, { onConflict: 'key' })
        ).then((r) => {
          if (!r || !r.error) noteSettingValue(key, value);
        }).catch(() => {})
      );
    };
    if (db.schedule) queueSetting('schedule', db.schedule);
    if (db.buzzerState) queueSetting('buzzer_state', db.buzzerState);
    if (db.details) queueSetting('details', db.details);
    if (Array.isArray(db.subjects)) queueSetting('subjects', { list: db.subjects });
    if (Array.isArray(db.quizzes)) queueSetting('quizzes', { list: db.quizzes });
    if (db.studentMenuVisibility && typeof db.studentMenuVisibility === 'object') {
      queueSetting('student_menu_visibility', db.studentMenuVisibility);
    }
    if (settingsWrites.length > 0) {
      await Promise.all(settingsWrites);
    }
  } catch (err) {
    // Silent fail in background so requests aren't blocked
  }
}

// ====================================================================
// PER-ATTEMPT ROWS
// The full snapshot is last-write-wins across serverless instances, so when many students are
// answering at once one instance can overwrite another student's finished attempt with a stale
// "in_progress" copy (the student then gets the quiz again after a refresh) or drop answers.
// Each quiz attempt is therefore also stored in its own app_state_backup row ("att_<hash>").
// Only that attempt's own requests write the row, and every write carries rowUpdatedAt, so the
// newest copy of an attempt always wins when rows are merged back into the in-memory DB.
// ====================================================================
const ATTEMPT_ROW_PREFIX = 'att_';

export function attemptRowKey(attemptId) {
  const hash = crypto.createHash('sha1').update(String(attemptId || '')).digest('hex').slice(0, 40);
  return `${ATTEMPT_ROW_PREFIX}${hash}`;
}

// Question text is rebuilt from the bank on resume, so rows stay small
export function toAttemptRowData(attempt) {
  if (!attempt || typeof attempt !== 'object') return null;
  const { allocatedQuestions, ...rest } = attempt;
  if (!Array.isArray(rest.allocatedQuestionIds) && Array.isArray(allocatedQuestions)) {
    rest.allocatedQuestionIds = allocatedQuestions.map((q) => q && q.id).filter(Boolean);
  }
  return rest;
}

export async function upsertAttemptRows(attempts = []) {
  const client = getSupabaseServerClient();
  const list = (Array.isArray(attempts) ? attempts : [attempts]).filter((a) => a && a.id);
  if (!client || list.length === 0) return false;
  const nowIso = new Date().toISOString();
  const rows = list.map((a) => ({
    key: attemptRowKey(a.id),
    data: toAttemptRowData(a),
    updated_at: nowIso,
  }));
  try {
    const { error } = await client.from('app_state_backup').upsert(rows, { onConflict: 'key' });
    if (error) {
      console.warn('⚠️ Attempt row upsert warning:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('⚠️ Attempt row upsert failed:', err.message);
    return false;
  }
}

// Rows changed after sinceIso (all rows when sinceIso is empty). Returns null on failure.
export async function loadAttemptRows(sinceIso = null) {
  const client = getSupabaseServerClient();
  if (!client) return null;
  try {
    const out = [];
    const pageSize = 500;
    for (let from = 0; from < 20000; from += pageSize) {
      let query = client
        .from('app_state_backup')
        .select('data, updated_at')
        .like('key', `${ATTEMPT_ROW_PREFIX}%`)
        .order('updated_at', { ascending: true })
        .range(from, from + pageSize - 1);
      if (sinceIso) query = query.gt('updated_at', sinceIso);
      const { data, error } = await query;
      if (error) return out.length ? out : null;
      for (const row of data || []) {
        if (row && row.data && row.data.id) out.push({ attempt: row.data, updatedAt: row.updated_at });
      }
      if (!data || data.length < pageSize) break;
    }
    return out;
  } catch {
    return null;
  }
}

export async function loadAttemptRowById(attemptId) {
  const client = getSupabaseServerClient();
  if (!client || !attemptId) return null;
  try {
    const { data, error } = await client
      .from('app_state_backup')
      .select('data')
      .eq('key', attemptRowKey(attemptId))
      .maybeSingle();
    if (error || !data || !data.data) return null;
    return data.data;
  } catch {
    return null;
  }
}

export async function loadAttemptRowsForStudent(studentId) {
  const client = getSupabaseServerClient();
  const sid = String(studentId || '').trim();
  if (!client || !sid) return null;
  try {
    const { data, error } = await client
      .from('app_state_backup')
      .select('data')
      .like('key', `${ATTEMPT_ROW_PREFIX}%`)
      .eq('data->>studentId', sid);
    if (error) return null;
    return (data || []).map((r) => r && r.data).filter((a) => a && a.id);
  } catch {
    return null;
  }
}
