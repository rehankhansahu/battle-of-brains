import './utils/loadLocalEnv.js';
import { describeGeminiError } from './src/utils/geminiErrors.js';
import { ANTI_BIAS_MCQ_RULES, balanceAndShuffleMcqList } from './src/utils/mcqAntiBias.js';
import {
  DEFAULT_MODELS_BY_PROVIDER,
  FALLBACK_MODELS_BY_PROVIDER,
  detectAiProvider,
  discoverLatestModelsForKey,
} from './src/utils/aiModelDiscovery.js';
import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import {
  syncDbToSupabase,
  getSettingsUpdatedAt,
  noteSettingValue,
  syncParticipantToSupabase,
  loadDbFromSupabase,
  getSupabaseServerClient,
  getParticipantFromSupabase,
  loadParticipantsFromSupabase,
  deleteParticipantsFromSupabase,
  deleteAllParticipantsFromSupabase,
  getSnapshotUpdatedAt,
  syncScheduleToSupabase,
  getScheduleFromSupabase,
  syncSubAdminsToSupabase,
  getSubAdminsFromSupabase,
  syncAdminCredentialsToSupabase,
  getAdminCredentialsFromSupabase,
  syncAdminSessionToSupabase,
  getAdminSessionFromSupabase,
  syncSubjectsToSupabase,
  getSubjectsFromSupabase,
  syncQuizzesToSupabase,
  getQuizzesFromSupabase,
  syncAiProviderConfigToSupabase,
  getAiProviderConfigFromSupabase,
  syncStudentMenuVisibilityToSupabase,
  getStudentMenuVisibilityFromSupabase,
  syncQuestionBankToSupabase,
  getQuestionBankFromSupabase,
  getSupabaseConfigStatus,
  upsertAttemptRows,
  loadAttemptRows,
  loadAttemptRowById,
  loadAttemptRowsForStudent,
  toAttemptRowData,
  initNeonPostgresSeed,
  getPostgresPool,
} from './models/postgresSync.js';
import {
  generateAIPracticeQuestion,
  getNextPracticeQuestionForStudent,
  submitPracticeAnswer,
  getStudentPracticeStats,
  resetStudentPracticeHistory,
  extractAdminLearningConcepts,
  CS_DISCIPLINES
} from './aiPracticeEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;
const IS_PROD = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
if (IS_PROD && !process.env.JWT_SECRET) {
  throw new Error('CRITICAL: JWT_SECRET environment variable must be set in production.');
}
const JWT_SECRET = process.env.JWT_SECRET || 'bob_dev_local_jwt_secret_2026';

// Security Headers Middleware
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https://battleofbrains-4oqp.onrender.com http://localhost:* http://127.0.0.1:*; frame-ancestors 'self';"
  );
  next();
});

const EXPLICIT_ALLOWED_ORIGINS = new Set(
  [
    'https://battleofbrains-4oqp.onrender.com',
    process.env.RENDER_EXTERNAL_URL,
    ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
  ]
    .map((s) => String(s || '').trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean)
);

app.use((req, res, next) => {
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const cleanOrigin = origin.replace(/\/+$/, '').toLowerCase();
      if (EXPLICIT_ALLOWED_ORIGINS.has(cleanOrigin)) return callback(null, true);
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleanOrigin)) return callback(null, true);
      const reqHost = String(req.headers.host || '').trim().toLowerCase();
      try {
        if (reqHost && new URL(cleanOrigin).host.toLowerCase() === reqHost) {
          return callback(null, true);
        }
      } catch {}
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-goog-api-key', 'X-Gemini-Api-Key'],
  })(req, res, next);
});

// Zero-dependency sliding-window rate limiter for auth endpoints (blocks brute-force without blocking shared lab NAT logins)
const authRateBuckets = new Map();
function createAuthRateLimiter({
  scope = 'auth',
  windowMs = 15 * 60 * 1000,
  maxFailures = 10,
  maxTotal = 250,
  message = 'Too many failed attempts. Please wait a few minutes and try again.',
} = {}) {
  return (req, res, next) => {
    const rawIp = String(req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    const bucketKey = `${scope}:${rawIp}`;
    const now = Date.now();
    let entry = authRateBuckets.get(bucketKey);
    if (!entry || now - entry.windowStart >= windowMs) {
      entry = { windowStart: now, failures: 0, total: 0 };
      authRateBuckets.set(bucketKey, entry);
    }

    if (entry.failures >= maxFailures || entry.total >= maxTotal) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.windowStart + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        error: message,
        rateLimited: true,
        retryAfterSeconds,
      });
    }

    entry.total += 1;
    res.on('finish', () => {
      if (res.statusCode === 400 || res.statusCode === 401 || res.statusCode === 403) {
        entry.failures += 1;
      }
      if (authRateBuckets.size > 5000) {
        for (const [k, v] of authRateBuckets.entries()) {
          if (now - v.windowStart >= windowMs) authRateBuckets.delete(k);
        }
      }
    });
    next();
  };
}

const loginRateLimiter = createAuthRateLimiter({ scope: 'login', maxFailures: 10, maxTotal: 300 });
const keyLoginRateLimiter = createAuthRateLimiter({
  scope: 'key_login',
  maxFailures: 8,
  maxTotal: 250,
  message: 'Too many invalid 7-digit key attempts. Please wait before trying again.',
});
const registerRateLimiter = createAuthRateLimiter({ scope: 'register', maxFailures: 20, maxTotal: 250 });

app.use(express.json({ limit: '50mb' }));

// Normalize URL prefix for Vercel Serverless Function rewrites & catch-alls
app.use((req, res, next) => {
  let url = req.url || '/';
  const original = req.headers['x-forwarded-uri'] || req.headers['x-matched-path'] || '';
  if (original && original.startsWith('/api')) {
    url = original;
  } else if (url.includes('[...all]') || url.startsWith('/api/[...all]')) {
    try {
      const parsed = new URL(url, 'http://localhost');
      const allParam = req.query?.all || req.query?.['...all'] || req.query?.[0] || parsed.searchParams.get('all');
      if (allParam) {
        const restParams = new URLSearchParams(parsed.search);
        restParams.delete('all');
        restParams.delete('...all');
        const restQuery = restParams.toString();
        const pathPart = Array.isArray(allParam) ? allParam.join('/') : allParam;
        url = '/api/' + pathPart.replace(/^\/+/, '') + (restQuery ? `?${restQuery}` : '');
      }
    } catch {}
  }

  const [pathOnly, query] = url.split('?');
  let cleanPath = pathOnly;
  if (cleanPath !== '/' && !cleanPath.startsWith('/api') && !cleanPath.startsWith('/assets') && !cleanPath.includes('.')) {
    cleanPath = '/api' + (cleanPath.startsWith('/') ? cleanPath : '/' + cleanPath);
  }

  req.url = query ? `${cleanPath}?${query}` : cleanPath;
  next();
});

// ====================================================================
// SUPABASE CLOUD DATABASE (single source of truth)
// ====================================================================
// Each serverless instance keeps an in-memory copy (cachedDB). Before handling an API request we
// pull newer data from Supabase (throttled), so every instance sees the same participants and state.
let lastLocalWriteAt = 0;      // when this instance last wrote its snapshot (ms)
let lastSubAdminWriteAt = 0;   // when this instance last wrote subAdmins (ms)
let lastAdminCredsWriteAt = 0; // when this instance last wrote super admin credentials (ms)
let lastAdminSessionWriteAt = 0; // when this instance last wrote active admin session (ms)
let lastSubjectsWriteAt = 0;   // when this instance last wrote subjects (ms)
let lastQuizzesWriteAt = 0;    // when this instance last wrote quizzes (ms)
let lastQuestionsWriteAt = 0;  // when this instance last wrote question_bank (ms)
let lastSnapshotSeenAt = 0;    // updated_at of the Supabase snapshot we last loaded (ms)
let lastCloudRefreshAt = 0;
let cloudRefreshInFlight = null;
let hasHydratedFromSupabase = false;
// Idle background refresh per server instance. Every write path forces its own refresh, so this only
// bounds how stale a read can be; 8s cost a lot of Supabase disk IO for no visible gain.
const CLOUD_REFRESH_INTERVAL_MS = 20000;
const SUPABASE_REFRESH_WAIT_MS = 12000;

// ====================================================================
// PER-ATTEMPT ROW MERGING (see upsertAttemptRows in models/supabaseSync.js)
// The snapshot is last-write-wins across serverless instances. Attempts are also kept in their own
// rows stamped with rowUpdatedAt; the newest copy of each attempt always wins, so a stale snapshot
// written by another instance can no longer reopen a finished quiz or drop recorded answers.
// ====================================================================
const attemptRowFingerprints = new Map(); // attemptId -> fingerprint of the copy last loaded/written
const attemptRowCache = new Map();        // attemptId -> newest row copy seen by this instance
let attemptRowsLoadedOnce = false;
let attemptRowsMaxUpdatedAtMs = 0;

function attemptFingerprint(attempt) {
  const data = toAttemptRowData(attempt) || {};
  const { rowUpdatedAt, ...rest } = data;
  try { return JSON.stringify(rest); } catch { return String(Math.random()); }
}

function markAttemptClean(attempt) {
  if (attempt && attempt.id) attemptRowFingerprints.set(attempt.id, attemptFingerprint(attempt));
}

function markAllAttemptsClean(db) {
  for (const a of (db && db.attempts) || []) markAttemptClean(a);
}

// Attempts changed on this instance since they were last loaded/written. Stamps rowUpdatedAt.
function collectDirtyAttempts(db) {
  const dirty = [];
  for (const a of (db && db.attempts) || []) {
    if (!a || !a.id) continue;
    const fp = attemptFingerprint(a);
    if (attemptRowFingerprints.get(a.id) === fp) continue;
    a.rowUpdatedAt = Math.max(Date.now(), (Number(a.rowUpdatedAt) || 0) + 1);
    attemptRowFingerprints.set(a.id, fp);
    dirty.push(a);
  }
  return dirty;
}

async function upsertDirtyAttempts(dirty) {
  if (!dirty || dirty.length === 0) return true;
  if (!getSupabaseServerClient()) return true;
  const ok = await upsertAttemptRows(dirty);
  if (ok) {
    for (const a of dirty) attemptRowCache.set(a.id, toAttemptRowData(a));
  } else {
    // Retry on the next write
    for (const a of dirty) attemptRowFingerprints.delete(a.id);
  }
  return ok;
}

async function syncDirtyAttemptRows(db) {
  return upsertDirtyAttempts(collectDirtyAttempts(db));
}

function buildQuestionLookup(db) {
  const lookup = new Map();
  for (const q of [...((db && db.publishedQuestions) || []), ...((db && db.questions) || [])]) {
    if (q && q.id) lookup.set(q.id, q);
  }
  for (const quiz of (db && db.quizzes) || []) {
    for (const q of quiz.questions || []) {
      if (q && q.id && !lookup.has(q.id)) lookup.set(q.id, q);
    }
  }
  return lookup;
}

// Rows store only question ids; rebuild what the student sees (same order, same option shuffle)
function rebuildAllocatedQuestions(attempt, lookup) {
  const ids = Array.isArray(attempt.allocatedQuestionIds) ? attempt.allocatedQuestionIds : [];
  const out = [];
  ids.forEach((id, idx) => {
    const q = lookup.get(id);
    if (!q) return;
    const originalOptions = (Array.isArray(q.options) && q.options.length > 0)
      ? q.options
      : [q.optionA || 'Option A', q.optionB || 'Option B', q.optionC || 'Option C', q.optionD || 'Option D'].filter(Boolean);
    const order = attempt.optionOrders && Array.isArray(attempt.optionOrders[id]) ? attempt.optionOrders[id] : null;
    out.push({
      id: q.id,
      order: idx + 1,
      subject: q.subjectName || q.subject || 'Computer Science',
      subjectName: q.subjectName || q.subject || 'Computer Science',
      difficulty: q.difficulty || 'Moderate',
      question: q.question,
      options: order ? order.map((i) => originalOptions[i]) : originalOptions,
    });
  });
  return out;
}

function ensureResultForFinishedAttempt(db, attempt) {
  if (!attempt || (attempt.status !== 'completed' && attempt.status !== 'terminated')) return;
  const results = db.results || (db.results = []);
  const finishedAt = attempt.finishedAt || new Date().toISOString();
  const idx = results.findIndex(
    (r) => r.studentId === attempt.studentId && Number(r.roundNumber || 1) === Number(attempt.roundNumber || 1) && isSameQuiz(r, attempt.quizId)
  );
  if (idx >= 0) {
    const existing = results[idx];
    const existingAt = new Date(existing.completedAt || 0).getTime() || 0;
    const attemptAt = new Date(finishedAt).getTime() || 0;
    if (existingAt > attemptAt) return;
    if (existingAt === attemptAt && Number(existing.score) === Number(attempt.score)) return;
  }
  const record = {
    ...(idx >= 0 ? results[idx] : {}),
    studentId: attempt.studentId,
    studentName: attempt.studentName,
    quizId: attempt.quizId || null,
    roundNumber: attempt.roundNumber || 1,
    score: Number(attempt.score) || 0,
    completedAt: finishedAt,
    isQualified: idx >= 0 ? Boolean(results[idx].isQualified) : false,
    isPublished: true,
    ...(attempt.status === 'terminated'
      ? { terminated: true, terminationReason: attempt.terminationReason, terminationType: attempt.terminationType }
      : {}),
  };
  if (idx >= 0) results[idx] = record;
  else results.push(record);
}

// Apply one row copy to the in-memory DB when it is newer than what the DB holds
function mergeAttemptRow(db, rowAttempt, lookup = null) {
  if (!db || !rowAttempt || !rowAttempt.id) return false;
  const cached = attemptRowCache.get(rowAttempt.id);
  if (!cached || (Number(rowAttempt.rowUpdatedAt) || 0) >= (Number(cached.rowUpdatedAt) || 0)) {
    attemptRowCache.set(rowAttempt.id, rowAttempt);
  }
  const attempts = db.attempts || (db.attempts = []);
  const existing = attempts.find((a) => a && a.id === rowAttempt.id);
  if (existing && (Number(existing.rowUpdatedAt) || 0) >= (Number(rowAttempt.rowUpdatedAt) || 0)) {
    return false;
  }
  let target;
  if (existing) {
    const keepQuestions = existing.allocatedQuestions;
    for (const k of Object.keys(existing)) {
      if (!(k in rowAttempt)) delete existing[k];
    }
    Object.assign(existing, rowAttempt);
    if (Array.isArray(keepQuestions) && keepQuestions.length > 0) existing.allocatedQuestions = keepQuestions;
    target = existing;
  } else {
    target = { ...rowAttempt };
    attempts.unshift(target);
  }
  if (!Array.isArray(target.allocatedQuestions) || target.allocatedQuestions.length === 0) {
    target.allocatedQuestions = rebuildAllocatedQuestions(target, lookup || buildQuestionLookup(db));
  }
  ensureResultForFinishedAttempt(db, target);
  markAttemptClean(target);
  return true;
}

function mergeAttemptRows(db, rows) {
  if (!db || !Array.isArray(rows) || rows.length === 0) return 0;
  const lookup = buildQuestionLookup(db);
  let changed = 0;
  for (const r of rows) {
    if (mergeAttemptRow(db, r, lookup)) changed += 1;
  }
  return changed;
}

// Pull rows changed since the last pull (all rows the first time) and merge them into the DB
async function refreshAttemptRows(db, { reapplyCache = false } = {}) {
  if (!getSupabaseServerClient() || !db) return;
  if (reapplyCache && attemptRowCache.size > 0) {
    mergeAttemptRows(db, Array.from(attemptRowCache.values()));
  }
  const sinceIso = attemptRowsLoadedOnce && attemptRowsMaxUpdatedAtMs
    ? new Date(attemptRowsMaxUpdatedAtMs - 30000).toISOString()
    : null;
  const rows = await loadAttemptRows(sinceIso);
  if (!rows) return;
  attemptRowsLoadedOnce = true;
  for (const r of rows) {
    const t = new Date(r.updatedAt || 0).getTime() || 0;
    if (t > attemptRowsMaxUpdatedAtMs) attemptRowsMaxUpdatedAtMs = t;
  }
  mergeAttemptRows(db, rows.map((r) => r.attempt));
}

// Save attempt changes made by a student's quiz request without rewriting the whole snapshot
async function persistAttemptChanges(db) {
  if (!getSupabaseServerClient()) {
    await persistDB(db, { snapshotOnly: true });
    return;
  }
  const ok = await syncDirtyAttemptRows(db);
  if (!ok) {
    await persistDB(db, { snapshotOnly: true });
  }
}
// A participant registered on this instance in the last few minutes may not be in Supabase yet
const PENDING_SYNC_WINDOW_MS = 10 * 60 * 1000;

// Fields whose authoritative value lives in the Supabase participants table columns
const CLOUD_PARTICIPANT_FIELDS = [
  'id', 'studentId', 'fullName', 'email', 'phone', 'mobile', 'department', 'degreeProgram',
  'semester', 'universityName', 'campus', 'region', 'passwordHash', 'registrationStatus',
  'status', 'role', 'rulesAccepted', 'registeredAt', 'adminNotes',
];

function mergeParticipantsFromCloud(localList, cloudList) {
  const local = Array.isArray(localList) ? localList.filter(Boolean) : [];
  const keyOf = (p) => String(p.id || p.studentId || '').trim().toUpperCase();
  const sidOf = (p) => String(p.studentId || '').trim().toUpperCase();
  const localById = new Map(local.map((p) => [keyOf(p), p]));
  const localBySid = new Map(local.filter((p) => p.studentId).map((p) => [sidOf(p), p]));

  const pickLatestIso = (a, b) => {
    const ta = a ? new Date(a).getTime() || 0 : 0;
    const tb = b ? new Date(b).getTime() || 0 : 0;
    return tb > ta ? b : (a || b || null);
  };

  const merged = [];
  const used = new Set();
  for (const c of cloudList) {
    const match = localById.get(keyOf(c)) || (c.studentId ? localBySid.get(sidOf(c)) : null);
    if (match) {
      used.add(match);
      const cloudCore = {};
      for (const f of CLOUD_PARTICIPANT_FIELDS) {
        if (c[f] !== undefined && c[f] !== null) cloudCore[f] = c[f];
      }
      // Keep runtime fields (team, partner...) from memory; core profile and newer login/session activity from whichever is newer
      const latestLoginAt = pickLatestIso(match.lastLoginAt, c.lastLoginAt);
      const latestActiveAt = pickLatestIso(match.lastActiveAt, c.lastActiveAt);
      const matchSessTime = match.activeSessionAt ? new Date(match.activeSessionAt).getTime() || 0 : 0;
      const cloudSessTime = c.activeSessionAt ? new Date(c.activeSessionAt).getTime() || 0 : 0;
      const newerSessSource = cloudSessTime > matchSessTime ? c : match;
      merged.push({
        ...c,
        ...match,
        ...cloudCore,
        ...(newerSessSource.activeSessionId !== undefined ? {
          activeSessionId: newerSessSource.activeSessionId,
          activeSessionAt: newerSessSource.activeSessionAt || null,
        } : {}),
        ...(latestLoginAt ? { lastLoginAt: latestLoginAt } : {}),
        ...(latestActiveAt ? { lastActiveAt: latestActiveAt } : {}),
        isOnline: Boolean(match.isOnline || c.isOnline),
      });
    } else {
      merged.push(c);
    }
  }

  // Local-only records: keep only very recent registrations whose Supabase write may still be in flight.
  // Anything older is not in Supabase because it was deleted there.
  const now = Date.now();
  for (const p of local) {
    if (used.has(p)) continue;
    const registeredAt = new Date(p.registeredAt || 0).getTime() || 0;
    if (now - registeredAt < PENDING_SYNC_WINDOW_MS) merged.unshift(p);
  }
  return merged;
}

let lastStudentMenusWriteAt = 0;

const DEFAULT_STUDENT_MENU_VISIBILITY = {
  overview: true,
  aiPractice: true,
  team: false, // Team create/join hidden from students by default until Super Admin enables it
  quiz: true,
  announcements: true,
  rules: true,
  admit: true,
};

function normalizeStudentMenuVisibility(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    overview: true, // Dashboard Overview is always shown
    aiPractice: src.aiPractice === undefined ? DEFAULT_STUDENT_MENU_VISIBILITY.aiPractice : Boolean(src.aiPractice),
    team: src.team === undefined ? DEFAULT_STUDENT_MENU_VISIBILITY.team : Boolean(src.team),
    quiz: src.quiz === undefined ? DEFAULT_STUDENT_MENU_VISIBILITY.quiz : Boolean(src.quiz),
    announcements: src.announcements === undefined ? DEFAULT_STUDENT_MENU_VISIBILITY.announcements : Boolean(src.announcements),
    rules: src.rules === undefined ? DEFAULT_STUDENT_MENU_VISIBILITY.rules : Boolean(src.rules),
    admit: src.admit === undefined ? DEFAULT_STUDENT_MENU_VISIBILITY.admit : Boolean(src.admit),
  };
}

// competition_settings rows cached per instance: { key -> { updatedAt, value } }
const SETTINGS_FETCHERS = {
  sub_admins: getSubAdminsFromSupabase,
  admin_credentials: getAdminCredentialsFromSupabase,
  admin_session: getAdminSessionFromSupabase,
  subjects: getSubjectsFromSupabase,
  quizzes: getQuizzesFromSupabase,
  question_bank: getQuestionBankFromSupabase,
  ai_provider_config: getAiProviderConfigFromSupabase,
  student_menu_visibility: getStudentMenuVisibilityFromSupabase,
};
const settingsCache = new Map();

// Download only the settings whose updated_at moved since the last refresh.
// Returns { values: key -> latest known value (null when unknown), changed: Set of keys fetched now, stampsOk }
async function loadChangedSettings() {
  const stamps = await getSettingsUpdatedAt();
  const stampsOk = stamps !== undefined;
  const keys = Object.keys(SETTINGS_FETCHERS);
  const toFetch = [];
  for (const k of keys) {
    const cached = settingsCache.get(k);
    if (!stampsOk) {
      toFetch.push(k); // cannot tell what changed: read everything (old behaviour)
    } else if (!(k in stamps)) {
      settingsCache.set(k, { updatedAt: null, value: null }); // row does not exist
    } else if (!cached || cached.updatedAt !== stamps[k] || cached.value === null) {
      toFetch.push(k);
    }
  }
  const fetched = await Promise.all(toFetch.map((k) => SETTINGS_FETCHERS[k]().catch(() => null)));
  const changed = new Set();
  toFetch.forEach((k, i) => {
    const v = fetched[i];
    const ok = k === 'ai_provider_config' ? v !== undefined : v !== null && v !== undefined;
    if (!ok) return; // failed: keep whatever this instance already holds
    settingsCache.set(k, { updatedAt: stampsOk ? stamps[k] : undefined, value: v });
    changed.add(k);
  });
  const values = {};
  for (const k of keys) {
    const c = settingsCache.get(k);
    values[k] = c && c.value !== undefined ? c.value : null;
  }
  return { values, changed, stampsOk };
}

// Snapshots leave question text out of attempts; rebuild it from the bank
function rehydrateAttemptQuestions(db) {
  if (!db || !Array.isArray(db.attempts)) return;
  let lookup = null;
  for (const a of db.attempts) {
    if (!a || (Array.isArray(a.allocatedQuestions) && a.allocatedQuestions.length > 0)) continue;
    if (!Array.isArray(a.allocatedQuestionIds) || a.allocatedQuestionIds.length === 0) continue;
    lookup = lookup || buildQuestionLookup(db);
    a.allocatedQuestions = rebuildAllocatedQuestions(a, lookup);
  }
}

async function doRefreshFromSupabase() {
  if (!getSupabaseServerClient()) {
    hasHydratedFromSupabase = true;
    return;
  }
  let snapshotReplaced = false;
  try {
    const [remoteAt, cloudParticipants, settings] = await Promise.all([
      getSnapshotUpdatedAt(),
      loadParticipantsFromSupabase(),
      loadChangedSettings(),
    ]);
    const sv = settings.values;
    const fresh = (k) => settings.changed.has(k);
    const cloudSubAdmins = Array.isArray(sv.sub_admins) ? sv.sub_admins : null;
    const cloudAdminCreds = sv.admin_credentials || null;
    const cloudAdminSession = sv.admin_session || null;
    const cloudSubjects = Array.isArray(sv.subjects) ? sv.subjects : null;
    const cloudQuizzes = Array.isArray(sv.quizzes) ? sv.quizzes : null;
    const cloudQuestionBank = sv.question_bank || null;
    const cloudStudentMenus = sv.student_menu_visibility || null;
    const anyCloudSuccess =
      (remoteAt !== null && remoteAt !== undefined) ||
      cloudParticipants !== null ||
      settings.stampsOk ||
      settings.changed.size > 0;

    if (remoteAt && remoteAt > lastSnapshotSeenAt && remoteAt > lastLocalWriteAt) {
      const snapshot = await loadDbFromSupabase({
        subAdmins: cloudSubAdmins || undefined,
        adminCreds: cloudAdminCreds || undefined,
        adminSession: cloudAdminSession || undefined,
        subjects: cloudSubjects || undefined,
        quizzes: cloudQuizzes || undefined,
        questionBank: cloudQuestionBank || undefined,
      });
      if (snapshot && typeof snapshot === 'object') {
        const preservedSubAdmins = Date.now() - lastSubAdminWriteAt < 5000 ? cachedDB?.subAdmins : null;
        const preservedEmail = Date.now() - lastAdminCredsWriteAt < 5000 ? cachedDB?.adminEmail : null;
        const preservedHash = Date.now() - lastAdminCredsWriteAt < 5000 ? cachedDB?.adminPasswordHash : null;
        const hasPreservedAdminSess = Date.now() - lastAdminSessionWriteAt < 5000;
        const preservedAdminSessId = hasPreservedAdminSess ? cachedDB?.activeAdminSessionId : undefined;
        const preservedSubjects = Date.now() - lastSubjectsWriteAt < 5000 ? cachedDB?.subjects : null;
        const preservedQuizzes = Date.now() - lastQuizzesWriteAt < 5000 ? cachedDB?.quizzes : null;
        const preservedQuestions = Date.now() - lastQuestionsWriteAt < 5000 ? cachedDB?.questions : null;
        const preservedPublished = Date.now() - lastQuestionsWriteAt < 5000 ? cachedDB?.publishedQuestions : null;
        const preservedMenus = Date.now() - lastStudentMenusWriteAt < 5000 ? cachedDB?.studentMenuVisibility : null;
        cachedDB = normalizeDB(snapshot);
        markAllAttemptsClean(cachedDB);
        snapshotReplaced = true;
        if (Array.isArray(preservedSubAdmins)) {
          cachedDB.subAdmins = preservedSubAdmins;
        }
        if (preservedEmail) cachedDB.adminEmail = preservedEmail;
        if (preservedHash) cachedDB.adminPasswordHash = preservedHash;
        if (hasPreservedAdminSess) cachedDB.activeAdminSessionId = preservedAdminSessId || null;
        if (Array.isArray(preservedSubjects)) cachedDB.subjects = preservedSubjects;
        if (Array.isArray(preservedQuizzes)) cachedDB.quizzes = preservedQuizzes;
        if (Array.isArray(preservedQuestions)) cachedDB.questions = preservedQuestions;
        if (Array.isArray(preservedPublished)) cachedDB.publishedQuestions = preservedPublished;
        if (preservedMenus) cachedDB.studentMenuVisibility = preservedMenus;
        rehydrateAttemptQuestions(cachedDB);
        lastSnapshotSeenAt = remoteAt;
      }
    }
    const db = readDB();
    if (cloudParticipants) {
      db.participants = mergeParticipantsFromCloud(db.participants, cloudParticipants);
    }
    // Apply a setting when it was just downloaded (it changed in the cloud) or a new snapshot was loaded.
    // Copies are applied so in-place edits never alter the cached cloud value.
    const take = (k) => fresh(k) || snapshotReplaced;
    const copy = (v) => (v && typeof v === 'object' ? structuredClone(v) : v);
    if (cloudSubAdmins && take('sub_admins') && Date.now() - lastSubAdminWriteAt >= 2000) {
      db.subAdmins = copy(cloudSubAdmins);
    }
    if (cloudAdminCreds && take('admin_credentials') && Date.now() - lastAdminCredsWriteAt >= 2000) {
      if (cloudAdminCreds.adminEmail) db.adminEmail = cloudAdminCreds.adminEmail;
      if (cloudAdminCreds.adminPasswordHash) db.adminPasswordHash = cloudAdminCreds.adminPasswordHash;
    }
    if (cloudAdminSession && take('admin_session') && Date.now() - lastAdminSessionWriteAt >= 2000) {
      db.activeAdminSessionId = cloudAdminSession.sessionId || null;
    }
    if (cloudSubjects && take('subjects') && Date.now() - lastSubjectsWriteAt >= 2000) {
      db.subjects = copy(cloudSubjects);
      noteSettingValue('subjects', { list: cloudSubjects });
    }
    if (cloudQuizzes && take('quizzes') && Date.now() - lastQuizzesWriteAt >= 2000) {
      db.quizzes = copy(cloudQuizzes);
      noteSettingValue('quizzes', { list: cloudQuizzes });
    }
    if (cloudQuestionBank && Array.isArray(cloudQuestionBank.questions) && take('question_bank') && Date.now() - lastQuestionsWriteAt >= 2000) {
      db.questions = copy(cloudQuestionBank.questions).map(normalizeQuestion).filter(Boolean);
      db.publishedQuestions = Array.isArray(cloudQuestionBank.publishedQuestions)
        ? copy(cloudQuestionBank.publishedQuestions)
        : [];
    }
    if (take('ai_provider_config') && settingsCache.has('ai_provider_config')) {
      const aiCfg = settingsCache.get('ai_provider_config').value;
      if (aiCfg !== undefined && aiCfg !== null) db.aiProviderConfig = copy(aiCfg);
    }
    if (cloudStudentMenus && take('student_menu_visibility') && Date.now() - lastStudentMenusWriteAt >= 2000) {
      db.studentMenuVisibility = normalizeStudentMenuVisibility(copy(cloudStudentMenus));
      noteSettingValue('student_menu_visibility', db.studentMenuVisibility);
    }
    try {
      await refreshAttemptRows(db, { reapplyCache: snapshotReplaced });
    } catch {}
    // Hydrated = this instance holds the real cloud data, not the bundled seed file. A cold instance
    // whose snapshot request timed out (slow Supabase link) must not answer with seed data or write it back.
    const snapshotKnown =
      snapshotReplaced ||
      remoteAt === null ||               // no snapshot exists yet (fresh project)
      lastSnapshotSeenAt > 0 ||          // loaded earlier
      (typeof remoteAt === 'number' && remoteAt <= lastLocalWriteAt);
    if (anyCloudSuccess && snapshotKnown) {
      hasHydratedFromSupabase = true;
    }
  } catch (err) {
    console.warn('⚠️ Supabase refresh error:', err.message);
  }
}

function refreshFromSupabase({ force = false, timeoutMs = SUPABASE_REFRESH_WAIT_MS } = {}) {
  if (!getSupabaseServerClient()) {
    hasHydratedFromSupabase = true;
    return Promise.resolve();
  }
  if (!cloudRefreshInFlight) {
    if (!force && hasHydratedFromSupabase && Date.now() - lastCloudRefreshAt < CLOUD_REFRESH_INTERVAL_MS) {
      return Promise.resolve();
    }
    lastCloudRefreshAt = Date.now();
    cloudRefreshInFlight = doRefreshFromSupabase().finally(() => {
      cloudRefreshInFlight = null;
    });
  }
  if (!timeoutMs || timeoutMs <= 0) return cloudRefreshInFlight;
  return Promise.race([
    cloudRefreshInFlight,
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

// Fast-path routes handle their own targeted Supabase queries without blocking on a full 9-table refresh
const FAST_PATH_API_ROUTES = new Set([
  '/api/health',
  '/api/auth/login',
  '/api/auth/unified-login',
  '/api/auth/student-login',
  '/api/auth/login-with-key',
  '/api/auth/admin-logout',
  '/api/auth/student-logout',
  '/api/auth/me',
  '/api/schedule/status',
]);

// Make sure each API request works on the latest Supabase data (bounded so routes never hit 60s timeout)
app.use(async (req, res, next) => {
  if ((req.url || '').startsWith('/api')) {
    try {
      const pathOnly = (req.url || '').split('?')[0];
      if (FAST_PATH_API_ROUTES.has(pathOnly)) {
        return next();
      }
      const isHotQuizAction =
        pathOnly === '/api/quiz/submit-answer' ||
        pathOnly === '/api/quiz/skip-question' ||
        pathOnly === '/api/auth/student-heartbeat';
      const isAuthoritativeWrite =
        req.method !== 'GET' &&
        (pathOnly.startsWith('/api/admin/') ||
         pathOnly.startsWith('/api/questions') ||
         pathOnly === '/api/competition' ||
         pathOnly.startsWith('/api/schedule') ||
         pathOnly.startsWith('/api/quizzes'));
      if (isHotQuizAction && cachedDB && hasHydratedFromSupabase) {
        // Keep active quiz answer submissions responsive by refreshing in the background when warm
        refreshFromSupabase();
      } else if (isAuthoritativeWrite || !hasHydratedFromSupabase) {
        await refreshFromSupabase({
          force: !hasHydratedFromSupabase || isAuthoritativeWrite,
          timeoutMs: hasHydratedFromSupabase ? SUPABASE_REFRESH_WAIT_MS : 20000,
        });
      } else {
        await refreshFromSupabase();
      }
      if (getSupabaseServerClient() && !hasHydratedFromSupabase) {
        // One more forced attempt (the first may have timed out on a slow link)
        await refreshFromSupabase({ force: true, timeoutMs: 6000 });
      }
      if (getSupabaseServerClient() && !hasHydratedFromSupabase) {
        res.set('Retry-After', '2');
        return res.status(503).json({
          error: 'The server is still loading the latest data (slow connection to the database). Please retry in a few seconds.',
          retryable: true,
          syncing: true,
        });
      }
    } catch {}
  }
  next();
});

// Database storage file path (writable /tmp on Vercel Serverless environment)
const DEFAULT_DB_FILE = path.join(__dirname, 'data', 'database.json');
const DB_PATH = process.env.BOB_DB_PATH
  ? path.resolve(process.env.BOB_DB_PATH)
  : process.env.VERCEL
    ? path.join('/tmp', 'database.json')
    : DEFAULT_DB_FILE;

// Prime writable database file in /tmp when running on Vercel
if (process.env.VERCEL && !fs.existsSync(DB_PATH) && fs.existsSync(DEFAULT_DB_FILE)) {
  try {
    fs.mkdirSync('/tmp', { recursive: true });
    fs.copyFileSync(DEFAULT_DB_FILE, DB_PATH);
  } catch (err) {
    console.warn('Could not prime /tmp database:', err.message);
  }
}

// ====================================================================
// DEFAULT SEED DATA (7 COMPUTING SUBJECTS, 4 ROUNDS, DEFAULT RULES)
// ====================================================================

const DEFAULT_DETAILS = {
  title: "BATTLE OF BRAINS",
  campusBadge: "COMSATS UNIVERSITY ISLAMABAD, VEHARI CAMPUS",
  tagline: "Challenge Your Knowledge, Test Your Intelligence, and Compete to Become the Ultimate Champion!",
  organizer: "Department of Computer Science & Information Technology",
  university: "COMSATS University Islamabad",
  venue: "Main University Auditorium & CS Computing Complex",
  defaultEventDate: "2026-11-20T09:00:00.000Z",
  registrationOpen: true,
  registrationDeadline: null,
  maxParticipants: 50,
  autoApproveRegistrations: false,
};

const DEFAULT_SUBJECTS = [
  { id: 'pf', code: 'CS-101', name: 'Programming Fundamentals', icon: 'Code2', difficulty: 'Easy', description: 'Core syntax, control flow, functions, memory pointers, dynamic arrays, and recursion.', topics: ['Variables & Operators', 'Control Structures & Loops', 'Pointers & Memory Allocation', 'Functions & Recursion'], isActive: true },
  { id: 'oop', code: 'CS-201', name: 'Object-Oriented Programming', icon: 'Boxes', difficulty: 'Moderate', description: 'Encapsulation, inheritance hierarchies, runtime polymorphism, abstract classes, operator overloading, and design patterns.', topics: ['Classes & Objects', 'Inheritance & Polymorphism', 'Abstraction & Interfaces', 'Templates & SOLID Principles'], isActive: true },
  { id: 'dsa', code: 'CS-202', name: 'Data Structures & Algorithms', icon: 'Binary', difficulty: 'Hard', description: 'Linear and non-linear data structures, trees, graphs, dynamic programming, greedy algorithms, and asymptotic complexity analysis.', topics: ['Trees, AVL & Graphs', 'Sorting & Searching', 'Dynamic Programming', 'Big-O Asymptotic Analysis'], isActive: true },
  { id: 'dbms', code: 'CS-301', name: 'Database Systems', icon: 'Database', difficulty: 'Moderate', description: 'Relational algebra, advanced SQL queries, normal forms (1NF through BCNF), indexing, transaction management, and ACID compliance.', topics: ['Relational Model & SQL', 'Normalization (1NF–BCNF)', 'Transactions & Concurrency', 'Indexing & Query Optimization'], isActive: true },
  { id: 'cn', code: 'CS-302', name: 'Computer Networks', icon: 'Network', difficulty: 'Moderate', description: 'Layered architecture (OSI & TCP/IP), subnetting, switching, routing protocols (OSPF/BGP), transport protocols, and cybersecurity foundations.', topics: ['OSI & TCP/IP Layers', 'IP Addressing & Subnetting', 'Routing & Switching', 'Network Security Protocols'], isActive: true },
  { id: 'se', code: 'CS-303', name: 'Software Engineering', icon: 'Workflow', difficulty: 'Moderate', description: 'Software lifecycle models, Agile/Scrum methodologies, architectural styles, requirement engineering, unit testing, and CI/CD pipelines.', topics: ['SDLC & Agile Frameworks', 'Design Patterns & Architecture', 'Software Testing & QA', 'CI/CD & Version Control'], isActive: true },
  { id: 'os', code: 'CS-401', name: 'Operating Systems', icon: 'Cpu', difficulty: 'Hard', description: 'Process synchronization, CPU scheduling algorithms, memory virtualization, paging, deadlock prevention, and distributed file systems.', topics: ['Processes, Threads & Concurrency', 'CPU Scheduling & Deadlocks', 'Virtual Memory & Paging', 'File Systems & I/O Subsystems'], isActive: true },
];

const DEFAULT_SCHEDULE = {
  startDate: "10/12/2026",
  startTime: "10:00 AM",
  endDate: "10/12/2026",
  endTime: "11:00 AM",
  timezone: "Asia/Karachi",
  status: "scheduled", // "scheduled" | "live" | "stopped" | "ended"
  isPublished: true,
  publishedQuestionCount: 14,
  publishedQuestionIds: [],
  subjectDistribution: {
    pf: 2,
    oop: 2,
    dsa: 2,
    dbms: 2,
    cn: 2,
    se: 2,
    os: 2
  },
  lastUpdated: new Date().toISOString()
};

const DEFAULT_ROUNDS = [
  { 
    roundNumber: 1, 
    title: 'Single Combined Grand Quiz (All 7 CS Subjects)', 
    stageBadge: 'Official Championship Round • 7 CS Subjects', 
    timeLimitSeconds: 15, 
    questionsCount: 14, 
    markingCorrect: 1.0, 
    markingNegative: 0.0, 
    qualificationRule: 'Highest overall score determines the Champion of Battle of Brains.', 
    strictRule: 'Strict 15 seconds per question. Answers will NOT be accepted after timer expires.', 
    isActive: true, 
    isCompleted: false 
  }
];

function parsePKTDateTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const cleanDate = String(dateStr).trim();
  const cleanTime = String(timeStr).trim();

  let year = 2026, month = 11, day = 28;
  const parts = cleanDate.split(/[\/\-\.]/);
  if (parts.length === 3) {
    const p0 = parseInt(parts[0], 10);
    const p1 = parseInt(parts[1], 10);
    const p2 = parseInt(parts[2], 10);

    if (parts[0].length === 4) {
      // YYYY-MM-DD or YYYY/MM/DD
      year = p0;
      month = p1;
      day = p2;
    } else if (parts[2].length === 4) {
      // DD/MM/YYYY or MM/DD/YYYY
      year = p2;
      if (p0 > 12 && p1 <= 12) {
        day = p0;
        month = p1;
      } else if (p1 > 12 && p0 <= 12) {
        month = p0;
        day = p1;
      } else {
        // Default DD/MM/YYYY
        day = p0;
        month = p1;
      }
    }
  }

  let hours = 10, minutes = 0;
  const timeMatch = cleanTime.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (timeMatch) {
    hours = parseInt(timeMatch[1], 10);
    minutes = parseInt(timeMatch[2], 10);
    const meridiem = (timeMatch[3] || '').toUpperCase();
    if (meridiem === 'PM' && hours < 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
  }

  const pad = (n) => String(n).padStart(2, '0');
  const isoStr = `${year}-${pad(month)}-${pad(day)}T${pad(hours)}:${pad(minutes)}:00+05:00`;
  const d = new Date(isoStr);
  const isValid = !isNaN(d.getTime()) && month >= 1 && month <= 12 && day >= 1 && day <= 31;

  return {
    iso: isoStr,
    timestamp: d.getTime(),
    isValid,
    day, month, year, hours, minutes
  };
}

// Every quiz the admin publishes gets its own ID. The one-attempt rule and retake approval apply
// per quiz: a student who finished an older quiz can always take a newly published one.
function getCurrentQuizId(db) {
  return (db && db.schedule && db.schedule.currentQuizId) || null;
}

// Records created before quiz IDs existed have no quizId; they belong to "no ID" (null).
function isSameQuiz(record, quizId) {
  return attemptQuizId(record) === (quizId || LEGACY_QUIZ_ID);
}

// ====================================================================
// MULTI-QUIZ ENGINE
// The admin can create any number of quizzes. Each quiz has its own questions and its own
// start / end time. Students see every quiz, take each one once while it is live, and need an
// admin-approved retake to take a quiz again (or to take one they missed).
// ====================================================================
const LEGACY_QUIZ_ID = 'QUIZ-LEGACY';
const DEFAULT_SECONDS_PER_QUESTION = 15;
const FINISHED_ATTEMPT_STATUSES = ['completed', 'timed_out', 'terminated', 'cancelled', 'disqualified'];

// Attempts/results made before quizzes had IDs belong to the legacy quiz
function attemptQuizId(record) {
  return (record && record.quizId) || LEGACY_QUIZ_ID;
}

// Retake permissions without a quizId (granted from the old round-based screen) apply to any quiz
function permissionQuizId(permission) {
  return (permission && permission.quizId) || null;
}

function getQuizSource(quiz) {
  return quiz?.questionSource === 'import' ? 'import' : 'bank';
}

function hasQuizQuestions(quiz) {
  return Boolean(
    quiz &&
    ((Array.isArray(quiz.questionIds) && quiz.questionIds.length > 0) ||
     (Array.isArray(quiz.questions) && quiz.questions.length > 0))
  );
}

function getQuizState(quiz, now = Date.now()) {
  if (!quiz) return 'ENDED';
  const startMs = quiz.startAt ? new Date(quiz.startAt).getTime() : null;
  const endMs = quiz.endAt ? new Date(quiz.endAt).getTime() : null;
  if (quiz.status === 'stopped') return 'ENDED';
  if (endMs && now >= endMs) return 'ENDED';
  if (getQuizSource(quiz) === 'import' && !hasQuizQuestions(quiz)) {
    if (!startMs || now >= startMs) return 'AWAITING_QUESTIONS';
    return 'UPCOMING';
  }
  if (quiz.status === 'live') return 'LIVE'; // started manually by the admin
  if (startMs && now >= startMs) return 'LIVE';
  return 'UPCOMING';
}

// Quiz without its questions/answers (safe to send to any client)
function publicQuiz(quiz, now = Date.now()) {
  const { questions, questionIds, ...rest } = quiz;
  const source = getQuizSource(quiz);
  const loaded = hasQuizQuestions(quiz);
  const loadedCount = (questionIds || []).length || (questions || []).length;
  const planned = Number(quiz.plannedQuestionCount) || quiz.questionCount || 0;
  return {
    ...rest,
    questionSource: source,
    hasQuestions: loaded,
    plannedQuestionCount: source === 'import' ? planned : (loadedCount || planned),
    questionCount: loaded ? loadedCount : planned,
    topics: Array.isArray(quiz.topics) ? quiz.topics : (quiz.questionSet ? [quiz.questionSet] : []),
    timePerQuestionSeconds: quiz.timePerQuestionSeconds || DEFAULT_SECONDS_PER_QUESTION,
    state: getQuizState(quiz, now),
  };
}

// One-time migration: turn the old single published quiz into the first quiz of the new list
function ensureQuizzes(db) {
  if (!db || Array.isArray(db.quizzes)) return db;
  db.quizzes = [];
  const schedule = db.schedule || {};
  const questions = Array.isArray(db.publishedQuestions) ? db.publishedQuestions : [];
  const hasAttempts = (db.attempts || []).length > 0;
  if (questions.length >= 7 && (hasAttempts || schedule.status === 'live')) {
    const createdAt = schedule.publishedAt || schedule.activatedAt || new Date().toISOString();
    db.quizzes.push({
      id: schedule.currentQuizId || LEGACY_QUIZ_ID,
      title: 'Grand Quiz',
      questionIds: questions.map((q) => q.id),
      questions,
      questionCount: questions.length,
      subjectDistribution: schedule.subjectDistribution || null,
      startAt: schedule.activatedAt || createdAt,
      endAt: null,
      status: schedule.status === 'live' ? 'live' : schedule.status === 'stopped' ? 'stopped' : 'scheduled',
      timePerQuestionSeconds: DEFAULT_SECONDS_PER_QUESTION,
      createdAt,
      createdBy: 'migration',
    });
  }
  return db;
}

function resolveAssignedQuestionsForQuiz(db, quiz) {
  if (!quiz) return [];
  const lookup = new Map();
  for (const q of [...(db.questions || []), ...(db.publishedQuestions || [])]) {
    if (q && q.id) lookup.set(q.id, q);
  }
  const attemptAllocLookup = new Map();
  for (const a of (db.attempts || [])) {
    if (attemptQuizId(a) !== quiz.id) continue;
    for (const aq of (a.allocatedQuestions || [])) {
      if (aq && aq.id && !attemptAllocLookup.has(aq.id)) {
        attemptAllocLookup.set(aq.id, aq);
      }
    }
  }

  const rawList = [];
  if (Array.isArray(quiz.questions) && quiz.questions.length > 0) {
    rawList.push(...quiz.questions);
  }
  if (Array.isArray(quiz.questionIds) && quiz.questionIds.length > 0) {
    for (const qid of quiz.questionIds) {
      const found = lookup.get(qid) || attemptAllocLookup.get(qid);
      if (found) rawList.push(found);
    }
  }

  const seen = new Set();
  const out = [];
  for (const raw of rawList) {
    if (!raw || !raw.question) continue;
    const key = raw.id || String(raw.question).trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const full = (raw.id && lookup.get(raw.id)) || raw;
    const options = Array.isArray(full.options) && full.options.length > 0
      ? full.options.map((o) => String(o || '').trim()).filter(Boolean)
      : [full.optionA, full.optionB, full.optionC, full.optionD].map((o) => String(o || '').trim()).filter(Boolean);

    let correctIndex = Number.isInteger(full.correctIndex) ? full.correctIndex : -1;
    if (correctIndex < 0 && full.correctAnswer) {
      const idx = options.findIndex((o) => o.toLowerCase() === String(full.correctAnswer).trim().toLowerCase());
      if (idx >= 0) correctIndex = idx;
      else if (/^[A-D]$/i.test(String(full.correctAnswer).trim())) {
        correctIndex = String(full.correctAnswer).trim().toUpperCase().charCodeAt(0) - 65;
      }
    }
    if (correctIndex < 0 || correctIndex >= options.length) correctIndex = 0;

    out.push({
      id: full.id || `QH-${out.length + 1}`,
      question: String(full.question || '').trim(),
      options,
      correctIndex,
      correctAnswer: options[correctIndex] || String(full.correctAnswer || ''),
      subject: full.subjectName || full.subject || quiz.subjectFilter || 'General Computer Science',
      subjectName: full.subjectName || full.subject || quiz.subjectFilter || 'General Computer Science',
      topic: full.questionSet || full.topic || quiz.questionSet || '',
      questionSet: full.questionSet || full.topic || quiz.questionSet || '',
      difficulty: full.difficulty || 'Moderate',
      explanation: full.explanation || '',
    });
  }
  return out;
}

function computeAttemptVerificationCode(studentId, quizId, attemptId) {
  const payload = `${String(studentId || '').trim().toUpperCase()}|${String(quizId || '').trim()}|${String(attemptId || '').trim()}`;
  const sig = crypto.createHmac('sha256', `${JWT_SECRET}:cert_verify`).update(payload).digest('hex');
  return `BOB-${sig.slice(0, 8).toUpperCase()}`;
}

function computeAttemptMetrics(attempt, quiz = null) {
  if (!attempt) {
    return {
      maxStreak: 0,
      durationSeconds: null,
      avgAnswerSeconds: null,
      integrityScore: 100,
      fairPlayStatus: 'VERIFIED',
      fairPlayLabel: '100% Fair-Play Verified',
      verificationCode: null,
    };
  }

  const answers = Array.isArray(attempt.answers) ? attempt.answers : [];
  let streak = 0;
  let maxStreak = 0;
  for (const ans of answers) {
    if (ans && ans.isCorrect) {
      streak += 1;
      if (streak > maxStreak) maxStreak = streak;
    } else {
      streak = 0;
    }
  }

  const startedMs = attempt.startedAt ? new Date(attempt.startedAt).getTime() : 0;
  const lastAnswerMs = answers.reduce((latest, ans) => {
    const t = ans?.submittedAt ? new Date(ans.submittedAt).getTime() : 0;
    return t > latest ? t : latest;
  }, 0);
  const finishedMs = attempt.finishedAt ? new Date(attempt.finishedAt).getTime() : lastAnswerMs;
  const durationSeconds =
    startedMs > 0 && finishedMs >= startedMs
      ? Math.max(0, Math.round((finishedMs - startedMs) / 1000))
      : null;

  const activeAnswered = answers.filter((a) => a && !a.isSkipped).length || answers.length;
  let avgAnswerSeconds = null;
  if (durationSeconds !== null && activeAnswered > 0) {
    avgAnswerSeconds = Number((durationSeconds / activeAnswered).toFixed(1));
  } else if (quiz?.timePerQuestionSeconds && activeAnswered > 0) {
    avgAnswerSeconds = Number(quiz.timePerQuestionSeconds);
  }

  const rawStatus = String(attempt.status || '').toLowerCase();
  const lockCount = Number(attempt.lockCount) || 0;
  let integrityScore = 100;
  let fairPlayStatus = 'VERIFIED';
  let fairPlayLabel = '100% Fair-Play Verified';

  if (rawStatus === 'terminated' || rawStatus === 'cancelled' || rawStatus === 'disqualified') {
    integrityScore = 0;
    fairPlayStatus = 'FLAGGED';
    fairPlayLabel = 'Rule Violation Terminated';
  } else if (lockCount > 0 || attempt.resumedByAdmin) {
    const countForScore = Math.max(1, lockCount);
    integrityScore = Math.max(40, 100 - countForScore * 20);
    fairPlayStatus = 'PROCTORED';
    fairPlayLabel = `Proctored Recovery (${countForScore} lock${countForScore > 1 ? 's' : ''})`;
  }

  const verificationCode = computeAttemptVerificationCode(
    attempt.studentId,
    attemptQuizId(attempt),
    attempt.id
  );

  return {
    maxStreak,
    durationSeconds,
    avgAnswerSeconds,
    integrityScore,
    fairPlayStatus,
    fairPlayLabel,
    verificationCode,
  };
}

function buildQuizHistoryParticipants(db, quiz, fallbackQuestionCount = 0) {
  if (!quiz) return [];
  const attempts = (db.attempts || []).filter((a) => attemptQuizId(a) === quiz.id);
  const results = (db.results || []).filter((r) => isSameQuiz(r, quiz.id));
  const byStudent = new Map();

  for (const a of attempts) {
    const sid = String(a.studentId || '').trim();
    if (!sid) continue;
    const prev = byStudent.get(sid);
    if (!prev) {
      byStudent.set(sid, { attempts: [a], result: null });
    } else {
      prev.attempts.push(a);
    }
  }
  for (const r of results) {
    const sid = String(r.studentId || '').trim();
    if (!sid) continue;
    if (!byStudent.has(sid)) {
      byStudent.set(sid, { attempts: [], result: r });
    } else if (!byStudent.get(sid).result) {
      byStudent.get(sid).result = r;
    }
  }

  const rows = [];
  for (const [sid, entry] of byStudent.entries()) {
    const p = findParticipantRecord(db, sid);
    const finished = entry.attempts
      .filter((a) => FINISHED_ATTEMPT_STATUSES.includes(a.status))
      .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
    const latest = finished[0] || entry.attempts[0] || null;
    const resultRec = entry.result;

    const answers = latest?.answers || [];
    const totalQ = latest?.allocatedQuestionIds?.length || quiz.questionCount || fallbackQuestionCount || 0;
    const score = Number((resultRec?.score ?? latest?.score ?? 0).toFixed(2));
    const correctCount = answers.filter((ans) => ans.isCorrect).length;
    const wrongCount = answers.filter(
      (ans) => !ans.isCorrect && !ans.isSkipped && ans.selectedOptionIndex !== null && ans.selectedOptionIndex !== undefined
    ).length;
    const percentage = totalQ > 0 ? Math.round((score / totalQ) * 100) : 0;

    const startedAt = latest?.startedAt || null;
    const completedAt = resultRec?.completedAt || latest?.finishedAt || null;
    const metrics = computeAttemptMetrics(latest, quiz);
    const durationSeconds = (startedAt && completedAt)
      ? Math.max(0, Math.round((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 1000))
      : metrics.durationSeconds;

    const rawStatus = latest?.status || (completedAt ? 'completed' : 'pending');
    const isCompleted = FINISHED_ATTEMPT_STATUSES.includes(rawStatus) || Boolean(completedAt);
    const statusLabel = rawStatus === 'completed'
      ? 'Completed'
      : rawStatus === 'timed_out'
        ? 'Timed Out'
        : rawStatus === 'terminated'
          ? 'Terminated'
          : rawStatus === 'in_progress'
            ? 'In Progress'
            : String(rawStatus || 'Pending');

    rows.push({
      attemptId: latest?.id || null,
      studentId: sid,
      fullName: p?.fullName || latest?.studentName || resultRec?.studentName || sid,
      email: p?.email || latest?.studentEmail || '—',
      department: p?.department || p?.degreeProgram || '—',
      semester: p?.semester || '—',
      score,
      totalQuestions: totalQ,
      correctCount,
      wrongCount,
      answeredCount: answers.length,
      percentage,
      maxStreak: metrics.maxStreak,
      avgAnswerSeconds: metrics.avgAnswerSeconds,
      integrityScore: metrics.integrityScore,
      fairPlayStatus: metrics.fairPlayStatus,
      fairPlayLabel: metrics.fairPlayLabel,
      verificationCode: metrics.verificationCode,
      status: statusLabel,
      isCompleted,
      startedAt,
      completedAt,
      durationSeconds,
      rank: 0,
      isWinner: false,
    });
  }

  rows.sort((a, b) => {
    if (a.isCompleted !== b.isCompleted) return a.isCompleted ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    if ((b.maxStreak || 0) !== (a.maxStreak || 0)) return (b.maxStreak || 0) - (a.maxStreak || 0);
    if (a.durationSeconds !== null && b.durationSeconds !== null && a.durationSeconds !== b.durationSeconds) {
      return a.durationSeconds - b.durationSeconds;
    }
    if (a.avgAnswerSeconds !== null && b.avgAnswerSeconds !== null && a.avgAnswerSeconds !== b.avgAnswerSeconds) {
      return a.avgAnswerSeconds - b.avgAnswerSeconds;
    }
    if (a.completedAt && b.completedAt) return new Date(a.completedAt) - new Date(b.completedAt);
    return a.studentId.localeCompare(b.studentId);
  });

  const finishedScorers = rows.filter((r) => r.isCompleted && r.score > 0);
  const topScore = finishedScorers.length > 0 ? finishedScorers[0].score : null;
  const topStreak = finishedScorers.length > 0 ? (finishedScorers[0].maxStreak || 0) : 0;
  const topDuration = finishedScorers.length > 0 ? finishedScorers[0].durationSeconds : null;
  rows.forEach((r, idx) => {
    r.rank = idx + 1;
    if (topScore !== null && r.isCompleted && r.score === topScore && idx === 0) {
      r.isWinner = true;
    } else if (
      topScore !== null &&
      r.isCompleted &&
      r.score === topScore &&
      (r.maxStreak || 0) === topStreak &&
      r.durationSeconds === topDuration
    ) {
      r.isWinner = true;
    }
  });

  return rows;
}

function archiveQuizToHistory(db, quiz, endedAtIso = null) {
  if (!db || !quiz || !quiz.id) return null;
  if (!Array.isArray(db.quizHistory)) db.quizHistory = [];
  const existingIdx = db.quizHistory.findIndex((h) => h && h.id === quiz.id);
  const existing = existingIdx >= 0 ? db.quizHistory[existingIdx] : null;

  const liveQuestions = resolveAssignedQuestionsForQuiz(db, quiz);
  const questions = liveQuestions.length > 0 ? liveQuestions : (existing?.questions || []);
  const liveStudents = buildQuizHistoryParticipants(db, quiz, questions.length);
  const students = liveStudents.length > 0 ? liveStudents : (existing?.students || []);
  const winners = students.filter((s) => s.isWinner);
  const completedAt = endedAtIso || quiz.endAt || existing?.completedAt || quiz.updatedAt || new Date().toISOString();

  const record = {
    id: quiz.id,
    title: quiz.title,
    completedAt,
    createdAt: quiz.createdAt || existing?.createdAt || null,
    startAt: quiz.startAt || existing?.startAt || null,
    endAt: quiz.endAt || completedAt,
    questionSource: getQuizSource(quiz),
    questionCount: questions.length || quiz.questionCount || quiz.plannedQuestionCount || 0,
    timePerQuestionSeconds: quiz.timePerQuestionSeconds || DEFAULT_SECONDS_PER_QUESTION,
    subjectFilter: quiz.subjectFilter || 'All Subjects',
    questionSet: quiz.questionSet || '',
    difficultyFilter: quiz.difficultyFilter || 'All Levels',
    audience: quiz.audience || { type: 'all' },
    ownerSubAdminId: quiz.ownerSubAdminId || null,
    createdBy: quiz.createdBy || 'ADMIN',
    students,
    winners,
    questions,
    copiedToBankAt: existing?.copiedToBankAt || null,
    archivedAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) db.quizHistory[existingIdx] = record;
  else db.quizHistory.unshift(record);

  db.quizHistory.sort((a, b) => new Date(b.completedAt || 0) - new Date(a.completedAt || 0));
  return record;
}

const sameStudentId = (a, b) => Boolean(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());

// Fisher-Yates shuffle (returns a new array)
function shuffleArray(list) {
  const out = [...(list || [])];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const cleanTextList = (value) =>
  Array.from(new Set((Array.isArray(value) ? value : []).map((v) => String(v || '').trim()).filter(Boolean)));

const ALLOWED_PROGRAM_DEPARTMENTS = ['BS Computer Science', 'BS Software Engineering'];
const ALLOWED_SEMESTERS = ['7th Semester', '8th Semester'];

function canonicalProgramDepartment(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (
    s === 'bs computer science' ||
    s === 'computer science' ||
    s === 'bscs' ||
    s === 'bs cs' ||
    s === 'bs-cs' ||
    s.includes('computer science')
  ) {
    return 'BS Computer Science';
  }
  if (
    s === 'bs software engineering' ||
    s === 'software engineering' ||
    s === 'bsse' ||
    s === 'bs se' ||
    s === 'bs-se' ||
    s.includes('software engineering')
  ) {
    return 'BS Software Engineering';
  }
  return '';
}

function normalizeAssignedDepartments(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const canon = canonicalProgramDepartment(item);
    if (canon && !out.includes(canon)) out.push(canon);
  }
  return out;
}

function normalizeAssignedSemesters(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const s = String(item || '').trim().toLowerCase();
    let canon = '';
    if (s === '7' || s === '7th' || s === '7th semester' || s.startsWith('7th')) canon = '7th Semester';
    else if (s === '8' || s === '8th' || s === '8th semester' || s.startsWith('8th')) canon = '8th Semester';
    if (canon && ALLOWED_SEMESTERS.includes(canon) && !out.includes(canon)) out.push(canon);
  }
  return out;
}

function getSubAdminScope(user) {
  if (!user || isSuperAdmin(user)) return null;
  const depts = normalizeAssignedDepartments(user.assignedDepartments);
  const sems = normalizeAssignedSemesters(user.assignedSemesters);
  if (depts.length === 0 && sems.length === 0) return null;
  return { departments: depts, semesters: sems };
}

function getScopedDepartments(user) {
  return getSubAdminScope(user);
}

function normalizeScopeInput(scopeOrDepts) {
  if (!scopeOrDepts) return null;
  if (Array.isArray(scopeOrDepts)) {
    const depts = normalizeAssignedDepartments(scopeOrDepts);
    return depts.length > 0 ? { departments: depts, semesters: [] } : null;
  }
  if (typeof scopeOrDepts === 'object') {
    const depts = normalizeAssignedDepartments(scopeOrDepts.departments);
    const sems = normalizeAssignedSemesters(scopeOrDepts.semesters);
    return depts.length > 0 || sems.length > 0 ? { departments: depts, semesters: sems } : null;
  }
  return null;
}

function formatScopeLabel(scopeOrDepts) {
  const scope = normalizeScopeInput(scopeOrDepts);
  if (!scope) return 'All Programs';
  const parts = [];
  if (scope.departments.length > 0) parts.push(scope.departments.join(' / '));
  if (scope.semesters.length > 0) parts.push(scope.semesters.join(' & '));
  return parts.join(' — ');
}

function isDepartmentInScope(deptValue, scopeOrDepts) {
  const scope = normalizeScopeInput(scopeOrDepts);
  if (!scope || scope.departments.length === 0) return true;
  const canon = canonicalProgramDepartment(deptValue);
  if (!canon) return false;
  return scope.departments.includes(canon);
}

function isParticipantInScope(participant, scopeOrDepts) {
  const scope = normalizeScopeInput(scopeOrDepts);
  if (!scope) return true;
  if (!participant) return false;
  const deptOk = scope.departments.length === 0 || isDepartmentInScope(participantDepartment(participant), scope);
  const semOk = scope.semesters.length === 0 || scope.semesters.includes(participantSemester(participant));
  return deptOk && semOk;
}

function isQuizInScope(quiz, scopeOrDepts, db) {
  const scope = normalizeScopeInput(scopeOrDepts);
  if (!scope) return true;
  if (!quiz) return false;
  const audience = quiz.audience;
  if (!audience || !audience.type || audience.type === 'all') {
    return false;
  }
  if (audience.type === 'batch') {
    const depts = normalizeAssignedDepartments(audience.departments || []);
    const sems = normalizeAssignedSemesters(audience.semesters || []);
    const deptOk = scope.departments.length === 0 || (depts.length > 0 && depts.some((d) => scope.departments.includes(d)));
    const semOk = scope.semesters.length === 0 || (sems.length > 0 && sems.some((s) => scope.semesters.includes(s)));
    return deptOk && semOk;
  }
  if (audience.type === 'students') {
    const ids = Array.isArray(audience.studentIds) ? audience.studentIds : [];
    return ids.length > 0 && ids.some((sid) => isParticipantInScope(findParticipantRecord(db, sid), scope));
  }
  return false;
}

function getUserOwnerEmails(user) {
  return [user?.email, user?.username]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
}

function isOwnedBySubAdmin(record, user) {
  if (!record || !user || user.adminLevel !== 'sub') return false;
  if (record.ownerSubAdminId && user.subAdminId && String(record.ownerSubAdminId) === String(user.subAdminId)) {
    return true;
  }
  const creator = String(record.createdBy || '').trim().toLowerCase();
  if (creator && getUserOwnerEmails(user).includes(creator)) {
    return true;
  }
  return false;
}

function isQuestionOwnedByUser(q, user) {
  if (!q) return false;
  if (isSuperAdmin(user)) return true;
  return isOwnedBySubAdmin(q, user);
}

function isSubjectOwnedByUser(subj, user) {
  if (!subj) return false;
  if (isSuperAdmin(user)) return !subj.ownerSubAdminId;
  return isOwnedBySubAdmin(subj, user);
}

function isQuizOwnedAndInScope(quiz, user, db) {
  if (!quiz) return false;
  if (isSuperAdmin(user)) return true;
  if (!isOwnedBySubAdmin(quiz, user)) return false;
  return isQuizInScope(quiz, getScopedDepartments(user), db);
}

function enforceSubAdminQuizAudience(audience, user, db) {
  const scope = getSubAdminScope(user);
  if (!scope) return { audience };

  if (audience.type === 'students') {
    const outOfScope = (audience.studentIds || []).filter(
      (sid) => !isParticipantInScope(findParticipantRecord(db, sid), scope)
    );
    if (outOfScope.length > 0) {
      return {
        error: `Access forbidden: you can only assign quizzes to students in ${formatScopeLabel(scope)}.`,
        status: 403,
      };
    }
    return { audience };
  }

  if (audience.type === 'batch') {
    let finalDepts = cleanTextList(audience.departments).map((d) => canonicalProgramDepartment(d) || d);
    if (scope.departments.length > 0) {
      if (finalDepts.length > 0) {
        const invalidDepts = finalDepts.filter((d) => !scope.departments.includes(canonicalProgramDepartment(d)));
        if (invalidDepts.length > 0) {
          return {
            error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scope)}.`,
            status: 403,
          };
        }
      } else {
        finalDepts = [...scope.departments];
      }
    }

    let finalSems = cleanTextList(audience.semesters);
    if (scope.semesters.length > 0) {
      if (finalSems.length > 0) {
        const normalizedSems = normalizeAssignedSemesters(finalSems);
        const invalidSems = finalSems.filter((s) => !scope.semesters.includes(s))
          .concat(normalizedSems.filter((s) => !scope.semesters.includes(s)));
        if (invalidSems.length > 0) {
          return {
            error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scope)}.`,
            status: 403,
          };
        }
        finalSems = normalizedSems;
      } else {
        finalSems = [...scope.semesters];
      }
    }

    return {
      audience: {
        type: 'batch',
        departments: [...new Set(finalDepts)],
        semesters: [...new Set(finalSems)],
      },
    };
  }

  // 'all' -> force batch scoped to the sub-admin's assigned department(s) & semester(s)
  return {
    audience: {
      type: 'batch',
      departments: [...scope.departments],
      semesters: [...scope.semesters],
    },
  };
}

const participantDepartment = (p) => String((p && (p.department || p.degreeProgram)) || '').trim();
const participantSemester = (p) => String((p && p.semester) || '').trim();

function findParticipantRecord(db, studentId) {
  return (db.participants || []).find((p) => sameStudentId(p.studentId, studentId)) || null;
}

// Who a quiz is assigned to:
//   { type: 'all' }                                   -> every approved student
//   { type: 'students', studentIds: [...] }           -> only the listed students
//   { type: 'batch', departments: [...], semesters: [...] } -> students matching the batch (empty list = any)
// Returns { audience } or { error }.
function normalizeQuizAudience(input, db) {
  const type = String((input && input.type) || 'all').trim().toLowerCase();
  if (type === 'students') {
    const requested = cleanTextList(input.studentIds);
    const participants = db.participants || [];
    const studentIds = [];
    const unknown = [];
    for (const sid of requested) {
      const match = participants.find((p) => sameStudentId(p.studentId, sid));
      if (match) {
        if (!studentIds.some((s) => sameStudentId(s, match.studentId))) studentIds.push(match.studentId);
      } else {
        unknown.push(sid);
      }
    }
    if (unknown.length) return { error: `Unknown student ID(s): ${unknown.slice(0, 10).join(', ')}` };
    if (!studentIds.length) return { error: 'Select at least one student to assign this quiz to.' };
    return { audience: { type: 'students', studentIds } };
  }
  if (type === 'batch') {
    const departments = cleanTextList(input.departments).map((d) => canonicalProgramDepartment(d) || d);
    const uniqueDepts = [...new Set(departments)];
    const semesters = cleanTextList(input.semesters);
    if (!uniqueDepts.length && !semesters.length) {
      return { error: 'Choose at least one department or semester for a batch quiz.' };
    }
    return { audience: { type: 'batch', departments: uniqueDepts, semesters } };
  }
  return { audience: { type: 'all' } };
}

// Is this quiz assigned to this student? Quizzes without an audience are open to everyone.
function isQuizAssignedTo(quiz, studentId, participant) {
  const audience = quiz && quiz.audience;
  if (!audience || audience.type === 'all' || !audience.type) return true;
  if (audience.type === 'students') {
    return (audience.studentIds || []).some((sid) => sameStudentId(sid, studentId));
  }
  if (audience.type === 'batch') {
    if (!participant) return false;
    const rawDept = participantDepartment(participant);
    const deptCanon = canonicalProgramDepartment(rawDept) || rawDept.toLowerCase();
    const sem = participantSemester(participant).toLowerCase();
    const deptOk = !(audience.departments || []).length || audience.departments.some((d) => {
      const dCanon = canonicalProgramDepartment(d) || String(d || '').trim().toLowerCase();
      return dCanon === deptCanon;
    });
    const semOk = !(audience.semesters || []).length || audience.semesters.some((s) => s.toLowerCase() === sem);
    return deptOk && semOk;
  }
  return true;
}

// The option order shown to the student -> original option index (for shuffled options)
function toOriginalOptionIndex(attempt, questionId, shownIndex) {
  const order = attempt && attempt.optionOrders && attempt.optionOrders[questionId];
  const idx = Number(shownIndex);
  if (Array.isArray(order) && Number.isInteger(idx) && idx >= 0 && idx < order.length) return order[idx];
  return idx;
}

// Per-student view of one quiz: what they did and what they may do next
function studentQuizView(db, quiz, studentId, now = Date.now()) {
  const state = getQuizState(quiz, now);
  const mine = (db.attempts || [])
    .filter((a) => sameStudentId(a.studentId, studentId) && attemptQuizId(a) === quiz.id)
    .sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0));
  const cancelledAttempt = mine.find((a) => a.status === 'cancelled' || a.status === 'disqualified');
  const lockedAttempt = mine.find((a) => a.status === 'locked');
  const finished = mine.filter((a) => FINISHED_ATTEMPT_STATUSES.includes(a.status));
  const inProgress = mine.find((a) => a.status === 'in_progress' && new Date(a.expiresAt).getTime() > now);

  const perms = (db.retakePermissions || []).filter((p) => sameStudentId(p.studentId, studentId) && p.status === 'GRANTED');
  const needsRetake = finished.length > 0 || state === 'ENDED';
  const hasRetakePermission = !cancelledAttempt && !lockedAttempt && needsRetake && (
    perms.some((p) => permissionQuizId(p) === quiz.id) || perms.some((p) => !permissionQuizId(p))
  );

  const latestRequest = (db.retakeRequests || [])
    .filter((r) => sameStudentId(r.studentId, studentId) && r.quizId === quiz.id)
    .sort((a, b) => new Date(b.requestedAt || 0) - new Date(a.requestedAt || 0))[0] || null;

  const myStatus = cancelledAttempt
    ? 'CANCELLED'
    : lockedAttempt
      ? 'LOCKED'
      : inProgress
        ? 'IN_PROGRESS'
        : finished.length > 0
          ? 'ATTEMPTED'
          : state === 'ENDED'
            ? 'MISSED'
            : state === 'AWAITING_QUESTIONS'
              ? 'AWAITING_QUESTIONS'
              : state === 'LIVE'
                ? 'AVAILABLE'
                : 'UPCOMING';

  const canStart = !cancelledAttempt && !lockedAttempt && state !== 'UPCOMING' && state !== 'AWAITING_QUESTIONS' &&
    hasQuizQuestions(quiz) &&
    Boolean(inProgress || hasRetakePermission || (state === 'LIVE' && finished.length === 0));
  const canRequestRetake = !cancelledAttempt && !lockedAttempt && (myStatus === 'ATTEMPTED' || myStatus === 'MISSED') && !hasRetakePermission &&
    !(latestRequest && latestRequest.status === 'PENDING');
  const scores = finished.map((a) => Number(a.score) || 0);
  // Students never see who else a quiz is assigned to
  const { audience: _audience, ...quizInfo } = publicQuiz(quiz, now);

  return {
    ...quizInfo,
    myStatus,
    isCancelled: Boolean(cancelledAttempt),
    isLockedPendingAdmin: Boolean(lockedAttempt),
    lockedAttemptId: lockedAttempt ? lockedAttempt.id : null,
    lockReason: cancelledAttempt?.terminationReason || lockedAttempt?.lockReason || null,
    attemptsCount: finished.length,
    lastScore: finished.length ? Number(finished[0].score) || 0 : null,
    bestScore: scores.length ? Math.max(...scores) : null,
    lastFinishedAt: finished.length ? finished[0].finishedAt || null : null,
    lastAttemptStatus: finished.length ? finished[0].status : null,
    hasRetakePermission,
    canStart,
    canRequestRetake,
    retakeRequest: latestRequest
      ? {
          id: latestRequest.id,
          status: latestRequest.status,
          reason: latestRequest.reason,
          adminNote: latestRequest.adminNote || '',
          requestedAt: latestRequest.requestedAt,
          decidedAt: latestRequest.decidedAt || null,
        }
      : null,
  };
}

const QUIZ_STATE_ORDER = { LIVE: 0, AWAITING_QUESTIONS: 1, UPCOMING: 2, ENDED: 3 };
function sortQuizzesForDisplay(list) {
  return list.sort((a, b) => {
    const s = (QUIZ_STATE_ORDER[a.state] ?? 3) - (QUIZ_STATE_ORDER[b.state] ?? 3);
    if (s !== 0) return s;
    if (a.state === 'UPCOMING') return new Date(a.startAt || 8.64e15) - new Date(b.startAt || 8.64e15);
    return new Date(b.startAt || b.createdAt || 0) - new Date(a.startAt || a.createdAt || 0);
  });
}

// Quiz shown on the leaderboard by default: the most recent quiz anyone has finished
function defaultLeaderboardQuizId(db) {
  const finishedQuizIds = new Set(
    (db.attempts || []).filter((a) => FINISHED_ATTEMPT_STATUSES.includes(a.status)).map(attemptQuizId)
  );
  const quizzes = [...(db.quizzes || [])].sort(
    (a, b) => new Date(b.startAt || b.createdAt || 0) - new Date(a.startAt || a.createdAt || 0)
  );
  const withResults = quizzes.find((q) => finishedQuizIds.has(q.id));
  if (withResults) return withResults.id;
  if (quizzes[0]) return quizzes[0].id;
  return getCurrentQuizId(db);
}

function parseQuizDate(value) {
  if (value === undefined || value === null || value === '') return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined; // undefined = invalid
}

function getCompetitionAccessStatus(db) {
  const schedule = db.schedule || DEFAULT_SCHEDULE;

  // Auto-populate published questions if missing (do not resurrect defaults if intentionally cleared)
  if (!Array.isArray(db.publishedQuestions) || db.publishedQuestions.length === 0) {
    const srcQuestions = Array.isArray(db.questions) ? db.questions : SEED_QUESTIONS;
    db.publishedQuestions = srcQuestions.slice(0, 14);
    schedule.isPublished = db.publishedQuestions.length > 0;
    schedule.publishedQuestionCount = db.publishedQuestions.length;
  }

  const isActivated = schedule.status === "live";
  const isStopped = schedule.status === "stopped";

  let state = "NOT_STARTED";
  let lockReason = "";
  let message = "";

  if (isStopped) {
    state = "STOPPED";
    lockReason = "Competition has been halted by the administrator.";
    message = lockReason;
  } else if (!isActivated) {
    state = "NOT_ACTIVATED";
    lockReason = "Competition is currently not active. Waiting for administrator to activate.";
    message = lockReason;
  } else {
    // ADMIN ACTIVATION = QUIZ IS LIVE IMMEDIATELY FOR ALL STUDENTS (NO TIME CONSTRAINTS)
    state = "LIVE";
    lockReason = "";
    message = "Competition is currently LIVE! Eligible students can now begin their quiz.";
  }

  const isLive = state === "LIVE";

  return {
    state,
    isLive,
    isOver: state === "STOPPED",
    isPublished: true,
    isActivated,
    lockReason,
    message,
    currentTimeMs: Date.now(),
    publishedQuestionCount: (db.publishedQuestions || []).length,
    schedule: {
      ...schedule,
      isPublished: true,
      status: schedule.status || (isLive ? 'live' : 'not_activated')
    }
  };
}

function questionMatchesSubject(q, targetSubject) {
  if (!q) return false;
  const targetObj = typeof targetSubject === 'string'
    ? { id: targetSubject, name: targetSubject }
    : (targetSubject || {});
  const sId = String(targetObj.id || '').toLowerCase().trim();
  const sName = String(targetObj.name || '').toLowerCase().trim();
  const sCode = String(targetObj.code || '').toLowerCase().trim();

  const qSid = String(q.subjectId || '').toLowerCase().trim();
  const qSName = String(q.subjectName || q.subject || '').toLowerCase().trim();

  if (sId && qSid && qSid === sId) return true;
  if (sName && qSName && qSName === sName) return true;
  if (sCode && qSid && qSid === sCode) return true;

  // Legacy fallback for default 7 CS subjects ONLY for questions that have no subjectId
  if (!qSid) {
    switch (sId) {
      case 'pf':
        return !qSName.includes('object') && !qSName.includes('oop') &&
          (qSName.includes('programming') || qSName.includes('fundamental'));
      case 'oop':
        return qSName.includes('object') || qSName.includes('oop');
      case 'dsa':
        return qSName.includes('data structure') || qSName.includes('algorithm');
      case 'dbms':
        return qSName.includes('database');
      case 'cn':
        return qSName.includes('network');
      case 'se':
        return qSName.includes('software');
      case 'os':
        return qSName.includes('operating');
      default:
        return false;
    }
  }

  return false;
}

function calculateSubjectDistribution(totalCount, subjects, availableQuestions) {
  const count = Number(totalCount);

  let activeSubjects = Array.isArray(subjects)
    ? subjects.filter((s) => s && s.isActive !== false && (s.name || s.id))
    : [];

  // Fallback: derive unique subjects directly from available questions if subjects catalog is empty
  if (activeSubjects.length === 0 && Array.isArray(availableQuestions) && availableQuestions.length > 0) {
    const seen = new Set();
    for (const q of availableQuestions) {
      const name = String(q?.subjectName || q?.subject || '').trim();
      const key = name.toLowerCase();
      if (name && !seen.has(key)) {
        seen.add(key);
        activeSubjects.push({
          id: q.subjectId || key.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `subj_${seen.size}`,
          name,
        });
      }
    }
  }

  if (activeSubjects.length === 0) {
    return {
      isValid: false,
      error: 'No active subjects or questions found. Please add at least one subject and questions first.',
      subjectBreakdown: {},
      targetDistribution: {},
    };
  }

  // Keep only subjects that actually have >= 1 active question so empty/0-question subjects (like AI) never block quiz creation
  const populatedSubjects = activeSubjects.filter((subj) =>
    (availableQuestions || []).some((q) => q && q.id && questionMatchesSubject(q, subj))
  );

  const effectiveSubjects = populatedSubjects.length > 0 ? populatedSubjects : activeSubjects;
  if (effectiveSubjects.length === 0 || !availableQuestions || availableQuestions.length === 0) {
    return {
      isValid: false,
      error: 'No questions available in the Question Bank. Please add questions first.',
      subjectBreakdown: {},
      targetDistribution: {},
    };
  }

  if (!count || count < 1) {
    return {
      isValid: false,
      error: 'Please enter at least 1 question.',
      subjectBreakdown: {},
      targetDistribution: {},
    };
  }

  const subjectsToUse = count < effectiveSubjects.length
    ? effectiveSubjects.slice(0, count)
    : effectiveSubjects;

  const subjectCount = subjectsToUse.length;
  const baseCount = Math.floor(count / subjectCount);
  const remainder = count % subjectCount;

  const targetDistribution = {};
  const actualSelection = [];
  const subjectBreakdown = {};
  const usedIds = new Set();

  for (let i = 0; i < subjectCount; i++) {
    const subj = subjectsToUse[i];
    const sId = subj.id || String(subj.name || `subj_${i}`).toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const sName = subj.name || sId;
    const needed = baseCount + (i < remainder ? 1 : 0);
    targetDistribution[sId] = needed;

    const subjectQuestions = (availableQuestions || []).filter(
      (q) => q && q.id && !usedIds.has(q.id) && questionMatchesSubject(q, subj)
    );

    const take = Math.min(needed, subjectQuestions.length);
    subjectBreakdown[sId] = {
      name: sName,
      required: needed,
      available: subjectQuestions.length,
      hasEnough: subjectQuestions.length >= needed
    };

    const picked = subjectQuestions.slice(0, take);
    picked.forEach((q) => usedIds.add(q.id));
    actualSelection.push(...picked);
  }

  // Top up any shortfall from remaining available questions across populated subjects
  if (actualSelection.length < count) {
    const remainingPool = (availableQuestions || []).filter((q) => q && q.id && !usedIds.has(q.id));
    for (const q of remainingPool) {
      if (actualSelection.length >= count) break;
      usedIds.add(q.id);
      actualSelection.push(q);
    }
  }

  if (actualSelection.length < count) {
    return {
      isValid: false,
      error: `Only ${actualSelection.length} total question(s) are available across your active subjects, but ${count} requested.`,
      subjectBreakdown,
      targetDistribution
    };
  }

  return {
    isValid: true,
    targetDistribution,
    subjectBreakdown,
    selectedQuestions: actualSelection,
    totalSelected: actualSelection.length
  };
}

const DEFAULT_RULES = {
  generalRules: [
    { title: "Individual Participation Only", description: "Each participant competes as an individual (solo competitor). Group entries, pairs, or team collaborations are strictly not allowed.", icon: "User" },
    { title: "Mandatory Student Identification", description: "All participants must carry their original, valid University Student ID cards. Verification will take place at the reception registration desk.", icon: "IdCard" },
    { title: "Prohibited Electronic Devices", description: "Mobile phones, smartwatches, programmable calculators, Bluetooth devices, and external notes are strictly prohibited inside the competition arena.", icon: "PhoneOff" },
    { title: "Anti-Cheating & Integrity", description: "Cheating, prompting from the audience, unauthorized side discussions, or unfair means will lead to immediate and irreversible disqualification.", icon: "ShieldAlert" },
    { title: "Finality of Organizer Decisions", description: "The official jury and panel of judges' decisions regarding points, timing, buzzer logs, and disputes are final and binding on all participants.", icon: "Gavel" },
    { title: "Punctuality & Reporting", description: "Participants must report to the competition venue at least 10 minutes before the scheduled start time. Late arrivals forfeit their slot without exception.", icon: "Clock" },
  ],
  tieBreakerRules: [
    { step: "Phase 1", title: "Standard Tie-Breaker (2 Extra Questions)", description: "If two or more participants finish with equal scores in any qualifying round, 2 additional tie-breaker questions will be asked from each tied candidate." },
    { step: "Phase 2", title: "Decisive Sudden-Death Buzzer", description: "If participants remain tied after 2 additional questions, one decisive sudden-death buzzer question will be posed. The first candidate to buzz and answer correctly wins immediately." },
    { step: "Critical Clause", title: "Buzzer Penalty in Sudden-Death", description: "If the first participant buzzes and answers incorrectly during sudden-death, the opposing tied candidate is automatically awarded the qualification slot." },
  ],
  disqualificationRules: [
    { reason: "Using Phones or External Help", severity: "Immediate Disqualification & University Disciplinary Notification", description: "Any participant found consulting a phone, wearable smart tech, internet search, or audience member will be disqualified instantly." },
    { reason: "Misbehaving with Judges or Organizers", severity: "Immediate Disqualification & Event Ban", description: "Disrespectful conduct, aggressive arguments with referees, or inappropriate language towards fellow participants will result in immediate eviction." },
    { reason: "Pressing the Buzzer Repeatedly without Reason", severity: "Official Warning, Followed by Point Deductions & Disqualification", description: "Frivolous, premature, or spam buzzer clicks intended to distract opponents or game the hardware will incur -1 point and potential disqualification." },
    { reason: "Intentionally Delaying the Rounds", severity: "Forfeit of Current Round Turn", description: "Unreasonable stalls, refusal to answer within designated clock ticks, or disruptive stalling tactics will result in turn forfeiture." },
  ],
};

const SEED_QUESTIONS = [
  // Round 1 - Screening MCQs
  {
    id: "Q1-01",
    subjectId: "dsa",
    subjectName: "Data Structures & Algorithms",
    roundNumber: 1,
    difficulty: "Hard",
    question: "What is the worst-case time complexity of searching for an element in a balanced Binary Search Tree (AVL Tree) with n nodes?",
    options: ["O(1)", "O(log n)", "O(n)", "O(n log n)"],
    correct: 1,
    explanation: "A balanced BST like an AVL tree maintains a maximum height of O(log n), ensuring searches take at most O(log n) comparisons in the worst case.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q1-02",
    subjectId: "oop",
    subjectName: "Object-Oriented Programming",
    roundNumber: 1,
    difficulty: "Moderate",
    question: "In C++ or Java, which concept allows a subclass to provide a specific implementation of a method that is already provided by its superclass?",
    options: ["Method Overloading", "Method Overriding", "Data Encapsulation", "Multiple Inheritance"],
    correct: 1,
    explanation: "Method Overriding occurs when a child class provides a new implementation of an inherited virtual or abstract method with identical signature.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q1-03",
    subjectId: "dbms",
    subjectName: "Database Systems",
    roundNumber: 1,
    difficulty: "Moderate",
    question: "Which normal form requires removing transitive dependencies of non-prime attributes on candidate keys?",
    options: ["First Normal Form (1NF)", "Second Normal Form (2NF)", "Third Normal Form (3NF)", "Boyce-Codd Normal Form (BCNF)"],
    correct: 2,
    explanation: "3NF is satisfied if the relation is in 2NF and every non-prime attribute is non-transitively dependent on candidate keys.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q1-04",
    subjectId: "cn",
    subjectName: "Computer Networks",
    roundNumber: 1,
    difficulty: "Moderate",
    question: "At which layer of the OSI model does the Address Resolution Protocol (ARP) primarily operate to map IP addresses to MAC addresses?",
    options: ["Transport Layer", "Data Link / Network Interface", "Application Layer", "Session Layer"],
    correct: 1,
    explanation: "ARP functions at the boundary between Network Layer (Layer 3) and Data Link Layer (Layer 2) to resolve 32-bit IPv4 addresses into 48-bit physical MAC addresses.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q1-05",
    subjectId: "os",
    subjectName: "Operating Systems",
    roundNumber: 1,
    difficulty: "Hard",
    question: "Which condition is NOT one of Coffman's four necessary conditions for a system deadlock to occur?",
    options: ["Mutual Exclusion", "Hold and Wait", "Preemption Allowed", "Circular Wait"],
    correct: 2,
    explanation: "For deadlock to occur, resources must be non-preemptive. If preemption is allowed, deadlock cannot form.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q1-06",
    subjectId: "pf",
    subjectName: "Programming Fundamentals",
    roundNumber: 1,
    difficulty: "Easy",
    question: "Which operator in C/C++ is used to obtain the memory address of a variable?",
    options: ["*", "&", "->", "%"],
    correct: 1,
    explanation: "The ampersand (&) operator is the address-of operator in C and C++.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q1-07",
    subjectId: "se",
    subjectName: "Software Engineering",
    roundNumber: 1,
    difficulty: "Moderate",
    question: "Which architectural design pattern separates internal representations of information from the ways that information is presented to and accepted from the user?",
    options: ["Singleton", "Model-View-Controller (MVC)", "Adapter", "Abstract Factory"],
    correct: 1,
    explanation: "MVC isolates application logic from user interface presentation layer.",
    version: 1,
    isActive: true,
  },

  // Round 2 - Core CS Concepts
  {
    id: "Q2-01",
    subjectId: "dsa",
    subjectName: "Data Structures & Algorithms",
    roundNumber: 2,
    difficulty: "Hard",
    question: "What is the optimal average-case time complexity of the QuickSort algorithm with random pivot selection?",
    options: ["O(n)", "O(n log n)", "O(n^2)", "O(log n)"],
    correct: 1,
    explanation: "QuickSort achieves O(n log n) expected time with randomized pivot selection.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q2-02",
    subjectId: "os",
    subjectName: "Operating Systems",
    roundNumber: 2,
    difficulty: "Hard",
    question: "In Virtual Memory management, what phenomenon occurs when excessive page faults lead to the operating system spending more time paging than executing instructions?",
    options: ["Starvation", "Belady's Anomaly", "Thrashing", "Deadlock"],
    correct: 2,
    explanation: "Thrashing occurs when high paging activity collapses effective CPU utilization.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q2-03",
    subjectId: "dbms",
    subjectName: "Database Systems",
    roundNumber: 2,
    difficulty: "Hard",
    question: "Which isolation level in ANSI SQL prevents dirty reads and non-repeatable reads, but still permits phantom reads?",
    options: ["Read Uncommitted", "Read Committed", "Repeatable Read", "Serializable"],
    correct: 2,
    explanation: "Repeatable Read prevents dirty and non-repeatable reads, but phantom rows can still occur.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q2-04",
    subjectId: "cn",
    subjectName: "Computer Networks",
    roundNumber: 2,
    difficulty: "Moderate",
    question: "How many usable host IP addresses are available in a subnet with CIDR prefix /27?",
    options: ["32", "30", "16", "28"],
    correct: 1,
    explanation: "2^(32 - 27) = 32 total addresses. Subtracting network and broadcast addresses yields 30 usable hosts.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q2-05",
    subjectId: "oop",
    subjectName: "Object-Oriented Programming",
    roundNumber: 2,
    difficulty: "Moderate",
    question: "Which SOLID principle asserts that high-level modules should not depend on low-level modules, but both should depend on abstractions?",
    options: ["Single Responsibility Principle", "Open/Closed Principle", "Liskov Substitution Principle", "Dependency Inversion Principle"],
    correct: 3,
    explanation: "Dependency Inversion states that abstractions should not depend upon details; details depend on abstractions.",
    version: 1,
    isActive: true,
  },

  // Round 3 - Rapid Fire Questions
  {
    id: "Q3-01",
    subjectId: "pf",
    subjectName: "Programming Fundamentals",
    roundNumber: 3,
    difficulty: "Easy",
    question: "What operator is used in C to dereference a pointer variable?",
    options: ["&", "*", "->", "."],
    correct: 1,
    explanation: "The asterisk (*) dereferences a pointer to access its targeted value.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q3-02",
    subjectId: "se",
    subjectName: "Software Engineering",
    roundNumber: 3,
    difficulty: "Easy",
    question: "In Agile Scrum methodology, what is the standard recommended duration of a Sprint?",
    options: ["1 to 4 Weeks", "6 Months", "1 Day", "1 Year"],
    correct: 0,
    explanation: "Scrum guidelines designate sprint lengths between one and four weeks.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q3-03",
    subjectId: "dsa",
    subjectName: "Data Structures & Algorithms",
    roundNumber: 3,
    difficulty: "Moderate",
    question: "Which data structure follows the Last-In First-Out (LIFO) operational principle?",
    options: ["Queue", "Stack", "Binary Heap", "Hash Table"],
    correct: 1,
    explanation: "A Stack operates on a LIFO discipline.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q3-04",
    subjectId: "cn",
    subjectName: "Computer Networks",
    roundNumber: 3,
    difficulty: "Moderate",
    question: "What is the standard port number assigned to HTTPS web traffic?",
    options: ["80", "443", "22", "8080"],
    correct: 1,
    explanation: "HTTPS utilizes TCP port 443.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q3-05",
    subjectId: "dbms",
    subjectName: "Database Systems",
    roundNumber: 3,
    difficulty: "Easy",
    question: "Which SQL clause is used to eliminate duplicate rows from a query result set?",
    options: ["UNIQUE", "DISTINCT", "DIFFERENT", "FILTER"],
    correct: 1,
    explanation: "SELECT DISTINCT removes duplicate tuples.",
    version: 1,
    isActive: true,
  },

  // Round 4 - Buzzer Championship Deciders
  {
    id: "Q4-01",
    subjectId: "dsa",
    subjectName: "Data Structures & Algorithms",
    roundNumber: 4,
    difficulty: "Hard",
    question: "Which graph traversal algorithm uses a First-In-First-Out (FIFO) queue to explore vertex frontiers?",
    options: ["Depth First Search (DFS)", "Breadth First Search (BFS)", "Dijkstra Algorithm", "Kruskal Algorithm"],
    correct: 1,
    explanation: "BFS explores level by level using a FIFO queue.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q4-02",
    subjectId: "os",
    subjectName: "Operating Systems",
    roundNumber: 4,
    difficulty: "Hard",
    question: "What is the primary advantage of multi-level feedback queue CPU scheduling over simple round robin?",
    options: ["Guaranteed zero wait time", "Dynamically adjusts priority based on CPU burst history", "Eliminates need for timer interrupts", "Requires no memory"],
    correct: 1,
    explanation: "MLFQ prioritizes I/O bound interactive jobs while penalizing CPU-heavy compute processes.",
    version: 1,
    isActive: true,
  },
  {
    id: "Q4-03",
    subjectId: "se",
    subjectName: "Software Engineering",
    roundNumber: 4,
    difficulty: "Hard",
    question: "In software testing, what term describes tests that ensure recent code modifications have not broken pre-existing functionality?",
    options: ["Smoke Testing", "Regression Testing", "Stress Testing", "Usability Testing"],
    correct: 1,
    explanation: "Regression testing validates that existing functionality remains intact after updates.",
    version: 1,
    isActive: true,
  },
  // Tie-Breaker Questions
  {
    id: "TB-01",
    subjectId: "dsa",
    subjectName: "Data Structures & Algorithms",
    roundNumber: 1,
    difficulty: "Hard",
    isTieBreaker: true,
    question: "What is the time complexity of building a Binary Heap from an arbitrary array of n elements using Floyd's build-heap algorithm?",
    options: ["O(n log n)", "O(n)", "O(n^2)", "O(log n)"],
    correct: 1,
    explanation: "Floyd's bottom-up build-heap algorithm constructs a valid heap in linear O(n) time.",
    version: 1,
    isActive: true,
  },
  {
    id: "TB-02",
    subjectId: "cn",
    subjectName: "Computer Networks",
    roundNumber: 1,
    difficulty: "Hard",
    isTieBreaker: true,
    question: "In TCP congestion control, which phase occurs immediately when packet loss is detected via triple duplicate ACKs?",
    options: ["Slow Start", "Fast Recovery", "Exponential Backoff", "Congestion Avoidance Reset"],
    correct: 1,
    explanation: "In TCP Reno/NewReno, three duplicate ACKs trigger Fast Retransmit and Fast Recovery.",
    version: 1,
    isActive: true,
  },
];

// Initial registered students for verification
const INITIAL_PARTICIPANTS = [
  {
    id: "BOB-2026-101",
    fullName: "Hamza Tariq",
    studentId: "FA21-BCS-042",
    universityName: "COMSATS University Islamabad",
    campus: "Islamabad Campus",
    region: "Federal Capital",
    email: "hamza.tariq@student.comsats.edu.pk",
    phone: "+92 300 1234567",
    department: "Computer Science",
    degreeProgram: "BS Computer Science",
    semester: "6th Semester",
    passwordHash: bcrypt.hashSync("Student@123", 8),
    registrationStatus: "Approved",
    role: "Participant",
    registeredAt: "2026-11-01T10:00:00.000Z",
    rulesAccepted: true,
  },
  {
    id: "BOB-2026-102",
    fullName: "Fatima Noor",
    studentId: "SP22-BSE-019",
    universityName: "COMSATS University Islamabad",
    campus: "Islamabad Campus",
    region: "Federal Capital",
    email: "fatima.noor@student.comsats.edu.pk",
    phone: "+92 301 2345678",
    department: "Software Engineering",
    degreeProgram: "BS Software Engineering",
    semester: "4th Semester",
    passwordHash: bcrypt.hashSync("Student@123", 8),
    registrationStatus: "Approved",
    role: "Participant",
    registeredAt: "2026-11-01T11:30:00.000Z",
    rulesAccepted: true,
  },
  {
    id: "BOB-2026-103",
    fullName: "Muhammad Bilal",
    studentId: "FA22-BAI-088",
    universityName: "COMSATS University Islamabad",
    campus: "Islamabad Campus",
    region: "Federal Capital",
    email: "bilal.ai@student.comsats.edu.pk",
    phone: "+92 302 3456789",
    department: "Artificial Intelligence",
    degreeProgram: "BS Artificial Intelligence",
    semester: "4th Semester",
    passwordHash: bcrypt.hashSync("Student@123", 8),
    registrationStatus: "Approved",
    role: "Participant",
    registeredAt: "2026-11-02T09:15:00.000Z",
    rulesAccepted: true,
  },
  {
    id: "BOB-2026-104",
    fullName: "Ayesha Khan",
    studentId: "SP23-BCS-055",
    universityName: "COMSATS University Islamabad",
    campus: "Islamabad Campus",
    region: "Federal Capital",
    email: "ayesha.k@student.comsats.edu.pk",
    phone: "+92 303 9876543",
    department: "Computer Science",
    degreeProgram: "BS Computer Science",
    semester: "2nd Semester",
    passwordHash: bcrypt.hashSync("Student@123", 8),
    registrationStatus: "Approved",
    role: "Participant",
    registeredAt: "2026-11-02T14:20:00.000Z",
    rulesAccepted: true,
  },
  {
    id: "BOB-2026-105",
    fullName: "Zainab Malik",
    studentId: "FA23-BCY-012",
    universityName: "COMSATS University Islamabad",
    campus: "Islamabad Campus",
    region: "Federal Capital",
    email: "zainab.m@student.comsats.edu.pk",
    phone: "+92 304 5556677",
    department: "Cyber Security",
    degreeProgram: "BS Cyber Security",
    semester: "3rd Semester",
    passwordHash: bcrypt.hashSync("Student@123", 8),
    registrationStatus: "Pending",
    role: "Participant",
    registeredAt: "2026-11-03T08:45:00.000Z",
    rulesAccepted: true,
  }
];

// Initial announcements
const INITIAL_ANNOUNCEMENTS = [
  {
    id: "ANN-01",
    title: "Battle of Brains 2026 Official Schedule Released",
    content: "Welcome all registered participants! Screening Round (Round 1) starts promptly in the Main University Auditorium. All students must bring physical student IDs.",
    category: "Schedule",
    isPublished: true,
    createdAt: "2026-11-03T10:00:00.000Z",
  },
  {
    id: "ANN-02",
    title: "Strict Anti-Cheating & Individual Code of Conduct",
    content: "Notice: Smartwatches, phones, and peripheral gadgets are strictly forbidden. Infractions will trigger instant disqualification and referral to the University Disciplinary Committee.",
    category: "Regulations",
    isPublished: true,
    createdAt: "2026-11-04T12:00:00.000Z",
  }
];

// ====================================================================
// PERSISTENCE ENGINE (JSON with In-Memory Master Cache & Concurrency Mutex)
// ====================================================================

let cachedDB = null;
let dbMutex = Promise.resolve();

function withDBLock(fn) {
  const next = dbMutex.then(async () => {
    return await fn();
  });
  dbMutex = next.catch(() => {});
  return next;
}

const ROUND_LABELS = {
  1: 'Round 1 (MCQs)',
  2: 'Round 2 (Core Concepts)',
  3: 'Round 3 (Rapid Fire)',
  4: 'Round 4 (Buzzer Round)',
};

function normalizeDifficultyLabel(diff) {
  const raw = String(diff || 'Moderate').trim();
  const low = raw.toLowerCase();
  if (low === 'easy') return 'Easy';
  if (low === 'moderate' || low === 'medium' || low === 'intermediate') return 'Moderate';
  if (low === 'advance' || low === 'advanced') return 'Advance';
  if (low === 'hard') return 'Hard';
  return raw || 'Moderate';
}

function normalizeQuestion(q, fallbackIdx = 0) {
  if (!q) return null;
  const options = Array.isArray(q.options) && q.options.length >= 2
    ? q.options
    : [q.optionA, q.optionB, q.optionC, q.optionD].filter(Boolean);

  let correctIndex = 0;
  if (q.correct !== undefined) {
    correctIndex = Number(q.correct);
  } else if (q.correctOption) {
    const map = { A: 0, B: 1, C: 2, D: 3 };
    correctIndex = map[String(q.correctOption).toUpperCase()] || 0;
  }

  let roundNum = Number(q.roundNumber);
  if (!roundNum && q.round) {
    const rStr = String(q.round);
    if (rStr.includes('1')) roundNum = 1;
    else if (rStr.includes('2')) roundNum = 2;
    else if (rStr.includes('3')) roundNum = 3;
    else if (rStr.includes('4')) roundNum = 4;
    else roundNum = 1;
  }
  if (!roundNum) roundNum = 1;

  const subjectLabel = String(q.subjectName || q.subject || 'General Computer Science').trim();
  const roundLabel = String(q.round || ROUND_LABELS[roundNum] || `Round ${roundNum}`).trim();
  const qSet = String(q.questionSet || q.topic || q.set || '').trim();
  const safeOpts = options.length >= 2 ? options : ['Option A', 'Option B'];

  return {
    id: q.id || `Q-NORM-${fallbackIdx}-${Date.now()}`,
    subjectId: q.subjectId || subjectLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'cs',
    subjectName: subjectLabel,
    subject: subjectLabel,
    topic: qSet,
    questionSet: qSet,
    roundNumber: roundNum,
    round: roundLabel,
    difficulty: normalizeDifficultyLabel(q.difficulty),
    question: q.question || '',
    options: safeOpts,
    optionA: q.optionA || safeOpts[0] || '',
    optionB: q.optionB || safeOpts[1] || '',
    optionC: q.optionC || safeOpts[2] || '',
    optionD: q.optionD || safeOpts[3] || '',
    correct: correctIndex,
    correctOption: ['A', 'B', 'C', 'D'][correctIndex] || 'A',
    explanation: q.explanation || '',
    isTieBreaker: Boolean(q.isTieBreaker),
    version: q.version || 1,
    isActive: q.isActive !== false,
    ...(q.ownerSubAdminId ? { ownerSubAdminId: q.ownerSubAdminId } : {}),
    ...(q.createdBy ? { createdBy: q.createdBy } : {}),
    ...(q.createdAt ? { createdAt: q.createdAt } : {}),
    ...(q.updatedAt ? { updatedAt: q.updatedAt } : {}),
  };
}

function loadDBFromDisk() {
  try {
    if (!fs.existsSync(DB_PATH)) {
      if (fs.existsSync(DEFAULT_DB_FILE)) {
        try {
          fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
          fs.copyFileSync(DEFAULT_DB_FILE, DB_PATH);
          const data = fs.readFileSync(DB_PATH, 'utf8');
          return JSON.parse(data);
        } catch {}
      }
      const initialData = {
        adminPasswordHash: bcrypt.hashSync('admin123', 8),
        details: DEFAULT_DETAILS,
        subjects: DEFAULT_SUBJECTS,
        rounds: DEFAULT_ROUNDS,
        rules: DEFAULT_RULES,
        participants: INITIAL_PARTICIPANTS,
        questions: SEED_QUESTIONS,
        questionVersions: [],
        attempts: [],
        scoringEvents: [],
        buzzerEvents: [],
        announcements: INITIAL_ANNOUNCEMENTS,
        notifications: [],
        adminRegistrationNotifications: [],
        results: [],
        auditLogs: [
          {
            id: "LOG-INIT",
            actor: "System Initializer",
            action: "DATABASE_INITIALIZATION",
            targetType: "system",
            targetId: "root",
            details: { message: "Battle of Brains 2026 tournament database primed." },
            timestamp: new Date().toISOString(),
          }
        ],
        buzzerState: {
          round: 4,
          activeQuestionIndex: 0,
          lockedStudentId: null,
          lockedStudentName: null,
          buzzTimestamp: null,
          deadlineTimestamp: null,
          status: "idle", // 'idle', 'buzzed', 'adjudicated'
        },
        rapidFireState: {
          activeStudentId: null,
          activeStudentName: null,
          startedAt: null,
          expiresAt: null,
          currentQuestionIndex: 0,
          correctCount: 0,
          incorrectCount: 0,
          skippedCount: 0,
          status: "idle", // 'idle', 'running', 'finished'
        }
      };
      fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
      fs.writeFileSync(DB_PATH, JSON.stringify(initialData, null, 2), 'utf8');
      return initialData;
    }
    const data = fs.readFileSync(DB_PATH, 'utf8');
    return normalizeDB(JSON.parse(data));
  } catch (err) {
    console.error('Error reading DB:', err);
    return normalizeDB({
      adminPasswordHash: bcrypt.hashSync('admin123', 8),
      details: DEFAULT_DETAILS,
      subjects: DEFAULT_SUBJECTS,
      rules: DEFAULT_RULES,
      participants: INITIAL_PARTICIPANTS,
      questions: SEED_QUESTIONS,
    });
  }
}

// Ensure all required collections exist and questions are normalized
function normalizeDB(parsed) {
    const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : SEED_QUESTIONS;
    parsed.questions = rawQuestions.map(normalizeQuestion).filter(Boolean);
    if (!Array.isArray(parsed.subjects)) parsed.subjects = DEFAULT_SUBJECTS;
    if (!parsed.attempts) parsed.attempts = [];
    if (!parsed.scoringEvents) parsed.scoringEvents = [];
    if (!parsed.buzzerEvents) parsed.buzzerEvents = [];
    if (!parsed.announcements) parsed.announcements = INITIAL_ANNOUNCEMENTS;
    if (!parsed.notifications) parsed.notifications = [];
    if (!Array.isArray(parsed.adminRegistrationNotifications)) parsed.adminRegistrationNotifications = [];
    if (!parsed.results) parsed.results = [];
    if (!parsed.auditLogs) parsed.auditLogs = [];
    if (!parsed.questionVersions) parsed.questionVersions = [];
    if (!parsed.partnerRequests) parsed.partnerRequests = [];
    if (!parsed.teams) parsed.teams = [];
    if (!parsed.buzzerState) parsed.buzzerState = { round: 4, activeQuestionIndex: 0, lockedStudentId: null, status: "idle" };
    if (!parsed.rapidFireState) parsed.rapidFireState = { status: "idle" };
    if (!parsed.encryptedDocuments) parsed.encryptedDocuments = [];
    if (!parsed.documentSecurityLogs) parsed.documentSecurityLogs = [];
    if (!parsed.retakePermissions) parsed.retakePermissions = [];
    if (!Array.isArray(parsed.subAdmins)) parsed.subAdmins = [];
    if (!Array.isArray(parsed.quizHistory)) parsed.quizHistory = [];
    if (!parsed.schedule) parsed.schedule = DEFAULT_SCHEDULE;
    parsed.rounds = DEFAULT_ROUNDS;
    if (!parsed.publishedQuestions || parsed.publishedQuestions.length === 0) {
      parsed.publishedQuestions = parsed.questions.slice(0, 14);
    }
  ensureQuizzes(parsed);
  return parsed;
}

function readDB() {
  if (!cachedDB) {
    cachedDB = loadDBFromDisk();
    // Disk copies may be stale: never push them over newer attempt rows
    markAllAttemptsClean(cachedDB);
  }
  return cachedDB;
}

let snapshotSyncInFlight = null;
let snapshotSyncNext = null; // { data, iso, snapshotOnly, promise, resolve }
let immediateCloudSync = null;
let immediateCloudSyncFull = false;

function startSnapshotSync(data, iso, snapshotOnly) {
  const run = syncDbToSupabase(data, iso, { snapshotOnly }).catch(() => {});
  snapshotSyncInFlight = run.finally(() => {
    snapshotSyncInFlight = null;
    const next = snapshotSyncNext;
    snapshotSyncNext = null;
    if (next) {
      startSnapshotSync(next.data, next.iso, next.snapshotOnly).then(next.resolve, next.resolve);
    }
  });
  return snapshotSyncInFlight;
}

function queueSnapshotSync(data, iso, { snapshotOnly = false } = {}) {
  if (!snapshotSyncInFlight) return startSnapshotSync(data, iso, snapshotOnly);
  if (!snapshotSyncNext) {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    snapshotSyncNext = { data, iso, snapshotOnly, promise, resolve };
  } else {
    snapshotSyncNext.data = data;
    snapshotSyncNext.iso = iso;
    snapshotSyncNext.snapshotOnly = snapshotSyncNext.snapshotOnly && snapshotOnly;
  }
  return snapshotSyncNext.promise;
}

function scheduleCloudSync({ snapshotOnly = false } = {}) {
  if (!snapshotOnly) immediateCloudSyncFull = true;
  if (immediateCloudSync) return;
  immediateCloudSync = setImmediate(() => {
    immediateCloudSync = null;
    const full = immediateCloudSyncFull;
    immediateCloudSyncFull = false;
    const data = cachedDB;
    if (!data) return;
    upsertDirtyAttempts(collectDirtyAttempts(data)).catch(() => {});
    queueSnapshotSync(data, new Date(lastLocalWriteAt).toISOString(), { snapshotOnly: !full });
  });
}

// A direct upload of the latest data makes a scheduled same-tick upload unnecessary
function takeScheduledCloudSync() {
  if (!immediateCloudSync) return null;
  clearImmediate(immediateCloudSync);
  immediateCloudSync = null;
  const full = immediateCloudSyncFull;
  immediateCloudSyncFull = false;
  return { full };
}

function writeDB(data, { skipCloudSync = false } = {}) {
  cachedDB = data;
  lastLocalWriteAt = Date.now();
  const canSyncFullSnapshot = !getSupabaseServerClient() || hasHydratedFromSupabase;
  if (!skipCloudSync && canSyncFullSnapshot && getSupabaseServerClient()) {
    scheduleCloudSync();
  }
  if (!canSyncFullSnapshot) {
    return true;
  }
  try {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const tempPath = `${DB_PATH}.${Date.now()}.${Math.floor(Math.random() * 10000)}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(cachedDB, null, 2), 'utf8');
    try {
      fs.renameSync(tempPath, DB_PATH);
    } catch {
      fs.writeFileSync(DB_PATH, JSON.stringify(cachedDB, null, 2), 'utf8');
      try { fs.unlinkSync(tempPath); } catch {}
    }
    return true;
  } catch (err) {
    // Read-only disk (e.g. serverless): Supabase holds the data, so this is not fatal
    if (!getSupabaseServerClient()) {
      console.error('Error writing DB to disk:', err.message);
    }
    return Boolean(getSupabaseServerClient());
  }
}

async function persistDB(data, { snapshotOnly = false, backgroundOnLocal = false } = {}) {
  if (getSupabaseServerClient() && !hasHydratedFromSupabase) {
    await refreshFromSupabase({ force: true });
  }
  if (getSupabaseServerClient() && !hasHydratedFromSupabase) {
    // Still holding seed data: keep the change in memory only, never overwrite the cloud snapshot with it
    console.warn('⚠️ Skipping cloud snapshot write: instance has not loaded the cloud data yet.');
    cachedDB = data;
    return;
  }
  const dirtyAttempts = collectDirtyAttempts(data);
  writeDB(data, { skipCloudSync: true });
  const updatedAtIso = new Date(lastLocalWriteAt).toISOString();
  const scheduled = takeScheduledCloudSync();
  if (scheduled && scheduled.full) snapshotOnly = false;
  if (backgroundOnLocal && !process.env.VERCEL) {
    upsertDirtyAttempts(dirtyAttempts).catch(() => {});
    queueSnapshotSync(data, updatedAtIso, { snapshotOnly });
    return;
  }
  try {
    await Promise.all([
      upsertDirtyAttempts(dirtyAttempts).catch(() => {}),
      queueSnapshotSync(data, updatedAtIso, { snapshotOnly }),
    ]);
  } catch {}
}

async function persistQuestionBank(db) {
  lastQuestionsWriteAt = Date.now();
  await Promise.all([
    syncQuestionBankToSupabase(db.questions || [], db.publishedQuestions || []),
    persistDB(db),
  ]);
}

// Helper: Add Audit Log
function addAuditLog(actor, action, targetType, targetId, details = {}, { persist = true } = {}) {
  const db = readDB();
  const log = {
    id: `LOG-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    actor: actor || 'Admin',
    action,
    targetType,
    targetId: String(targetId),
    details,
    timestamp: new Date().toISOString(),
  };
  db.auditLogs = [log, ...(db.auditLogs || [])].slice(0, 500); // retain last 500
  if (persist) {
    writeDB(db);
  }
  return log;
}

// Helper: Add In-App Notification
function addNotification(studentId, title, message, type = 'info') {
  const db = readDB();
  const notif = {
    id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    studentId,
    title,
    message,
    type,
    isRead: false,
    createdAt: new Date().toISOString(),
  };
  db.notifications = [notif, ...(db.notifications || [])];
  writeDB(db);
  return notif;
}

// Helper: Queue an Admin-Side Notification when a student registers (never on login)
function queueAdminRegistrationNotification(db, student, source = 'registration') {
  if (!db || !student) return null;
  if (!Array.isArray(db.adminRegistrationNotifications)) {
    db.adminRegistrationNotifications = [];
  }
  const nowIso = new Date().toISOString();
  const notif = {
    id: `REG-NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    type: 'student_registered',
    source,
    participantId: student.id,
    studentId: student.studentId,
    fullName: student.fullName,
    email: student.email || '',
    phone: student.mobile || student.phone || '',
    department: student.department || student.degreeProgram || 'Computer Science',
    campus: student.campus || 'Islamabad Campus',
    semester: student.semester || '4th Semester',
    registrationStatus: student.registrationStatus || student.status || 'Pending',
    registeredAt: student.registeredAt || nowIso,
    createdAt: nowIso,
    seenByAdmin: false,
    dismissedByAdmin: false,
  };
  const sidLower = String(student.studentId || '').trim().toLowerCase();
  const pidLower = String(student.id || '').trim().toLowerCase();
  const remaining = db.adminRegistrationNotifications.filter((n) => {
    const nSid = String(n.studentId || '').trim().toLowerCase();
    const nPid = String(n.participantId || '').trim().toLowerCase();
    return (!sidLower || nSid !== sidLower) && (!pidLower || nPid !== pidLower);
  });
  db.adminRegistrationNotifications = [notif, ...remaining].slice(0, 100);
  return notif;
}

// ====================================================================
// AUTHENTICATION & RBAC MIDDLEWARES
// ====================================================================

function authenticateJWT(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access denied. Authentication token required.' });

  jwt.verify(token, JWT_SECRET, async (err, user) => {
    if (err || !user) return res.status(403).json({ error: 'Session expired or invalid authorization token.' });

    try {
      const db = readDB();
      if (user.role === 'admin') {
        if (!db.activeAdminSessionId && getSupabaseServerClient()) {
          const cloudSess = await getAdminSessionFromSupabase().catch(() => null);
          if (cloudSess && Object.prototype.hasOwnProperty.call(cloudSess, 'sessionId')) {
            db.activeAdminSessionId = cloudSess.sessionId || null;
          }
        }
        if (!user.sid || !db.activeAdminSessionId || user.sid !== db.activeAdminSessionId) {
          return res.status(401).json({
            error: 'You were logged out because this admin account signed in from another device or browser.',
            sessionInvalidated: true,
            reason: 'logged_in_elsewhere',
          });
        }
      } else if (user.role === 'participant') {
        const cleanSid = String(user.studentId || '').trim().toUpperCase();
        const cleanId = String(user.id || '').trim().toUpperCase();
        const cleanEmail = String(user.email || '').trim().toLowerCase();
        const participants = db.participants || [];
        let student = participants.find((p) =>
          (cleanSid && p.studentId && String(p.studentId).trim().toUpperCase() === cleanSid) ||
          (cleanId && p.id && String(p.id).trim().toUpperCase() === cleanId) ||
          (cleanEmail && p.email && String(p.email).trim().toLowerCase() === cleanEmail)
        );
        if (!student && getSupabaseServerClient()) {
          const supaMe = await getParticipantFromSupabase({ id: cleanId, studentId: cleanSid, email: cleanEmail }).catch(() => null);
          if (supaMe) {
            student = supaMe;
            participants.unshift(supaMe);
            db.participants = participants;
          }
        }
        if (student) {
          if (!user.sid || !student.activeSessionId || user.sid !== student.activeSessionId) {
            return res.status(401).json({
              error: 'You were logged out because your student account signed in from another device or browser.',
              sessionInvalidated: true,
              reason: 'logged_in_elsewhere',
            });
          }
        }
      }
    } catch {}

    req.user = user;
    next();
  });
}

// --------------------------------------------------------------------
// Admin roles: one SUPER ADMIN (the original admin account) and any number of
// SUB-ADMINS created by the super admin, each with their own set of permissions.
// --------------------------------------------------------------------
const ADMIN_PERMISSIONS = {
  manage_quiz: 'Create & publish quizzes: question bank, subjects, schedule, live rounds',
  manage_students: 'Add, edit and remove students',
  approve_registrations: 'Approve, reject or request corrections on student registrations',
  manage_retakes: 'Grant and revoke quiz retake permissions',
  manage_results: 'View results & standings, publish results',
  manage_teams: 'Create and delete teams',
  manage_announcements: 'Post, edit and delete announcements',
  proctoring: 'Live proctoring alerts and live student logins',
  manage_documents: 'Encrypted document vault',
  view_audit_logs: 'View audit trail logs',
  manage_settings: 'General competition settings and rules',
};
const ALL_ADMIN_PERMISSIONS = Object.keys(ADMIN_PERMISSIONS);
// Sub-admins get these unless the super admin chooses otherwise
const DEFAULT_SUBADMIN_PERMISSIONS = ['manage_quiz', 'manage_students', 'approve_registrations', 'manage_results'];

function sanitizePermissions(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((p) => ALL_ADMIN_PERMISSIONS.includes(p)))];
}

// Tokens issued before sub-admins existed have no adminLevel: they belong to the super admin
function isSuperAdmin(user) {
  return Boolean(user && user.role === 'admin' && user.adminLevel !== 'sub');
}

function publicSubAdmin(sub) {
  if (!sub) return null;
  const { passwordHash, ...rest } = sub;
  return {
    ...rest,
    assignedDepartments: normalizeAssignedDepartments(sub.assignedDepartments),
    assignedSemesters: normalizeAssignedSemesters(sub.assignedSemesters),
  };
}

const SINGLE_ADMIN_MODE = true;

function getRegistrationCapacity(db) {
  const rawMax = db?.details?.maxParticipants;
  const maxParticipants = (rawMax === undefined || rawMax === null || rawMax === '')
    ? 50
    : Math.max(0, Math.floor(Number(rawMax) || 0));
  const registeredCount = Array.isArray(db?.participants) ? db.participants.length : 0;
  const isUnlimited = maxParticipants === 0;
  const remaining = isUnlimited ? null : Math.max(0, maxParticipants - registeredCount);
  const isFull = !isUnlimited && registeredCount >= maxParticipants;
  const registrationOpen = db?.details?.registrationOpen !== false;
  return {
    maxParticipants,
    registeredCount,
    remaining,
    isFull,
    isUnlimited,
    registrationOpen,
  };
}

function checkRegistrationCapacityOrReject(db, res) {
  if (Boolean(db?.details?.studentReadOnlyMode) || (db?.quizzes || []).some((q) => getQuizState(q) === 'LIVE')) {
    res.status(423).json({
      error: db?.details?.studentReadOnlyMode
        ? 'Student Read-Only Mode is active. New registrations are paused by the administrator.'
        : 'A live quiz is currently in progress. Website is in read-only mode until the quiz ends.',
      readOnlyMode: true,
    });
    return false;
  }
  const cap = getRegistrationCapacity(db);
  if (!cap.registrationOpen) {
    res.status(403).json({
      error: 'Registrations are currently closed by the administrator.',
      registrationClosed: true,
      ...cap,
    });
    return false;
  }
  if (cap.isFull) {
    res.status(403).json({
      error: `Registration limit full! Maximum ${cap.maxParticipants} students allowed (${cap.registeredCount}/${cap.maxParticipants} registered).`,
      limitFull: true,
      ...cap,
    });
    return false;
  }
  return true;
}

function isAutoApproveEnabled(db) {
  return db?.details?.manualAutoApproveOptIn === true;
}

function requireAdmin(req, res, next) {
  authenticateJWT(req, res, async () => {
    if (!req.user || req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Access forbidden: Administrator privilege required.' });
    }
    if (SINGLE_ADMIN_MODE && !isSuperAdmin(req.user)) {
      return res.status(403).json({ error: 'Single-admin mode is active. Sub-admin accounts are disabled.', accountDisabled: true });
    }
    if (isSuperAdmin(req.user)) {
      req.user.adminLevel = 'super';
      req.user.permissions = ALL_ADMIN_PERMISSIONS;
      req.user.assignedDepartments = [];
      req.user.assignedSemesters = [];
      return next();
    }
    res.status(403).json({ error: 'Access forbidden: Administrator privilege required.' });
  });
}

// Allow the request if the admin is the super admin or has ANY of the listed permissions
function requirePermission(...perms) {
  return (req, res, next) => {
    requireAdmin(req, res, () => {
      if (isSuperAdmin(req.user) || perms.some((p) => (req.user.permissions || []).includes(p))) {
        return next();
      }
      res.status(403).json({
        error: `Access forbidden: your sub-admin account does not have permission for this action (${perms.map((p) => ADMIN_PERMISSIONS[p] || p).join(' / ')}).`,
        missingPermission: perms,
      });
    });
  };
}

function requireSuperAdmin(req, res, next) {
  requireAdmin(req, res, () => {
    if (isSuperAdmin(req.user)) return next();
    res.status(403).json({ error: 'Access forbidden: only the super admin can do this.' });
  });
}

function requireParticipant(req, res, next) {
  authenticateJWT(req, res, () => {
    if (req.user && (req.user.role === 'participant' || req.user.role === 'admin')) {
      next();
    } else {
      res.status(403).json({ error: 'Access forbidden: Participant account required.' });
    }
  });
}

// ====================================================================
// AUTHENTICATION ROUTES
// ====================================================================

// Health Check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    serverTime: new Date().toISOString(),
    service: 'Battle of Brains Central Engine',
    database: getPostgresPool() ? 'neon_postgres' : 'local_json',
  });
});

// Shared Single Administrator Authenticator
async function authenticateAdminOrSubAdmin(db, username, passcode, { allowBlankUsernameForSuper = false } = {}) {
  const loginName = String(username || '').trim().toLowerCase();
  const cleanPass = String(passcode || '');

  if (getSupabaseServerClient()) {
    const cloudAdminCreds = await getAdminCredentialsFromSupabase();
    if (cloudAdminCreds) {
      if (cloudAdminCreds.adminEmail) db.adminEmail = cloudAdminCreds.adminEmail;
      if (cloudAdminCreds.adminPasswordHash) db.adminPasswordHash = cloudAdminCreds.adminPasswordHash;
    }
  }

  const configuredUsername = String(process.env.ADMIN_USERNAME || db.adminEmail || 'admincui').trim();
  const superEmail = configuredUsername.toLowerCase();
  const isSuperTarget =
    loginName === superEmail ||
    (allowBlankUsernameForSuper && !loginName);

  if (!isSuperTarget) {
    return { matched: false };
  }

  let isMatch = false;
  if (db.adminPasswordHash) {
    isMatch = await bcrypt.compare(cleanPass, db.adminPasswordHash);
  } else if (process.env.ADMIN_PASSWORD) {
    isMatch = cleanPass === String(process.env.ADMIN_PASSWORD);
  } else {
    isMatch = cleanPass === 'cuivhr1234';
  }
  if (!isMatch) {
    return { matched: true, status: 401, body: { error: 'Invalid administrator username or password.' } };
  }

  const sessionId = crypto.randomBytes(16).toString('hex');
  db.activeAdminSessionId = sessionId;
  lastAdminSessionWriteAt = Date.now();
  writeDB(db, { skipCloudSync: true });
  await syncAdminSessionToSupabase({ sessionId, issuedAt: new Date().toISOString() }).catch(() => {});

  const user = {
    role: 'admin',
    adminLevel: 'super',
    username: configuredUsername,
    email: configuredUsername,
    fullName: 'System Administrator',
    permissions: ALL_ADMIN_PERMISSIONS,
    sid: sessionId,
  };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });
  addAuditLog(user.username, 'ADMIN_LOGIN', 'auth', user.username, {}, { persist: false });
  return {
    matched: true,
    status: 200,
    body: { success: true, accountType: 'admin', token, user, adminEmail: configuredUsername },
  };
}

// Admin Logout (POST /api/auth/admin-logout)
app.post('/api/auth/admin-logout', requireAdmin, async (req, res) => {
  const db = readDB();
  if (!req.user?.sid || db.activeAdminSessionId === req.user.sid) {
    db.activeAdminSessionId = null;
    lastAdminSessionWriteAt = Date.now();
    writeDB(db, { skipCloudSync: true });
    await syncAdminSessionToSupabase({ sessionId: null, clearedAt: new Date().toISOString() }).catch(() => {});
  }
  res.json({ success: true, message: 'Admin logged out successfully.' });
});

// Admin Login (POST /api/auth/login)
app.post('/api/auth/login', loginRateLimiter, async (req, res) => {
  const { username, passcode, password } = req.body || {};
  const db = readDB();
  const secret = passcode || password;

  if (!secret) {
    return res.status(400).json({ error: 'Password is required.' });
  }

  const result = await authenticateAdminOrSubAdmin(db, username, secret, { allowBlankUsernameForSuper: true });
  if (result.matched) {
    return res.status(result.status).json(result.body);
  }
  const configuredEmail = process.env.ADMIN_USERNAME || db.adminEmail || 'admincui';
  return res.status(401).json({ error: `Admin username does not match the single administrator account (${configuredEmail}).` });
});

// Current admin with live permissions (used by the admin panel to show/hide tabs)
app.get('/api/admin/me', requireAdmin, (req, res) => {
  res.json({
    success: true,
    singleAdminMode: SINGLE_ADMIN_MODE,
    user: {
      role: 'admin',
      adminLevel: 'super',
      subAdminId: null,
      username: req.user.username,
      email: req.user.email,
      fullName: req.user.fullName,
      permissions: req.user.permissions,
      assignedDepartments: [],
      assignedSemesters: [],
    },
    permissionCatalog: ADMIN_PERMISSIONS,
    defaultSubAdminPermissions: DEFAULT_SUBADMIN_PERMISSIONS,
    storage: {
      database: getPostgresPool() ? 'neon_postgres' : 'local_json',
      cloudSync: Boolean(getPostgresPool()),
      serverless: Boolean(process.env.VERCEL),
      changesPersist: true,
      missing: [],
      serviceKeyIsPublicKey: false,
      lastSyncError: null,
      lastSyncOkAt: null,
    },
  });
});

// Single-admin mode: sub-admin routes disabled
app.get('/api/admin/subadmins', requireSuperAdmin, async (req, res) => {
  res.json({
    success: true,
    singleAdminMode: true,
    subAdmins: [],
    permissionCatalog: ADMIN_PERMISSIONS,
    defaultSubAdminPermissions: DEFAULT_SUBADMIN_PERMISSIONS,
    cloudConnected: Boolean(getSupabaseServerClient()),
  });
});

app.post('/api/admin/subadmins', requireSuperAdmin, async (req, res) => {
  return res.status(403).json({ error: 'Single-admin mode is active. Multiple admin accounts are disabled.' });
});

app.put('/api/admin/subadmins/:id', requireSuperAdmin, async (req, res) => {
  return res.status(403).json({ error: 'Single-admin mode is active. Multiple admin accounts are disabled.' });
});

app.delete('/api/admin/subadmins/:id', requireSuperAdmin, async (req, res) => {
  return res.status(403).json({ error: 'Single-admin mode is active. Multiple admin accounts are disabled.' });
});

// Update Current Logged-In Admin or Sub-Admin Email / Name / Password (PUT /api/admin/my-account)
app.put('/api/admin/my-account', requireAdmin, async (req, res) => {
  const { currentPassword, newEmail, newUsername, newPassword, fullName } = req.body || {};
  const cleanCurrent = String(currentPassword || '');
  const rawLogin = newUsername !== undefined ? newUsername : newEmail;
  const cleanEmail = rawLogin !== undefined ? String(rawLogin).trim().toLowerCase() : undefined;
  const cleanNewPass = newPassword !== undefined ? String(newPassword) : '';

  if (!cleanCurrent) {
    return res.status(400).json({ error: 'Current password is required to save account changes.' });
  }

  if (cleanEmail !== undefined && (cleanEmail.length < 3 || /\s/.test(cleanEmail))) {
    return res.status(400).json({ error: 'Admin username/email must be at least 3 characters without spaces.' });
  }

  const db = readDB();
  if (getSupabaseServerClient()) {
    const [cloudSubs, cloudCreds] = await Promise.all([
      getSubAdminsFromSupabase(),
      getAdminCredentialsFromSupabase(),
    ]);
    if (Array.isArray(cloudSubs)) db.subAdmins = cloudSubs;
    if (cloudCreds) {
      if (cloudCreds.adminEmail) db.adminEmail = cloudCreds.adminEmail;
      if (cloudCreds.adminPasswordHash) db.adminPasswordHash = cloudCreds.adminPasswordHash;
    }
  }

  // Super Admin self-update
  if (isSuperAdmin(req.user)) {
    const isMatch = db.adminPasswordHash
      ? bcrypt.compareSync(cleanCurrent, db.adminPasswordHash)
      : cleanCurrent === 'admin123';
    if (!isMatch) {
      return res.status(400).json({ error: 'Current password does not match.' });
    }
    if (cleanNewPass && cleanNewPass.length < 4) {
      return res.status(400).json({ error: 'New password must be at least 4 characters long.' });
    }
    if (cleanEmail && (db.subAdmins || []).some((s) => (s.email || '').toLowerCase() === cleanEmail)) {
      return res.status(409).json({ error: 'This email is already assigned to a sub-admin.' });
    }

    if (cleanEmail) db.adminEmail = cleanEmail;
    if (cleanNewPass) db.adminPasswordHash = bcrypt.hashSync(cleanNewPass, 10);

    const updatedEmail = db.adminEmail || 'admin@comsats.edu.pk';
    lastAdminCredsWriteAt = Date.now();
    addAuditLog(updatedEmail, 'ADMIN_CREDENTIALS_UPDATED', 'security', 'admin', {
      adminEmail: updatedEmail,
      passwordUpdated: Boolean(cleanNewPass),
    }, { persist: false });

    const newSessionId = crypto.randomBytes(16).toString('hex');
    db.activeAdminSessionId = newSessionId;
    lastAdminSessionWriteAt = Date.now();

    await Promise.all([
      syncAdminCredentialsToSupabase({
        adminEmail: updatedEmail,
        adminPasswordHash: db.adminPasswordHash,
      }),
      syncAdminSessionToSupabase({ sessionId: newSessionId, issuedAt: new Date().toISOString() }),
      persistDB(db),
    ]);

    const updatedUser = {
      role: 'admin',
      adminLevel: 'super',
      username: updatedEmail,
      email: updatedEmail,
      fullName: 'System Administrator',
      permissions: ALL_ADMIN_PERMISSIONS,
      sid: newSessionId,
    };
    const token = jwt.sign(updatedUser, JWT_SECRET, { expiresIn: '7d' });

    return res.json({
      success: true,
      message: 'Admin email and password updated successfully.',
      token,
      user: updatedUser,
      adminEmail: updatedEmail,
    });
  }

  // Sub-Admin self-update
  const sub = (db.subAdmins || []).find((x) => x.id === req.user.subAdminId);
  if (!sub) return res.status(404).json({ error: 'Sub-admin account not found.' });

  if (!sub.passwordHash || !bcrypt.compareSync(cleanCurrent, sub.passwordHash)) {
    return res.status(400).json({ error: 'Current password does not match.' });
  }
  if (cleanNewPass && cleanNewPass.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
  }
  if (fullName !== undefined && !String(fullName).trim()) {
    return res.status(400).json({ error: 'Full name cannot be empty.' });
  }
  if (cleanEmail) {
    const superEmail = (db.adminEmail || 'admin@comsats.edu.pk').toLowerCase();
    if (cleanEmail === superEmail || cleanEmail === 'admin') {
      return res.status(409).json({ error: 'This email belongs to the super admin.' });
    }
    if ((db.subAdmins || []).some((x) => x.id !== sub.id && (x.email || '').toLowerCase() === cleanEmail)) {
      return res.status(409).json({ error: 'Another sub-admin already uses this email.' });
    }
    sub.email = cleanEmail;
  }
  if (fullName !== undefined) sub.fullName = String(fullName).trim();
  if (cleanNewPass) sub.passwordHash = bcrypt.hashSync(cleanNewPass, 10);
  sub.updatedAt = new Date().toISOString();

  lastSubAdminWriteAt = Date.now();
  addAuditLog(sub.email, 'SUBADMIN_SELF_UPDATED', 'security', sub.id, {
    email: sub.email,
    passwordUpdated: Boolean(cleanNewPass),
  }, { persist: false });

  await Promise.all([
    syncSubAdminsToSupabase(db.subAdmins),
    persistDB(db),
  ]);

  const updatedSubUser = {
    role: 'admin',
    adminLevel: 'sub',
    subAdminId: sub.id,
    username: sub.email,
    email: sub.email,
    fullName: sub.fullName,
    permissions: sanitizePermissions(sub.permissions),
    assignedDepartments: normalizeAssignedDepartments(sub.assignedDepartments),
    assignedSemesters: normalizeAssignedSemesters(sub.assignedSemesters),
  };
  const token = jwt.sign(updatedSubUser, JWT_SECRET, { expiresIn: '7d' });

  return res.json({
    success: true,
    message: 'Your sub-admin account has been updated.',
    token,
    user: updatedSubUser,
    adminEmail: sub.email,
  });
});

// Get Admin Profile (GET /api/admin/profile)
app.get('/api/admin/profile', requireSuperAdmin, async (req, res) => {
  const db = readDB();
  if (getSupabaseServerClient()) {
    const cloudCreds = await getAdminCredentialsFromSupabase();
    if (cloudCreds?.adminEmail) db.adminEmail = cloudCreds.adminEmail;
  }
  res.json({
    success: true,
    adminEmail: db.adminEmail || 'admin@comsats.edu.pk',
  });
});

// Update Admin Profile: Set Custom Email and/or Password (POST /api/admin/profile)
app.post('/api/admin/profile', requireSuperAdmin, async (req, res) => {
  const { adminEmail, newPasscode, currentPasscode } = req.body;
  const db = readDB();

  if (currentPasscode) {
    const isMatch = db.adminPasswordHash
      ? bcrypt.compareSync(currentPasscode, db.adminPasswordHash)
      : currentPasscode === 'admin123';
    if (!isMatch) {
      return res.status(400).json({ error: 'Current passcode does not match.' });
    }
  }

  if (adminEmail && adminEmail.trim()) {
    db.adminEmail = adminEmail.trim().toLowerCase();
  }

  if (newPasscode) {
    if (newPasscode.length < 4) {
      return res.status(400).json({ error: 'New password must be at least 4 characters long.' });
    }
    db.adminPasswordHash = bcrypt.hashSync(newPasscode, 10);
  }

  lastAdminCredsWriteAt = Date.now();
  addAuditLog(req.user.username, 'ADMIN_PROFILE_UPDATED', 'security', 'admin', {
    adminEmail: db.adminEmail,
    passwordUpdated: !!newPasscode
  }, { persist: false });

  await Promise.all([
    syncAdminCredentialsToSupabase({
      adminEmail: db.adminEmail || 'admin@comsats.edu.pk',
      adminPasswordHash: db.adminPasswordHash,
    }),
    persistDB(db),
  ]);

  res.json({
    success: true,
    message: 'Admin email and passcode updated successfully!',
    adminEmail: db.adminEmail || 'admin@comsats.edu.pk'
  });
});

// Change Admin Password (POST /api/auth/change-password)
app.post('/api/auth/change-password', requireSuperAdmin, async (req, res) => {
  const { currentPasscode, newPasscode, adminEmail } = req.body;
  const db = readDB();

  const isMatch = db.adminPasswordHash
    ? bcrypt.compareSync(currentPasscode, db.adminPasswordHash)
    : currentPasscode === 'admin123';

  if (!isMatch) {
    return res.status(400).json({ error: 'Current passcode does not match.' });
  }

  if (adminEmail && adminEmail.trim()) {
    db.adminEmail = adminEmail.trim().toLowerCase();
  }

  if (newPasscode) {
    if (newPasscode.length < 4) {
      return res.status(400).json({ error: 'New passcode must be at least 4 characters long.' });
    }
    db.adminPasswordHash = bcrypt.hashSync(newPasscode, 10);
  }

  lastAdminCredsWriteAt = Date.now();
  addAuditLog(req.user.username, 'ADMIN_PASSWORD_CHANGED', 'security', 'admin', {}, { persist: false });

  await Promise.all([
    syncAdminCredentialsToSupabase({
      adminEmail: db.adminEmail || 'admin@comsats.edu.pk',
      adminPasswordHash: db.adminPasswordHash,
    }),
    persistDB(db),
  ]);

  res.json({ 
    success: true, 
    message: 'Administrator credentials updated successfully!',
    adminEmail: db.adminEmail || 'admin@comsats.edu.pk'
  });
});


function normalizeMobile(phone) {
  if (!phone) return '';
  let cleaned = String(phone).replace(/[^\d]/g, '');
  if (cleaned.length === 12 && cleaned.startsWith('92')) {
    cleaned = cleaned.slice(2);
  }
  if (cleaned.length === 11 && cleaned.startsWith('0')) {
    cleaned = cleaned.slice(1);
  }
  return cleaned;
}


// Student Individual Registration (POST /api/auth/register-individual)
// Enforces individual registration with Full Name, unique Mobile Number, and hashed Password

// ====================================================================
// REGISTRATION REPLAY PROTECTION (slow networks)
// A student on a slow connection often presses Register again, or the first request times out in the
// browser after the server already saved it. If the same student (same ID + same password, or the same
// registrationRequestId from the form) registers again, return the existing account instead of an error
// or a second record.
// ====================================================================
const recentRegistrationLocks = new Map(); // studentId -> promise of the in-flight registration

async function findExistingRegistration(db, { studentId, email }) {
  const sid = String(studentId || '').trim().toUpperCase();
  const mail = String(email || '').trim().toLowerCase();
  const local = (db.participants || []).find(
    (p) => (sid && p.studentId && String(p.studentId).trim().toUpperCase() === sid) ||
      (mail && p.email && String(p.email).trim().toLowerCase() === mail)
  );
  if (local) return local;
  // The in-memory copy can be a few seconds behind other servers: ask Supabase directly
  try {
    const cloud = await getParticipantFromSupabase({ studentId: sid, email: mail });
    if (cloud) {
      if (!(db.participants || []).some((p) => p.id === cloud.id)) db.participants = [cloud, ...(db.participants || [])];
      return cloud;
    }
  } catch {}
  return null;
}

function isSameRegistrationReplay(existing, { studentId, password, registrationRequestId, email }) {
  if (!existing) return false;
  const sid = String(studentId || '').trim().toUpperCase();
  if (!sid || String(existing.studentId || '').trim().toUpperCase() !== sid) return false;
  if (registrationRequestId && existing.registrationRequestId && existing.registrationRequestId === registrationRequestId) return true;
  // Otherwise it must be the same form again: same email and the same password
  const mail = String(email || '').trim().toLowerCase();
  if (mail && String(existing.email || '').trim().toLowerCase() !== mail) return false;
  try {
    return Boolean(password && existing.passwordHash && bcrypt.compareSync(password, existing.passwordHash));
  } catch {
    return false;
  }
}

function computeResetKeyDigest(resetKey) {
  const clean = String(resetKey || '').trim();
  if (!clean) return '';
  return crypto.createHmac('sha256', `${JWT_SECRET}:reset_key_idx`).update(clean).digest('hex');
}

function sanitizeParticipantForClient(p) {
  if (!p) return null;
  const copy = { ...p };
  delete copy.passwordHash;
  delete copy.resetKeyHash;
  delete copy.resetKeyDigest;
  delete copy.encryptedPassword;
  delete copy.adminEncryptedPassword;
  delete copy.adminEncryptedResetKey;
  delete copy.activeSessionId;
  delete copy.activeSessionAt;
  return copy;
}

function issueParticipantSessionToken(db, student) {
  const sessionId = crypto.randomBytes(16).toString('hex');
  const nowIso = new Date().toISOString();
  if (student) {
    student.activeSessionId = sessionId;
    student.activeSessionAt = nowIso;
    const list = db && Array.isArray(db.participants) ? db.participants : [];
    const idx = list.findIndex((p) =>
      p && ((student.id && p.id === student.id) || (student.studentId && p.studentId === student.studentId))
    );
    if (idx >= 0) {
      list[idx].activeSessionId = sessionId;
      list[idx].activeSessionAt = nowIso;
    }
  }
  return jwt.sign(
    {
      role: 'participant',
      id: student.id,
      studentId: student.studentId,
      fullName: student.fullName,
      email: student.email,
      sid: sessionId,
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function deriveRecoveryCipherKey(resetKey) {
  return crypto.createHash('sha256').update(`${JWT_SECRET}:bob_recover:${String(resetKey || '').trim()}`).digest();
}

function encryptRecoverablePassword(plainPassword, resetKey) {
  if (!plainPassword || !resetKey) return null;
  const key = deriveRecoveryCipherKey(resetKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plainPassword), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptRecoverablePassword(blob, resetKey) {
  if (!blob || !resetKey) return null;
  try {
    const parts = String(blob).split(':');
    if (parts.length !== 3) return null;
    const [ivHex, tagHex, encHex] = parts;
    const key = deriveRecoveryCipherKey(resetKey);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}

async function registrationReplayResponse(res, existing, db = null) {
  const activeDb = db || readDB();
  const token = issueParticipantSessionToken(activeDb, existing);
  writeDB(activeDb, { skipCloudSync: true });
  await syncParticipantToSupabase(existing).catch(() => {});
  const safeStudent = sanitizeParticipantForClient(existing);
  return res.json({
    success: true,
    alreadyRegistered: true,
    message: 'You are already registered (your earlier registration was received).',
    participant: safeStudent,
    token,
  });
}

// Serialize registration mutations globally on this server instance so concurrent registrations never overwrite each other or bypass capacity limits
let globalRegistrationChain = Promise.resolve();
async function withRegistrationLock(_studentId, fn) {
  const run = globalRegistrationChain.catch(() => {}).then(fn);
  globalRegistrationChain = run;
  return run;
}

app.post('/api/auth/register-individual', registerRateLimiter, async (req, res) => {
  const sidForLock = String((req.body && (req.body.studentId || req.body.registrationId)) || '').trim().toUpperCase();
  return withRegistrationLock(sidForLock, () => registerIndividualHandler(req, res));
});

async function registerIndividualHandler(req, res) {
  const liveDb = readDB();
  if (Boolean(liveDb?.details?.studentReadOnlyMode) || (liveDb.quizzes || []).some((q) => getQuizState(q) === 'LIVE')) {
    return res.status(423).json({
      error: liveDb?.details?.studentReadOnlyMode
        ? 'Student Read-Only Mode is active. New registrations are paused by the administrator.'
        : 'A live quiz is currently in progress. Website is in read-only mode until the quiz ends.',
      readOnlyMode: true,
    });
  }
  const {
    fullName,
    studentId,
    registrationId,
    email,
    mobile,
    password,
    resetKey,
    universityName,
    campus,
    department,
    degreeProgram,
    semester,
    rulesAccepted,
    registrationRequestId,
  } = req.body;

  if (!fullName || !fullName.trim()) {
    return res.status(400).json({ error: 'Full student name is strictly required.' });
  }
  const cleanStudentId = (studentId || registrationId || '').trim().toUpperCase();
  if (!cleanStudentId) {
    return res.status(400).json({ error: 'Registration ID is strictly required.' });
  }
  if (!mobile || !mobile.trim()) {
    return res.status(400).json({ error: 'Mobile number is strictly required.' });
  }
  const cleanMobile = normalizeMobile(mobile);
  if (cleanMobile.length < 10) {
    return res.status(400).json({ error: 'Please enter a valid mobile number (e.g. 03001234567).' });
  }
  if (email && email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (!password || password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
  }
  if (rulesAccepted !== true) {
    return res.status(400).json({ error: 'You must accept the competition rules and regulations.' });
  }
  const cleanResetKey = String(resetKey || '').trim();
  if (!/^\d{7}$/.test(cleanResetKey)) {
    return res.status(400).json({ error: '7-digit Reset Password/Key is required (must be exactly 7 digits, e.g. 4829103).' });
  }
  const WEAK_RESET_KEYS = new Set([
    '1234567',
    '7654321',
    '1111111',
    '2222222',
    '3333333',
    '4444444',
    '5555555',
    '6666666',
    '7777777',
    '8888888',
    '9999999',
    '0000000',
    '0123456',
    '6543210',
    '1122333',
    '1212121',
    '1231231',
    '9876543',
  ]);
  if (WEAK_RESET_KEYS.has(cleanResetKey)) {
    return res.status(400).json({
      error: 'This 7-digit key is too common/popular. Please choose a different unique key.',
    });
  }

  const db = readDB();
  clearRejectedNotice(db, { studentId: cleanStudentId, email, mobile: cleanMobile });
  const cleanEmailInput = (email && email.trim()) ? email.trim().toLowerCase() : '';
  // If the student was previously Rejected, remove old rejected record(s) so they can re-register cleanly
  const rejectedMatches = (db.participants || []).filter((p) => {
    const isRejected = p && (p.registrationStatus === 'Rejected' || p.status === 'Rejected');
    if (!isRejected) return false;
    return (
      (p.studentId && String(p.studentId).trim().toUpperCase() === cleanStudentId) ||
      (cleanMobile && normalizeMobile(p.mobile || p.phone) === cleanMobile) ||
      (cleanEmailInput && p.email && p.email.trim().toLowerCase() === cleanEmailInput)
    );
  });
  if (rejectedMatches.length > 0) {
    const rmIds = new Set(rejectedMatches.map((r) => r.id));
    db.participants = (db.participants || []).filter((p) => !rmIds.has(p.id));
    await deleteParticipantsFromSupabase([...rmIds]).catch(() => {});
  }

  const cleanReqId = String(registrationRequestId || '').trim().slice(0, 80) || null;
  const existingReg = await findExistingRegistration(db, { studentId: cleanStudentId, email });
  const existingIsRejected = existingReg && (existingReg.registrationStatus === 'Rejected' || existingReg.status === 'Rejected');
  if (existingIsRejected) {
    db.participants = (db.participants || []).filter((p) => p.id !== existingReg.id);
    await deleteParticipantsFromSupabase([existingReg.id]).catch(() => {});
  } else {
    if (isSameRegistrationReplay(existingReg, { studentId: cleanStudentId, password, registrationRequestId: cleanReqId, email })) {
      return await registrationReplayResponse(res, existingReg, db);
    }
    if (existingReg && String(existingReg.studentId || '').trim().toUpperCase() === cleanStudentId) {
      return res.status(409).json({ error: `Registration ID "${cleanStudentId}" is already registered. If this is you, please log in with your ID and password instead of registering again.` });
    }
  }
  const participants = db.participants || [];

  // Enforce unique 7-digit Reset Key across all registered students (O(1) HMAC digest check + legacy async fallback)
  const targetResetKeyDigest = computeResetKeyDigest(cleanResetKey);
  let duplicateResetKey = participants.some(
    (p) => p && p.resetKeyDigest && p.resetKeyDigest === targetResetKeyDigest
  );
  if (!duplicateResetKey) {
    for (const p of participants) {
      if (!p || p.resetKeyDigest || !p.resetKeyHash) continue;
      try {
        if (await bcrypt.compare(cleanResetKey, p.resetKeyHash)) {
          p.resetKeyDigest = targetResetKeyDigest;
          duplicateResetKey = true;
          break;
        }
      } catch {}
    }
  }
  if (duplicateResetKey) {
    return res.status(400).json({
      error: 'This 7-digit Reset Key is already used by another student. Please choose a different key.',
    });
  }

  // Enforce unique Registration ID
  const duplicateStudentId = participants.find(
    (p) => p.studentId && String(p.studentId).trim().toUpperCase() === cleanStudentId
  );
  if (duplicateStudentId) {
    return res.status(409).json({ error: `Registration ID "${cleanStudentId}" is already registered with another student account.` });
  }

  // Enforce unique mobile number
  const duplicateMobile = participants.find((p) => {
    const existing = normalizeMobile(p.mobile || p.phone);
    return existing && existing === cleanMobile;
  });
  if (duplicateMobile) {
    return res.status(409).json({ error: `Mobile number "${mobile}" is already registered with another student account.` });
  }

  const cleanEmail = (email && email.trim()) ? email.trim().toLowerCase() : `${cleanMobile}@student.bob.pk`;
  if (email && email.trim()) {
    const duplicateEmail = participants.find(
      (p) => p.email && p.email.trim().toLowerCase() === cleanEmail
    );
    if (duplicateEmail) {
      return res.status(409).json({ error: `Email "${email.trim()}" is already registered with another student account.` });
    }
  }

  // Enforce registration capacity limit (default 50 students)
  if (!checkRegistrationCapacityOrReject(db, res)) {
    return;
  }

  // Generate unique Reference ID
  const usedRefs = new Set(participants.map((p) => p.id));
  let newRef;
  do {
    newRef = `BOB-2026-${Math.floor(100 + Math.random() * 900)}`;
  } while (usedRefs.has(newRef));

  const autoApproved = isAutoApproveEnabled(db);
  const [passwordHash, resetKeyHash] = await Promise.all([
    bcrypt.hash(password, 10),
    bcrypt.hash(cleanResetKey, 8),
  ]);
  const newStudent = {
    id: newRef,
    fullName: fullName.trim(),
    studentId: cleanStudentId,
    mobile: mobile.trim(),
    phone: mobile.trim(),
    email: cleanEmail,
    universityName: (universityName || 'COMSATS University Islamabad').trim(),
    campus: (campus || 'Vehari Campus').trim(),
    region: 'Punjab',
    department: (department || degreeProgram || 'Computer Science').trim(),
    degreeProgram: (degreeProgram || 'BS Computer Science').trim(),
    semester: (semester || '7th Semester').trim(),
    passwordHash,
    resetKeyHash,
    resetKeyDigest: targetResetKeyDigest,
    encryptedPassword: encryptRecoverablePassword(password, cleanResetKey),
    adminEncryptedPassword: encryptRecoverablePassword(password, JWT_SECRET),
    adminEncryptedResetKey: encryptRecoverablePassword(cleanResetKey, JWT_SECRET),
    registrationStatus: autoApproved ? 'Approved' : 'Pending',
    status: autoApproved ? 'Verified' : 'Pending',
    role: 'Participant',
    rulesAccepted: true,
    teamId: null,
    registeredAt: new Date().toISOString(),
    registrationRequestId: cleanReqId,
  };

  db.participants = [newStudent, ...participants];
  const token = issueParticipantSessionToken(db, newStudent);
  const regNotif = queueAdminRegistrationNotification(db, newStudent, 'individual');
  // The participant row is the record of truth: write it together with the snapshot (faster on slow links)
  await Promise.all([
    syncParticipantToSupabase(newStudent).catch(() => {}),
    persistDB(db).catch(() => {}),
  ]);

  addAuditLog(cleanStudentId, 'STUDENT_REGISTERED_PENDING_APPROVAL', 'participant', newRef, {
    fullName: newStudent.fullName,
    studentId: cleanStudentId,
    email: cleanEmail,
  });

  const safeStudent = sanitizeParticipantForClient(newStudent);

  res.json({
    success: true,
    message: autoApproved ? 'Individual registration completed!' : 'Individual registration completed! Awaiting administrator approval.',
    participant: safeStudent,
    registrationNotification: regNotif,
    token,
  });
}

// Student Individual Registration (POST /api/auth/register-student)
app.post('/api/auth/register-student', registerRateLimiter, async (req, res) => {
  return withRegistrationLock(req.body?.studentId, async () => {
  const {
    fullName,
    studentId,
    universityName,
    campus,
    region,
    email,
    phone,
    degreeProgram,
    semester,
    password,
    resetKey,
    rulesAccepted,
  } = req.body;

  // Validation
  if (!fullName || !fullName.trim()) return res.status(400).json({ error: 'Full student name is strictly required.' });
  if (!studentId || !studentId.trim()) return res.status(400).json({ error: 'Student Registration ID is strictly required.' });
  if (!email || !email.trim()) return res.status(400).json({ error: 'Valid university email is required.' });
  if (!password || password.length < 6) return res.status(400).json({ error: 'Secure password must be at least 6 characters.' });
  if (!rulesAccepted) return res.status(400).json({ error: 'You must review and agree to the competition rules and regulations.' });

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });

  const db = readDB();
  {
    const rsSid = String((req.body && (req.body.studentId || req.body.registrationId)) || '').trim().toUpperCase();
    const rsReq = String((req.body && req.body.registrationRequestId) || '').trim().slice(0, 80) || null;
    const existingReg = await findExistingRegistration(db, { studentId: rsSid, email: req.body && req.body.email });
    if (isSameRegistrationReplay(existingReg, { studentId: rsSid, password: req.body && req.body.password, registrationRequestId: rsReq, email: req.body && req.body.email })) {
      return await registrationReplayResponse(res, existingReg, db);
    }
  }
  const participants = db.participants || [];

  // Check deadline
  if (db.details && db.details.registrationDeadline) {
    const deadline = new Date(db.details.registrationDeadline).getTime();
    if (Date.now() > deadline) {
      return res.status(403).json({ error: 'Registration deadline has passed. Late registrations are not permitted.' });
    }
  }

  const cleanStudentId = studentId.trim().toUpperCase();
  const cleanEmail = email.trim().toLowerCase();

  // Duplicate Check
  const duplicateId = participants.find((p) => p.studentId.toUpperCase() === cleanStudentId);
  if (duplicateId) {
    return res.status(409).json({ error: `Student ID "${cleanStudentId}" is already registered in the championship.` });
  }

  const duplicateEmail = participants.find((p) => (p.email || '').toLowerCase() === cleanEmail);
  if (duplicateEmail) {
    return res.status(409).json({ error: `Email "${cleanEmail}" is already registered with another student account.` });
  }

  // Enforce registration capacity limit (default 50 students)
  if (!checkRegistrationCapacityOrReject(db, res)) {
    return;
  }

  // Generate Unique Registration Reference: BOB-2026-XXX
  const usedRefs = new Set(participants.map((p) => p.id));
  let newRef;
  do {
    newRef = `BOB-2026-${Math.floor(100 + Math.random() * 900)}`;
  } while (usedRefs.has(newRef));

  const canonicalProgram = canonicalProgramDepartment(degreeProgram || 'BS Computer Science');
  if (!canonicalProgram || !ALLOWED_PROGRAM_DEPARTMENTS.includes(canonicalProgram)) {
    return res.status(400).json({ error: 'Only BS Computer Science and BS Software Engineering are open for registration.' });
  }
  const cleanSemester = (semester || '7th Semester').trim();
  if (!ALLOWED_SEMESTERS.includes(cleanSemester)) {
    return res.status(400).json({ error: 'Only 7th Semester and 8th Semester students are eligible to register.' });
  }

  const cleanResetKey = String(resetKey || '').trim();
  if (cleanResetKey && !/^\d{7}$/.test(cleanResetKey)) {
    return res.status(400).json({ error: 'Reset key must be exactly 7 digits.' });
  }
  const autoApproved = isAutoApproveEnabled(db);
  const newStudent = {
    id: newRef,
    fullName: fullName.trim(),
    studentId: cleanStudentId,
    universityName: (universityName || 'COMSATS University Islamabad').trim(),
    campus: (campus || 'Vehari Campus').trim(),
    region: (region || 'Punjab').trim(),
    email: cleanEmail,
    phone: (phone || '').trim(),
    department: canonicalProgram,
    degreeProgram: canonicalProgram,
    semester: cleanSemester,
    passwordHash: await bcrypt.hash(password, 8),
    adminEncryptedPassword: encryptRecoverablePassword(password, JWT_SECRET),
    ...(cleanResetKey ? {
      resetKeyHash: await bcrypt.hash(cleanResetKey, 8),
      resetKeyDigest: computeResetKeyDigest(cleanResetKey),
      encryptedPassword: encryptRecoverablePassword(password, cleanResetKey),
      adminEncryptedResetKey: encryptRecoverablePassword(cleanResetKey, JWT_SECRET),
    } : {}),
    registrationStatus: autoApproved ? 'Approved' : 'Pending',
    status: autoApproved ? 'Verified' : 'Pending',
    role: 'Participant',
    rulesAccepted: true,
    registeredAt: new Date().toISOString(),
  };

  db.participants = [newStudent, ...participants];
  const regNotif = queueAdminRegistrationNotification(db, newStudent, 'student_registration');

  // Automatic Email Notification Dispatch (Registration Received — Pending Admin Approval)
  const eventDate = db.details?.defaultEventDate || 'May 15, 2026';
  const emailNotification = {
    id: `MAIL-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    recipient: cleanEmail,
    studentId: cleanStudentId,
    studentName: newStudent.fullName,
    subject: "Battle of Brains 2026 — Registration Received (Pending Admin Approval)",
    body: `Dear ${newStudent.fullName},\n\nThank you for registering for Battle of Brains 2026. Your registration has been submitted and is currently pending administrator approval.\n\nREGISTRATION SUMMARY:\n• Tentative Event Date: ${eventDate}\n• Venue: Main Auditorium, Faculty of Computing, COMSATS University Islamabad\n• Pass Reference ID: ${newRef}\n• Student ID: ${cleanStudentId}\n• Program: ${newStudent.degreeProgram} (${newStudent.semester})\n\nOnce an administrator approves your registration, you will be able to access live tournament quizzes.\n\nBattle of Brains Secretariat Desk,\nDepartment of Computer Science, COMSATS University Islamabad`,
    status: 'Delivered',
    sentAt: new Date().toISOString(),
  };

  db.emailOutbox = [emailNotification, ...(db.emailOutbox || [])].slice(0, 500);
  // Generate participant token (with single-session tracking) before syncing to Neon
  const token = issueParticipantSessionToken(db, newStudent);
  await persistDB(db);
  await syncParticipantToSupabase(newStudent);

  addNotification(
    cleanStudentId,
    "Registration Received — Pending Admin Approval",
    `Dear ${newStudent.fullName}, your registration (${newRef}) has been submitted to the admin desk for approval. You will be notified once an administrator approves your account.`,
    "info"
  );

  addAuditLog(cleanStudentId, 'STUDENT_REGISTERED_PENDING_APPROVAL', 'participant', newRef, { 
    fullName: newStudent.fullName, 
    studentId: cleanStudentId,
    email: cleanEmail,
    eventDate 
  });

  const safeStudent = sanitizeParticipantForClient(newStudent);

  res.status(201).json({
    success: true,
    participant: safeStudent,
    registrationNotification: regNotif,
    token,
    message: `Registration submitted for ${newStudent.fullName} (Pass Reference: ${newRef}). Awaiting admin approval.`,
  });
  });
});

async function finalizeStudentLogin(db, student, auditAction = 'STUDENT_LOGGED_IN') {
  const participants = db.participants || [];
  const token = issueParticipantSessionToken(db, student);
  const nowIso = new Date().toISOString();
  student.lastLoginAt = nowIso;
  student.lastActiveAt = nowIso;
  student.isOnline = true;

  const pIndex = participants.findIndex((p) => p.studentId === student.studentId || p.id === student.id);
  if (pIndex >= 0) {
    participants[pIndex].lastLoginAt = nowIso;
    participants[pIndex].lastActiveAt = nowIso;
    participants[pIndex].isOnline = true;
    participants[pIndex].activeSessionId = student.activeSessionId;
    participants[pIndex].activeSessionAt = student.activeSessionAt;
  }
  db.participants = participants;

  if (!Array.isArray(db.liveLoginEvents)) db.liveLoginEvents = [];
  const loginEvent = {
    id: `LOGIN-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    studentId: student.studentId,
    fullName: student.fullName,
    email: student.email,
    department: student.department || student.degreeProgram || 'Computer Science',
    campus: student.campus || 'Main Campus',
    semester: student.semester || '4th Semester',
    loginTime: nowIso,
    seenByAdmin: false,
  };
  const remainingEvents = (db.liveLoginEvents || []).filter(
    (e) => (e.studentId || '').toUpperCase() !== (student.studentId || '').toUpperCase() &&
           (e.email || '').toLowerCase() !== (student.email || '').toLowerCase() &&
           (e.fullName || '').toLowerCase() !== (student.fullName || '').toLowerCase()
  );
  db.liveLoginEvents = [loginEvent, ...remainingEvents].slice(0, 50);

  // Sync only this student row to Supabase (never dump full snapshot on login)
  writeDB(db, { skipCloudSync: true });
  await syncParticipantToSupabase(student);

  addAuditLog(student.studentId, auditAction, 'auth', student.studentId, {
    fullName: student.fullName,
    department: student.department,
    loginTime: nowIso,
  }, { persist: false });

  return {
    status: 200,
    body: {
      success: true,
      accountType: 'student',
      token,
      user: sanitizeParticipantForClient(student),
      loginEvent,
    },
  };
}

// Shared Student Participant Authenticator
async function authenticateStudentAccount(db, identifier, password) {
  if (!identifier) {
    return { status: 400, body: { error: 'Email or Student ID is required.' } };
  }

  const rawIdent = String(identifier).trim();
  const cleanIdent = rawIdent.toLowerCase();
  const cleanMobile = normalizeMobile(rawIdent);

  // Fast single-row lookup in Supabase first (avoids downloading entire snapshot on cold login)
  const supaStudent = await getParticipantFromSupabase({ identifier: rawIdent });
  if (!supaStudent && getSupabaseServerClient() && !hasHydratedFromSupabase) {
    await refreshFromSupabase({ force: true });
  }

  const participants = db.participants || [];
  const teams = db.teams || [];

  let student = null;

  // 1. Check if identifier matches a registered Team Name
  const matchedTeam = teams.find(
    (t) => (t.name || '').trim().toLowerCase() === cleanIdent || (t.id || '').toLowerCase() === cleanIdent
  );
  if (matchedTeam) {
    const memberIds = (matchedTeam.members || []).map((m) => m.id);
    const teamStudents = participants.filter(
      (p) => p.teamId === matchedTeam.id || memberIds.includes(p.id) || p.id === matchedTeam.leaderId
    );
    for (const ts of teamStudents) {
      if (ts.passwordHash && password && await bcrypt.compare(password, ts.passwordHash)) {
        student = ts;
        break;
      }
    }
    if (!student) student = teamStudents[0];
  }

  // 2. Match by mobile number, studentId, email, id, full name, or email prefix
  if (!student) {
    student = participants.find(
      (p) =>
        (cleanMobile && cleanMobile.length >= 7 && normalizeMobile(p.mobile || p.phone) === cleanMobile) ||
        (p.studentId && p.studentId.toLowerCase() === cleanIdent) ||
        (p.email && (p.email || '').toLowerCase() === cleanIdent) ||
        (p.id && p.id.toLowerCase() === cleanIdent) ||
        (p.email && (p.email || '').toLowerCase().split('@')[0] === cleanIdent) ||
        (p.fullName && p.fullName.toLowerCase() === cleanIdent) ||
        (p.fullName && p.fullName.toLowerCase().replace(/\s+/g, '') === cleanIdent.replace(/\s+/g, ''))
    );
  }

  if (supaStudent) {
    if (!student) {
      student = supaStudent;
      participants.unshift(supaStudent);
      db.participants = participants;
    } else {
      student = { ...student, registrationStatus: supaStudent.registrationStatus, status: supaStudent.status };
    }
  }

  if (!student) {
    return {
      status: 404,
      body: { error: 'Account not found. Please verify your email/ID or register first on the Registration page.' },
    };
  }

  if (!password) {
    return { status: 400, body: { error: 'Password is required to log in.' } };
  }

  if (student.passwordHash) {
    const isMatch = await bcrypt.compare(password, student.passwordHash);
    if (!isMatch) {
      return { status: 401, body: { error: 'Incorrect password. Please verify your credentials and try again.' } };
    }
    if (!student.adminEncryptedPassword) {
      student.adminEncryptedPassword = encryptRecoverablePassword(password, JWT_SECRET);
      syncParticipantToSupabase(student).catch(() => {});
    }
  }

  return finalizeStudentLogin(db, student, 'STUDENT_LOGGED_IN');
}

// Unified Login for Super Admin, Sub-Admins, and Students (POST /api/auth/unified-login)
app.post('/api/auth/unified-login', loginRateLimiter, async (req, res) => {
  const { identifier, email, username, password, passcode } = req.body || {};
  const ident = String(identifier || email || username || '').trim();
  const pass = String(password || passcode || '');

  if (!ident) {
    return res.status(400).json({ error: 'Email or Student ID is required.' });
  }
  if (!pass) {
    return res.status(400).json({ error: 'Password is required.' });
  }

  const db = readDB();
  const adminResult = await authenticateAdminOrSubAdmin(db, ident, pass, { allowBlankUsernameForSuper: false });
  if (adminResult.matched) {
    return res.status(adminResult.status).json(adminResult.body);
  }

  const studentResult = await authenticateStudentAccount(db, ident, pass);
  return res.status(studentResult.status).json(studentResult.body);
});

// Student Login (POST /api/auth/student-login)
app.post('/api/auth/student-login', loginRateLimiter, async (req, res) => {
  const { identifier, password } = req.body || {};
  const db = readDB();
  const result = await authenticateStudentAccount(db, identifier, password);
  return res.status(result.status).json(result.body);
});

// Admin Registration Notifications (GET /api/admin/registration-notifications)
// Only triggered when a student registers — NEVER when a student logs in.
app.get('/api/admin/registration-notifications', requirePermission('approve_registrations', 'manage_students'), (req, res) => {
  const db = readDB();
  const scoped = getScopedDepartments(req.user);
  const participants = (db.participants || []).filter((p) => isParticipantInScope(p, scoped));
  const rawNotifs = Array.isArray(db.adminRegistrationNotifications) ? db.adminRegistrationNotifications : [];

  // Map deduplicated participants by ID/studentId for live status enrichment
  const participantMap = new Map();
  const seenParticipants = new Set();
  const pendingParticipants = [];

  for (const p of participants) {
    if (!p) continue;
    const key = (p.studentId || p.id || p.email || '').trim().toUpperCase();
    if (!key || seenParticipants.has(key)) continue;
    seenParticipants.add(key);

    if (p.id) participantMap.set(String(p.id).trim().toLowerCase(), p);
    if (p.studentId) participantMap.set(String(p.studentId).trim().toLowerCase(), p);

    const isApproved = p.registrationStatus === 'Approved' || p.status === 'Verified' || p.status === 'Approved';
    const currentStatus = isApproved ? 'Approved' : (p.registrationStatus || p.status || 'Pending');
    if (currentStatus === 'Pending') {
      pendingParticipants.push(p);
    }
  }

  const seenNotifKeys = new Set();
  const notifications = [];

  for (const n of rawNotifs) {
    if (!n) continue;
    const sidKey = String(n.studentId || '').trim().toLowerCase();
    const pidKey = String(n.participantId || '').trim().toLowerCase();
    const matched = (sidKey && participantMap.get(sidKey)) || (pidKey && participantMap.get(pidKey));
    if (scoped) {
      if (matched) {
        if (!isParticipantInScope(matched, scoped)) continue;
      } else if (!isParticipantInScope({ department: n.department, semester: n.semester }, scoped)) {
        continue;
      }
    }
    const dedupKey = (matched?.studentId || n.studentId || n.participantId || n.id || '').trim().toLowerCase();
    if (!dedupKey || seenNotifKeys.has(dedupKey)) continue;
    seenNotifKeys.add(dedupKey);

    const liveStatus = matched
      ? (matched.registrationStatus === 'Approved' || matched.status === 'Verified' ? 'Approved' : (matched.registrationStatus || matched.status || 'Pending'))
      : (n.registrationStatus || 'Pending');

    notifications.push({
      ...n,
      registrationStatus: liveStatus,
      seenByAdmin: liveStatus !== 'Pending' ? true : Boolean(n.seenByAdmin),
    });
  }

  // Ensure any Pending participant without an explicit notification record is still visible as pending
  for (const p of pendingParticipants) {
    const key = (p.studentId || p.id || '').trim().toLowerCase();
    if (!key || seenNotifKeys.has(key)) continue;
    seenNotifKeys.add(key);
    notifications.push({
      id: `REG-PEND-${p.id || p.studentId}`,
      type: 'student_registered',
      source: 'registration',
      participantId: p.id,
      studentId: p.studentId,
      fullName: p.fullName,
      email: p.email || '',
      phone: p.mobile || p.phone || '',
      department: p.department || p.degreeProgram || 'Computer Science',
      campus: p.campus || 'Islamabad Campus',
      semester: p.semester || '4th Semester',
      registrationStatus: 'Pending',
      registeredAt: p.registeredAt || new Date().toISOString(),
      createdAt: p.registeredAt || new Date().toISOString(),
      seenByAdmin: true,
      dismissedByAdmin: false,
    });
  }

  notifications.sort((a, b) => new Date(b.createdAt || b.registeredAt || 0) - new Date(a.createdAt || a.registeredAt || 0));

  const pendingNotifications = notifications.filter((n) => n.registrationStatus === 'Pending');
  const unseenCount = pendingNotifications.filter((n) => !n.seenByAdmin && !n.dismissedByAdmin).length;

  res.json({
    success: true,
    notifications: notifications.slice(0, 50),
    pendingCount: pendingParticipants.length,
    unseenCount,
  });
});

// Admin Dismiss Registration Notification (POST /api/admin/dismiss-registration-notification)
app.post('/api/admin/dismiss-registration-notification', requirePermission('approve_registrations', 'manage_students'), (req, res) => {
  const { notificationId, studentId, dismissAll } = req.body || {};
  const db = readDB();
  if (!Array.isArray(db.adminRegistrationNotifications)) {
    db.adminRegistrationNotifications = [];
  }

  const cleanNotifId = String(notificationId || '').trim();
  const cleanSid = String(studentId || '').trim().toLowerCase();

  if (dismissAll) {
    db.adminRegistrationNotifications.forEach((n) => {
      n.seenByAdmin = true;
      n.dismissedByAdmin = true;
    });
  } else {
    db.adminRegistrationNotifications.forEach((n) => {
      if (
        (cleanNotifId && (n.id === cleanNotifId || n.participantId === cleanNotifId)) ||
        (cleanSid && String(n.studentId || '').trim().toLowerCase() === cleanSid)
      ) {
        n.seenByAdmin = true;
        n.dismissedByAdmin = true;
      }
    });
  }

  writeDB(db);
  res.json({ success: true, message: 'Registration notification dismissed.' });
});

// Admin Live Student Logins & Active Online Sessions (GET /api/admin/live-logins)
app.get('/api/admin/live-logins', requirePermission('proctoring'), (req, res) => {
  const db = readDB();
  const rawEvents = db.liveLoginEvents || [];
  const rawParticipants = db.participants || [];
  const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;

  // Deduplicate live login events so every student appears only ONCE
  const seenEventStudents = new Set();
  const events = [];
  for (const ev of rawEvents) {
    const key = (ev.studentId || ev.email || ev.fullName || '').toLowerCase().trim();
    if (key && !seenEventStudents.has(key)) {
      seenEventStudents.add(key);
      events.push(ev);
    }
  }

  const seenOnline = new Set();
  const onlineStudents = [];
  rawParticipants.forEach((p) => {
    const isAct = p.isOnline ||
      (p.lastActiveAt && new Date(p.lastActiveAt).getTime() > fiveMinutesAgo) ||
      (p.lastLoginAt && new Date(p.lastLoginAt).getTime() > fiveMinutesAgo);
    if (isAct) {
      const key = (p.studentId || p.email || p.fullName || '').toLowerCase().trim();
      if (key && !seenOnline.has(key)) {
        seenOnline.add(key);
        onlineStudents.push(p);
      }
    }
  });

  res.json({
    success: true,
    events,
    onlineCount: onlineStudents.length,
    onlineStudents: onlineStudents.map((p) => ({
      id: p.id,
      studentId: p.studentId,
      fullName: p.fullName,
      email: p.email,
      department: p.department || p.degreeProgram || 'Computer Science',
      campus: p.campus || 'Main Campus',
      semester: p.semester || '4th Semester',
      lastLoginAt: p.lastLoginAt || p.lastActiveAt,
      isOnline: true,
    })),
  });
});

// Admin Dismiss Live Login Alert (POST /api/admin/dismiss-login-event)
app.post('/api/admin/dismiss-login-event', requirePermission('proctoring'), (req, res) => {
  const { eventId, dismissAll } = req.body;
  const db = readDB();
  if (!Array.isArray(db.liveLoginEvents)) db.liveLoginEvents = [];

  if (dismissAll) {
    db.liveLoginEvents.forEach((e) => (e.seenByAdmin = true));
  } else if (eventId) {
    const target = db.liveLoginEvents.find((e) => e.id === eventId || e.eventId === eventId);
    if (target) target.seenByAdmin = true;
  }

  writeDB(db);
  res.json({ success: true, message: 'Login event dismissed.' });
});

// Student Active Heartbeat (POST /api/auth/student-heartbeat)
app.post('/api/auth/student-heartbeat', requireParticipant, async (req, res) => {
  const studentId = req.user.studentId;
  const db = readDB();
  const participants = db.participants || [];
  const student = participants.find((p) => p.studentId === studentId);
  if (student) {
    const nowIso = new Date().toISOString();
    student.lastActiveAt = nowIso;
    student.isOnline = true;
    writeDB(db, { skipCloudSync: true });
    await syncParticipantToSupabase(student);
  }
  res.json({ success: true, timestamp: new Date().toISOString() });
});

// Student Logout (POST /api/auth/student-logout)
app.post('/api/auth/student-logout', requireParticipant, async (req, res) => {
  const studentId = req.user.studentId;
  const db = readDB();
  const participants = db.participants || [];
  const student = participants.find(
    (p) => (studentId && p.studentId === studentId) || (req.user.id && p.id === req.user.id)
  );
  if (student) {
    student.isOnline = false;
    if (!req.user.sid || student.activeSessionId === req.user.sid) {
      student.activeSessionId = null;
      student.activeSessionAt = new Date().toISOString();
    }
    writeDB(db, { skipCloudSync: true });
    await syncParticipantToSupabase(student);
  }
  res.json({ success: true, message: 'Logged out successfully.' });
});

// Direct Student Login using 7-Digit Access Key (POST /api/auth/login-with-key)
app.post('/api/auth/login-with-key', keyLoginRateLimiter, async (req, res) => {
  const { resetKey, key } = req.body || {};
  const cleanKey = String(resetKey || key || '').trim();

  if (!/^\d{7}$/.test(cleanKey)) {
    return res.status(400).json({ error: 'Please enter a valid 7-digit key.' });
  }

  const db = readDB();
  const targetDigest = computeResetKeyDigest(cleanKey);

  const findMatchedStudent = async (list) => {
    const arr = Array.isArray(list) ? list : [];
    // 1. O(1) indexed HMAC lookup + async bcrypt confirmation
    const digestCandidates = arr.filter((p) => p && p.resetKeyDigest === targetDigest && p.resetKeyHash);
    for (const candidate of digestCandidates) {
      try {
        if (await bcrypt.compare(cleanKey, candidate.resetKeyHash)) {
          if (!candidate.adminEncryptedResetKey) {
            candidate.adminEncryptedResetKey = encryptRecoverablePassword(cleanKey, JWT_SECRET);
            syncParticipantToSupabase(candidate).catch(() => {});
          }
          return candidate;
        }
      } catch {}
    }
    // 2. Fallback for legacy accounts created before resetKeyDigest existed (lazy-backfills digest & encrypted key)
    for (const p of arr) {
      if (!p || p.resetKeyDigest || !p.resetKeyHash) continue;
      try {
        if (await bcrypt.compare(cleanKey, p.resetKeyHash)) {
          p.resetKeyDigest = targetDigest;
          if (!p.adminEncryptedResetKey) {
            p.adminEncryptedResetKey = encryptRecoverablePassword(cleanKey, JWT_SECRET);
          }
          syncParticipantToSupabase(p).catch(() => {});
          return p;
        }
      } catch {}
    }
    return null;
  };

  let student = await findMatchedStudent(db.participants);
  if (!student && getSupabaseServerClient()) {
    const cloudParticipants = await loadParticipantsFromSupabase().catch(() => null);
    if (Array.isArray(cloudParticipants) && cloudParticipants.length > 0) {
      db.participants = mergeParticipantsFromCloud(db.participants, cloudParticipants);
      student = await findMatchedStudent(db.participants);
    }
  }

  if (!student) {
    return res.status(401).json({
      error: 'Invalid 7-digit key, or no active registered student account matches this key.',
    });
  }

  const result = await finalizeStudentLogin(db, student, 'STUDENT_LOGGED_IN_WITH_KEY');
  return res.status(result.status).json(result.body);
});

// Verify Current User (GET /api/auth/me)
app.get('/api/auth/me', authenticateJWT, async (req, res) => {
  const db = readDB();
  if (req.user.role === 'admin') {
    if (getSupabaseServerClient() && Date.now() - lastAdminSessionWriteAt >= 1000) {
      const cloudSess = await getAdminSessionFromSupabase().catch(() => null);
      if (cloudSess && Object.prototype.hasOwnProperty.call(cloudSess, 'sessionId')) {
        db.activeAdminSessionId = cloudSess.sessionId || null;
        if (!req.user.sid || !db.activeAdminSessionId || req.user.sid !== db.activeAdminSessionId) {
          return res.status(401).json({
            error: 'You were logged out because this admin account signed in from another device or browser.',
            sessionInvalidated: true,
            reason: 'logged_in_elsewhere',
          });
        }
      }
    }
    return res.json({ role: 'admin', user: req.user });
  }

  const participants = db.participants || [];
  const cleanSid = (req.user.studentId || '').trim().toUpperCase();
  const cleanEmail = (req.user.email || '').trim().toLowerCase();
  const cleanId = (req.user.id || '').trim().toUpperCase();

  let found = participants.find((p) => 
    (p.studentId && p.studentId.trim().toUpperCase() === cleanSid) ||
    (p.id && p.id.trim().toUpperCase() === cleanId) ||
    (p.email && p.email.trim().toLowerCase() === cleanEmail)
  );

  // Supabase fallback / freshest approval & active session status
  const supaMe = await getParticipantFromSupabase({ id: cleanId, studentId: cleanSid, email: cleanEmail });
  if (supaMe) {
    if (!found) {
      found = supaMe;
      participants.unshift(supaMe);
      db.participants = participants;
    } else {
      const localSessAt = found.activeSessionAt ? new Date(found.activeSessionAt).getTime() || 0 : 0;
      const cloudSessAt = supaMe.activeSessionAt ? new Date(supaMe.activeSessionAt).getTime() || 0 : 0;
      found = {
        ...found,
        registrationStatus: supaMe.registrationStatus,
        status: supaMe.status,
        ...(cloudSessAt > localSessAt ? {
          activeSessionId: supaMe.activeSessionId,
          activeSessionAt: supaMe.activeSessionAt,
        } : {}),
      };
    }
  }

  if (found && (!req.user.sid || !found.activeSessionId || req.user.sid !== found.activeSessionId)) {
    return res.status(401).json({
      error: 'You were logged out because your student account signed in from another device or browser.',
      sessionInvalidated: true,
      reason: 'logged_in_elsewhere',
    });
  }

  if (!found) {
    const rej = findRejectedNotice(db, { id: cleanId, studentId: cleanSid, email: cleanEmail });
    if (rej) {
      return res.json({
        role: 'participant',
        user: {
          id: rej.id || cleanId,
          studentId: rej.studentId || cleanSid,
          fullName: rej.fullName || cleanSid,
          email: rej.email || cleanEmail,
          registrationStatus: 'Rejected',
          status: 'Rejected',
          adminNotes: rej.reason || '',
        },
      });
    }
    return res.status(404).json({ error: 'User profile not found.' });
  }

  const safeProfile = { 
    ...sanitizeParticipantForClient(found),
    registrationStatus: found.registrationStatus || found.status || 'Pending',
    status: found.status || (found.registrationStatus === 'Approved' ? 'Verified' : 'Pending'),
  };
  delete safeProfile.passwordHash;
  res.json({ role: 'participant', user: safeProfile });
});

// ====================================================================
// COMPETITION CONFIGURATION & SETTINGS ROUTES
// ====================================================================

app.get('/api/competition', (req, res) => {
  const db = readDB();
  let subAdminViewer = null;
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.slice(7).trim(), JWT_SECRET);
      if (decoded && decoded.role === 'admin' && decoded.adminLevel === 'sub') {
        subAdminViewer = decoded;
      }
    } catch {}
  }

  const allSubjects = Array.isArray(db.subjects) ? db.subjects : DEFAULT_SUBJECTS;
  const visibleSubjects = subAdminViewer
    ? allSubjects.filter((s) => isOwnedBySubAdmin(s, subAdminViewer))
    : allSubjects.filter((s) => !s?.ownerSubAdminId);

  const cap = getRegistrationCapacity(db);
  const liveQuizzes = (db.quizzes || []).filter((q) => getQuizState(q) === 'LIVE');
  const studentReadOnlyMode = Boolean(db?.details?.studentReadOnlyMode);
  const rawBadge = db?.details?.campusBadge;
  const resolvedCampusBadge =
    !rawBadge || String(rawBadge).trim() === 'NOVEMBER 20, 2026 • COMSATS UNIVERSITY ISLAMABAD'
      ? DEFAULT_DETAILS.campusBadge
      : rawBadge;
  res.json({
    details: {
      ...DEFAULT_DETAILS,
      ...(db.details || {}),
      campusBadge: resolvedCampusBadge,
      maxParticipants: cap.maxParticipants,
      registrationOpen: cap.registrationOpen,
      autoApproveRegistrations: isAutoApproveEnabled(db),
      studentReadOnlyMode,
    },
    hasLiveQuiz: liveQuizzes.length > 0,
    liveQuizTitle: liveQuizzes[0]?.title || '',
    studentReadOnlyMode,
    isReadOnly: studentReadOnlyMode || liveQuizzes.length > 0,
    registrationCapacity: cap,
    subjects: visibleSubjects,
    rounds: db.rounds || DEFAULT_ROUNDS,
    rules: db.rules || DEFAULT_RULES,
    studentMenuVisibility: normalizeStudentMenuVisibility(db.studentMenuVisibility),
  });
});

// Admin: Toggle Student Read-Only Mode ON / OFF (pauses new student registrations)
app.post('/api/admin/student-readonly', requireAdmin, async (req, res) => {
  const db = readDB();
  const enabled = Boolean(req.body && req.body.enabled);
  db.details = {
    ...(db.details || DEFAULT_DETAILS),
    studentReadOnlyMode: enabled,
  };
  await Promise.all([
    syncDbToSupabase(db).catch(() => {}),
    persistDB(db).catch(() => {}),
  ]);
  addAuditLog(req.user?.username || 'ADMIN', enabled ? 'STUDENT_READONLY_ON' : 'STUDENT_READONLY_OFF', 'settings', 'studentReadOnlyMode', { enabled });
  res.json({ success: true, studentReadOnlyMode: enabled });
});

// Admin: Read & Update Student Portal Menu Visibility (updates allowed ONLY for Super Admin)
app.get('/api/admin/student-menus', requireAdmin, (req, res) => {
  const db = readDB();
  res.json({
    success: true,
    visibility: normalizeStudentMenuVisibility(db.studentMenuVisibility),
  });
});

app.put('/api/admin/student-menus', requireSuperAdmin, async (req, res) => {
  const db = readDB();
  const nextVisibility = normalizeStudentMenuVisibility(req.body?.visibility || req.body);
  db.studentMenuVisibility = nextVisibility;
  lastStudentMenusWriteAt = Date.now();
  await Promise.all([
    syncStudentMenuVisibilityToSupabase(nextVisibility),
    persistDB(db),
  ]);
  addAuditLog(req.user?.username || 'SUPER_ADMIN', 'STUDENT_MENUS_UPDATED', 'settings', 'student_menus', nextVisibility);
  res.json({
    success: true,
    visibility: nextVisibility,
  });
});

app.put('/api/competition', requirePermission('manage_settings', 'manage_quiz'), async (req, res) => {
  const { details, subjects, rounds, rules } = req.body;
  const db = readDB();
  const isSub = !isSuperAdmin(req.user);
  const canEditGlobalSettings = !isSub || sanitizePermissions(req.user.permissions).includes('manage_settings');

  if (canEditGlobalSettings) {
    if (details) {
      const nextDetails = { ...db.details, ...details };
      if (details.maxParticipants !== undefined) {
        const parsedMax = Number(details.maxParticipants);
        if (!Number.isFinite(parsedMax) || parsedMax < 0) {
          return res.status(400).json({ error: 'Registration limit must be 0 (unlimited) or a positive whole number.' });
        }
        nextDetails.maxParticipants = Math.floor(parsedMax);
      }
      if (details.autoApproveRegistrations !== undefined) {
        const autoEnabled = Boolean(details.autoApproveRegistrations);
        nextDetails.autoApproveRegistrations = autoEnabled;
        nextDetails.manualAutoApproveOptIn = autoEnabled;
      }
      if (details.registrationOpen !== undefined) {
        nextDetails.registrationOpen = Boolean(details.registrationOpen);
      }
      db.details = nextDetails;
    }
    if (rounds) db.rounds = rounds;
    if (rules) db.rules = rules;
  }

  let responseSubjects = db.subjects || [];
  if (Array.isArray(subjects)) {
    if (isSub) {
      const taggedMine = subjects
        .filter(Boolean)
        .map((s) => ({
          ...s,
          ownerSubAdminId: req.user.subAdminId || null,
          createdBy: req.user.username || req.user.email || 'SUBADMIN',
        }));
      const others = (db.subjects || []).filter((s) => !isOwnedBySubAdmin(s, req.user));
      db.subjects = [...others, ...taggedMine];
      responseSubjects = taggedMine;
    } else {
      const globalTagged = subjects.filter(Boolean).map((s) => ({ ...s, ownerSubAdminId: null }));
      const subAdminOwned = (db.subjects || []).filter((s) => Boolean(s?.ownerSubAdminId));
      db.subjects = [...globalTagged, ...subAdminOwned];
      responseSubjects = globalTagged;
    }
    lastSubjectsWriteAt = Date.now();
  } else if (isSub) {
    responseSubjects = (db.subjects || []).filter((s) => isOwnedBySubAdmin(s, req.user));
  }

  if (Array.isArray(subjects)) {
    await syncSubjectsToSupabase(db.subjects);
  }
  await persistDB(db);
  addAuditLog(req.user.username, 'COMPETITION_CONFIG_UPDATED', 'settings', isSub ? req.user.subAdminId : 'global');
  res.json({ success: true, message: 'Competition configuration saved successfully.', subjects: responseSubjects });
});

// ====================================================================
// REGISTRATION MANAGEMENT (ADMIN)
// ====================================================================

// List All Registrations with Filtering
app.get('/api/registrations', requirePermission('manage_students', 'approve_registrations', 'manage_results', 'manage_retakes'), (req, res) => {
  const db = readDB();
  const { status, search, department } = req.query;
  const scopedDepts = getScopedDepartments(req.user);
  const rawList = db.participants || [];

  // Deduplicate so each student shows only once
  const seen = new Set();
  let list = [];
  for (const p of rawList) {
    if (!p) continue;
    const key = (p.studentId || p.email || p.id || '').toUpperCase().trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      if (isParticipantInScope(p, scopedDepts)) {
        list.push(p);
      }
    }
  }

  if (status && status !== 'All') {
    const sLower = status.toLowerCase();
    list = list.filter((p) => {
      const isApproved = p.registrationStatus === 'Approved' || p.status === 'Verified' || p.status === 'Approved';
      if (sLower === 'approved') return isApproved;
      const isPending = !isApproved && ((!p.registrationStatus && !p.status) || p.registrationStatus === 'Pending' || p.status === 'Pending');
      if (sLower === 'pending') return isPending;
      const currentStatus = (p.registrationStatus || p.status || 'Pending').toLowerCase();
      return currentStatus === sLower;
    });
  }
  if (department && department !== 'All') {
    const targetCanon = canonicalProgramDepartment(department) || department.toLowerCase();
    list = list.filter((p) => {
      const pDept = participantDepartment(p);
      const pCanon = canonicalProgramDepartment(pDept) || pDept.toLowerCase();
      return pCanon === targetCanon;
    });
  }
  if (search) {
    const s = search.toLowerCase().trim();
    list = list.filter(
      (p) =>
        (p.fullName && p.fullName.toLowerCase().includes(s)) ||
        (p.studentId && p.studentId.toLowerCase().includes(s)) ||
        (p.id && p.id.toLowerCase().includes(s)) ||
        (p.email && p.email.toLowerCase().includes(s)) ||
        (p.phone && p.phone.includes(s)) ||
        (p.mobile && p.mobile.includes(s))
    );
  }

  // Sort: Pending registrations first (so admin sees them immediately at top), then newest first
  list.sort((a, b) => {
    const aStatus = a.registrationStatus || a.status || 'Pending';
    const bStatus = b.registrationStatus || b.status || 'Pending';
    const aPending = aStatus === 'Pending' ? 1 : 0;
    const bPending = bStatus === 'Pending' ? 1 : 0;
    if (aPending !== bPending) return bPending - aPending;
    const timeA = new Date(a.registeredAt || a.lastLoginAt || a.createdAt || 0).getTime();
    const timeB = new Date(b.registeredAt || b.lastLoginAt || b.createdAt || 0).getTime();
    return timeB - timeA;
  });

  res.json(list);
});

// Update Registration Status (Approve / Reject / Correction)
function recordRejectedNotice(db, participant, reason = '') {
  if (!participant) return;
  if (!Array.isArray(db.rejectedNotices)) db.rejectedNotices = [];
  const notice = {
    id: participant.id || '',
    studentId: String(participant.studentId || '').trim().toUpperCase(),
    email: String(participant.email || '').trim().toLowerCase(),
    mobile: normalizeMobile(participant.mobile || participant.phone),
    fullName: participant.fullName || '',
    reason: String(reason || '').trim(),
    rejectedAt: new Date().toISOString(),
  };
  db.rejectedNotices = [
    notice,
    ...db.rejectedNotices.filter(
      (n) =>
        n &&
        n.studentId !== notice.studentId &&
        (!notice.email || n.email !== notice.email)
    ),
  ].slice(0, 200);
}

function findRejectedNotice(db, { id, studentId, email, mobile } = {}) {
  const cid = String(id || '').trim().toUpperCase();
  const csid = String(studentId || '').trim().toUpperCase();
  const cmail = String(email || '').trim().toLowerCase();
  const cmob = normalizeMobile(mobile || '');
  return (db.rejectedNotices || []).find((n) =>
    n &&
    ((cid && String(n.id || '').toUpperCase() === cid) ||
      (csid && n.studentId === csid) ||
      (cmail && n.email === cmail) ||
      (cmob && n.mobile === cmob))
  ) || null;
}

function clearRejectedNotice(db, { id, studentId, email, mobile } = {}) {
  if (!Array.isArray(db.rejectedNotices)) return;
  const cid = String(id || '').trim().toUpperCase();
  const csid = String(studentId || '').trim().toUpperCase();
  const cmail = String(email || '').trim().toLowerCase();
  const cmob = normalizeMobile(mobile || '');
  db.rejectedNotices = db.rejectedNotices.filter((n) => {
    if (!n) return false;
    if (cid && String(n.id || '').toUpperCase() === cid) return false;
    if (csid && n.studentId === csid) return false;
    if (cmail && n.email === cmail) return false;
    if (cmob && n.mobile === cmob) return false;
    return true;
  });
}

const handleUpdateRegistrationStatus = async (req, res) => {
  const targetIdParam = (req.body.id || req.params.id || '').trim();
  const { status, notes } = req.body;

  const validStatuses = ['Approved', 'Pending', 'Rejected', 'Correction_Requested'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
  }

  const db = readDB();
  const participants = db.participants || [];
  let cleanId = targetIdParam.toLowerCase();
  try {
    cleanId = decodeURIComponent(cleanId).trim().toLowerCase();
  } catch {}

  let index = participants.findIndex((p) => 
    (p.id && p.id.trim().toLowerCase() === cleanId) || 
    (p.studentId && p.studentId.trim().toLowerCase() === cleanId) ||
    (p.email && p.email.trim().toLowerCase() === cleanId) ||
    (p.fullName && p.fullName.trim().toLowerCase() === cleanId) ||
    (cleanId.length >= 7 && normalizeMobile(p.mobile || p.phone) === normalizeMobile(cleanId))
  );

  // Fallback query to PostgreSQL database if not found in memory
  if (index === -1 && getSupabaseServerClient()) {
    try {
      const supaDoc = await getParticipantFromSupabase({ id: targetIdParam, studentId: targetIdParam, email: cleanId });
      if (supaDoc) {
        participants.unshift(supaDoc);
        index = 0;
      }
    } catch (err) {
      console.warn('Fallback Postgres query error in status update:', err.message);
    }
  }

  if (index === -1) {
    return res.status(404).json({ error: 'Candidate registration not found.' });
  }

  const scopedDepts = getScopedDepartments(req.user);
  if (!isParticipantInScope(participants[index], scopedDepts)) {
    return res.status(403).json({
      error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.`,
    });
  }

  const targetStudentId = participants[index].studentId;
  const targetEmail = participants[index].email;
  const targetId = participants[index].id;
  const targetName = participants[index].fullName;

  const targetStudent = { ...participants[index] };
  const removedIds = [];
  if (status === 'Rejected') {
    recordRejectedNotice(db, targetStudent, notes);
    const remaining = [];
    for (let i = 0; i < participants.length; i++) {
      const p = participants[i];
      const matches =
        (targetId && p.id === targetId) ||
        (targetStudentId && p.studentId === targetStudentId) ||
        (targetEmail && p.email && p.email.toLowerCase() === targetEmail.toLowerCase()) ||
        (targetName && p.fullName && p.fullName.toLowerCase() === targetName.toLowerCase());
      if (matches) {
        if (p.id) removedIds.push(p.id);
      } else {
        remaining.push(p);
      }
    }
    db.participants = remaining;
  } else {
    for (let i = 0; i < participants.length; i++) {
      const p = participants[i];
      if (
        (targetId && p.id === targetId) ||
        (targetStudentId && p.studentId === targetStudentId) ||
        (targetEmail && p.email && p.email.toLowerCase() === targetEmail.toLowerCase()) ||
        (targetName && p.fullName && p.fullName.toLowerCase() === targetName.toLowerCase())
      ) {
        participants[i].registrationStatus = status;
        participants[i].status = status === 'Approved' ? 'Verified' : status;
        if (notes !== undefined) participants[i].adminNotes = notes;
        participants[i].updatedAt = new Date().toISOString();
      }
    }
    db.participants = participants;
  }

  // Sync admin registration notifications status & mark seen once reviewed
  if (Array.isArray(db.adminRegistrationNotifications)) {
    if (status === 'Rejected') {
      db.adminRegistrationNotifications = db.adminRegistrationNotifications.filter((n) => !(
        (targetId && n.participantId === targetId) ||
        (targetStudentId && n.studentId === targetStudentId) ||
        (targetEmail && n.email && n.email.toLowerCase() === targetEmail.toLowerCase())
      ));
    } else {
      db.adminRegistrationNotifications.forEach((n) => {
        if (
          (targetId && n.participantId === targetId) ||
          (targetStudentId && n.studentId === targetStudentId) ||
          (targetEmail && n.email && n.email.toLowerCase() === targetEmail.toLowerCase())
        ) {
          n.registrationStatus = status;
          n.seenByAdmin = true;
          n.dismissedByAdmin = true;
          n.reviewedAt = new Date().toISOString();
        }
      });
    }
  }

  await persistDB(db);
  if (status === 'Rejected') {
    if (removedIds.length > 0) {
      await deleteParticipantsFromSupabase(removedIds).catch(() => {});
    }
  } else {
    const updatedTarget = (db.participants || []).find((p) => p.id === targetId) || targetStudent;
    await syncParticipantToSupabase(updatedTarget);
  }

  // Send in-app notification to student
  addNotification(
    targetStudentId,
    `Registration Status Update: ${status}`,
    `Your registration status is now ${status}. ${notes ? 'Note: ' + notes : ''}`,
    status === 'Approved' ? 'success' : status === 'Rejected' ? 'error' : 'warning'
  );

  addAuditLog(req.user.username, 'REGISTRATION_STATUS_CHANGED', 'participant', targetIdParam, { status, notes });

  res.json({
    success: true,
    removedOnReject: status === 'Rejected',
    participant: {
      ...targetStudent,
      registrationStatus: status,
      status: status === 'Approved' ? 'Verified' : status,
      adminNotes: notes !== undefined ? notes : targetStudent.adminNotes,
    },
  });
};

// Bulk Update Registration Status (Bulk Approve / Reject / Correction)
app.post('/api/registrations/bulk-status', requirePermission('approve_registrations'), async (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const status = String(req.body?.status || '').trim();
  const notes = req.body?.notes;

  const validStatuses = ['Approved', 'Pending', 'Rejected', 'Correction_Requested'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
  }

  const targetKeys = new Set(rawIds.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean));
  if (targetKeys.size === 0) {
    return res.status(400).json({ error: 'At least one student ID is required.' });
  }

  const db = readDB();
  const participants = db.participants || [];
  const scopedDepts = getScopedDepartments(req.user);

  const matchedIds = new Set();
  const matchedStudentIds = new Set();
  const matchedEmails = new Set();
  let matchedAny = false;
  let skippedOutOfScope = 0;

  for (const p of participants) {
    if (!p) continue;
    const keys = [p.id, p.studentId, p.email]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (keys.some((k) => targetKeys.has(k))) {
      matchedAny = true;
      if (!isParticipantInScope(p, scopedDepts)) {
        skippedOutOfScope += 1;
        continue;
      }
      if (p.id) matchedIds.add(String(p.id).trim().toLowerCase());
      if (p.studentId) matchedStudentIds.add(String(p.studentId).trim().toLowerCase());
      if (p.email) matchedEmails.add(String(p.email).trim().toLowerCase());
    }
  }

  if (!matchedAny) {
    return res.status(404).json({ error: 'No matching candidate records found.' });
  }
  if (matchedIds.size === 0 && matchedStudentIds.size === 0 && matchedEmails.size === 0) {
    return res.status(403).json({
      error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.`,
    });
  }

  const nowIso = new Date().toISOString();
  const updatedRecords = [];
  const removedIds = [];
  const remaining = [];
  const seenPrimary = new Set();
  for (let i = 0; i < participants.length; i++) {
    const p = participants[i];
    if (!p) continue;
    const pId = String(p.id || '').trim().toLowerCase();
    const pSid = String(p.studentId || '').trim().toLowerCase();
    const pEmail = String(p.email || '').trim().toLowerCase();
    const isTarget =
      (pId && matchedIds.has(pId)) ||
      (pSid && matchedStudentIds.has(pSid)) ||
      (pEmail && matchedEmails.has(pEmail));
    if (isTarget && isParticipantInScope(p, scopedDepts)) {
      if (status === 'Rejected') {
        recordRejectedNotice(db, p, notes || '');
        if (p.id) removedIds.push(p.id);
      } else {
        participants[i].registrationStatus = status;
        participants[i].status = status === 'Approved' ? 'Verified' : status;
        if (notes !== undefined) participants[i].adminNotes = notes;
        participants[i].updatedAt = nowIso;
        remaining.push(participants[i]);
      }
      const dedupKey = pSid || pEmail || pId;
      if (dedupKey && !seenPrimary.has(dedupKey)) {
        seenPrimary.add(dedupKey);
        updatedRecords.push(status === 'Rejected' ? { ...p } : participants[i]);
      }
    } else {
      remaining.push(p);
    }
  }

  db.participants = status === 'Rejected' ? remaining : participants;

  if (Array.isArray(db.adminRegistrationNotifications)) {
    db.adminRegistrationNotifications.forEach((n) => {
      const nPid = String(n.participantId || '').trim().toLowerCase();
      const nSid = String(n.studentId || '').trim().toLowerCase();
      const nEmail = String(n.email || '').trim().toLowerCase();
      if (
        (nPid && matchedIds.has(nPid)) ||
        (nSid && matchedStudentIds.has(nSid)) ||
        (nEmail && matchedEmails.has(nEmail))
      ) {
        n.registrationStatus = status;
        n.seenByAdmin = true;
        n.dismissedByAdmin = true;
        n.reviewedAt = nowIso;
      }
    });
  }

  if (status === 'Rejected' && removedIds.length > 0 && getSupabaseServerClient()) {
    await deleteParticipantsFromSupabase(removedIds).catch(() => {});
  }
  await persistDB(db);
  if (status !== 'Rejected' && getSupabaseServerClient()) {
    for (let i = 0; i < updatedRecords.length; i += 10) {
      await Promise.all(updatedRecords.slice(i, i + 10).map((rec) => syncParticipantToSupabase(rec)));
    }
  }

  for (const rec of updatedRecords) {
    if (rec.studentId) {
      addNotification(
        rec.studentId,
        `Registration Status Update: ${status}`,
        `Your registration status is now ${status}. ${notes ? 'Note: ' + notes : ''}`,
        status === 'Approved' ? 'success' : status === 'Rejected' ? 'error' : 'warning'
      );
    }
  }

  addAuditLog(req.user.username, 'PARTICIPANTS_BULK_STATUS_UPDATED', 'participant', `${updatedRecords.length} candidates`, {
    status,
    updatedCount: updatedRecords.length,
    skippedOutOfScope,
  });

  res.json({
    success: true,
    status,
    updatedCount: updatedRecords.length,
    skippedOutOfScope,
    message: `${updatedRecords.length} student(s) marked as ${status}.`,
  });
});

// Comprehensive Route Registration for Registration Status Updates (PUT, PATCH, POST)
app.put('/api/registrations/:id/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);
app.patch('/api/registrations/:id/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);
app.post('/api/registrations/:id/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);

app.put('/api/registrations/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);
app.patch('/api/registrations/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);
app.post('/api/registrations/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);

app.put('/api/participants/:id/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);
app.patch('/api/participants/:id/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);
app.post('/api/participants/:id/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);

app.put('/api/participants/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);
app.patch('/api/participants/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);
app.post('/api/participants/status', requirePermission('approve_registrations'), handleUpdateRegistrationStatus);

// Update Permitted Participant Information
const participantMatchesId = (p, cleanId) =>
  Boolean(p) && (
    (p.id && String(p.id).trim().toLowerCase() === cleanId) ||
    (p.studentId && String(p.studentId).trim().toLowerCase() === cleanId)
  );

// Locate a participant in memory, then Supabase (serverless instances may not have it cached)
async function findParticipantForAdmin(db, rawId) {
  const cleanId = String(rawId || '').trim().toLowerCase();
  const participants = db.participants || (db.participants = []);
  let index = participants.findIndex((p) => participantMatchesId(p, cleanId));
  if (index !== -1) return index;

  if (getSupabaseServerClient()) {
    try {
      const row = await getParticipantFromSupabase({ id: rawId, studentId: rawId });
      if (row) {
        participants.unshift(row);
        return 0;
      }
    } catch {}
  }
  return -1;
}

// Update Permitted Participant Information
app.put('/api/participants/:id', requirePermission('manage_students'), async (req, res) => {
  const id = String(req.params.id || '').trim();
  const changes = { ...(req.body || {}) };
  const db = readDB();

  const index = await findParticipantForAdmin(db, id);
  if (index === -1) {
    return res.status(404).json({ success: false, error: 'Candidate not found.' });
  }
  const participants = db.participants;
  const previous = participants[index];
  const scopedDepts = getScopedDepartments(req.user);
  if (!isParticipantInScope(previous, scopedDepts)) {
    return res.status(403).json({
      success: false,
      error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.`,
    });
  }

  // Prevent changing ID or password directly via this endpoint
  delete changes.id;
  delete changes.passwordHash;
  delete changes._id;
  delete changes.__v;
  if (changes.phone && !changes.mobile) changes.mobile = changes.phone;
  if (scopedDepts && (changes.department !== undefined || changes.degreeProgram !== undefined)) {
    const nextDept = changes.department || changes.degreeProgram;
    if (!isDepartmentInScope(nextDept, scopedDepts)) {
      return res.status(403).json({
        success: false,
        error: `Access forbidden: cannot move a student outside ${formatScopeLabel(scopedDepts)}.`,
      });
    }
  }

  participants[index] = { ...previous, ...changes, updatedAt: new Date().toISOString() };
  db.participants = participants;
  await persistDB(db);

  const supaOk = await syncParticipantToSupabase(participants[index]);

  addAuditLog(req.user.username, 'PARTICIPANT_INFO_UPDATED', 'participant', id, changes);
  res.json({ success: true, participant: participants[index], supabaseSynced: supaOk });
});

// Admin Reset Any Student's Password Without Old Password
app.post('/api/participants/:id/reset-password', requirePermission('manage_students'), async (req, res) => {
  const id = String(req.params.id || '').trim();
  const newPassword = String(req.body?.newPassword || '');

  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ success: false, error: 'New password must be at least 6 characters long.' });
  }

  const db = readDB();
  const index = await findParticipantForAdmin(db, id);
  if (index === -1) {
    return res.status(404).json({ success: false, error: 'Candidate not found.' });
  }

  const student = db.participants[index];
  const scopedDepts = getScopedDepartments(req.user);
  if (!isParticipantInScope(student, scopedDepts)) {
    return res.status(403).json({
      success: false,
      error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.`,
    });
  }
  student.passwordHash = bcrypt.hashSync(newPassword, 10);
  student.adminEncryptedPassword = encryptRecoverablePassword(newPassword, JWT_SECRET);
  student.updatedAt = new Date().toISOString();
  db.participants[index] = student;

  await persistDB(db);
  const supaOk = await syncParticipantToSupabase(student);

  addAuditLog(req.user.username, 'ADMIN_RESET_STUDENT_PASSWORD', 'participant', student.studentId || id, {
    email: student.email,
    fullName: student.fullName,
  });

  res.json({
    success: true,
    message: `Password reset for ${student.fullName} (${student.studentId || id}).`,
    studentId: student.studentId || id,
    supabaseSynced: supaOk,
  });
});

// Admin: Participants Credentials Directory (Roll No / Username, Email, Mobile, Password)
app.get('/api/admin/participants-credentials', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Admin access required.' });
  }
  const db = readDB();
  const scopedDepts = getScopedDepartments(req.user);
  const list = (db.participants || [])
    .filter((p) => p && isParticipantInScope(p, scopedDepts))
    .map((p) => {
      const decrypted = p.adminEncryptedPassword
        ? decryptRecoverablePassword(p.adminEncryptedPassword, JWT_SECRET)
        : null;
      const decryptedKey = p.adminEncryptedResetKey
        ? decryptRecoverablePassword(p.adminEncryptedResetKey, JWT_SECRET)
        : null;
      return {
        id: p.id,
        studentId: p.studentId || '',
        fullName: p.fullName || '',
        email: p.email || '',
        phone: p.phone || p.mobile || '',
        department: p.department || p.degreeProgram || '',
        semester: p.semester || '',
        registrationStatus: p.registrationStatus || p.status || 'Pending',
        password: decrypted || null,
        resetKey: decryptedKey || null,
        registeredAt: p.registeredAt || p.createdAt || null,
      };
    })
    .sort((a, b) =>
      String(a.studentId || a.fullName || '').localeCompare(
        String(b.studentId || b.fullName || ''),
        undefined,
        { numeric: true, sensitivity: 'base' }
      )
    );
  res.json({ success: true, credentials: list });
});

// Delete Participant
app.delete('/api/participants/:id', requirePermission('manage_students'), async (req, res) => {
  const id = String(req.params.id || '').trim();
  const cleanId = id.toLowerCase();
  const db = readDB();
  const participants = db.participants || [];
  const scopedDepts = getScopedDepartments(req.user);

  const removed = participants.filter((p) => participantMatchesId(p, cleanId));
  if (scopedDepts && removed.some((p) => !isParticipantInScope(p, scopedDepts))) {
    return res.status(403).json({
      error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.`,
    });
  }
  db.participants = participants.filter((p) => !participantMatchesId(p, cleanId));

  // Every identifier that refers to this student, so all stores are cleaned
  const ids = new Set([id]);
  const studentIds = new Set([id]);
  for (const p of removed) {
    if (p.id) ids.add(p.id);
    if (p.studentId) studentIds.add(p.studentId);
  }

  // Delete from Supabase first: the next refresh would otherwise bring the student back
  const supabaseError = await deleteParticipantsFromSupabase([...ids, ...studentIds]);

  await persistDB(db);

  addAuditLog(req.user.username, 'PARTICIPANT_DELETED', 'participant', id);
  res.json({
    success: true,
    message: `Candidate ${id} deleted successfully.`,
    ...(supabaseError ? { supabaseWarning: supabaseError } : {}),
  });
});

// Bulk Delete Selected Participants
app.post('/api/participants/bulk-delete', requirePermission('manage_students'), async (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const cleanSet = new Set(rawIds.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean));
  if (cleanSet.size === 0) {
    return res.status(400).json({ error: 'At least one participant ID is required.' });
  }

  const db = readDB();
  const participants = db.participants || [];
  const scopedDepts = getScopedDepartments(req.user);
  const allTargetKeys = new Set();
  const kept = [];
  let deletedCount = 0;

  for (const p of participants) {
    const pId = p?.id ? String(p.id).trim().toLowerCase() : '';
    const pSid = p?.studentId ? String(p.studentId).trim().toLowerCase() : '';
    if ((pId && cleanSet.has(pId)) || (pSid && cleanSet.has(pSid))) {
      if (!isParticipantInScope(p, scopedDepts)) {
        kept.push(p);
        continue;
      }
      deletedCount += 1;
      if (p.id) allTargetKeys.add(p.id);
      if (p.studentId) allTargetKeys.add(p.studentId);
    } else {
      kept.push(p);
    }
  }
  if (deletedCount === 0 && scopedDepts) {
    return res.status(403).json({
      error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.`,
    });
  }

  db.participants = kept;
  const supabaseError = await deleteParticipantsFromSupabase([...allTargetKeys]);
  await persistDB(db);

  addAuditLog(req.user.username, 'PARTICIPANTS_BULK_DELETED', 'participant', `${deletedCount} candidates`);
  res.json({
    success: true,
    deletedCount,
    message: `${deletedCount || cleanSet.size} candidate(s) deleted successfully.`,
    ...(supabaseError ? { supabaseWarning: supabaseError } : {}),
  });
});

// Delete All Participants (Super Admin only + DELETE ALL confirmation + single-slot backup)
app.delete('/api/participants', requireSuperAdmin, async (req, res) => {
  if (req.body?.confirm !== 'DELETE ALL') {
    return res.status(400).json({ error: 'Confirmation required: type DELETE ALL to delete all students.' });
  }

  const db = readDB();
  const participants = db.participants || [];
  const deletedCount = participants.length;
  const allTargetKeys = [];
  for (const p of participants) {
    if (p?.id) allTargetKeys.push(p.id);
    if (p?.studentId) allTargetKeys.push(p.studentId);
  }

  // Save a single-slot backup of the deleted students before clearing
  db.deletedParticipantsBackup = {
    deletedAt: new Date().toISOString(),
    deletedBy: req.user?.username || 'SUPER_ADMIN',
    count: deletedCount,
    participants: participants.map((p) => ({ ...p })),
  };
  db.participants = [];
  const supaAllErr = await deleteAllParticipantsFromSupabase();
  const supaIdsErr = allTargetKeys.length > 0 ? await deleteParticipantsFromSupabase(allTargetKeys) : null;
  await persistDB(db);

  const supabaseError = supaAllErr || supaIdsErr;
  addAuditLog(req.user.username, 'ALL_PARTICIPANTS_DELETED', 'participant', `${deletedCount} candidates`, {
    backupSaved: true,
    deletedCount,
  });
  res.json({
    success: true,
    deletedCount,
    message: `All ${deletedCount} candidate(s) deleted successfully.`,
    ...(supabaseError ? { supabaseWarning: supabaseError } : {}),
  });
});

// Candidate List: full fields ONLY for admins with manage_students; public callers get minimal fields (no PII)
app.get('/api/participants', async (req, res) => {
  const db = readDB();

  let hasAdminAccess = false;
  let adminScopedDepts = null;
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded && decoded.role === 'admin') {
          if (isSuperAdmin(decoded)) {
            hasAdminAccess = true;
          } else {
            let sub = (db.subAdmins || []).find((x) => x.id === decoded.subAdminId);
            if (!sub && getSupabaseServerClient()) {
              const cloudSubs = await getSubAdminsFromSupabase();
              if (Array.isArray(cloudSubs)) {
                db.subAdmins = cloudSubs;
                sub = cloudSubs.find((x) => x.id === decoded.subAdminId);
              } else {
                res.set('Retry-After', '2');
                return res.status(503).json({ error: 'Could not verify your account right now (slow connection). Please retry.', retryable: true });
              }
            }
            if (!sub || sub.isActive === false) {
              return res.status(403).json({ error: 'Your sub-admin account has been disabled or removed.', accountDisabled: true });
            }
            if (sub && sub.isActive !== false && sanitizePermissions(sub.permissions).includes('manage_students')) {
              hasAdminAccess = true;
              const depts = normalizeAssignedDepartments(sub.assignedDepartments);
              const sems = normalizeAssignedSemesters(sub.assignedSemesters);
              adminScopedDepts = depts.length > 0 || sems.length > 0 ? { departments: depts, semesters: sems } : null;
            }
          }
        }
      } catch {}
    }
  }

  const rawList = db.participants || [];
  const seen = new Set();
  const deduped = [];
  for (const p of rawList) {
    if (!p) continue;
    const key = (p.studentId || p.email || p.id || '').toUpperCase().trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      if (!hasAdminAccess || isParticipantInScope(p, adminScopedDepts)) {
        deduped.push(p);
      }
    }
  }

  if (!hasAdminAccess) {
    const publicSanitized = deduped.map((p) => ({
      fullName: p.fullName,
      campus: p.campus || 'Islamabad Campus',
      department: p.department || p.degreeProgram || 'Computer Science',
      semester: p.semester || '4th Semester',
      registrationStatus: p.registrationStatus || p.status || 'Approved',
    }));
    return res.json(publicSanitized);
  }

  const adminSanitized = deduped.map((p) => ({
    id: p.id,
    fullName: p.fullName,
    studentId: p.studentId,
    email: p.email,
    department: p.department || p.degreeProgram || 'Computer Science',
    semester: p.semester || '4th Semester',
    campus: p.campus || 'Islamabad Campus',
    phone: p.phone || p.mobile || '',
    isOnline: Boolean(p.isOnline),
    lastLoginAt: p.lastLoginAt || p.lastActiveAt || null,
    registrationStatus: p.registrationStatus || p.status || 'Approved',
    status: p.status || p.registrationStatus || 'Approved',
    registeredAt: p.registeredAt || new Date().toISOString(),
    partnerId: p.partnerId || null,
    partnerName: p.partnerName || null,
    partnerStudentId: p.partnerStudentId || null,
    teamId: p.teamId || null,
  }));
  res.json(adminSanitized);
});

// ====================================================================
// QUESTION BANK (ADMIN & SECURE STUDENT ACCESS)
// ====================================================================

// Get Questions: Restricted strictly to admins with manage_quiz permission (isolated per sub-admin)
app.get('/api/questions', requirePermission('manage_quiz'), (req, res) => {
  const db = readDB();
  const { round, subject, search } = req.query;
  let questions = (db.questions || []).filter((q) => isQuestionOwnedByUser(q, req.user));

  if (round && round !== 'All') {
    questions = questions.filter((q) => String(q.roundNumber) === String(round) || (q.round || '').toLowerCase().includes(String(round).toLowerCase()));
  }
  if (subject && subject !== 'All') {
    const cleanSubj = String(subject).trim();
    const visibleSubjects = (db.subjects || []).filter((s) => isSubjectOwnedByUser(s, req.user));
    const matchedSubjObj = visibleSubjects.find(
      (s) => String(s.name || '').trim().toLowerCase() === cleanSubj.toLowerCase() || String(s.id || '').trim().toLowerCase() === cleanSubj.toLowerCase()
    ) || { id: cleanSubj, name: cleanSubj };
    questions = questions.filter((q) => questionMatchesSubject(q, matchedSubjObj));
  }
  if (search) {
    const s = search.toLowerCase();
    questions = questions.filter((q) => q.question.toLowerCase().includes(s) || (q.explanation || '').toLowerCase().includes(s));
  }

  return res.json(questions);
});

function generateQuestionId() {
  return typeof crypto.randomUUID === 'function'
    ? `Q-${crypto.randomUUID()}`
    : `Q-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

function validateQuestionOptionsAndCorrect(q) {
  const rawOpts = Array.isArray(q.options)
    ? q.options.map((o) => String(o ?? '').trim())
    : [q.optionA, q.optionB, q.optionC, q.optionD].map((o) => String(o ?? '').trim());

  const cleanOpts = [];
  const slotToCompact = new Map();
  rawOpts.forEach((opt, idx) => {
    if (opt !== '') {
      slotToCompact.set(idx, cleanOpts.length);
      cleanOpts.push(opt);
    }
  });

  if (cleanOpts.length < 2) {
    return { error: 'At least 2 non-empty options are required.' };
  }

  if (q.correct === undefined || q.correct === null || q.correct === '') {
    return { error: 'A valid correct option index must be specified.' };
  }
  const rawCorrectIdx = Number(q.correct);
  if (!Number.isInteger(rawCorrectIdx) || rawCorrectIdx < 0 || rawCorrectIdx >= rawOpts.length) {
    return { error: 'Correct option index is out of range.' };
  }
  if (!slotToCompact.has(rawCorrectIdx)) {
    return { error: 'Correct option points to an empty option.' };
  }

  return {
    options: cleanOpts,
    correct: slotToCompact.get(rawCorrectIdx),
  };
}

// Create Question (Admin)
app.post('/api/questions', requirePermission('manage_quiz'), async (req, res) => {
  const { subjectId, subjectName, subject, questionSet, topic, roundNumber, round, difficulty, question, explanation, isTieBreaker } = req.body;

  if (!question || !String(question).trim()) {
    return res.status(400).json({ error: 'Question text is required.' });
  }

  const validated = validateQuestionOptionsAndCorrect(req.body);
  if (validated.error) {
    return res.status(400).json({ error: validated.error });
  }

  const db = readDB();
  const sName = String(subjectName || subject || 'General Computer Science').trim();
  const rNum = Number(roundNumber) || (typeof round === 'string' && round.includes('2') ? 2 : typeof round === 'string' && round.includes('3') ? 3 : typeof round === 'string' && round.includes('4') ? 4 : 1);
  const newQ = normalizeQuestion({
    id: generateQuestionId(),
    subjectId: subjectId || sName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'cs',
    subjectName: sName,
    subject: sName,
    topic: String(questionSet || topic || '').trim(),
    questionSet: String(questionSet || topic || '').trim(),
    roundNumber: rNum,
    round: round || ROUND_LABELS[rNum] || 'Round 1 (MCQs)',
    difficulty: normalizeDifficultyLabel(difficulty),
    question: String(question).trim(),
    options: validated.options,
    optionA: validated.options[0] || '',
    optionB: validated.options[1] || '',
    optionC: validated.options[2] || '',
    optionD: validated.options[3] || '',
    correct: validated.correct,
    explanation: (explanation || '').trim(),
    isTieBreaker: Boolean(isTieBreaker),
    version: 1,
    isActive: true,
    ownerSubAdminId: req.user?.subAdminId || null,
    createdBy: req.user?.username || 'ADMIN',
    createdAt: new Date().toISOString(),
  });

  db.questions = [newQ, ...(db.questions || [])];
  addAuditLog(req.user.username, 'QUESTION_CREATED', 'question', newQ.id, { question: newQ.question }, { persist: false });
  await persistQuestionBank(db);

  res.status(201).json({ success: true, question: newQ });
});

// Update Question (Admin - Preserves Version History)
app.put('/api/questions/:id', requirePermission('manage_quiz'), async (req, res) => {
  const { id } = req.params;
  const changes = req.body || {};
  const db = readDB();
  const questions = db.questions || [];

  const index = questions.findIndex((q) => q.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Question not found.' });
  }

  const oldQuestion = questions[index];
  if (!isQuestionOwnedByUser(oldQuestion, req.user)) {
    return res.status(403).json({ error: 'Access forbidden: you can only edit questions in your own Question Bank.' });
  }
  const candidateForValidation = {
    ...oldQuestion,
    ...changes,
  };
  if (!candidateForValidation.question || !String(candidateForValidation.question).trim()) {
    return res.status(400).json({ error: 'Question text is required.' });
  }
  const validated = validateQuestionOptionsAndCorrect(candidateForValidation);
  if (validated.error) {
    return res.status(400).json({ error: validated.error });
  }

  // Preserve immutable version snapshot
  const versionSnapshot = {
    id: `VER-${oldQuestion.id}-${oldQuestion.version || 1}`,
    questionId: oldQuestion.id,
    version: oldQuestion.version || 1,
    questionText: oldQuestion.question,
    options: oldQuestion.options,
    correct: oldQuestion.correct,
    explanation: oldQuestion.explanation,
    modifiedBy: req.user.username,
    savedAt: new Date().toISOString(),
  };

  db.questionVersions = [versionSnapshot, ...(db.questionVersions || [])];

  const merged = normalizeQuestion({
    ...oldQuestion,
    ...changes,
    question: String(candidateForValidation.question).trim(),
    options: validated.options,
    optionA: validated.options[0] || '',
    optionB: validated.options[1] || '',
    optionC: validated.options[2] || '',
    optionD: validated.options[3] || '',
    correct: validated.correct,
    id: oldQuestion.id,
    version: (oldQuestion.version || 1) + 1,
  });
  merged.updatedAt = new Date().toISOString();

  questions[index] = merged;
  db.questions = questions;
  addAuditLog(req.user.username, 'QUESTION_UPDATED', 'question', id, { newVersion: questions[index].version }, { persist: false });
  await persistQuestionBank(db);

  res.json({ success: true, question: questions[index] });
});

// Delete ALL Questions or Filter-By-Subject Questions (Admin - scoped per sub-admin)
app.delete('/api/questions', requirePermission('manage_quiz'), async (req, res) => {
  const { subject } = req.query || {};
  const db = readDB();
  const before = (db.questions || []).length;

  if (subject && String(subject).trim() && String(subject).trim().toLowerCase() !== 'all') {
    const cleanSubj = String(subject).trim();
    const visibleSubjects = (db.subjects || []).filter((s) => isSubjectOwnedByUser(s, req.user));
    const matchedSubjObj = visibleSubjects.find(
      (s) => String(s.name || '').trim().toLowerCase() === cleanSubj.toLowerCase() || String(s.id || '').trim().toLowerCase() === cleanSubj.toLowerCase()
    ) || { id: cleanSubj, name: cleanSubj };
    db.questions = (db.questions || []).filter((q) => !(isQuestionOwnedByUser(q, req.user) && questionMatchesSubject(q, matchedSubjObj)));
    const removed = before - db.questions.length;
    addAuditLog(req.user.username, 'QUESTIONS_SUBJECT_CLEARED', 'question_bank', subject, { removed }, { persist: false });
    await persistQuestionBank(db);
    return res.json({ success: true, removed, remaining: db.questions.filter((q) => isQuestionOwnedByUser(q, req.user)).length, message: `Removed ${removed} questions for "${subject}".` });
  }

  if (isSuperAdmin(req.user)) {
    db.questions = [];
    db.publishedQuestions = [];
  } else {
    db.questions = (db.questions || []).filter((q) => !isQuestionOwnedByUser(q, req.user));
  }
  const removed = before - db.questions.length;
  addAuditLog(req.user.username, 'QUESTIONS_CLEARED_ALL', 'question_bank', isSuperAdmin(req.user) ? 'all' : req.user.subAdminId || 'subadmin', { removed }, { persist: false });
  await persistQuestionBank(db);

  res.json({ success: true, removed, remaining: 0, message: `Removed ${removed} question(s) from your bank.` });
});

// Bulk Delete Questions by IDs (Admin - scoped per sub-admin)
app.post('/api/questions/bulk-delete', requirePermission('manage_quiz'), async (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : null;
  if (!rawIds || rawIds.length === 0) {
    return res.status(400).json({ error: 'Non-empty ids array is required.' });
  }

  const idSet = new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean));
  if (idSet.size === 0) {
    return res.status(400).json({ error: 'Valid question ids are required.' });
  }

  const db = readDB();
  const before = (db.questions || []).length;
  db.questions = (db.questions || []).filter((q) => !(idSet.has(String(q?.id || '').trim()) && isQuestionOwnedByUser(q, req.user)));
  const removed = before - db.questions.length;
  const remaining = db.questions.filter((q) => isQuestionOwnedByUser(q, req.user)).length;

  addAuditLog(req.user.username, 'QUESTIONS_BULK_DELETED', 'question_bank', `${removed} items`, {
    requestedCount: idSet.size,
    removed,
    remaining,
  }, { persist: false });
  await persistQuestionBank(db);

  res.json({ success: true, removed, remaining, message: `Removed ${removed} question(s) from bank.` });
});

// Delete / Archive Single Question (Admin - scoped per sub-admin)
app.delete('/api/questions/:id', requirePermission('manage_quiz'), async (req, res) => {
  const { id } = req.params;
  const db = readDB();
  const target = (db.questions || []).find((q) => q.id === id);
  if (target && !isQuestionOwnedByUser(target, req.user)) {
    return res.status(403).json({ error: 'Access forbidden: you can only delete questions in your own Question Bank.' });
  }
  const before = (db.questions || []).length;
  db.questions = (db.questions || []).filter((q) => q.id !== id);
  const removed = before - db.questions.length;
  addAuditLog(req.user.username, 'QUESTION_DELETED', 'question', id, {}, { persist: false });
  await persistQuestionBank(db);

  res.json({ success: true, removed, remaining: db.questions.filter((q) => isQuestionOwnedByUser(q, req.user)).length, message: `Question ${id} removed from bank.` });
});

// Bulk Import Questions (Admin - tagged per sub-admin)
app.post('/api/questions/import', requirePermission('manage_quiz'), async (req, res) => {
  const { questions, replaceAll, allowUpdate } = req.body;
  if (!Array.isArray(questions)) {
    return res.status(400).json({ error: 'Valid array of questions required for import.' });
  }
  if (questions.length === 0 && !replaceAll) {
    return res.status(400).json({ error: 'Valid array of questions required for import.' });
  }

  const db = readDB();
  const ownedQuestionsMap = new Map(
    (db.questions || [])
      .filter((q) => q?.id && isQuestionOwnedByUser(q, req.user))
      .map((q) => [q.id, q])
  );
  const imported = [];
  const rejected = [];

  for (let qIdx = 0; qIdx < questions.length; qIdx++) {
    const q = questions[qIdx] || {};
    if (!q.question || !String(q.question).trim()) {
      rejected.push({ row: qIdx + 2, reason: 'Question text is missing.' });
      continue;
    }

    const validated = validateQuestionOptionsAndCorrect(q);
    if (validated.error) {
      rejected.push({ row: qIdx + 2, reason: validated.error });
      continue;
    }

    const rNum = Number(q.roundNumber) || (typeof q.round === 'string' && q.round.includes('2') ? 2 : typeof q.round === 'string' && q.round.includes('3') ? 3 : typeof q.round === 'string' && q.round.includes('4') ? 4 : 1);
    const sName = String(q.subjectName || q.subject || 'General Computer Science').trim();
    const incomingId = q.id ? String(q.id).trim() : '';
    const canUpdateExisting = Boolean(allowUpdate && incomingId && ownedQuestionsMap.has(incomingId));
    const finalId = canUpdateExisting ? incomingId : generateQuestionId();

    imported.push(normalizeQuestion({
      id: finalId,
      subjectId: q.subjectId || sName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'cs',
      subjectName: sName,
      subject: sName,
      topic: String(q.questionSet || q.topic || q.set || '').trim(),
      questionSet: String(q.questionSet || q.topic || q.set || '').trim(),
      roundNumber: rNum,
      round: q.round || ROUND_LABELS[rNum] || 'Round 1 (MCQs)',
      difficulty: normalizeDifficultyLabel(q.difficulty),
      question: String(q.question).trim(),
      options: validated.options,
      optionA: validated.options[0] || '',
      optionB: validated.options[1] || '',
      optionC: validated.options[2] || '',
      optionD: validated.options[3] || '',
      correct: validated.correct,
      explanation: q.explanation || '',
      version: 1,
      isActive: true,
      ownerSubAdminId: req.user?.subAdminId || null,
      createdBy: req.user?.username || 'ADMIN',
      createdAt: new Date().toISOString(),
    }, qIdx));
  }

  if (questions.length > 0 && imported.length === 0 && !replaceAll) {
    return res.status(400).json({
      error: rejected[0]?.reason || 'No valid questions found in import payload.',
      rejected,
    });
  }

  if (replaceAll) {
    db.questions = isSuperAdmin(req.user)
      ? imported
      : [...imported, ...(db.questions || []).filter((q) => !isQuestionOwnedByUser(q, req.user))];
  } else {
    const updateIdSet = allowUpdate
      ? new Set(imported.filter((imp) => ownedQuestionsMap.has(imp.id)).map((imp) => imp.id))
      : new Set();
    const existingFiltered = (db.questions || []).filter((item) => !updateIdSet.has(item.id));
    db.questions = [...imported, ...existingFiltered];
  }
  addAuditLog(req.user.username, 'QUESTIONS_BULK_IMPORTED', 'question_bank', `${imported.length} items`, {}, { persist: false });
  await persistQuestionBank(db);

  res.json({
    success: true,
    count: imported.length,
    rejected,
    questions: imported,
    message: `Successfully imported ${imported.length} questions.`,
  });
});

// ====================================================================
// ROUND MANAGEMENT (ADMIN)
// ====================================================================

// ====================================================================
// QUIZ SCHEDULE & ACCESS CONTROL (ADMIN & PUBLIC API)
// ====================================================================

// 1. Get Live Schedule & Access Control Status
app.get('/api/schedule/status', async (req, res) => {
  const db = readDB();
  if (getSupabaseServerClient()) {
    const [supaSchedule, supaSubjects] = await Promise.all([
      getScheduleFromSupabase(),
      hasHydratedFromSupabase ? Promise.resolve(null) : getSubjectsFromSupabase(),
    ]);
    if (supaSchedule) {
      db.schedule = { ...(db.schedule || {}), ...supaSchedule };
    }
    if (Array.isArray(supaSubjects)) {
      db.subjects = supaSubjects;
    }
  }
  const access = getCompetitionAccessStatus(db);
  res.json({
    success: true,
    ...access,
    subjects: db.subjects || DEFAULT_SUBJECTS,
  });
});

// 2. Save / Update Competition Schedule (Admin Protected)
app.put('/api/schedule', requirePermission('manage_quiz'), async (req, res) => {
  const { startDate, startTime, endDate, endTime } = req.body;
  if (!startDate || !startTime || !endDate || !endTime) {
    return res.status(400).json({ error: 'Start Date, Start Time, End Date, and End Time are all required.' });
  }

  const startParsed = parsePKTDateTime(startDate, startTime);
  const endParsed = parsePKTDateTime(endDate, endTime);

  if (!startParsed || !startParsed.isValid) {
    return res.status(400).json({ error: 'Invalid Start Date or Time format. Please use DD/MM/YYYY and HH:MM AM/PM.' });
  }

  if (!endParsed || !endParsed.isValid) {
    return res.status(400).json({ error: 'Invalid End Date or Time format. Please use DD/MM/YYYY and HH:MM AM/PM.' });
  }

  if (endParsed.timestamp <= startParsed.timestamp) {
    return res.status(400).json({ error: 'Validation failed: Competition End Date & Time must be strictly later than Start Date & Time.' });
  }

  const db = readDB();
  if (!db.schedule) db.schedule = {};

  db.schedule.startDate = startDate.trim();
  db.schedule.startTime = startTime.trim();
  db.schedule.endDate = endDate.trim();
  db.schedule.endTime = endTime.trim();
  db.schedule.startIso = startParsed.iso;
  db.schedule.endIso = endParsed.iso;
  db.schedule.startMs = startParsed.timestamp;
  db.schedule.endMs = endParsed.timestamp;
  db.schedule.timezone = "Asia/Karachi";

  const now = Date.now();
  // If schedule is currently live and the new end time is in future, keep live; otherwise if now is within window, set live
  if (db.schedule.status === "live") {
    if (now >= endParsed.timestamp) {
      db.schedule.status = "ended";
    }
  } else if (db.schedule.status !== "stopped") {
    db.schedule.status = (now >= startParsed.timestamp && now < endParsed.timestamp) ? "live" : "scheduled";
  }
  db.schedule.lastUpdated = new Date().toISOString();

  await persistDB(db);
  await syncScheduleToSupabase(db.schedule);

  addAuditLog(req.user?.username || 'ADMIN', 'SCHEDULE_UPDATED', 'competition_schedule', null, {
    startDate, startTime, endDate, endTime, startIso: startParsed.iso, endIso: endParsed.iso
  });

  const access = getCompetitionAccessStatus(db);
  res.json({
    success: true,
    message: 'Competition schedule saved successfully in Pakistan Standard Time (PKT).',
    schedule: db.schedule,
    access,
  });
});

// 3. Activate Competition Immediately (Admin Protected)
app.post('/api/schedule/activate', requirePermission('manage_quiz'), async (req, res) => {
  const db = readDB();
  if (!db.schedule) db.schedule = {};
  db.schedule.status = "live";
  db.schedule.activatedAt = new Date().toISOString();
  db.schedule.lastUpdated = new Date().toISOString();

  // Auto-populate and publish questions so students can start immediately (respect intentionally cleared bank)
  if (!Array.isArray(db.publishedQuestions) || db.publishedQuestions.length === 0) {
    const srcQuestions = Array.isArray(db.questions) ? db.questions : SEED_QUESTIONS;
    db.publishedQuestions = srcQuestions.slice(0, 14);
  }
  db.schedule.isPublished = true;
  db.schedule.publishedQuestionCount = db.publishedQuestions.length;

  addAuditLog(req.user?.username || 'ADMIN', 'COMPETITION_ACTIVATED', 'access_control', null, {}, { persist: false });
  await Promise.all([
    persistQuestionBank(db),
    syncScheduleToSupabase(db.schedule),
  ]);

  const access = getCompetitionAccessStatus(db);
  res.json({
    success: true,
    message: 'Competition is now officially LIVE! Eligible students can now begin their quiz.',
    access,
  });
});

// 4. Stop Competition Immediately (Admin Protected)
app.post('/api/schedule/stop', requirePermission('manage_quiz'), async (req, res) => {
  const db = readDB();
  if (!db.schedule) db.schedule = {};
  db.schedule.status = "stopped";
  db.schedule.stoppedAt = new Date().toISOString();
  db.schedule.lastUpdated = new Date().toISOString();

  await persistDB(db);
  await syncScheduleToSupabase(db.schedule);
  addAuditLog(req.user?.username || 'ADMIN', 'COMPETITION_STOPPED', 'access_control', null);

  const access = getCompetitionAccessStatus(db);
  res.json({
    success: true,
    message: 'Competition has been STOPPED. All new attempts and answers are now blocked.',
    access,
  });
});

// 5. Publish Quiz: Select and evenly distribute questions across all 7 subjects (Admin Protected)
app.post('/api/quiz/publish-bank', requirePermission('manage_quiz'), async (req, res) => {
  const { totalQuestionsCount } = req.body;
  const count = Number(totalQuestionsCount);

  if (!count || count < 1) {
    return res.status(400).json({
      error: 'Please enter a valid number of questions (minimum 1).',
      validationError: true
    });
  }

  const db = readDB();
  const availableQuestions = (db.questions || []).filter(q => q.isActive !== false);

  const distResult = calculateSubjectDistribution(count, db.subjects || DEFAULT_SUBJECTS, availableQuestions);

  if (!distResult.isValid) {
    return res.status(400).json({
      error: distResult.error,
      subjectBreakdown: distResult.subjectBreakdown,
      targetDistribution: distResult.targetDistribution,
    });
  }

  if (!db.schedule) db.schedule = {};
  db.schedule.isPublished = true;
  db.schedule.publishedQuestionCount = count;
  db.schedule.publishedQuestionIds = distResult.selectedQuestions.map(q => q.id);
  db.schedule.subjectDistribution = distResult.targetDistribution;
  db.schedule.publishedAt = new Date().toISOString();
  // New quiz: every approved student may attempt it once, even if they finished the previous quiz
  const previousQuizId = db.schedule.currentQuizId || null;
  db.schedule.currentQuizId = `QUIZ-${Date.now()}`;
  db.schedule.lastUpdated = db.schedule.publishedAt;
  // Unused retake approvals were for the previous quiz
  (db.retakePermissions || []).forEach((p) => {
    if (p.status === 'GRANTED') {
      p.status = 'EXPIRED_NEW_QUIZ';
      p.expiredAt = db.schedule.publishedAt;
    }
  });

  db.publishedQuestions = distResult.selectedQuestions;

  if (Array.isArray(db.rounds) && db.rounds.length > 0) {
    db.rounds[0].questionsCount = count;
  }

  addAuditLog(req.user?.username || 'ADMIN', 'QUIZ_PUBLISHED', 'quiz_engine', db.schedule.currentQuizId, {
    quizId: db.schedule.currentQuizId,
    previousQuizId,
    totalQuestions: count,
    distribution: distResult.targetDistribution,
  }, { persist: false });
  await Promise.all([
    persistQuestionBank(db),
    syncScheduleToSupabase(db.schedule),
  ]);

  res.json({
    success: true,
    message: `Successfully published ${count} questions distributed evenly across all 7 subjects. All approved students can now attempt this new quiz.`,
    quizId: db.schedule.currentQuizId,
    distribution: distResult.targetDistribution,
    subjectBreakdown: distResult.subjectBreakdown,
    publishedCount: count,
  });
});

// 6. Preview Subject Distribution (Admin Protected)
app.get('/api/quiz/preview-distribution', requirePermission('manage_quiz'), (req, res) => {
  const count = Number(req.query.count) || 14;
  const db = readDB();
  const availableQuestions = (db.questions || []).filter((q) => q.isActive !== false && isQuestionOwnedByUser(q, req.user));
  const visibleSubjects = (db.subjects || []).filter((s) => isSubjectOwnedByUser(s, req.user));
  const distResult = calculateSubjectDistribution(count, visibleSubjects.length > 0 ? visibleSubjects : DEFAULT_SUBJECTS, availableQuestions);

  res.json({
    success: true,
    ...distResult,
  });
});

// 7. Get Rounds (Single Combined Round)
app.get('/api/rounds', (req, res) => {
  const db = readDB();
  res.json(db.rounds || DEFAULT_ROUNDS);
});

// Activate Round (for admin control and test runner compatibility)
app.post('/api/rounds/activate/:roundNumber', requirePermission('manage_quiz'), async (req, res) => {
  const { roundNumber } = req.params;
  const db = readDB();
  const num = Number(roundNumber) || 1;
  const rounds = db.rounds || DEFAULT_ROUNDS;
  const r = rounds.find((x) => Number(x.roundNumber || x.id || 1) === num);
  if (r) {
    r.isActive = true;
  }
  if (!db.schedule) db.schedule = {};
  db.schedule.status = "live";
  db.schedule.isPublished = true;
  await persistDB(db);
  res.json({ success: true, message: `Round ${roundNumber} activated.` });
});

// ====================================================================
// SERVER-AUTHORITATIVE SINGLE ROUND QUIZ ENGINE
// ====================================================================

// Start Quiz Attempt (Server Authoritative)
// ====================================================================
// MULTI-QUIZ ROUTES
// ====================================================================

// --- Admin: list all quizzes with participation stats (isolated per sub-admin)
app.get('/api/admin/quizzes', requirePermission('manage_quiz', 'manage_retakes', 'manage_results'), (req, res) => {
  const db = readDB();
  const now = Date.now();
  const attempts = db.attempts || [];
  const requests = db.retakeRequests || [];
  const quizzes = (db.quizzes || [])
    .filter((q) => isQuizOwnedAndInScope(q, req.user, db))
    .map((q) => {
      const qa = attempts.filter((a) => attemptQuizId(a) === q.id);
      const finishedStudents = new Set(qa.filter((a) => FINISHED_ATTEMPT_STATUSES.includes(a.status)).map((a) => a.studentId));
      const liveStudents = new Set(
        qa.filter((a) => a.status === 'in_progress' && new Date(a.expiresAt).getTime() > now).map((a) => a.studentId)
      );
      return {
        ...publicQuiz(q, now),
        stats: {
          studentsFinished: finishedStudents.size,
          studentsInProgress: liveStudents.size,
          pendingRetakeRequests: requests.filter((r) => r.quizId === q.id && r.status === 'PENDING').length,
        },
      };
    });
  res.json({ success: true, quizzes: sortQuizzesForDisplay(quizzes), serverTime: now });
});

// --- Admin: create a quiz (bank mode OR just-in-time import mode)
app.post('/api/admin/quizzes', requirePermission('manage_quiz'), async (req, res) => {
  const {
    title, questionCount, plannedQuestionCount, questionSource: rawSource,
    startAt, endAt, timePerQuestionSeconds, durationMinutes, subject, questionSet, topic, topics: rawTopics, difficulty,
    audience: audienceInput, shuffleQuestions, shuffleOptions,
  } = req.body || {};
  const cleanTitle = String(title || '').trim().slice(0, 150);
  if (!cleanTitle) return res.status(400).json({ error: 'Quiz title is required.' });

  const questionSource = rawSource === 'import' ? 'import' : 'bank';
  const requestedCount = Number(questionSource === 'import' ? (plannedQuestionCount ?? questionCount) : questionCount);
  if (!requestedCount || !Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 200) {
    return res.status(400).json({ error: 'Question count must be an integer between 1 and 200.', validationError: true });
  }

  const start = parseQuizDate(startAt);
  let end = parseQuizDate(endAt);
  if (start === undefined || end === undefined) return res.status(400).json({ error: 'Invalid start or end date/time.' });
  const totalMins = Math.max(0, Math.min(600, Math.round(Number(durationMinutes) || 0)));
  if (start && !end && totalMins > 0) {
    end = new Date(new Date(start).getTime() + totalMins * 60 * 1000).toISOString();
  }
  if (start && end && new Date(end) <= new Date(start)) {
    return res.status(400).json({ error: 'End time must be after the start time.' });
  }
  const perQ = Math.min(300, Math.max(5, Number(timePerQuestionSeconds) || DEFAULT_SECONDS_PER_QUESTION));

  const db = readDB();
  const audienceResult = normalizeQuizAudience(audienceInput, db);
  if (audienceResult.error) return res.status(400).json({ error: audienceResult.error, validationError: true });
  const scopedAudienceResult = enforceSubAdminQuizAudience(audienceResult.audience, req.user, db);
  if (scopedAudienceResult.error) {
    return res.status(scopedAudienceResult.status || 403).json({ error: scopedAudienceResult.error });
  }
  const finalAudience = scopedAudienceResult.audience;

  const cleanSubj = String(subject || '').trim();
  const cleanSet = String(questionSet || topic || '').trim();
  const cleanDiff = String(difficulty || '').trim();
  const topicsList = cleanTextList(
    Array.isArray(rawTopics)
      ? rawTopics
      : (typeof rawTopics === 'string' && rawTopics.trim())
        ? rawTopics.split(',')
        : (cleanSet && cleanSet.toLowerCase() !== 'all' ? [cleanSet] : [])
  );

  const nowIso = new Date().toISOString();

  if (questionSource === 'import') {
    const quiz = {
      id: `QUIZ-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      title: cleanTitle,
      questionSource: 'import',
      questionIds: [],
      questions: [],
      plannedQuestionCount: requestedCount,
      questionCount: requestedCount,
      subject: cleanSubj && cleanSubj.toLowerCase() !== 'all' ? cleanSubj : 'All Subjects',
      subjectFilter: cleanSubj && cleanSubj.toLowerCase() !== 'all' ? cleanSubj : 'All Subjects',
      topics: topicsList,
      questionSet: topicsList[0] || '',
      difficulty: cleanDiff && cleanDiff.toLowerCase() !== 'all' ? cleanDiff : 'All Levels',
      difficultyFilter: cleanDiff && cleanDiff.toLowerCase() !== 'all' ? cleanDiff : 'All Levels',
      subjectDistribution: null,
      startAt: start,
      endAt: end,
      questionsImportedAt: null,
      status: 'scheduled',
      timePerQuestionSeconds: perQ,
      durationMinutes: totalMins,
      audience: finalAudience,
      shuffleQuestions: shuffleQuestions !== false,
      shuffleOptions: shuffleOptions !== false,
      createdAt: nowIso,
      ownerSubAdminId: req.user?.subAdminId || null,
      createdBy: req.user?.username || 'ADMIN',
    };
    db.quizzes = [quiz, ...(db.quizzes || [])];
    lastQuizzesWriteAt = Date.now();
    await syncQuizzesToSupabase(db.quizzes);
    await persistDB(db);

    addAuditLog(req.user?.username || 'ADMIN', 'QUIZ_CREATED', 'quiz_engine', quiz.id, {
      title: quiz.title,
      questionSource: 'import',
      plannedQuestionCount: requestedCount,
      subjectFilter: quiz.subjectFilter,
      topics: quiz.topics,
      difficultyFilter: quiz.difficultyFilter,
      startAt: quiz.startAt,
      endAt: quiz.endAt,
      audience: quiz.audience,
    });
    return res.json({ success: true, quiz: publicQuiz(quiz), subjectBreakdown: null });
  }

  // Bank mode: shuffle only the caller's own question pool so sub-admins never pull from each other's banks
  let available = shuffleArray((db.questions || []).filter((q) => q.isActive !== false && isQuestionOwnedByUser(q, req.user)));

  if (cleanSet && cleanSet.toLowerCase() !== 'all') {
    available = available.filter(
      (q) => String(q.questionSet || q.topic || '').trim().toLowerCase() === cleanSet.toLowerCase()
    );
  }

  if (cleanDiff && cleanDiff.toLowerCase() !== 'all') {
    const dTarget = cleanDiff.toLowerCase();
    available = available.filter((q) => {
      const qd = String(q.difficulty || 'Moderate').trim().toLowerCase();
      if (dTarget === 'advance' || dTarget === 'advanced' || dTarget === 'hard') {
        return qd === 'advance' || qd === 'advanced' || qd === 'hard';
      }
      if (dTarget === 'moderate' || dTarget === 'medium') {
        return qd === 'moderate' || qd === 'medium' || qd === 'intermediate';
      }
      return qd === dTarget;
    });
  }

  let selectedQuestions = [];
  let targetDistribution = {};
  let subjectBreakdown = {};

  const visibleSubjects = (db.subjects || []).filter((s) => isSubjectOwnedByUser(s, req.user));
  if (cleanSubj && cleanSubj.toLowerCase() !== 'all') {
    const matchedSubjObj = visibleSubjects.find(
      (s) => String(s.name || '').trim().toLowerCase() === cleanSubj.toLowerCase() || String(s.id || '').trim().toLowerCase() === cleanSubj.toLowerCase()
    ) || { id: cleanSubj.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name: cleanSubj };

    const subjPool = available.filter((q) => questionMatchesSubject(q, matchedSubjObj));
    const setDesc = cleanSet && cleanSet.toLowerCase() !== 'all' ? ` (Set/Topic: "${cleanSet}")` : '';
    const diffDesc = cleanDiff && cleanDiff.toLowerCase() !== 'all' ? ` [${cleanDiff}]` : '';

    if (subjPool.length < requestedCount) {
      return res.status(400).json({
        error: `Found only ${subjPool.length} active question(s) in "${matchedSubjObj.name}"${setDesc}${diffDesc}, but ${requestedCount} requested.`,
        subjectBreakdown: {
          [matchedSubjObj.name]: { required: requestedCount, available: subjPool.length, hasEnough: false },
        },
      });
    }

    selectedQuestions = subjPool.slice(0, requestedCount);
    targetDistribution = { [matchedSubjObj.id || matchedSubjObj.name]: selectedQuestions.length };
    subjectBreakdown = {
      [matchedSubjObj.name]: { required: requestedCount, available: subjPool.length, hasEnough: true },
    };
  } else {
    const dist = calculateSubjectDistribution(requestedCount, visibleSubjects.length > 0 ? visibleSubjects : DEFAULT_SUBJECTS, available);
    if (!dist.isValid) {
      return res.status(400).json({
        error: dist.error,
        subjectBreakdown: dist.subjectBreakdown,
        targetDistribution: dist.targetDistribution,
      });
    }
    selectedQuestions = dist.selectedQuestions;
    targetDistribution = dist.targetDistribution;
    subjectBreakdown = dist.subjectBreakdown;
  }

  const quiz = {
    id: `QUIZ-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    title: cleanTitle,
    questionSource: 'bank',
    questionIds: selectedQuestions.map((q) => q.id),
    questions: selectedQuestions,
    questionCount: selectedQuestions.length,
    subjectFilter: cleanSubj && cleanSubj.toLowerCase() !== 'all' ? cleanSubj : 'All Subjects',
    questionSet: cleanSet && cleanSet.toLowerCase() !== 'all' ? cleanSet : '',
    topics: topicsList,
    difficultyFilter: cleanDiff && cleanDiff.toLowerCase() !== 'all' ? cleanDiff : 'All Levels',
    subjectDistribution: targetDistribution,
    startAt: start,
    endAt: end,
    status: 'scheduled',
    timePerQuestionSeconds: perQ,
    durationMinutes: totalMins,
    audience: finalAudience,
    shuffleQuestions: shuffleQuestions !== false,
    shuffleOptions: shuffleOptions !== false,
    createdAt: nowIso,
    ownerSubAdminId: req.user?.subAdminId || null,
    createdBy: req.user?.username || 'ADMIN',
  };
  db.quizzes = [quiz, ...(db.quizzes || [])];
  lastQuizzesWriteAt = Date.now();
  await syncQuizzesToSupabase(db.quizzes);
  await persistDB(db);

  addAuditLog(req.user?.username || 'ADMIN', 'QUIZ_CREATED', 'quiz_engine', quiz.id, {
    title: quiz.title,
    questionSource: 'bank',
    questionCount: quiz.questionCount,
    subjectFilter: quiz.subjectFilter,
    questionSet: quiz.questionSet,
    difficultyFilter: quiz.difficultyFilter,
    startAt: quiz.startAt,
    endAt: quiz.endAt,
    audience: quiz.audience,
  });
  res.json({ success: true, quiz: publicQuiz(quiz), subjectBreakdown });
});

// --- Admin: edit title / times
app.put('/api/admin/quizzes/:id', requirePermission('manage_quiz'), async (req, res) => {
  const db = readDB();
  const quiz = (db.quizzes || []).find((q) => q.id === req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
  const scopedDepts = getScopedDepartments(req.user);
  if (!isQuizOwnedAndInScope(quiz, req.user, db)) {
    return res.status(403).json({ error: `Access forbidden: you can only manage quizzes created by your account (${formatScopeLabel(scopedDepts)}).` });
  }
  const { title, startAt, endAt, timePerQuestionSeconds, audience, shuffleQuestions, shuffleOptions } = req.body || {};

  let newAudience = null;
  if (audience !== undefined) {
    const audienceResult = normalizeQuizAudience(audience, db);
    if (audienceResult.error) return res.status(400).json({ error: audienceResult.error, validationError: true });
    const scopedAudienceResult = enforceSubAdminQuizAudience(audienceResult.audience, req.user, db);
    if (scopedAudienceResult.error) {
      return res.status(scopedAudienceResult.status || 403).json({ error: scopedAudienceResult.error });
    }
    newAudience = scopedAudienceResult.audience;
  }

  if (title !== undefined) {
    const cleanTitle = String(title).trim().slice(0, 150);
    if (!cleanTitle) return res.status(400).json({ error: 'Quiz title cannot be empty.' });
    quiz.title = cleanTitle;
  }
  const start = startAt !== undefined ? parseQuizDate(startAt) : quiz.startAt;
  const end = endAt !== undefined ? parseQuizDate(endAt) : quiz.endAt;
  if (start === undefined || end === undefined) return res.status(400).json({ error: 'Invalid start or end date/time.' });
  if (start && end && new Date(end) <= new Date(start)) {
    return res.status(400).json({ error: 'End time must be after the start time.' });
  }
  quiz.startAt = start;
  quiz.endAt = end;
  if (newAudience) quiz.audience = newAudience;
  // Shuffle settings apply to attempts started from now on
  if (shuffleQuestions !== undefined) quiz.shuffleQuestions = Boolean(shuffleQuestions);
  if (shuffleOptions !== undefined) quiz.shuffleOptions = Boolean(shuffleOptions);
  // New times re-open a stopped quiz; a future start time turns a manual "live" back into scheduled
  if (startAt !== undefined || endAt !== undefined) {
    if (quiz.status === 'stopped' && (!end || new Date(end).getTime() > Date.now())) quiz.status = 'scheduled';
    if (quiz.status === 'live' && start && new Date(start).getTime() > Date.now()) quiz.status = 'scheduled';
  }
  if (timePerQuestionSeconds !== undefined) {
    quiz.timePerQuestionSeconds = Math.min(300, Math.max(5, Number(timePerQuestionSeconds) || DEFAULT_SECONDS_PER_QUESTION));
  }
  quiz.updatedAt = new Date().toISOString();
  lastQuizzesWriteAt = Date.now();
  await syncQuizzesToSupabase(db.quizzes);
  await persistDB(db);
  addAuditLog(req.user?.username || 'ADMIN', 'QUIZ_UPDATED', 'quiz_engine', quiz.id, { title: quiz.title, startAt: quiz.startAt, endAt: quiz.endAt, audience: quiz.audience });
  res.json({ success: true, quiz: publicQuiz(quiz) });
});

// --- Admin: start a quiz now
app.post('/api/admin/quizzes/:id/start', requirePermission('manage_quiz'), async (req, res) => {
  const db = readDB();
  const quiz = (db.quizzes || []).find((q) => q.id === req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
  const scopedDepts = getScopedDepartments(req.user);
  if (!isQuizOwnedAndInScope(quiz, req.user, db)) {
    return res.status(403).json({ error: `Access forbidden: you can only manage quizzes created by your account (${formatScopeLabel(scopedDepts)}).` });
  }
  if (getQuizSource(quiz) === 'import' && !hasQuizQuestions(quiz)) {
    return res.status(400).json({ error: 'Cannot start this quiz before questions are imported. Use Import & Start.' });
  }
  const nowIso = new Date().toISOString();
  quiz.status = 'live';
  if (!quiz.startAt || new Date(quiz.startAt).getTime() > Date.now()) quiz.startAt = nowIso;
  if (quiz.endAt && new Date(quiz.endAt).getTime() <= Date.now()) quiz.endAt = null;
  if (!quiz.endAt && Number(quiz.durationMinutes) > 0) {
    quiz.endAt = new Date(Date.now() + Number(quiz.durationMinutes) * 60 * 1000).toISOString();
  }
  quiz.updatedAt = nowIso;
  lastQuizzesWriteAt = Date.now();
  await syncQuizzesToSupabase(db.quizzes);
  await persistDB(db);
  addAuditLog(req.user?.username || 'ADMIN', 'QUIZ_STARTED', 'quiz_engine', quiz.id, { title: quiz.title });
  res.json({ success: true, quiz: publicQuiz(quiz) });
});

// Shared validator & importer for just-in-time quiz questions (never touches db.questions)
function validateQuizImportRows(rawRows, quiz) {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    return { validQuestions: [], rowErrors: [{ row: 0, reason: 'At least 1 question is required.' }] };
  }
  const letterSlotMap = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
  const rowErrors = [];
  const validQuestions = [];
  const fallbackSubj = (quiz.subjectFilter && quiz.subjectFilter !== 'All Subjects')
    ? quiz.subjectFilter
    : 'General Computer Science';
  const fallbackTopic = Array.isArray(quiz.topics) && quiz.topics.length > 0
    ? quiz.topics[0]
    : (quiz.questionSet || '');

  for (let i = 0; i < rawRows.length; i++) {
    const q = rawRows[i] || {};
    const rowNum = Number(q.row || q._excelRow) || (i + 2);
    const qText = String(q.question || '').trim();
    if (!qText) {
      rowErrors.push({ row: rowNum, reason: 'Question text is empty.' });
      continue;
    }
    if (qText.toLowerCase().startsWith('[example')) {
      rowErrors.push({ row: rowNum, reason: 'Example row — delete it or replace it with a real question' });
      continue;
    }

    const rawSlots = Array.isArray(q.options) && q.options.length > 0 && q.optionA === undefined
      ? [q.options[0], q.options[1], q.options[2], q.options[3]].map((o) => String(o ?? '').trim())
      : [q.optionA ?? q.options?.[0], q.optionB ?? q.options?.[1], q.optionC ?? q.options?.[2], q.optionD ?? q.options?.[3]].map((o) => String(o ?? '').trim());

    const nonEmptySlots = rawSlots
      .map((text, slotIdx) => ({ text, slotIdx }))
      .filter((item) => item.text !== '');

    if (nonEmptySlots.length < 2) {
      rowErrors.push({ row: rowNum, reason: 'At least 2 non-empty options are required.' });
      continue;
    }

    let compactCorrectIdx = -1;
    // Allow explicit integer index only if accompanied by non-empty options (and NOT defaulted)
    if (q.correct !== undefined && q.correct !== null && q.correct !== '' && q.correctOption === undefined) {
      const idxNum = Number(q.correct);
      if (Number.isInteger(idxNum) && idxNum >= 0 && idxNum < rawSlots.length && rawSlots[idxNum] !== '') {
        compactCorrectIdx = nonEmptySlots.findIndex((s) => s.slotIdx === idxNum);
      }
    } else {
      const rawAns = String(q.correctOption ?? q.correct ?? '').trim();
      if (!rawAns) {
        rowErrors.push({ row: rowNum, reason: 'Correct_Option is blank.' });
        continue;
      }
      const norm = rawAns
        .toLowerCase()
        .replace(/^option\s*[:\-]?\s*/i, '')
        .replace(/[\(\)\[\]\.\:\s]/g, '');
      let targetSlot = null;
      if (Object.prototype.hasOwnProperty.call(letterSlotMap, norm)) {
        targetSlot = letterSlotMap[norm];
      } else {
        const lowerAns = rawAns.toLowerCase();
        const textMatch = nonEmptySlots.find((s) => s.text.toLowerCase() === lowerAns);
        if (textMatch) targetSlot = textMatch.slotIdx;
      }
      if (targetSlot !== null) {
        compactCorrectIdx = nonEmptySlots.findIndex((s) => s.slotIdx === targetSlot);
      }
    }

    if (compactCorrectIdx === -1) {
      rowErrors.push({ row: rowNum, reason: `Invalid or empty Correct_Option (${String(q.correctOption ?? q.correct ?? '')}).` });
      continue;
    }

    const opts = nonEmptySlots.map((s) => s.text);
    const sName = String(q.subjectName || q.subject || fallbackSubj).trim();
    const qTopic = String(q.questionSet || q.topic || fallbackTopic || '').trim();
    const rNum = Number(q.roundNumber) || (typeof q.round === 'string' && q.round.includes('2') ? 2 : typeof q.round === 'string' && q.round.includes('3') ? 3 : typeof q.round === 'string' && q.round.includes('4') ? 4 : 1);

    validQuestions.push(normalizeQuestion({
      id: generateQuestionId(),
      subjectId: q.subjectId || sName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'cs',
      subjectName: sName,
      subject: sName,
      topic: qTopic,
      questionSet: qTopic,
      roundNumber: rNum,
      round: q.round || ROUND_LABELS[rNum] || 'Round 1 (MCQs)',
      difficulty: normalizeDifficultyLabel(q.difficulty || (quiz.difficultyFilter !== 'All Levels' ? quiz.difficultyFilter : 'Moderate')),
      question: qText,
      options: opts,
      optionA: opts[0] || '',
      optionB: opts[1] || '',
      optionC: opts[2] || '',
      optionD: opts[3] || '',
      correct: compactCorrectIdx,
      correctOption: ['A', 'B', 'C', 'D'][compactCorrectIdx] || 'A',
      explanation: String(q.explanation || '').trim(),
      isActive: true,
      createdAt: new Date().toISOString(),
    }, i));
  }

  return { validQuestions, rowErrors };
}

async function handleQuizImportQuestions(req, res, { startImmediately }) {
  const {
    questions: rawRows,
    allowCountMismatch = false,
    extendEndTime = true,
    fileQuizId = '',
    allowQuizIdMismatch = false,
  } = req.body || {};
  const db = readDB();
  const quiz = (db.quizzes || []).find((q) => q.id === req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
  const scopedDepts = getScopedDepartments(req.user);
  if (!isQuizOwnedAndInScope(quiz, req.user, db)) {
    return res.status(403).json({ error: `Access forbidden: you can only manage quizzes created by your account (${formatScopeLabel(scopedDepts)}).` });
  }
  if (getQuizSource(quiz) !== 'import') {
    return res.status(400).json({ error: 'Only import-mode quizzes support importing questions directly.' });
  }
  if (hasQuizQuestions(quiz)) {
    return res.status(409).json({ error: 'Questions have already been imported for this quiz.' });
  }

  const cleanFileQuizId = String(fileQuizId || '').trim();
  if (cleanFileQuizId && cleanFileQuizId !== quiz.id && !allowQuizIdMismatch) {
    return res.status(409).json({
      error: `Quiz ID mismatch: this file was created for "${cleanFileQuizId}", not "${quiz.id}". Confirm override to proceed.`,
      quizIdMismatch: true,
      expectedQuizId: quiz.id,
      fileQuizId: cleanFileQuizId,
    });
  }

  const { validQuestions, rowErrors } = validateQuizImportRows(rawRows, quiz);
  if (rowErrors.length > 0) {
    return res.status(400).json({
      error: `Validation failed on ${rowErrors.length} row(s). Nothing was imported.`,
      rowErrors,
    });
  }

  const expected = Number(quiz.plannedQuestionCount) || quiz.questionCount || 0;
  if (expected > 0 && validQuestions.length !== expected && !allowCountMismatch) {
    return res.status(409).json({
      error: `Expected ${expected} question(s) for this quiz, but received ${validQuestions.length}.`,
      expected,
      got: validQuestions.length,
    });
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  quiz.questions = validQuestions;
  quiz.questionIds = validQuestions.map((q) => q.id);
  quiz.questionCount = validQuestions.length;
  quiz.questionsImportedAt = nowIso;
  quiz.updatedAt = nowIso;

  if (startImmediately) {
    if (extendEndTime && quiz.startAt && quiz.endAt) {
      const startMs = new Date(quiz.startAt).getTime();
      const endMs = new Date(quiz.endAt).getTime();
      if (nowMs > startMs && endMs > startMs) {
        const delayMs = nowMs - startMs;
        quiz.endAt = new Date(endMs + delayMs).toISOString();
      }
    }
    quiz.status = 'live';
    if (!quiz.startAt || new Date(quiz.startAt).getTime() > nowMs) {
      quiz.startAt = nowIso;
    }
    if (!quiz.endAt && Number(quiz.durationMinutes) > 0) {
      quiz.endAt = new Date(nowMs + Number(quiz.durationMinutes) * 60 * 1000).toISOString();
    }
  } else {
    quiz.status = 'scheduled';
  }

  lastQuizzesWriteAt = Date.now();
  await syncQuizzesToSupabase(db.quizzes);
  await persistDB(db);

  // Audit log counts ONLY — never question text
  addAuditLog(req.user?.username || 'ADMIN', 'QUIZ_QUESTIONS_IMPORTED', 'quiz_engine', quiz.id, {
    count: validQuestions.length,
    expected,
    startImmediately,
    extendedEndTime: Boolean(startImmediately && extendEndTime),
  });

  return res.json({
    success: true,
    quiz: publicQuiz(quiz),
    importedCount: validQuestions.length,
  });
}

// --- Admin: import questions and immediately start an 'import' quiz
app.post('/api/admin/quizzes/:id/import-and-start', requirePermission('manage_quiz'), (req, res) =>
  handleQuizImportQuestions(req, res, { startImmediately: true })
);

// --- Admin: import questions now and start at scheduled startAt
app.post('/api/admin/quizzes/:id/import-questions', requirePermission('manage_quiz'), (req, res) =>
  handleQuizImportQuestions(req, res, { startImmediately: false })
);

// --- Admin: copy questions from an ended 'import' quiz into the central Question Bank
app.post('/api/admin/quizzes/:id/copy-to-bank', requirePermission('manage_quiz'), async (req, res) => {
  const db = readDB();
  const quiz = (db.quizzes || []).find((q) => q.id === req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
  const scopedDepts = getScopedDepartments(req.user);
  if (!isQuizOwnedAndInScope(quiz, req.user, db)) {
    return res.status(403).json({ error: `Access forbidden: you can only manage quizzes created by your account (${formatScopeLabel(scopedDepts)}).` });
  }
  if (getQuizSource(quiz) !== 'import') {
    return res.status(400).json({ error: 'Only import-mode quizzes can copy questions to the bank.' });
  }
  if (getQuizState(quiz) !== 'ENDED') {
    return res.status(400).json({ error: 'Questions can only be copied to the bank after the quiz has ended.' });
  }
  if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    return res.status(400).json({ error: 'This quiz has no imported questions to copy.' });
  }

  const bank = db.questions || [];
  const existingKeys = new Set(
    bank
      .filter((q) => isQuestionOwnedByUser(q, req.user))
      .map((q) => `${String(q.subjectName || q.subject || '').trim().toLowerCase()}::${String(q.question || '').trim().toLowerCase()}`)
  );

  const toAdd = [];
  let skippedDuplicates = 0;
  for (const q of quiz.questions) {
    const subj = String(q.subjectName || q.subject || quiz.subjectFilter || 'General Computer Science').trim();
    const key = `${subj.toLowerCase()}::${String(q.question || '').trim().toLowerCase()}`;
    if (existingKeys.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    existingKeys.add(key);
    toAdd.push(normalizeQuestion({
      ...q,
      id: generateQuestionId(),
      subject: subj,
      subjectName: subj,
      topic: String(q.questionSet || q.topic || quiz.topics?.[0] || '').trim(),
      questionSet: String(q.questionSet || q.topic || quiz.topics?.[0] || '').trim(),
      ownerSubAdminId: req.user?.subAdminId || null,
      createdBy: req.user?.username || 'ADMIN',
      createdAt: new Date().toISOString(),
    }));
  }

  db.questions = [...toAdd, ...bank];
  addAuditLog(req.user?.username || 'ADMIN', 'QUIZ_QUESTIONS_COPIED_TO_BANK', 'quiz_engine', quiz.id, {
    copiedCount: toAdd.length,
    skippedDuplicates,
  }, { persist: false });
  await persistQuestionBank(db);

  res.json({
    success: true,
    copiedCount: toAdd.length,
    skippedDuplicates,
    totalBankCount: db.questions.filter((q) => isQuestionOwnedByUser(q, req.user)).length,
  });
});

// --- Admin: stop (end) a quiz now
app.post('/api/admin/quizzes/:id/stop', requirePermission('manage_quiz'), async (req, res) => {
  const db = readDB();
  const quiz = (db.quizzes || []).find((q) => q.id === req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
  const scopedDepts = getScopedDepartments(req.user);
  if (!isQuizOwnedAndInScope(quiz, req.user, db)) {
    return res.status(403).json({ error: `Access forbidden: you can only manage quizzes created by your account (${formatScopeLabel(scopedDepts)}).` });
  }
  const nowIso = new Date().toISOString();
  quiz.status = 'stopped';
  if (!quiz.endAt || new Date(quiz.endAt).getTime() > Date.now()) quiz.endAt = nowIso;
  quiz.updatedAt = nowIso;
  archiveQuizToHistory(db, quiz, nowIso);
  lastQuizzesWriteAt = Date.now();
  await syncQuizzesToSupabase(db.quizzes);
  await persistDB(db);
  addAuditLog(req.user?.username || 'ADMIN', 'QUIZ_STOPPED', 'quiz_engine', quiz.id, { title: quiz.title });
  res.json({ success: true, quiz: publicQuiz(quiz) });
});

// --- Admin: bulk delete selected quizzes
app.post('/api/admin/quizzes/bulk-delete', requirePermission('manage_quiz'), async (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const idSet = new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean));
  if (idSet.size === 0) {
    return res.status(400).json({ error: 'At least one quiz id is required.' });
  }
  const db = readDB();
  const scopedDepts = getScopedDepartments(req.user);
  const deletedIds = new Set();
  const attemptsList = db.attempts || [];
  db.quizzes = (db.quizzes || []).filter((q) => {
    if (!idSet.has(q.id)) return true;
    if (!isQuizOwnedAndInScope(q, req.user, db)) return true;
    if (getQuizState(q) === 'ENDED' || attemptsList.some((a) => attemptQuizId(a) === q.id)) {
      archiveQuizToHistory(db, q);
    }
    deletedIds.add(q.id);
    return false;
  });
  const removed = deletedIds.size;
  if (removed === 0 && !isSuperAdmin(req.user)) {
    return res.status(403).json({ error: `Access forbidden: you can only delete quizzes created by your account (${formatScopeLabel(scopedDepts)}).` });
  }
  const nowIso = new Date().toISOString();
  db.retakeRequests = (db.retakeRequests || []).map((r) =>
    deletedIds.has(r.quizId) && r.status === 'PENDING'
      ? { ...r, status: 'REJECTED', adminNote: 'Quiz was deleted.', decidedAt: nowIso }
      : r
  );
  lastQuizzesWriteAt = Date.now();
  await syncQuizzesToSupabase(db.quizzes);
  await persistDB(db);
  addAuditLog(req.user?.username || 'ADMIN', 'QUIZZES_BULK_DELETED', 'quiz_engine', `${removed} quizzes`, { removed });
  res.json({ success: true, removed, remaining: db.quizzes.length });
});

// --- Admin: delete ALL quizzes (Super Admin only + DELETE ALL confirmation; students' past attempts and results are kept)
app.delete('/api/admin/quizzes', requireSuperAdmin, async (req, res) => {
  if (req.body?.confirm !== 'DELETE ALL') {
    return res.status(400).json({ error: 'Confirmation required: type DELETE ALL to delete all quizzes.' });
  }
  const db = readDB();
  const removed = (db.quizzes || []).length;
  const deletedIds = new Set((db.quizzes || []).map((q) => q.id));
  const attemptsList = db.attempts || [];
  for (const q of (db.quizzes || [])) {
    if (getQuizState(q) === 'ENDED' || attemptsList.some((a) => attemptQuizId(a) === q.id)) {
      archiveQuizToHistory(db, q);
    }
  }
  db.quizzes = [];
  const nowIso = new Date().toISOString();
  db.retakeRequests = (db.retakeRequests || []).map((r) =>
    deletedIds.has(r.quizId) && r.status === 'PENDING'
      ? { ...r, status: 'REJECTED', adminNote: 'Quiz was deleted.', decidedAt: nowIso }
      : r
  );
  lastQuizzesWriteAt = Date.now();
  await syncQuizzesToSupabase(db.quizzes);
  await persistDB(db);
  addAuditLog(req.user?.username || 'ADMIN', 'ALL_QUIZZES_DELETED', 'quiz_engine', 'all', { removed });
  res.json({ success: true, removed, remaining: 0 });
});

// --- Admin: delete a quiz (students' attempts and results are kept)
app.delete('/api/admin/quizzes/:id', requirePermission('manage_quiz'), async (req, res) => {
  const db = readDB();
  const quiz = (db.quizzes || []).find((q) => q.id === req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
  const scopedDepts = getScopedDepartments(req.user);
  if (!isQuizOwnedAndInScope(quiz, req.user, db)) {
    return res.status(403).json({ error: `Access forbidden: you can only manage quizzes created by your account (${formatScopeLabel(scopedDepts)}).` });
  }
  if (getQuizState(quiz) === 'ENDED' || (db.attempts || []).some((a) => attemptQuizId(a) === quiz.id)) {
    archiveQuizToHistory(db, quiz);
  }
  db.quizzes = (db.quizzes || []).filter((q) => q.id !== quiz.id);
  db.retakeRequests = (db.retakeRequests || []).map((r) =>
    r.quizId === quiz.id && r.status === 'PENDING' ? { ...r, status: 'REJECTED', adminNote: 'Quiz was deleted.', decidedAt: new Date().toISOString() } : r
  );
  lastQuizzesWriteAt = Date.now();
  await syncQuizzesToSupabase(db.quizzes);
  await persistDB(db);
  addAuditLog(req.user?.username || 'ADMIN', 'QUIZ_DELETED', 'quiz_engine', quiz.id, { title: quiz.title });
  res.json({ success: true });
});

// --- Admin: Live Auditorium Podium (Cached 4s per quizId for zero DB/CPU spike during projector refresh)
const livePodiumCache = new Map();

app.get('/api/admin/live-podium', authenticateJWT, (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Admin access required.' });
  }
  const db = readDB();
  const requestedQuizId = String(req.query?.quizId || '').trim();
  const quizzes = (db.quizzes || []).filter((q) => q && isQuizOwnedAndInScope(q, req.user, db));
  const historyList = (db.quizHistory || []).filter(
    (h) => h && (isSuperAdmin(req.user) || !h.ownerSubAdminId || h.ownerSubAdminId === req.user.subAdminId)
  );

  let targetQuiz = null;
  let sourceType = 'quiz';
  if (requestedQuizId) {
    targetQuiz = quizzes.find((q) => q.id === requestedQuizId) || null;
    if (!targetQuiz) {
      targetQuiz = historyList.find((h) => h.id === requestedQuizId) || null;
      if (targetQuiz) sourceType = 'history';
    }
  } else {
    targetQuiz =
      quizzes.find((q) => getQuizState(q) === 'LIVE') ||
      [...quizzes].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))[0] ||
      historyList[0] ||
      null;
    if (targetQuiz && !quizzes.some((q) => q.id === targetQuiz.id)) sourceType = 'history';
  }

  const availableQuizzes = [];
  const seenQIds = new Set();
  for (const q of quizzes) {
    seenQIds.add(q.id);
    availableQuizzes.push({
      id: q.id,
      title: q.title,
      state: getQuizState(q),
      questionCount: Number(q.questionCount) || (q.questionIds || []).length || 0,
    });
  }
  for (const h of historyList) {
    if (seenQIds.has(h.id)) continue;
    availableQuizzes.push({
      id: h.id,
      title: h.title,
      state: 'ENDED',
      questionCount: h.questionCount || (h.questions || []).length || 0,
    });
  }

  if (!targetQuiz) {
    return res.json({
      success: true,
      quiz: null,
      availableQuizzes,
      leaderboard: [],
      podium: [],
      stats: { totalParticipants: 0, completedCount: 0, avgAccuracy: 0, fastestSolver: null, topStreakHolder: null },
      hardestQuestion: null,
    });
  }

  const cacheKey = `${req.user.subAdminId || 'super'}:${targetQuiz.id}`;
  const cached = livePodiumCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 4000) {
    return res.json(cached.payload);
  }

  const quizState = sourceType === 'history' ? 'ENDED' : getQuizState(targetQuiz);
  const qCount = Number(targetQuiz.questionCount) || (targetQuiz.questionIds || []).length || (targetQuiz.questions || []).length || 0;
  const rawRows = sourceType === 'history' && Array.isArray(targetQuiz.students) && targetQuiz.students.length > 0
    ? targetQuiz.students
    : buildQuizHistoryParticipants(db, targetQuiz, qCount);

  const leaderboard = rawRows.map((r) => ({
    rank: r.rank,
    studentId: r.studentId,
    fullName: r.fullName,
    department: r.department,
    semester: r.semester,
    score: r.score,
    totalQuestions: r.totalQuestions || qCount,
    correctCount: r.correctCount,
    wrongCount: r.wrongCount,
    answeredCount: r.answeredCount ?? (r.correctCount + r.wrongCount),
    percentage: r.percentage,
    maxStreak: r.maxStreak || 0,
    avgAnswerSeconds: r.avgAnswerSeconds ?? null,
    durationSeconds: r.durationSeconds ?? null,
    integrityScore: r.integrityScore ?? 100,
    fairPlayStatus: r.fairPlayStatus || 'VERIFIED',
    fairPlayLabel: r.fairPlayLabel || '100% Fair-Play Verified',
    verificationCode: r.verificationCode || computeAttemptVerificationCode(r.studentId, targetQuiz.id, r.attemptId || ''),
    status: r.status,
    isCompleted: Boolean(r.isCompleted),
    isWinner: Boolean(r.isWinner),
  }));

  const completed = leaderboard.filter((r) => r.isCompleted);
  const completedWithScore = completed.filter((r) => r.score > 0);
  const fastestSolver = [...completedWithScore]
    .filter((r) => r.avgAnswerSeconds !== null)
    .sort((a, b) => a.avgAnswerSeconds - b.avgAnswerSeconds)[0] || null;
  const topStreakHolder = [...leaderboard]
    .filter((r) => (r.maxStreak || 0) > 0)
    .sort((a, b) => (b.maxStreak || 0) - (a.maxStreak || 0) || b.score - a.score)[0] || null;

  const avgAccuracy = completed.length > 0
    ? Math.round(completed.reduce((s, r) => s + (r.percentage || 0), 0) / completed.length)
    : 0;

  // Hardest question telemetry (prompt hidden while quiz is LIVE to preserve exam secrecy)
  const qStatsMap = new Map();
  const quizAttempts = (db.attempts || []).filter((a) => attemptQuizId(a) === targetQuiz.id);
  for (const att of quizAttempts) {
    for (const ans of att.answers || []) {
      if (!ans || !ans.questionId) continue;
      const cur = qStatsMap.get(ans.questionId) || { questionId: ans.questionId, attempts: 0, correct: 0 };
      cur.attempts += 1;
      if (ans.isCorrect) cur.correct += 1;
      qStatsMap.set(ans.questionId, cur);
    }
  }
  let hardestQuestion = null;
  if (qStatsMap.size > 0) {
    const sortedQs = [...qStatsMap.values()]
      .filter((x) => x.attempts > 0)
      .sort((a, b) => (a.correct / a.attempts) - (b.correct / b.attempts) || b.attempts - a.attempts);
    if (sortedQs.length > 0) {
      const topHard = sortedQs[0];
      const qBankObj = (db.questions || []).find((q) => q.id === topHard.questionId) ||
        (targetQuiz.questions || []).find((q) => q.id === topHard.questionId);
      const accuracyPct = Math.round((topHard.correct / topHard.attempts) * 100);
      hardestQuestion = {
        questionId: topHard.questionId,
        accuracyPercentage: accuracyPct,
        attemptsCount: topHard.attempts,
        correctCount: topHard.correct,
        subject: qBankObj?.subjectName || qBankObj?.subject || targetQuiz.subjectFilter || 'Computer Science',
        prompt: quizState === 'ENDED' ? (qBankObj?.question || qBankObj?.text || 'Question') : 'Hidden while quiz is LIVE (auto-reveals after quiz ends)',
      };
    }
  }

  const payload = {
    success: true,
    generatedAt: new Date().toISOString(),
    quiz: {
      id: targetQuiz.id,
      title: targetQuiz.title,
      state: quizState,
      questionCount: qCount,
      subjectFilter: targetQuiz.subjectFilter || 'All Subjects',
    },
    availableQuizzes,
    podium: leaderboard.slice(0, 3),
    leaderboard,
    stats: {
      totalParticipants: leaderboard.length,
      completedCount: completed.length,
      avgAccuracy,
      fastestSolver,
      topStreakHolder,
    },
    hardestQuestion,
  };
  livePodiumCache.set(cacheKey, { ts: Date.now(), payload });
  if (livePodiumCache.size > 20) {
    const oldestKey = livePodiumCache.keys().next().value;
    if (oldestKey) livePodiumCache.delete(oldestKey);
  }
  res.json(payload);
});

// --- Admin: On-demand Weak-Topic Class Heatmap & Top 3 Most Failed Questions (Cached 10s)
const quizInsightsCache = new Map();

function buildQuizClassQuestionStats(db, quizId, targetQuiz = null, historyRec = null) {
  const questionById = new Map();
  const addQ = (q) => {
    if (q && q.id && !questionById.has(q.id)) questionById.set(q.id, q);
  };
  (db.questions || []).forEach(addQ);
  if (targetQuiz) resolveAssignedQuestionsForQuiz(db, targetQuiz).forEach(addQ);
  if (Array.isArray(targetQuiz?.questions)) targetQuiz.questions.forEach(addQ);
  if (Array.isArray(historyRec?.questions)) historyRec.questions.forEach(addQ);

  const quizAttempts = (db.attempts || []).filter((a) => attemptQuizId(a) === quizId);
  const qStats = new Map();

  for (const att of quizAttempts) {
    for (const ans of att.answers || []) {
      if (!ans || !ans.questionId) continue;
      const cur = qStats.get(ans.questionId) || {
        questionId: ans.questionId,
        attemptsCount: 0,
        correctCount: 0,
        wrongCount: 0,
        skippedCount: 0,
      };
      cur.attemptsCount += 1;
      if (ans.isCorrect) cur.correctCount += 1;
      else if (ans.isSkipped || ans.selectedOptionIndex === null || ans.selectedOptionIndex === undefined) cur.skippedCount += 1;
      else cur.wrongCount += 1;
      qStats.set(ans.questionId, cur);
    }
  }

  return { questionById, qStats, quizAttempts };
}

app.get('/api/admin/quiz-insights/:quizId', authenticateJWT, (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Admin access required.' });
  }
  const quizId = String(req.params.quizId || '').trim();
  const db = readDB();
  const targetQuiz = (db.quizzes || []).find((q) => q && q.id === quizId) || null;
  const historyRec = (db.quizHistory || []).find((h) => h && h.id === quizId) || null;
  if (!targetQuiz && !historyRec) {
    return res.status(404).json({ success: false, error: 'Quiz not found.' });
  }

  const cacheKey = `${quizId}`;
  const cached = quizInsightsCache.get(cacheKey);
  const state = targetQuiz ? getQuizState(targetQuiz) : 'ENDED';
  if (cached && state === 'ENDED' && Date.now() - cached.ts < 10000) {
    return res.json(cached.payload);
  }

  const { questionById, qStats, quizAttempts } = buildQuizClassQuestionStats(db, quizId, targetQuiz, historyRec);
  const subjectMap = new Map();
  const questionInsights = [];
  let totalAnsAll = 0;
  let totalCorrectAll = 0;

  for (const st of qStats.values()) {
    const qObj = questionById.get(st.questionId);
    const subj = (qObj?.subjectName || qObj?.subject || targetQuiz?.subjectFilter || historyRec?.subjectFilter || 'Computer Science').trim();
    const sCur = subjectMap.get(subj) || { subject: subj, totalAnswered: 0, correctCount: 0, wrongOrSkippedCount: 0 };
    sCur.totalAnswered += st.attemptsCount;
    sCur.correctCount += st.correctCount;
    sCur.wrongOrSkippedCount += st.attemptsCount - st.correctCount;
    subjectMap.set(subj, sCur);

    totalAnsAll += st.attemptsCount;
    totalCorrectAll += st.correctCount;

    const opts = Array.isArray(qObj?.options) ? qObj.options : [];
    const correctIdx = qObj ? getQuestionCorrectIndex(qObj) : 0;
    const acc = st.attemptsCount > 0 ? Math.round((st.correctCount / st.attemptsCount) * 100) : 0;
    questionInsights.push({
      questionId: st.questionId,
      question: qObj?.question || qObj?.text || 'Question',
      subject: subj,
      difficulty: qObj?.difficulty || 'Moderate',
      correctOptionIndex: correctIdx,
      correctOptionText: opts[correctIdx] || '',
      explanation: qObj?.explanation || '',
      attemptsCount: st.attemptsCount,
      correctCount: st.correctCount,
      wrongCount: st.wrongCount + st.skippedCount,
      accuracyPercentage: acc,
    });
  }

  const subjectBreakdown = [...subjectMap.values()]
    .map((s) => ({
      ...s,
      accuracyPercentage: s.totalAnswered > 0 ? Math.round((s.correctCount / s.totalAnswered) * 100) : 0,
    }))
    .sort((a, b) => a.accuracyPercentage - b.accuracyPercentage || b.totalAnswered - a.totalAnswered);

  const topFailedQuestions = [...questionInsights]
    .sort((a, b) => a.accuracyPercentage - b.accuracyPercentage || b.wrongCount - a.wrongCount)
    .slice(0, 3);

  const payload = {
    success: true,
    quizId,
    quizTitle: targetQuiz?.title || historyRec?.title || 'Quiz',
    state,
    totalAttempts: quizAttempts.length,
    overallAccuracyPercentage: totalAnsAll > 0 ? Math.round((totalCorrectAll / totalAnsAll) * 100) : 0,
    subjectBreakdown,
    topFailedQuestions,
  };
  if (state === 'ENDED') {
    quizInsightsCache.set(cacheKey, { ts: Date.now(), payload });
    if (quizInsightsCache.size > 20) {
      const oldestKey = quizInsightsCache.keys().next().value;
      if (oldestKey) quizInsightsCache.delete(oldestKey);
    }
  }
  res.json(payload);
});

// --- Admin: Quiz History (Completed / Ended Quizzes with Students, Winner, & Assigned Questions)
app.get('/api/admin/quiz-history', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Admin access required.' });
  }
  const db = readDB();
  if (!Array.isArray(db.quizHistory)) db.quizHistory = [];
  let updated = false;

  for (const quiz of db.quizzes || []) {
    if (getQuizState(quiz) === 'ENDED' && isQuizOwnedAndInScope(quiz, req.user, db)) {
      const existing = db.quizHistory.find((h) => h && h.id === quiz.id);
      const attemptCount = (db.attempts || []).filter((a) => attemptQuizId(a) === quiz.id).length;
      if (!existing || (existing.students || []).length < attemptCount) {
        archiveQuizToHistory(db, quiz);
        updated = true;
      }
    }
  }
  if (updated) {
    await persistDB(db).catch(() => {});
  }

  const history = (db.quizHistory || []).filter((h) => {
    if (!h) return false;
    if (isSuperAdmin(req.user)) return true;
    return !h.ownerSubAdminId || h.ownerSubAdminId === req.user.subAdminId;
  });
  res.json({ success: true, history });
});

// --- Admin: One-click import assigned questions from a completed quiz into Question Bank
app.post('/api/admin/quiz-history/:id/import-to-bank', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Admin access required.' });
  }
  const db = readDB();
  const record = (db.quizHistory || []).find((h) => h && h.id === req.params.id);
  if (!record) {
    return res.status(404).json({ success: false, error: 'Quiz history record not found.' });
  }
  const assignedQuestions = Array.isArray(record.questions) ? record.questions : [];
  if (assignedQuestions.length === 0) {
    return res.status(400).json({ success: false, error: 'No assigned questions found in this quiz history.' });
  }

  const bank = db.questions || [];
  const existingKeys = new Set(
    bank
      .filter((q) => isQuestionOwnedByUser(q, req.user))
      .map((q) => `${String(q.subjectName || q.subject || '').trim().toLowerCase()}::${String(q.question || '').trim().toLowerCase()}`)
  );

  const toAdd = [];
  let skippedDuplicates = 0;
  for (const q of assignedQuestions) {
    const subj = String(q.subjectName || q.subject || record.subjectFilter || 'General Computer Science').trim();
    const key = `${subj.toLowerCase()}::${String(q.question || '').trim().toLowerCase()}`;
    if (existingKeys.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    existingKeys.add(key);
    toAdd.push(normalizeQuestion({
      ...q,
      id: generateQuestionId(),
      subject: subj,
      subjectName: subj,
      topic: String(q.questionSet || q.topic || record.questionSet || '').trim(),
      questionSet: String(q.questionSet || q.topic || record.questionSet || '').trim(),
      ownerSubAdminId: req.user?.subAdminId || null,
      createdBy: req.user?.username || 'ADMIN',
      createdAt: new Date().toISOString(),
    }));
  }

  db.questions = [...toAdd, ...bank];
  record.copiedToBankAt = new Date().toISOString();
  await persistQuestionBank(db);
  await persistDB(db);

  res.json({
    success: true,
    importedCount: toAdd.length,
    skippedDuplicates,
    totalBankCount: db.questions.filter((q) => isQuestionOwnedByUser(q, req.user)).length,
  });
});

// --- Admin: Delete a quiz history record
app.delete('/api/admin/quiz-history/:id', authenticateJWT, async (req, res) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: 'Admin access required.' });
  }
  const db = readDB();
  const before = (db.quizHistory || []).length;
  db.quizHistory = (db.quizHistory || []).filter((h) => h && h.id !== req.params.id);
  if (db.quizHistory.length !== before) {
    await persistDB(db);
  }
  res.json({ success: true });
});

// --- Student: every quiz with my status (upcoming / live / attempted / missed / retake)
app.get('/api/student/quizzes', requireParticipant, async (req, res) => {
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const now = Date.now();
  const studentId = req.user.studentId;
  const participant = findParticipantRecord(db, studentId);
  // Admins previewing the student portal see every quiz; students see only quizzes assigned to them
  const visible = req.user.role === 'admin'
    ? (db.quizzes || [])
    : (db.quizzes || []).filter((q) => isQuizAssignedTo(q, studentId, participant));
  const quizzes = sortQuizzesForDisplay(visible.map((q) => studentQuizView(db, q, studentId, now)));
  res.json({
    success: true,
    quizzes,
    serverTime: now,
    studentMenuVisibility: normalizeStudentMenuVisibility(db.studentMenuVisibility),
  });
});

// --- Student: ask the admin for a retake of a quiz they attempted or missed
app.post('/api/student/retake-requests', requireParticipant, async (req, res) => {
  const { quizId, reason } = req.body || {};
  const studentId = req.user.studentId;
  if (!studentId) return res.status(400).json({ error: 'Student account required.' });
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const quiz = (db.quizzes || []).find((q) => q.id === quizId);
  if (!quiz || !isQuizAssignedTo(quiz, studentId, findParticipantRecord(db, studentId))) {
    return res.status(404).json({ error: 'Quiz not found.' });
  }

  const view = studentQuizView(db, quiz, studentId);
  if (view.hasRetakePermission) return res.status(409).json({ error: 'Your retake for this quiz is already approved. You can start it now.' });
  if (view.retakeRequest && view.retakeRequest.status === 'PENDING') {
    return res.status(409).json({ error: 'You already have a pending retake request for this quiz.' });
  }
  if (view.myStatus !== 'ATTEMPTED' && view.myStatus !== 'MISSED') {
    return res.status(400).json({ error: 'You can request a retake only after you have attempted or missed this quiz.' });
  }

  const student = (db.participants || []).find((p) => p.studentId === studentId) || {};
  const request = {
    id: `RRQ-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    studentId,
    studentName: student.fullName || req.user.fullName || 'Student',
    studentEmail: student.email || req.user.email || '',
    quizId: quiz.id,
    quizTitle: quiz.title,
    reasonType: view.myStatus === 'MISSED' ? 'MISSED' : 'RETAKE',
    reason: String(reason || '').trim().slice(0, 500),
    status: 'PENDING',
    requestedAt: new Date().toISOString(),
  };
  db.retakeRequests = [request, ...(db.retakeRequests || [])];
  await persistDB(db);
  addAuditLog(studentId, 'RETAKE_REQUESTED', 'quiz_engine', request.id, { quizId: quiz.id, quizTitle: quiz.title, type: request.reasonType });
  res.json({ success: true, request });
});

// --- Admin: retake requests
app.get('/api/admin/retake-requests', requirePermission('manage_retakes'), async (req, res) => {
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const scopedDepts = getScopedDepartments(req.user);
  const list = [...(db.retakeRequests || [])]
    .filter((r) => {
      if (!scopedDepts) return true;
      const p = findParticipantRecord(db, r.studentId);
      if (p) return isParticipantInScope(p, scopedDepts);
      const q = (db.quizzes || []).find((qz) => qz.id === r.quizId);
      return q ? isQuizInScope(q, scopedDepts, db) : false;
    })
    .sort((a, b) => {
      if ((a.status === 'PENDING') !== (b.status === 'PENDING')) return a.status === 'PENDING' ? -1 : 1;
      return new Date(b.requestedAt || 0) - new Date(a.requestedAt || 0);
    });
  res.json({ success: true, requests: list });
});

async function decideRetakeRequest(req, res, approve) {
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const request = (db.retakeRequests || []).find((r) => r.id === req.params.id);
  if (!request) return res.status(404).json({ error: 'Retake request not found.' });
  const scopedDepts = getScopedDepartments(req.user);
  if (scopedDepts) {
    const p = findParticipantRecord(db, request.studentId);
    if (p && !isParticipantInScope(p, scopedDepts)) {
      return res.status(403).json({ error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.` });
    }
  }
  if (request.status !== 'PENDING') return res.status(409).json({ error: `This request was already ${request.status.toLowerCase()}.` });

  const nowIso = new Date().toISOString();
  const admin = req.user?.username || 'ADMIN';
  request.status = approve ? 'APPROVED' : 'REJECTED';
  request.decidedAt = nowIso;
  request.decidedBy = admin;
  request.adminNote = String((req.body && req.body.note) || '').trim().slice(0, 500);

  if (approve) {
    db.retakePermissions = db.retakePermissions || [];
    db.retakePermissions.unshift({
      id: `PERM-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
      studentId: request.studentId,
      studentName: request.studentName,
      quizId: request.quizId,
      quizTitle: request.quizTitle,
      roundNumber: 1,
      status: 'GRANTED',
      grantedBy: admin,
      grantedAt: nowIso,
      usedAt: null,
      revokedAt: null,
      requestId: request.id,
      reason: request.reason ? `Retake request: ${request.reason}` : 'Retake request approved',
    });
  }
  await persistDB(db);

  addNotification(
    request.studentId,
    approve ? 'Retake Approved' : 'Retake Request Declined',
    approve
      ? `Your retake for "${request.quizTitle}" was approved. Open the Quiz Arena to start it.${request.adminNote ? ' Note: ' + request.adminNote : ''}`
      : `Your retake request for "${request.quizTitle}" was declined.${request.adminNote ? ' Note: ' + request.adminNote : ''}`,
    approve ? 'success' : 'warning'
  );
  addAuditLog(admin, approve ? 'RETAKE_REQUEST_APPROVED' : 'RETAKE_REQUEST_REJECTED', 'quiz_engine', request.id, {
    studentId: request.studentId,
    quizId: request.quizId,
  });
  res.json({ success: true, request });
}

app.post('/api/admin/retake-requests/:id/approve', requirePermission('manage_retakes'), (req, res) => decideRetakeRequest(req, res, true));
app.post('/api/admin/retake-requests/:id/reject', requirePermission('manage_retakes'), (req, res) => decideRetakeRequest(req, res, false));

// --- Student: start (or resume) a quiz
app.post('/api/quiz/start', requireParticipant, async (req, res) => {
  const studentId = req.user.studentId;
  const requestedQuizId = req.body && req.body.quizId ? String(req.body.quizId) : null;
  const cleanSid = (studentId || '').trim().toUpperCase();
  const cleanEmail = (req.user.email || '').trim().toLowerCase();
  const cleanId = (req.user.id || '').trim().toUpperCase();

  // Targeted parallel reads instead of a forced full refresh (the middleware already refreshed when due):
  // the live quiz list, this student's own attempt rows and approval status.
  let supaStudent = null;
  if (getSupabaseServerClient()) {
    const [freshQuizzes, myRows, supa] = await Promise.all([
      getQuizzesFromSupabase().catch(() => null),
      loadAttemptRowsForStudent(studentId).catch(() => null),
      getParticipantFromSupabase({ id: cleanId, studentId: cleanSid, email: cleanEmail }).catch(() => null),
    ]);
    supaStudent = supa;
    const dbNow = readDB();
    if (Array.isArray(freshQuizzes) && Date.now() - lastQuizzesWriteAt >= 2000) {
      dbNow.quizzes = freshQuizzes;
    }
    if (Array.isArray(myRows)) mergeAttemptRows(dbNow, myRows);
  }
  const db = readDB();

  // 1. Registration must be approved
  const participants = db.participants || [];
  let student = participants.find((p) =>
    (p.studentId && p.studentId.trim().toUpperCase() === cleanSid) ||
    (p.id && p.id.trim().toUpperCase() === cleanId) ||
    (p.email && p.email.trim().toLowerCase() === cleanEmail)
  );
  if (supaStudent) {
    if (!student) {
      student = supaStudent;
      participants.unshift(supaStudent);
      db.participants = participants;
    } else {
      student = { ...student, registrationStatus: supaStudent.registrationStatus, status: supaStudent.status };
    }
  }
  if (!student) {
    return res.status(403).json({
      error: 'Student registration record not found. Please register or contact the administrator.',
      isNotApproved: true,
      registrationStatus: 'Not_Found',
    });
  }
  const isApproved = student.registrationStatus === 'Approved' || student.status === 'Verified' || student.status === 'Approved';
  if (!isApproved) {
    const regStatus = student.registrationStatus || student.status || 'Pending';
    return res.status(403).json({
      error: regStatus === 'Rejected'
        ? 'Your student registration has been rejected. ' + (student.adminNotes ? `Reason: ${student.adminNotes}` : 'Please contact the administrator.')
        : 'Your student registration is pending administrator approval. Please wait for an administrator to approve your account.',
      isPending: regStatus === 'Pending',
      isRejected: regStatus === 'Rejected',
      registrationStatus: regStatus,
    });
  }

  // 2. Which quiz
  const now = Date.now();
  const quizzes = db.quizzes || [];
  const assignedQuizzes = quizzes.filter((q) => isQuizAssignedTo(q, studentId, student));
  let quiz = requestedQuizId ? quizzes.find((q) => q.id === requestedQuizId) : null;
  if (quiz && !isQuizAssignedTo(quiz, studentId, student)) {
    return res.status(403).json({ error: `"${quiz.title}" is not assigned to you.`, quizId: quiz.id, isLocked: true, notAssigned: true });
  }
  if (!quiz && !requestedQuizId) {
    // Older clients don't send a quizId: use a live quiz this student can still take
    const live = sortQuizzesForDisplay(assignedQuizzes.map((q) => studentQuizView(db, q, studentId, now))).filter((v) => v.state === 'LIVE');
    const pick = live.find((v) => v.canStart) || live[0];
    quiz = pick ? quizzes.find((q) => q.id === pick.id) : null;
  }
  if (!quiz) {
    return res.status(404).json({ error: 'No live quiz found. Please wait for the administrator to start a quiz.', isLocked: true });
  }
  const state = getQuizState(quiz, now);
  if (state === 'AWAITING_QUESTIONS' || (getQuizSource(quiz) === 'import' && !hasQuizQuestions(quiz))) {
    return res.status(403).json({
      error: 'Starting shortly — the administrator is loading the questions.',
      state: 'AWAITING_QUESTIONS',
      quizId: quiz.id,
      isLocked: true,
    });
  }
  if (state === 'UPCOMING') {
    return res.status(403).json({
      error: quiz.startAt
        ? `"${quiz.title}" has not started yet. It opens at ${new Date(quiz.startAt).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })} (PKT).`
        : `"${quiz.title}" has not started yet. Please wait for the administrator to start it.`,
      state,
      quizId: quiz.id,
      isLocked: true,
    });
  }

  const attempts = db.attempts || (db.attempts = []);
  const mine = attempts.filter((a) => a.studentId === studentId && attemptQuizId(a) === quiz.id);
  const perQ = quiz.timePerQuestionSeconds || DEFAULT_SECONDS_PER_QUESTION;

  // 3. Block cancelled or locked quizzes immediately (cancelled quizzes can NEVER be reopened)
  const cancelledAttempt = mine.find((a) => a.status === 'cancelled' || a.status === 'disqualified');
  if (cancelledAttempt) {
    return res.status(403).json({
      error: `This quiz ("${quiz.title}") was cancelled by the administrator due to a security rule violation and cannot be reopened.`,
      isCancelled: true,
      isLocked: true,
      quizId: quiz.id,
    });
  }

  const lockedAttempt = mine.find((a) => a.status === 'locked');
  if (lockedAttempt) {
    return res.status(403).json({
      error: 'Your quiz is currently LOCKED due to a security violation. Wait for the administrator to allow continuation or cancel.',
      isLockedPendingAdmin: true,
      attemptId: lockedAttempt.id,
      quizId: quiz.id,
      isLocked: true,
    });
  }

  // Resume an unfinished attempt
  const ongoing = mine.find((a) => a.status === 'in_progress');
  if (ongoing) {
    if (!Array.isArray(ongoing.allocatedQuestions) || ongoing.allocatedQuestions.length === 0) {
      ongoing.allocatedQuestions = rebuildAllocatedQuestions(ongoing, buildQuestionLookup(db));
    }
    const ongoingQs = ongoing.allocatedQuestions || [];
    const answeredIds = new Set((ongoing.answers || []).map((a) => a.questionId));
    const allAnswered = ongoingQs.length > 0 && ongoingQs.every((q) => answeredIds.has(q.id));
    if (allAnswered) {
      finalizeAttemptResult(db, ongoing, studentId);
      await persistDB(db, { snapshotOnly: true });
    } else if (now < new Date(ongoing.expiresAt).getTime()) {
      const nextIdx = ongoingQs.findIndex((q) => !answeredIds.has(q.id));
      const resumeIdx = typeof ongoing.resumeQuestionIndex === 'number'
        ? Math.min(Math.max(0, ongoing.resumeQuestionIndex), Math.max(0, ongoingQs.length - 1))
        : (nextIdx >= 0 ? nextIdx : (ongoing.answers || []).length);
      return res.json({
        success: true,
        attempt: {
          id: ongoing.id,
          quizId: quiz.id,
          quizTitle: quiz.title,
          roundNumber: 1,
          expiresAt: ongoing.expiresAt,
          questions: ongoingQs,
          submittedCount: resumeIdx,
          timeLimitSeconds: perQ,
          isRetake: Boolean(ongoing.isRetake),
        },
      });
    } else {
      ongoing.status = (ongoing.answers || []).length > 0 ? 'timed_out' : 'abandoned';
      ongoing.finishedAt = new Date().toISOString();
      await persistAttemptChanges(db);
    }
  }

  // 4. One attempt per quiz while it is live; a retake (or a missed quiz) needs admin approval
  const finished = mine.filter((a) => FINISHED_ATTEMPT_STATUSES.includes(a.status));
  let usedPermission = null;
  if (finished.length > 0 || state === 'ENDED') {
    const perms = db.retakePermissions || [];
    let idx = perms.findIndex((p) => sameStudentId(p.studentId, studentId) && p.status === 'GRANTED' && permissionQuizId(p) === quiz.id);
    if (idx === -1) idx = perms.findIndex((p) => sameStudentId(p.studentId, studentId) && p.status === 'GRANTED' && !permissionQuizId(p));
    if (idx === -1) {
      const missed = finished.length === 0;
      return res.status(403).json({
        error: missed
          ? `"${quiz.title}" has ended and you did not attempt it. Send a retake request to the administrator.`
          : `You have already attempted "${quiz.title}". Send a retake request to the administrator to take it again.`,
        quizId: quiz.id,
        isLocked: true,
        completed: !missed,
        missed,
        canRequestRetake: true,
      });
    }
    perms[idx].status = 'USED';
    perms[idx].usedAt = new Date().toISOString();
    perms[idx].usedForQuizId = quiz.id;
    usedPermission = perms[idx];
    addAuditLog(studentId, 'RETAKE_PERMISSION_CONSUMED', 'quiz_engine', usedPermission.id, { quizId: quiz.id });
  }

  // 5. Questions of this quiz (answers are never sent to the client)
  // Deduplicate by question ID so an existing quiz with overlapping subject tags never repeats a question
  const bank = db.questions || [];
  const seenQIds = new Set();
  const selected = [];
  for (const id of (quiz.questionIds || [])) {
    if (!id || seenQIds.has(id)) continue;
    const match = bank.find((q) => q.id === id) || (quiz.questions || []).find((q) => q.id === id);
    if (match) {
      seenQIds.add(match.id);
      selected.push(match);
    }
  }
  const targetCount = (quiz.questionIds || []).length;
  if (getQuizSource(quiz) === 'bank' && selected.length < targetCount) {
    for (const q of bank) {
      if (selected.length >= targetCount) break;
      if (q && q.id && q.isActive !== false && !seenQIds.has(q.id)) {
        seenQIds.add(q.id);
        selected.push(q);
      }
    }
  }
  if (selected.length === 0) {
    return res.status(500).json({ error: 'This quiz has no questions. Please contact the administrator.' });
  }
  // Every attempt gets its own question order (and option order) so neighbours can't copy
  const ordered = quiz.shuffleQuestions !== false ? shuffleArray(selected) : selected;
  const optionOrders = {};
  const sanitizedAllocated = ordered.map((q, idx) => {
    const originalOptions = (Array.isArray(q.options) && q.options.length > 0)
      ? q.options
      : [q.optionA || 'Option A', q.optionB || 'Option B', q.optionC || 'Option C', q.optionD || 'Option D'].filter(Boolean);
    let options = originalOptions;
    if (quiz.shuffleOptions === true && originalOptions.length > 1) {
      const order = shuffleArray(originalOptions.map((_, i) => i)); // shown index -> original index
      optionOrders[q.id] = order;
      options = order.map((i) => originalOptions[i]);
    }
    return {
      id: q.id,
      order: idx + 1,
      subject: q.subjectName || q.subject || 'Computer Science',
      subjectName: q.subjectName || q.subject || 'Computer Science',
      difficulty: q.difficulty || 'Moderate',
      question: q.question,
      options,
    };
  });

  const totalSeconds = perQ * selected.length;
  // 60 s grace covers slow-network latency on start and on the last answers (the client timer paces questions)
  let expiresAtMs = now + totalSeconds * 1000 + 60000;
  const endMs = quiz.endAt ? new Date(quiz.endAt).getTime() : null;
  if (!usedPermission && endMs && endMs < expiresAtMs) expiresAtMs = endMs; // live window cut-off (not for approved retakes)

  const newAttempt = {
    id: `ATT-${quiz.id}-${studentId}-${now}`,
    quizId: quiz.id,
    quizTitle: quiz.title,
    isRetake: Boolean(usedPermission),
    retakePermissionId: usedPermission ? usedPermission.id : null,
    attemptNumber: mine.length + 1,
    studentId,
    studentName: student.fullName,
    roundNumber: 1,
    startedAt: new Date(now).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    finishedAt: null,
    status: 'in_progress',
    score: 0,
    allocatedQuestionIds: sanitizedAllocated.map((q) => q.id),
    allocatedQuestions: sanitizedAllocated,
    optionOrders, // server-only: maps the option index the student clicked back to the bank's index
    answers: [],
  };
  db.attempts = [newAttempt, ...attempts];
  if (usedPermission) {
    // The consumed retake permission lives in the snapshot
    await persistDB(db, { snapshotOnly: true });
  } else {
    // Write only the new attempt's own row: much faster start on slow connections
    await persistAttemptChanges(db);
  }

  addAuditLog(studentId, 'QUIZ_ATTEMPT_STARTED', 'quiz_engine', newAttempt.id, {
    quizId: quiz.id,
    count: selected.length,
    attemptNumber: newAttempt.attemptNumber,
    isRetake: newAttempt.isRetake,
  });

  res.json({
    success: true,
    attempt: {
      id: newAttempt.id,
      quizId: quiz.id,
      quizTitle: quiz.title,
      roundNumber: 1,
      expiresAt: newAttempt.expiresAt,
      questions: sanitizedAllocated,
      timeLimitSeconds: perQ,
      totalSeconds,
      isRetake: newAttempt.isRetake,
    },
  });
});

// Terminate an attempt immediately because the student broke the exam rules
// (tab switch, leaving full screen, blocked shortcut...). Answered questions keep their marks;
// every unanswered question scores 0. The attempt cannot be resumed without admin retake permission.
app.post('/api/quiz/terminate', requireParticipant, (req, res) => {
  return withDBLock(async () => {
    const { attemptId, reason, infractionType } = req.body || {};
    const studentId = req.user.studentId;

    const db = readDB();
    const attempt = (db.attempts || []).find((a) => a.id === attemptId && a.studentId === studentId);
    if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });

    const totalQuestions = (attempt.allocatedQuestionIds || attempt.allocatedQuestions || []).length;
    const answersList = attempt.answers || [];
    const answeredCount = answersList.length;
    const correctCount = answersList.filter((a) => a.isCorrect).length;
    const skippedCount = answersList.filter((a) => a.isSkipped).length;
    const incorrectCount = answersList.filter((a) => !a.isCorrect && !a.isSkipped).length;

    // Already closed (e.g. duplicate request): just report the final state
    if (attempt.status !== 'in_progress') {
      return res.json({
        success: true,
        finalScore: attempt.score || 0,
        status: attempt.status,
        answeredCount,
        unansweredCount: Math.max(0, totalQuestions - answeredCount),
        correctCount,
        incorrectCount,
        skippedCount,
        totalQuestions,
      });
    }

    const nowIso = new Date().toISOString();
    const cleanReason = String(reason || 'Exam rules violated during the live quiz.').slice(0, 500);
    const cleanType = String(infractionType || 'RULE_VIOLATION').slice(0, 64);

    attempt.status = 'terminated';
    attempt.finishedAt = nowIso;
    attempt.terminationReason = cleanReason;
    attempt.terminationType = cleanType;
    attempt.unansweredCount = Math.max(0, totalQuestions - answeredCount);

    const results = db.results || [];
    const rIndex = results.findIndex(
      (r) => r.studentId === studentId && r.roundNumber === attempt.roundNumber && isSameQuiz(r, attempt.quizId)
    );
    const resultRecord = {
      studentId,
      studentName: attempt.studentName,
      quizId: attempt.quizId || null,
      roundNumber: attempt.roundNumber,
      score: attempt.score || 0,
      completedAt: nowIso,
      isQualified: false,
      isPublished: true,
      terminated: true,
      terminationReason: cleanReason,
      terminationType: cleanType,
      answeredCount,
      unansweredCount: attempt.unansweredCount,
    };
    if (rIndex >= 0) results[rIndex] = resultRecord;
    else results.push(resultRecord);
    db.results = results;

    // Alert the invigilator console
    const student = (db.participants || []).find((p) => p.studentId === studentId) || req.user;
    db.liveProctorAlerts = [{
      id: `ALERT-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      studentId,
      studentName: student.fullName || attempt.studentName || 'Contestant',
      studentEmail: student.email || req.user.email || '',
      campus: student.campus || 'Islamabad Campus',
      degreeProgram: student.degreeProgram || 'BS Computer Science',
      semester: student.semester || '4th Semester',
      roundNumber: Number(attempt.roundNumber) || 1,
      infractionType: cleanType,
      details: `QUIZ TERMINATED: ${cleanReason}`,
      timestamp: nowIso,
      acknowledged: false,
      status: 'QUIZ_TERMINATED',
    }, ...(db.liveProctorAlerts || [])].slice(0, 100);

    await persistDB(db, { snapshotOnly: true });

    addAuditLog(studentId, 'QUIZ_TERMINATED_FOR_VIOLATION', 'quiz_engine', attempt.id, {
      reason: cleanReason,
      infractionType: cleanType,
      score: attempt.score || 0,
      answeredCount,
      unansweredCount: attempt.unansweredCount,
    });

    res.json({
      success: true,
      finalScore: attempt.score || 0,
      status: 'terminated',
      answeredCount,
      unansweredCount: attempt.unansweredCount,
      correctCount,
      incorrectCount,
      skippedCount,
      totalQuestions,
    });
  }).catch((err) => {
    console.error('Error terminating attempt:', err);
    res.status(500).json({ error: 'Server error terminating attempt.' });
  });
});

// Lock an active attempt immediately on key-press / rule violation and alert admin;
// Student waits on lock screen until Admin clicks "Allow & Continue Next" or "Cancel Quiz".
app.post('/api/quiz/lock-on-violation', requireParticipant, (req, res) => {
  return withDBLock(async () => {
    const { attemptId, reason, infractionType, currentQuestionIndex, lockId } = req.body || {};
    const studentId = req.user.studentId;

    const { db, attempt } = await findAttemptForStudent(attemptId, studentId, { forceRefresh: Boolean(getSupabaseServerClient()) });
    if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });

    if (attempt.status === 'cancelled' || attempt.status === 'disqualified') {
      return res.json({
        success: true,
        attemptId: attempt.id,
        status: attempt.status,
        adminDecision: 'CANCELLED',
        reason: attempt.terminationReason || 'Quiz cancelled by administrator.',
      });
    }

    if (attempt.status === 'locked') {
      // Already locked (e.g. a retry of the same lock): report the lock the server holds
      return res.json({
        success: true,
        attemptId: attempt.id,
        status: 'locked',
        lockId: attempt.lockId || null,
        adminDecision: attempt.adminDecision || 'PENDING',
        reason: attempt.lockReason,
      });
    }

    // A late retry of a lock the admin already approved must not lock the student again
    if (lockId && attempt.unlockedLockId && attempt.unlockedLockId === lockId) {
      return res.json({
        success: true,
        attemptId: attempt.id,
        status: attempt.status,
        lockId,
        unlockedLockId: attempt.unlockedLockId,
        adminDecision: 'ALLOWED',
        resumeQuestionIndex: attempt.resumeQuestionIndex,
      });
    }

    // Finished / timed-out attempts are not locked
    if (attempt.status !== 'in_progress') {
      return res.json({ success: true, attemptId: attempt.id, status: attempt.status, adminDecision: null });
    }

    lockAttemptForViolation(db, attempt, {
      studentId,
      user: req.user,
      reason,
      infractionType,
      questionIndex: currentQuestionIndex,
      lockId,
    });
    await persistDB(db, { snapshotOnly: true });

    res.json({
      success: true,
      attemptId: attempt.id,
      status: 'locked',
      lockId: attempt.lockId,
      adminDecision: 'PENDING',
      reason: attempt.lockReason,
    });
  }).catch((err) => {
    console.error('Error locking attempt:', err);
    res.status(500).json({ error: 'Server error locking quiz.' });
  });
});

// Poll attempt lock / admin decision status while student is locked
app.get('/api/quiz/attempt-status/:attemptId', requireParticipant, async (req, res) => {
  const { attemptId } = req.params;
  const studentId = req.user.studentId;
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const attempt = (db.attempts || []).find((a) => a.id === attemptId && a.studentId === studentId);
  if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });

  const totalQs = (attempt.allocatedQuestions || attempt.allocatedQuestionIds || []).length;
  res.json({
    success: true,
    attemptId: attempt.id,
    quizId: attempt.quizId || null,
    status: attempt.status,
    adminDecision: attempt.adminDecision || (attempt.status === 'locked' ? 'PENDING' : attempt.status === 'cancelled' || attempt.status === 'disqualified' ? 'CANCELLED' : 'ALLOWED'),
    lockId: attempt.lockId || null,
    unlockedLockId: attempt.unlockedLockId || null,
    lockedQuestionIndex: typeof attempt.lockedQuestionIndex === 'number' ? attempt.lockedQuestionIndex : null,
    isFinished: FINISHED_ATTEMPT_STATUSES.includes(attempt.status),
    resumeQuestionIndex: typeof attempt.resumeQuestionIndex === 'number'
      ? attempt.resumeQuestionIndex
      : Math.min((attempt.lockedQuestionIndex || 0) + 1, Math.max(0, totalQs - 1)),
    expiresAt: attempt.expiresAt,
    reason: attempt.terminationReason || attempt.lockReason || '',
  });
});

async function findAttemptForStudent(attemptId, studentId, { forceRefresh = false } = {}) {
  let db = readDB();
  if (forceRefresh && getSupabaseServerClient() && attemptId) {
    // Fast path: read just this attempt's own row (one small query) instead of a full refresh
    const row = await loadAttemptRowById(attemptId);
    db = readDB();
    if (row) mergeAttemptRow(db, row);
  }
  let attempt = (db.attempts || []).find((a) => a.id === attemptId && a.studentId === studentId);
  if (!attempt && getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
    db = readDB();
    attempt = (db.attempts || []).find((a) => a.id === attemptId && a.studentId === studentId);
  }
  return { db, attempt };
}

function getQuestionCorrectIndex(q) {
  if (!q) return -1;
  if (q.correct !== undefined && q.correct !== null && q.correct !== '' && !Number.isNaN(Number(q.correct))) {
    return Number(q.correct);
  }
  if (q.correctIndex !== undefined && q.correctIndex !== null && !Number.isNaN(Number(q.correctIndex))) {
    return Number(q.correctIndex);
  }
  if (q.correctOption) {
    const map = { A: 0, B: 1, C: 2, D: 3 };
    const idx = map[String(q.correctOption).trim().toUpperCase()];
    if (idx !== undefined) return idx;
  }
  return 0;
}

// ====================================================================
// EXAM LOCK (ANTI-CHEATING) HELPERS
// A rule violation locks the attempt until an admin decides. Each lock has an id (lockId) so the
// student's browser can tell "my lock was approved" apart from "my lock never reached the server".
// ====================================================================
const LOCK_ALERT_STATUS = 'EXAM_LOCKED_PENDING_ADMIN';

// Keep the alert list short, but never drop an alert an admin still has to decide on
function pushProctorAlert(db, alert) {
  const all = [alert, ...(db.liveProctorAlerts || [])];
  const pendingIds = new Set(all.filter((a) => a.status === LOCK_ALERT_STATUS && !a.acknowledged).map((a) => a.id));
  let budget = 100;
  db.liveProctorAlerts = all.filter((a) => {
    if (pendingIds.has(a.id)) return true;
    if (budget <= 0) return false;
    budget -= 1;
    return true;
  });
}

function newLockId() {
  return `LCK-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

function lockAttemptForViolation(db, attempt, { studentId, user, reason, infractionType, questionIndex, lockId }) {
  const nowIso = new Date().toISOString();
  const cleanReason = String(reason || 'Key press or exam lockdown rule violated during LIVE quiz.').slice(0, 500);
  const cleanType = String(infractionType || 'KEY_PRESS_LOCKOUT').slice(0, 64);
  const qIdx = Math.max(0, Number(questionIndex) || 0);

  attempt.status = 'locked';
  attempt.adminDecision = 'PENDING';
  attempt.lockId = String(lockId || '').trim().slice(0, 64) || newLockId();
  attempt.lockedAt = nowIso;
  attempt.lockReason = cleanReason;
  attempt.lockType = cleanType;
  attempt.lockedQuestionIndex = qIdx;
  attempt.lockCount = (Number(attempt.lockCount) || 0) + 1;

  const student = (db.participants || []).find((p) => sameStudentId(p.studentId, studentId)) || user || {};
  const quizObj = (db.quizzes || []).find((qz) => qz.id === attempt.quizId);
  pushProctorAlert(db, {
    id: `ALERT-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    attemptId: attempt.id,
    lockId: attempt.lockId,
    quizId: attempt.quizId || null,
    quizTitle: quizObj?.title || 'Live Quiz',
    studentId,
    studentName: student.fullName || attempt.studentName || 'Contestant',
    studentEmail: student.email || (user && user.email) || '',
    campus: student.campus || 'Islamabad Campus',
    degreeProgram: student.degreeProgram || student.department || 'BS Computer Science',
    semester: student.semester || '4th Semester',
    roundNumber: Number(attempt.roundNumber) || 1,
    lockedQuestionIndex: qIdx,
    lockCount: attempt.lockCount,
    infractionType: cleanType,
    details: `EXAM LOCKED (Awaiting Admin Decision): ${cleanReason}`,
    timestamp: nowIso,
    acknowledged: false,
    status: LOCK_ALERT_STATUS,
  });
  addAuditLog(studentId, 'QUIZ_LOCKED_PENDING_ADMIN', 'quiz_engine', attempt.id, {
    reason: cleanReason,
    infractionType: cleanType,
    questionIndex: qIdx,
    lockId: attempt.lockId,
  }, { persist: false });
  return attempt;
}

// Admin approved continuation of a locked attempt.
// The question that was on screen when the rule was broken is closed with 0 marks (the student
// may have looked it up), the student continues with the next question, and the timer restarts
// for the remaining questions using the quiz's own seconds-per-question.
function unlockAttemptForContinue(db, attempt, adminName) {
  const nowIso = new Date().toISOString();
  const quiz = (db.quizzes || []).find((q) => q.id === attemptQuizId(attempt));
  const perQ = (quiz && quiz.timePerQuestionSeconds) || DEFAULT_SECONDS_PER_QUESTION;
  const questionIds = (attempt.allocatedQuestions && attempt.allocatedQuestions.length)
    ? attempt.allocatedQuestions.map((q) => q.id)
    : (attempt.allocatedQuestionIds || []);
  attempt.answers = attempt.answers || [];
  const answered = new Set(attempt.answers.map((a) => a.questionId));
  const lockedIdx = Math.min(Math.max(0, Number(attempt.lockedQuestionIndex) || 0), Math.max(0, questionIds.length - 1));
  const lockedQid = questionIds[lockedIdx];
  if (lockedQid && !answered.has(lockedQid)) {
    attempt.answers.push({
      questionId: lockedQid,
      selectedOptionIndex: null,
      isSkipped: true,
      isCorrect: false,
      pointsAwarded: 0,
      closedDueToLock: true,
      submittedAt: nowIso,
    });
    answered.add(lockedQid);
  }

  attempt.adminDecision = 'ALLOWED';
  attempt.unlockedLockId = attempt.lockId || null;
  attempt.unlockedAt = nowIso;
  attempt.unlockedBy = adminName || 'ADMIN';
  attempt.resumedByAdmin = true;

  const nextIdx = questionIds.findIndex((id, i) => i > lockedIdx && !answered.has(id));
  if (nextIdx === -1) {
    // Nothing left after the locked question: close the attempt (the student's browser sends /finish)
    attempt.resumeQuestionIndex = Math.max(0, questionIds.length - 1);
    finalizeAttemptResult(db, attempt, attempt.studentId);
    return attempt;
  }
  const remaining = questionIds.filter((id, i) => i >= nextIdx && !answered.has(id)).length;
  attempt.status = 'in_progress';
  attempt.resumeQuestionIndex = nextIdx;
  attempt.expiresAt = new Date(Date.now() + remaining * perQ * 1000 + 30000).toISOString();
  return attempt;
}

// The student's browser reports its proctoring state with every answer. A browser that is
// out of full screen or hidden while answering is locked by the server itself.
function proctorStateViolation(proctor) {
  if (!proctor || typeof proctor !== 'object') return null;
  if (proctor.tampered === true) return { type: 'PROCTOR_TAMPER', reason: 'Exam proctoring was tampered with (event listeners removed / DevTools).' };
  if (proctor.fullscreen === false) return { type: 'FULLSCREEN_EXIT', reason: 'Answer submitted while outside full-screen exam mode.' };
  if (proctor.visible === false) return { type: 'BROWSER_SWITCH', reason: 'Answer submitted while the exam page was hidden.' };
  return null;
}

function finalizeAttemptResult(db, attempt, studentId) {
  if (attempt.status !== 'terminated') {
    attempt.status = 'completed';
  }
  attempt.finishedAt = attempt.finishedAt || new Date().toISOString();

  const results = db.results || [];
  const rIndex = results.findIndex(
    (r) => r.studentId === studentId && r.roundNumber === attempt.roundNumber && isSameQuiz(r, attempt.quizId)
  );
  const resultRecord = {
    studentId,
    studentName: attempt.studentName,
    quizId: attempt.quizId || null,
    roundNumber: attempt.roundNumber,
    score: attempt.score,
    completedAt: attempt.finishedAt,
    isQualified: false,
    isPublished: true,
  };
  if (rIndex >= 0) results[rIndex] = resultRecord;
  else results.push(resultRecord);
  db.results = results;
}

// Submit Answer (Atomic Server Evaluation with Mutex Lock to prevent concurrency overwrites)
app.post('/api/quiz/submit-answer', requireParticipant, (req, res) => {
  return withDBLock(async () => {
    const { attemptId, questionId, selectedOptionIndex, proctor } = req.body || {};
    const studentId = req.user.studentId;

    if (!attemptId || !questionId || selectedOptionIndex === undefined) {
      return res.status(400).json({ error: 'Attempt ID, Question ID, and selected option index are required.' });
    }

    const { db, attempt } = await findAttemptForStudent(attemptId, studentId, { forceRefresh: Boolean(getSupabaseServerClient()) });

    if (!attempt) {
      return res.status(404).json({ error: 'Quiz attempt session not found or ownership mismatch.' });
    }

    if (attempt.status === 'locked') {
      return res.status(423).json({ error: 'Your quiz is locked. Wait for the administrator.', proctorLocked: true, lockId: attempt.lockId || null });
    }
    if (attempt.status !== 'in_progress') {
      return res.status(400).json({ error: `Cannot submit answer. Attempt status is: ${attempt.status}` });
    }

    const violation = proctorStateViolation(proctor);
    if (violation) {
      const qIdx = Math.max(0, (attempt.allocatedQuestionIds || []).indexOf(questionId));
      lockAttemptForViolation(db, attempt, { studentId, user: req.user, reason: violation.reason, infractionType: violation.type, questionIndex: qIdx });
      await persistDB(db, { snapshotOnly: true });
      return res.status(423).json({ error: violation.reason, proctorLocked: true, lockId: attempt.lockId, infractionType: violation.type });
    }

    // The admin ended this quiz (approved retakes and admin-resumed attempts are not bound to the live window)
    const attemptQuiz = (db.quizzes || []).find((q) => q.id === attemptQuizId(attempt));
    if (attemptQuiz && !attempt.isRetake && !attempt.resumedByAdmin && getQuizState(attemptQuiz) === 'ENDED') {
      attempt.status = 'timed_out';
      attempt.finishedAt = new Date().toISOString();
      await persistAttemptChanges(db);
      return res.status(403).json({ error: 'This quiz has ended. No more answers can be accepted.', isLocked: true });
    }

    // Authoritative Server Deadline Check
    const now = Date.now();
    const deadline = new Date(attempt.expiresAt).getTime();
    if (now > deadline) {
      attempt.status = 'timed_out';
      attempt.finishedAt = new Date().toISOString();
      await persistAttemptChanges(db);
      return res.status(408).json({ error: 'Submission rejected: Authoritative server time limit has expired.' });
    }

    // Verify Question Belongs to Attempt
    if (!attempt.allocatedQuestionIds.includes(questionId)) {
      return res.status(400).json({ error: 'Invalid question: Does not belong to your allocated attempt set.' });
    }

    // Check Duplicate Answer Prevention (Idempotency)
    const existingAnswer = (attempt.answers || []).find((a) => a.questionId === questionId);
    if (existingAnswer) {
      return res.status(409).json({ error: 'An answer has already been recorded for this question.' });
    }

    // Authoritative Correctness Check
    const allQuestions = db.questions || [];
    const targetQ = allQuestions.find((q) => q.id === questionId) ||
      ((attemptQuiz && attemptQuiz.questions) || []).find((q) => q.id === questionId);
    if (!targetQ) {
      return res.status(404).json({ error: 'Question data not found in bank.' });
    }

    // Options may have been shuffled for this attempt: grade and store the bank's own index
    const originalIndex = toOriginalOptionIndex(attempt, questionId, selectedOptionIndex);
    const isCorrect = originalIndex === getQuestionCorrectIndex(targetQ);

    // Single Round Marking: Correct: +1 point, Wrong: 0 points, No negative marking
    const points = isCorrect ? 1.0 : 0.0;

    const answerRecord = {
      questionId,
      selectedOptionIndex: originalIndex,
      isCorrect,
      pointsAwarded: points,
      submittedAt: new Date().toISOString(),
    };

    attempt.answers = [...(attempt.answers || []), answerRecord];
    attempt.score = Number((attempt.score + points).toFixed(2));

    // Record Scoring Event in Ledger
    const scoreEvent = {
      id: `SE-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      studentId,
      attemptId,
      roundNumber: attempt.roundNumber,
      points,
      eventType: isCorrect ? 'mcq_correct' : 'mcq_incorrect',
      timestamp: new Date().toISOString(),
    };
    db.scoringEvents = [scoreEvent, ...(db.scoringEvents || [])];

    // If all questions answered, auto-finalize attempt
    const isFinished = attempt.answers.length >= attempt.allocatedQuestionIds.length;
    if (isFinished) {
      finalizeAttemptResult(db, attempt, studentId);
    }
    // Only this attempt's own row is written (also when it finishes): fast on slow links, no other
    // student's data is overwritten, and the big snapshot is not rewritten for every student
    await persistAttemptChanges(db);

    res.json({
      success: true,
      isCorrect,
      pointsAwarded: points,
      answersRecorded: attempt.answers.length,
      totalQuestions: attempt.allocatedQuestionIds.length,
      isFinished,
      currentScore: attempt.score,
    });
  }).catch((err) => {
    console.error('Error submitting answer with lock:', err);
    res.status(500).json({ error: 'Server error processing answer submission.' });
  });
});

// Skip Question (With Concurrency Lock and Auto-Finalization on Last Question)
app.post('/api/quiz/skip-question', requireParticipant, (req, res) => {
  return withDBLock(async () => {
    const { attemptId, questionId } = req.body || {};
    const studentId = req.user.studentId;

    if (!attemptId || !questionId) {
      return res.status(400).json({ error: 'Attempt ID and Question ID are required.' });
    }

    const { db, attempt } = await findAttemptForStudent(attemptId, studentId, { forceRefresh: Boolean(getSupabaseServerClient()) });
    if (attempt && attempt.status === 'locked') {
      return res.status(423).json({ error: 'Your quiz is locked. Wait for the administrator.', proctorLocked: true, lockId: attempt.lockId || null });
    }
    if (!attempt || attempt.status !== 'in_progress') {
      return res.status(400).json({ error: 'Active attempt not found.' });
    }

    const attemptQuiz = (db.quizzes || []).find((q) => q.id === attemptQuizId(attempt));
    if (attemptQuiz && !attempt.isRetake && !attempt.resumedByAdmin && getQuizState(attemptQuiz) === 'ENDED') {
      attempt.status = 'timed_out';
      attempt.finishedAt = new Date().toISOString();
      await persistAttemptChanges(db);
      return res.status(403).json({ error: 'This quiz has ended. No more questions can be skipped.', isLocked: true });
    }

    const deadline = new Date(attempt.expiresAt).getTime();
    if (Number.isFinite(deadline) && Date.now() > deadline) {
      attempt.status = 'timed_out';
      attempt.finishedAt = new Date().toISOString();
      await persistAttemptChanges(db);
      return res.status(408).json({ error: 'Skip rejected: Authoritative server time limit has expired.' });
    }

    if (Array.isArray(attempt.allocatedQuestionIds) && !attempt.allocatedQuestionIds.includes(questionId)) {
      return res.status(400).json({ error: 'Invalid question: Does not belong to your allocated attempt set.' });
    }

    const existing = (attempt.answers || []).find((a) => a.questionId === questionId);
    if (existing) {
      return res.status(409).json({ error: 'Question already answered/skipped.' });
    }

    const skipRecord = {
      questionId,
      selectedOptionIndex: null,
      isSkipped: true,
      isCorrect: false,
      pointsAwarded: 0,
      submittedAt: new Date().toISOString(),
    };

    attempt.answers = [...(attempt.answers || []), skipRecord];
    const totalQuestions = (attempt.allocatedQuestionIds || attempt.allocatedQuestions || []).length;
    const isFinished = totalQuestions > 0 && attempt.answers.length >= totalQuestions;
    if (isFinished) {
      finalizeAttemptResult(db, attempt, studentId);
    }
    await persistAttemptChanges(db);

    res.json({
      success: true,
      skipped: true,
      totalRecorded: attempt.answers.length,
      totalQuestions,
      isFinished,
      currentScore: attempt.score,
    });
  }).catch((err) => {
    console.error('Error skipping question with lock:', err);
    res.status(500).json({ error: 'Server error processing question skip.' });
  });
});

// Finalize Attempt with Concurrency Lock & Authoritative Batch Answer Reconciliation
app.post('/api/quiz/finish', requireParticipant, (req, res) => {
  return withDBLock(async () => {
    const { attemptId, answers: submittedAnswers } = req.body || {};
    const studentId = req.user.studentId;

    if (!attemptId) {
      return res.status(400).json({ error: 'Attempt ID is required.' });
    }

    const { db, attempt } = await findAttemptForStudent(attemptId, studentId, { forceRefresh: Boolean(getSupabaseServerClient()) });
    if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
    if (attempt.status === 'locked') {
      return res.status(423).json({ error: 'Your quiz is locked. Wait for the administrator.', proctorLocked: true, lockId: attempt.lockId || null });
    }

    const attemptQuiz = (db.quizzes || []).find((q) => q.id === attemptQuizId(attempt));
    const now = Date.now();
    const deadline = new Date(attempt.expiresAt).getTime();
    const quizHasEnded = Boolean(attemptQuiz && !attempt.isRetake && !attempt.resumedByAdmin && getQuizState(attemptQuiz) === 'ENDED');
    const deadlineExceeded = Number.isFinite(deadline) && now > deadline;

    // Reject late unsubmitted batch grading after deadline or once closed/timed_out
    if (
      Array.isArray(submittedAnswers) &&
      submittedAnswers.length > 0 &&
      attempt.status === 'in_progress' &&
      !quizHasEnded &&
      !deadlineExceeded
    ) {
      const allQuestions = db.questions || [];
      const allocatedIds = Array.isArray(attempt.allocatedQuestionIds) && attempt.allocatedQuestionIds.length > 0
        ? attempt.allocatedQuestionIds
        : (attempt.allocatedQuestions || []).map((q) => q.id);
      const existingByQ = new Map((attempt.answers || []).map((a) => [a.questionId, a]));

      for (const item of submittedAnswers) {
        const qId = item?.questionId;
        if (!qId || existingByQ.has(qId)) continue;
        if (allocatedIds.length > 0 && !allocatedIds.includes(qId)) continue;

        if (item.isSkipped || item.selectedOptionIndex === null || item.selectedOptionIndex === undefined) {
          existingByQ.set(qId, {
            questionId: qId,
            selectedOptionIndex: null,
            isSkipped: true,
            isCorrect: false,
            pointsAwarded: 0,
            submittedAt: new Date().toISOString(),
          });
          continue;
        }

        const targetQ = allQuestions.find((q) => q.id === qId) ||
          ((attemptQuiz && attemptQuiz.questions) || []).find((q) => q.id === qId);
        if (!targetQ) continue;

        const originalIndex = toOriginalOptionIndex(attempt, qId, item.selectedOptionIndex);
        const isCorrect = originalIndex === getQuestionCorrectIndex(targetQ);
        const points = isCorrect ? 1.0 : 0.0;
        existingByQ.set(qId, {
          questionId: qId,
          selectedOptionIndex: originalIndex,
          isCorrect,
          pointsAwarded: points,
          submittedAt: new Date().toISOString(),
        });
      }

      attempt.answers = Array.from(existingByQ.values());
      attempt.score = Number(
        attempt.answers.reduce((sum, a) => sum + (Number(a.pointsAwarded) || (a.isCorrect ? 1.0 : 0.0)), 0).toFixed(2)
      );
    }

    if (attempt.status === 'in_progress' && (deadlineExceeded || quizHasEnded)) {
      attempt.status = 'timed_out';
      attempt.finishedAt = attempt.finishedAt || new Date().toISOString();
      await persistAttemptChanges(db);
      return res.status(deadlineExceeded ? 408 : 403).json({
        error: deadlineExceeded
          ? 'Time limit expired before submission. Only previously recorded answers were saved.'
          : 'This quiz has ended. Late batch answers cannot be accepted.',
        timedOut: deadlineExceeded,
        isLocked: quizHasEnded,
        finalScore: attempt.score,
      });
    }

    // A retried /finish (slow network) must not move finishedAt or reopen anything
    const alreadyClosed = FINISHED_ATTEMPT_STATUSES.includes(attempt.status) || attempt.status === 'abandoned';
    if (!alreadyClosed || attempt.status === 'timed_out') {
      finalizeAttemptResult(db, attempt, studentId);
    } else {
      ensureResultForFinishedAttempt(db, attempt);
    }
    await persistAttemptChanges(db);

    const answers = attempt.answers || [];
    const totalQuestions = (attempt.allocatedQuestionIds || attempt.allocatedQuestions || []).length;
    const correctCount = answers.filter((a) => a.isCorrect).length;
    const skippedCount = answers.filter((a) => a.isSkipped).length;
    const incorrectCount = answers.filter((a) => !a.isCorrect && !a.isSkipped).length;
    const metrics = computeAttemptMetrics(attempt, attemptQuiz);

    res.json({
      success: true,
      finalScore: attempt.score,
      status: attempt.status,
      answeredCount: answers.length,
      unansweredCount: Math.max(0, totalQuestions - answers.length),
      correctCount,
      incorrectCount,
      skippedCount,
      totalQuestions,
      maxStreak: metrics.maxStreak,
      durationSeconds: metrics.durationSeconds,
      avgAnswerSeconds: metrics.avgAnswerSeconds,
      integrityScore: metrics.integrityScore,
      fairPlayStatus: metrics.fairPlayStatus,
      fairPlayLabel: metrics.fairPlayLabel,
      verificationCode: metrics.verificationCode,
    });
  }).catch((err) => {
    console.error('Error finalizing attempt with lock:', err);
    res.status(500).json({ error: 'Server error finishing attempt.' });
  });
});

// Get Student's Tournament Status & History
app.get('/api/quiz/my-status', requireParticipant, async (req, res) => {
  const studentId = req.user.studentId;
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();

  const supaSchedule = await getScheduleFromSupabase();
  if (supaSchedule) {
    db.schedule = { ...(db.schedule || {}), ...supaSchedule };
  }

  const cleanSid = (studentId || '').trim().toUpperCase();
  const cleanEmail = (req.user.email || '').trim().toLowerCase();
  const cleanId = (req.user.id || '').trim().toUpperCase();
  let student = (db.participants || []).find((p) => 
    (p.studentId && p.studentId.trim().toUpperCase() === cleanSid) ||
    (p.id && p.id.trim().toUpperCase() === cleanId) ||
    (p.email && p.email.trim().toLowerCase() === cleanEmail)
  );

  // Supabase fallback / freshest approval status
  const supaStudent = await getParticipantFromSupabase({ id: cleanId, studentId: cleanSid, email: cleanEmail });
  if (supaStudent) {
    if (!student) {
      student = supaStudent;
      db.participants = [supaStudent, ...(db.participants || [])];
    } else {
      student = { ...student, registrationStatus: supaStudent.registrationStatus, status: supaStudent.status };
    }
  }

  const rejectedNotice = !student
    ? findRejectedNotice(db, { id: cleanId, studentId: cleanSid, email: cleanEmail })
    : null;
  const isApproved = Boolean(student && (student.registrationStatus === 'Approved' || student.status === 'Verified' || student.status === 'Approved'));
  const regStatus = rejectedNotice
    ? 'Rejected'
    : (isApproved ? 'Approved' : (student ? (student.registrationStatus || student.status || 'Pending') : 'Pending'));

  const attempts = (db.attempts || []).filter((a) => {
    const aSid = (a.studentId || '').trim().toUpperCase();
    return aSid === cleanSid || (student && aSid === (student.studentId || '').trim().toUpperCase());
  });
  const results = (db.results || []).filter((r) => {
    const rSid = (r.studentId || '').trim().toUpperCase();
    return rSid === cleanSid || (student && rSid === (student.studentId || '').trim().toUpperCase());
  });
  const rounds = db.rounds || DEFAULT_ROUNDS;

  const totalScore = results.reduce((acc, r) => acc + (Number(r.score) || 0), 0);

  // Determine active round (Single Combined Round)
  const activeRound = rounds.find((r) => r.isActive) || rounds[0];

  const activePermissions = (db.retakePermissions || []).filter(
    (p) => (p.studentId || '').trim().toUpperCase() === cleanSid && p.status === 'GRANTED'
  );

  const competitionAccess = getCompetitionAccessStatus(db);

  // Check if round 1 attempt is completed and whether retake permission exists
  const currentQuizId = getCurrentQuizId(db);
  const completedAttempt = attempts.find(
    (a) => Number(a.roundNumber || 1) === 1 && isSameQuiz(a, currentQuizId) &&
      (a.status === 'completed' || a.status === 'timed_out' || a.status === 'terminated')
  );
  const hasRetakePermission = activePermissions.some((p) => Number(p.roundNumber || 1) === 1);
  const isLocked = Boolean(completedAttempt && !hasRetakePermission);

  res.json({
    studentId,
    registrationStatus: regStatus,
    isApproved,
    studentApproval: {
      status: regStatus,
      isApproved,
      notes: rejectedNotice ? rejectedNotice.reason : (student?.adminNotes || ''),
    },
    student: student ? {
      id: student.id,
      studentId: student.studentId,
      fullName: student.fullName,
      email: student.email,
      department: student.department || student.degreeProgram,
      semester: student.semester,
      registrationStatus: regStatus,
      status: student.status || (isApproved ? 'Verified' : 'Pending'),
      adminNotes: student.adminNotes || '',
    } : null,
    roundScores: results,
    totalScore: Number(totalScore.toFixed(2)),
    activeRound,
    retakePermissions: activePermissions,
    competitionAccess,
    schedule: db.schedule || DEFAULT_SCHEDULE,
    isLocked,
    hasCompletedRound1: !!completedAttempt,
    currentQuizId,
    hasRetakePermission,
    studentMenuVisibility: normalizeStudentMenuVisibility(db.studentMenuVisibility),
    attempts: attempts.map((a) => {
      const qId = attemptQuizId(a);
      const qObj = (db.quizzes || []).find((q) => q.id === qId);
      const totalQ = (a.allocatedQuestionIds || a.allocatedQuestions || []).length || qObj?.questionCount || (a.answers || []).length || 0;
      const correctCount = (a.answers || []).filter((ans) => ans && ans.isCorrect).length;
      const metrics = computeAttemptMetrics(a, qObj);
      return {
        id: a.id,
        quizId: qId,
        quizTitle: a.quizTitle || qObj?.title || 'Competition Quiz',
        roundNumber: a.roundNumber,
        status: a.status,
        score: a.score,
        totalQuestions: totalQ,
        correctCount,
        startedAt: a.startedAt,
        finishedAt: a.finishedAt,
        maxStreak: metrics.maxStreak,
        durationSeconds: metrics.durationSeconds,
        avgAnswerSeconds: metrics.avgAnswerSeconds,
        integrityScore: metrics.integrityScore,
        fairPlayStatus: metrics.fairPlayStatus,
        fairPlayLabel: metrics.fairPlayLabel,
        verificationCode: metrics.verificationCode,
      };
    }),
  });
});

// Student: Post-Quiz Mistake X-Ray Review (Strictly locked until Quiz is ENDED)
app.get('/api/student/quiz-review/:quizId', requireParticipant, (req, res) => {
  const cleanQuizId = String(req.params.quizId || '').trim();
  const cleanSid = String(req.user?.studentId || '').trim().toUpperCase();
  const db = readDB();

  const targetQuiz = (db.quizzes || []).find((q) => q && q.id === cleanQuizId) || null;
  const historyRec = (db.quizHistory || []).find((h) => h && h.id === cleanQuizId) || null;
  const quizState = targetQuiz ? getQuizState(targetQuiz) : (historyRec ? 'ENDED' : 'ENDED');

  if (targetQuiz && quizState !== 'ENDED') {
    return res.status(403).json({
      success: false,
      unlocked: false,
      quizState,
      error: 'Mistake X-Ray is locked while this quiz is active. It unlocks automatically as soon as the quiz ends.',
    });
  }

  const studentAttempts = (db.attempts || [])
    .filter((a) => a && attemptQuizId(a) === cleanQuizId && String(a.studentId || '').trim().toUpperCase() === cleanSid && FINISHED_ATTEMPT_STATUSES.includes(a.status))
    .sort((a, b) => new Date(b.finishedAt || b.startedAt || 0) - new Date(a.finishedAt || a.startedAt || 0));

  const latestAttempt = studentAttempts[0] || null;
  if (!latestAttempt) {
    return res.status(404).json({
      success: false,
      unlocked: false,
      error: 'No completed attempt found for this quiz.',
    });
  }

  const { questionById, qStats } = buildQuizClassQuestionStats(db, cleanQuizId, targetQuiz, historyRec);
  const ansByQId = new Map((latestAttempt.answers || []).map((a) => [a.questionId, a]));
  const questionIds = Array.isArray(latestAttempt.allocatedQuestionIds) && latestAttempt.allocatedQuestionIds.length > 0
    ? latestAttempt.allocatedQuestionIds
    : Array.from(ansByQId.keys());

  const items = [];
  for (let i = 0; i < questionIds.length; i++) {
    const qId = questionIds[i];
    const qObj = questionById.get(qId) || (latestAttempt.allocatedQuestions || []).find((q) => q && q.id === qId);
    if (!qObj) continue;
    const ans = ansByQId.get(qId) || null;
    const opts = Array.isArray(qObj.options) ? qObj.options : [];
    const correctIdx = getQuestionCorrectIndex(qObj);
    const st = qStats.get(qId);
    const classAccuracyPct = st && st.attemptsCount > 0 ? Math.round((st.correctCount / st.attemptsCount) * 100) : null;
    let classDifficultyTag = null;
    if (classAccuracyPct !== null) {
      classDifficultyTag =
        classAccuracyPct < 35
          ? `Tricky Question (${classAccuracyPct}% class accuracy)`
          : classAccuracyPct < 70
            ? `Moderate (${classAccuracyPct}% class accuracy)`
            : `Well Answered (${classAccuracyPct}% class accuracy)`;
    }

    const isSkipped = !ans || Boolean(ans.isSkipped) || ans.selectedOptionIndex === null || ans.selectedOptionIndex === undefined;
    items.push({
      index: i + 1,
      questionId: qId,
      question: qObj.question || qObj.text || 'Question',
      subject: qObj.subjectName || qObj.subject || targetQuiz?.subjectFilter || 'Computer Science',
      difficulty: qObj.difficulty || 'Moderate',
      options: opts,
      correctOptionIndex: correctIdx,
      selectedOptionIndex: isSkipped ? null : Number(ans.selectedOptionIndex),
      isCorrect: Boolean(ans && ans.isCorrect),
      isSkipped,
      explanation: qObj.explanation || '',
      classAccuracyPct,
      classDifficultyTag,
    });
  }

  const metrics = computeAttemptMetrics(latestAttempt, targetQuiz);
  const totalQ = items.length || questionIds.length || 0;
  const percentage = totalQ > 0 ? Math.round(((latestAttempt.score || 0) / totalQ) * 100) : 0;

  res.json({
    success: true,
    unlocked: true,
    quizId: cleanQuizId,
    quizTitle: targetQuiz?.title || historyRec?.title || latestAttempt.quizTitle || 'Quiz Review',
    score: latestAttempt.score || 0,
    totalQuestions: totalQ,
    percentage,
    maxStreak: metrics.maxStreak,
    avgAnswerSeconds: metrics.avgAnswerSeconds,
    items,
  });
});

// ====================================================================
// AI-POWERED DYNAMIC PRACTICE QUESTIONS ENGINE (STUDENT DASHBOARD)
// ====================================================================

// Require authenticated participant/admin JWT for AI practice engine (no header spoofing)
const allowPracticeParticipant = requireParticipant;

// 1. Get Next Practice Question for Student (Avoids repetition, uses AI, strictly sanitizes answers)
app.get('/api/ai-practice/next', allowPracticeParticipant, async (req, res) => {
  try {
    const studentId = req.user?.studentId || req.user?.id;
    const { subjectId = 'all', difficulty = 'All', questionType = 'All', fresh = '0' } = req.query;
    const customGeminiKey = String(req.headers['x-gemini-api-key'] || '').trim();

    const db = readDB();
    const sanitizedQuestion = await getNextPracticeQuestionForStudent({
      studentId,
      subjectId,
      difficulty,
      questionType,
      db,
      customGeminiKey,
      forceFresh: fresh === '1'
    });

    writeDB(db);

    res.json({
      success: true,
      question: sanitizedQuestion,
      usedGeminiLive: sanitizedQuestion?.sourceEngine === 'gemini-live',
      aiWarning: sanitizedQuestion?.aiWarning || null
    });
  } catch (err) {
    console.error('[AI PRACTICE ERROR]:', err);
    res.status(500).json({ error: 'Failed to generate practice question: ' + err.message });
  }
});

// 2. Submit Answer to Practice Question (Verifies correctness, stores attempt, reveals AI explanation)
app.post('/api/ai-practice/submit', allowPracticeParticipant, (req, res) => {
  return withDBLock(async () => {
    try {
      const studentId = req.user?.studentId || req.user?.id || req.headers['x-student-id'] || req.body?.studentId || 'STUDENT';
      const { questionId, selectedIndex, timeSpentSeconds } = req.body;

      if (!questionId || selectedIndex === undefined) {
        return res.status(400).json({ error: 'Question ID and selectedIndex are required.' });
      }

      const db = readDB();
      const outcome = submitPracticeAnswer({
        studentId,
        questionId,
        selectedIndex,
        timeSpentSeconds,
        db
      });

      if (outcome.error) {
        return res.status(outcome.status || 400).json({ error: outcome.error });
      }

      writeDB(db);

      res.json(outcome);
    } catch (err) {
      console.error('[AI PRACTICE SUBMIT ERROR]:', err);
      res.status(500).json({ error: 'Failed to evaluate answer: ' + err.message });
    }
  });
});

function buildStudentPracticeStatsSummary(studentId, db) {
  const engineStats = getStudentPracticeStats({ studentId, db });
  const key = String(studentId || '').trim().toUpperCase() || 'STUDENT';
  const rec = (db.aiPracticeRecords && db.aiPracticeRecords[key]) || { totalAttempted: 0, correctCount: 0, currentStreak: 0, sessions: [] };
  const totalAttempted = (Number(engineStats.totalAttempted) || 0) + (Number(rec.totalAttempted) || 0);
  const correctCount = (Number(engineStats.totalCorrect) || 0) + (Number(rec.correctCount) || 0);
  const accuracyPercentage = totalAttempted > 0 ? Math.round((correctCount / totalAttempted) * 100) : 0;
  const currentStreak = Math.max(Number(engineStats.streak) || 0, Number(rec.currentStreak) || 0);
  const practicePoints = correctCount * 10;
  return {
    ...engineStats,
    totalAttempted,
    correctCount,
    totalCorrect: correctCount,
    accuracyPercentage,
    accuracy: accuracyPercentage,
    currentStreak,
    streak: currentStreak,
    practicePoints,
    xpTotal: practicePoints,
    sessions: Array.isArray(rec.sessions) ? rec.sessions : [],
  };
}

// 3. Get Student Practice Statistics & Mastery Summary
app.get('/api/ai-practice/stats', allowPracticeParticipant, (req, res) => {
  try {
    const studentId = req.user?.studentId || req.user?.id || req.headers['x-student-id'] || req.query.studentId || 'STUDENT';
    const db = readDB();
    const stats = buildStudentPracticeStatsSummary(studentId, db);
    res.json({
      success: true,
      stats,
      sessions: stats.sessions
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch practice statistics: ' + err.message });
  }
});

// 4. Reset Student Practice History (Allows student to practice again from clean slate)
app.post('/api/ai-practice/reset-history', allowPracticeParticipant, (req, res) => {
  return withDBLock(async () => {
    try {
      const studentId = req.user?.studentId || req.user?.id || req.headers['x-student-id'] || req.body?.studentId || 'STUDENT';
      const db = readDB();
      const result = resetStudentPracticeHistory({ studentId, db });
      const key = String(studentId).trim().toUpperCase() || 'STUDENT';
      if (db.aiPracticeRecords && db.aiPracticeRecords[key]) {
        delete db.aiPracticeRecords[key];
      }
      writeDB(db);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
});

// 5. Get Learning Concepts Catalog & Disciplines
app.get('/api/ai-practice/concepts', allowPracticeParticipant, (req, res) => {
  try {
    const db = readDB();
    const concepts = extractAdminLearningConcepts(db);
    res.json({
      success: true,
      disciplines: CS_DISCIPLINES,
      concepts
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 6. Generate Custom Subject/Topic AI Practice Quiz using Student's Own API Key (never stores key or saves to admin bank)
app.post('/api/ai-practice/generate-quiz', requireParticipant, async (req, res) => {
  const { apiKey, provider, model, subject, topic, difficulty = 'Moderate', count = 10 } = req.body || {};
  const cleanKey = normalizePastedApiKey(apiKey || req.headers['x-gemini-api-key'] || '');
  if (!cleanKey) {
    return res.status(400).json({ error: 'Please enter your personal Gemini (AIza... / AQ....) or OpenAI (sk-...) API key first.' });
  }
  const cleanSubject = String(subject || '').trim();
  if (!cleanSubject) {
    return res.status(400).json({ error: 'Please enter or select a Subject for practice.' });
  }
  const cleanTopic = String(topic || '').trim();
  const cleanCount = Math.min(25, Math.max(1, Number(count) || 10));
  const cleanDifficulty = normalizeDifficultyLabel(difficulty);
  const explicitProv = String(provider || '').toLowerCase().trim();
  const detectedProvider = detectAiProvider(cleanKey, explicitProv);
  if (!VALID_AI_PROVIDERS.includes(detectedProvider)) {
    return res.status(400).json({ error: `Unsupported AI provider: ${detectedProvider}` });
  }
  const effectiveModel = String(model || 'auto').trim();

  const systemPrompt = 'You are an expert Computer Science & Academic exam coach. Generate accurate, unambiguous university-level multiple-choice practice questions and return ONLY strict valid JSON with zero markdown fences.';
  const userPrompt = `Create ${cleanCount} unique multiple-choice practice questions for a student preparing for "${cleanSubject}".
Topic focus: "${cleanTopic || 'Core concepts of ' + cleanSubject}"
Difficulty: ${cleanDifficulty}
Rules:
1. Every question must have 4 plausible, distinct options and exactly ONE indisputably correct option.
2. Provide a concise, helpful explanation for the right answer.
3. ${ANTI_BIAS_MCQ_RULES}
4. Return strict JSON in this exact structure:
{
  "questions": [
    {
      "question": "Question text",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctIndex": 0,
      "explanation": "Why the correct option is right",
      "topic": "${cleanTopic || cleanSubject}"
    }
  ]
}`;

  try {
    let activeProvider = detectedProvider;
    let usedModel = '';
    let parsed;
    try {
      parsed = await callAdminAiProvider({
        provider: activeProvider,
        model: effectiveModel,
        apiKey: cleanKey,
        systemPrompt,
        userPrompt,
        onModelUsed: (m) => { usedModel = m; },
      });
    } catch (firstErr) {
      // If Auto-Detect guessed wrong between SenseNova vs OpenAI on an sk- key, try the alternate sk- provider once
      const isAuto = !explicitProv || explicitProv === 'auto';
      const isSkAuthErr = cleanKey.startsWith('sk-') && !cleanKey.startsWith('sk-ant-') && /401|invalid api key|incorrect api key|unauthorized/i.test(String(firstErr?.message || ''));
      if (isAuto && isSkAuthErr && (activeProvider === 'sensenova' || activeProvider === 'openai')) {
        activeProvider = activeProvider === 'sensenova' ? 'openai' : 'sensenova';
        parsed = await callAdminAiProvider({
          provider: activeProvider,
          model: 'auto',
          apiKey: cleanKey,
          systemPrompt,
          userPrompt,
          onModelUsed: (m) => { usedModel = m; },
        });
      } else {
        throw firstErr;
      }
    }
    const list = Array.isArray(parsed?.questions) ? parsed.questions : (Array.isArray(parsed) ? parsed : []);
    const normalized = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i] || {};
      const qText = String(item.question || '').trim();
      const opts = Array.isArray(item.options) ? item.options.map((o) => String(o ?? '').trim()).filter(Boolean) : [];
      let cIdx = Number(item.correctIndex);
      if (!Number.isInteger(cIdx) || cIdx < 0 || cIdx >= opts.length) cIdx = 0;
      if (!qText || opts.length < 2) continue;
      normalized.push({
        id: `PRQ-${Date.now()}-${i + 1}-${crypto.randomBytes(2).toString('hex')}`,
        subject: cleanSubject,
        topic: String(item.topic || cleanTopic || cleanSubject).trim(),
        difficulty: cleanDifficulty,
        question: qText,
        options: opts.slice(0, 4),
        correctIndex: cIdx,
        explanation: String(item.explanation || '').trim(),
      });
    }
    if (normalized.length === 0) {
      return res.status(502).json({ error: 'AI returned no valid practice questions. Try adjusting the topic and retry.' });
    }
    const balancedQuestions = balanceAndShuffleMcqList(normalized.slice(0, cleanCount));
    res.json({
      success: true,
      provider: activeProvider,
      model: usedModel || undefined,
      subject: cleanSubject,
      topic: cleanTopic,
      difficulty: cleanDifficulty,
      questions: balancedQuestions,
    });
  } catch (err) {
    res.status(400).json({ error: `AI generation failed: ${err.message}` });
  }
});

// 7. Record Completed Custom Practice Quiz Score into Student Practice Stats
app.post('/api/ai-practice/record-result', allowPracticeParticipant, (req, res) => {
  return withDBLock(async () => {
    try {
      const studentId = req.user?.studentId || req.user?.id || req.headers['x-student-id'] || req.body?.studentId || 'STUDENT';
      const { subject = '', topic = '', difficulty = 'Moderate', totalQuestions = 0, correctCount = 0 } = req.body || {};
      const totalQ = Math.max(0, Number(totalQuestions) || 0);
      const corr = Math.min(totalQ, Math.max(0, Number(correctCount) || 0));
      const db = readDB();
      if (!db.aiPracticeRecords || typeof db.aiPracticeRecords !== 'object') db.aiPracticeRecords = {};
      const key = String(studentId).trim().toUpperCase() || 'STUDENT';
      const prev = db.aiPracticeRecords[key] || { totalAttempted: 0, correctCount: 0, currentStreak: 0, sessions: [] };
      const updated = {
        totalAttempted: (Number(prev.totalAttempted) || 0) + totalQ,
        correctCount: (Number(prev.correctCount) || 0) + corr,
        currentStreak: corr === totalQ && totalQ > 0 ? (Number(prev.currentStreak) || 0) + corr : corr,
        sessions: [
          {
            id: `PRS-${Date.now()}`,
            subject: String(subject || '').trim(),
            topic: String(topic || '').trim(),
            difficulty,
            totalQuestions: totalQ,
            correctCount: corr,
            percentage: totalQ > 0 ? Math.round((corr / totalQ) * 100) : 0,
            completedAt: new Date().toISOString(),
          },
          ...(Array.isArray(prev.sessions) ? prev.sessions : []),
        ].slice(0, 50),
      };
      db.aiPracticeRecords[key] = updated;
      writeDB(db);
      const stats = buildStudentPracticeStatsSummary(studentId, db);
      res.json({
        success: true,
        stats,
        sessions: updated.sessions,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
});

// ====================================================================
// ADMIN-CONTROLLED RETAKE PERMISSION ENGINE (STRICT ONE-ATTEMPT SYSTEM)
// ====================================================================

// 1. Get all candidates, rounds status, and retake permissions (Admin Protected)
app.get('/api/retake/permissions', requirePermission('manage_retakes'), async (req, res) => {
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const scopedDepts = getScopedDepartments(req.user);
  const allParticipants = db.participants || [];
  const participants = scopedDepts
    ? allParticipants.filter((p) => isParticipantInScope(p, scopedDepts))
    : allParticipants;
  const scopedStudentIds = new Set(participants.map((p) => String(p.studentId || '').trim().toUpperCase()).filter(Boolean));
  const permissions = scopedDepts
    ? (db.retakePermissions || []).filter((perm) => scopedStudentIds.has(String(perm.studentId || '').trim().toUpperCase()))
    : (db.retakePermissions || []);
  const retakeRequests = db.retakeRequests || [];
  const attempts = db.attempts || [];
  const results = db.results || [];

  // Map each registered candidate with their Round 1-4 completion and retake status
  const students = participants.map((p) => {
    const pAttempts = attempts.filter((a) => sameStudentId(a.studentId, p.studentId));
    const pResults = results.filter((r) => sameStudentId(r.studentId, p.studentId));
    const pPerms = permissions.filter((perm) => sameStudentId(perm.studentId, p.studentId));
    const pRequests = retakeRequests
      .filter((r) => sameStudentId(r.studentId, p.studentId))
      .sort((a, b) => new Date(b.requestedAt || 0) - new Date(a.requestedAt || 0));
    const pendingRetakeRequests = pRequests.filter((r) => r.status === 'PENDING');
    const latestRetakeRequest = pRequests[0] || null;
    const latestPerm = pPerms[0] || null;

    const roundStatus = {};
    for (let r = 1; r <= 4; r++) {
      const rAttempts = pAttempts.filter((a) => Number(a.roundNumber) === r);
      const rResult = pResults.find((res) => Number(res.roundNumber) === r);
      const rPerm = pPerms.find((perm) => Number(perm.roundNumber) === r && perm.status === 'GRANTED');
      const latestAttempt = rAttempts[0];

      roundStatus[r] = {
        roundNumber: r,
        isCompleted: rAttempts.some((a) => a.status === 'completed' || a.status === 'timed_out' || a.status === 'terminated'),
        attemptCount: rAttempts.length,
        score: rResult ? rResult.score : (latestAttempt ? latestAttempt.score : null),
        completedAt: latestAttempt ? (latestAttempt.finishedAt || latestAttempt.startedAt) : null,
        hasRetakePermission: !!rPerm,
        retakePermission: rPerm || null,
      };
    }

    return {
      studentId: p.studentId,
      fullName: p.fullName,
      email: p.email,
      department: p.degreeProgram || p.department || 'Computer Science',
      campus: p.campus || 'Main Campus',
      registrationStatus: p.registrationStatus,
      rounds: roundStatus,
      totalAttempts: pAttempts.length,
      pendingRetakeRequests,
      pendingRetakeCount: pendingRetakeRequests.length,
      latestRetakeRequest,
      hasRejectedRetake: Boolean(
        (latestRetakeRequest && latestRetakeRequest.status === 'REJECTED') ||
        (latestPerm && latestPerm.status === 'REJECTED')
      ),
    };
  });

  const stats = {
    totalStudents: participants.length,
    totalPermissions: permissions.length,
    activeGrantedCount: permissions.filter((p) => p.status === 'GRANTED').length,
    usedCount: permissions.filter((p) => p.status === 'USED').length,
    revokedCount: permissions.filter((p) => p.status === 'REVOKED').length,
  };

  res.json({
    success: true,
    students,
    permissions,
    stats,
  });
});

// 2. Grant Retake Permission for a specific student and round (Admin Protected)
app.post('/api/retake/grant', requirePermission('manage_retakes'), async (req, res) => {
  const { studentId, roundNumber, reason, quizId } = req.body;
  if (!studentId || !roundNumber) {
    return res.status(400).json({ error: 'Student ID and Round Number are required.' });
  }

  const roundNum = Number(roundNumber);
  if (roundNum < 1 || roundNum > 4) {
    return res.status(400).json({ error: 'Round number must be between 1 and 4.' });
  }

  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const participant = (db.participants || []).find((p) => sameStudentId(p.studentId, studentId));
  if (!participant) {
    return res.status(404).json({ error: `Student with ID ${studentId} not found.` });
  }
  const scopedDepts = getScopedDepartments(req.user);
  if (!isParticipantInScope(participant, scopedDepts)) {
    return res.status(403).json({
      error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.`,
    });
  }

  const canonicalSid = participant.studentId;
  if (!Array.isArray(db.retakePermissions)) {
    db.retakePermissions = [];
  }

  // A retake is always for one specific quiz (an "any quiz" permission would let the student
  // retake whichever quiz they like)
  let targetQuiz = null;
  if ((db.quizzes || []).length > 0) {
    if (!quizId) return res.status(400).json({ error: 'Choose which quiz this retake is for.' });
    targetQuiz = db.quizzes.find((q) => q.id === quizId);
    if (!targetQuiz) return res.status(404).json({ error: 'Quiz not found.' });
    if (!isQuizAssignedTo(targetQuiz, canonicalSid, participant)) {
      return res.status(400).json({ error: `"${targetQuiz.title}" is not assigned to ${participant.fullName}. Assign it to them first.` });
    }
  }

  const nowIso = new Date().toISOString();
  const adminActor = req.user?.username || 'ADMINISTRATOR';
  let resolvedPendingRequests = false;

  // Auto-approve any PENDING retakeRequests for this student so Student Quiz List never shows "pending approval"
  if (Array.isArray(db.retakeRequests)) {
    db.retakeRequests = db.retakeRequests.map((r) => {
      if (r.status === 'PENDING' && sameStudentId(r.studentId, canonicalSid) && (!quizId || r.quizId === quizId)) {
        resolvedPendingRequests = true;
        return {
          ...r,
          status: 'APPROVED',
          decidedAt: nowIso,
          decidedBy: adminActor,
          adminNote: reason || 'Approved via Admin Retake Access',
        };
      }
      return r;
    });
  }

  // Check if student already has an active, unused permission for this round
  const existingActive = db.retakePermissions.find(
    (p) => sameStudentId(p.studentId, canonicalSid) && Number(p.roundNumber) === roundNum && p.status === 'GRANTED' && (quizId ? permissionQuizId(p) === quizId : !permissionQuizId(p))
  );

  if (existingActive) {
    if (resolvedPendingRequests) await persistDB(db);
    return res.json({
      success: true,
      message: `Retake access is already ACTIVE for ${participant.fullName}${targetQuiz ? ` ("${targetQuiz.title}")` : ` (Round 0${roundNum})`}.`,
      permission: existingActive,
    });
  }

  const newPermission = {
    id: `PERM-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
    studentId: canonicalSid,
    studentName: participant.fullName,
    quizId: quizId || null,
    quizTitle: targetQuiz ? targetQuiz.title : null,
    roundNumber: roundNum,
    status: 'GRANTED',
    grantedBy: adminActor,
    grantedAt: nowIso,
    usedAt: null,
    revokedAt: null,
    reason: reason || 'Retake authorized by administrator',
  };

  db.retakePermissions.unshift(newPermission);
  await persistDB(db);

  addAuditLog(req.user?.username || 'ADMIN', 'GRANT_RETAKE_ACCESS', 'admin_action', newPermission.id, {
    studentId: canonicalSid,
    studentName: participant.fullName,
    roundNumber: roundNum,
    quizId: newPermission.quizId,
    reason: newPermission.reason,
  });

  res.json({
    success: true,
    message: `Retake access successfully granted for ${participant.fullName}${targetQuiz ? ` ("${targetQuiz.title}")` : ` (Round 0${roundNum})`}.`,
    permission: newPermission,
  });
});

// 3. Revoke Retake Permission (Admin Protected)
app.post('/api/retake/revoke', requirePermission('manage_retakes'), async (req, res) => {
  const { permissionId, studentId, roundNumber } = req.body;
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();

  if (!Array.isArray(db.retakePermissions)) {
    db.retakePermissions = [];
  }

  let perm = null;
  if (permissionId) {
    perm = db.retakePermissions.find((p) => p.id === permissionId && p.status === 'GRANTED');
  } else if (studentId && roundNumber) {
    perm = db.retakePermissions.find(
      (p) => sameStudentId(p.studentId, studentId) && Number(p.roundNumber) === Number(roundNumber) && p.status === 'GRANTED'
    );
  }

  if (!perm) {
    return res.status(404).json({ error: 'Active retake permission not found to revoke.' });
  }
  const scopedDepts = getScopedDepartments(req.user);
  if (scopedDepts) {
    const permParticipant = findParticipantRecord(db, perm.studentId);
    if (permParticipant && !isParticipantInScope(permParticipant, scopedDepts)) {
      return res.status(403).json({ error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.` });
    }
  }

  perm.status = 'REVOKED';
  perm.revokedAt = new Date().toISOString();
  perm.revokedBy = req.user?.username || 'ADMINISTRATOR';
  await persistDB(db);

  addAuditLog(req.user?.username || 'ADMIN', 'REVOKE_RETAKE_ACCESS', 'admin_action', perm.id, {
    studentId: perm.studentId,
    roundNumber: perm.roundNumber,
  });

  res.json({
    success: true,
    message: `Retake access for ${perm.studentName} (Round 0${perm.roundNumber}) has been revoked.`,
    permission: perm,
  });
});

// 3b. Reject a candidate's retake request / decline retake access (Admin Protected)
app.post('/api/retake/reject', requirePermission('manage_retakes'), async (req, res) => {
  const { studentId, roundNumber = 1, reason, quizId, requestId } = req.body || {};
  if (!studentId) {
    return res.status(400).json({ error: 'Student ID is required.' });
  }

  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const participant = (db.participants || []).find((p) => sameStudentId(p.studentId, studentId));
  if (!participant) {
    return res.status(404).json({ error: `Student with ID ${studentId} not found.` });
  }
  const scopedDepts = getScopedDepartments(req.user);
  if (!isParticipantInScope(participant, scopedDepts)) {
    return res.status(403).json({
      error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.`,
    });
  }

  const canonicalSid = participant.studentId;
  const roundNum = Math.min(4, Math.max(1, Number(roundNumber) || 1));
  const nowIso = new Date().toISOString();
  const adminActor = req.user?.username || 'ADMINISTRATOR';
  const cleanReason = String(reason || 'Retake request declined by administrator').trim().slice(0, 500);
  const targetQuiz = quizId ? (db.quizzes || []).find((q) => q.id === quizId) : null;

  let rejectedRequestCount = 0;
  let lastRejectedQuizTitle = targetQuiz?.title || null;
  if (Array.isArray(db.retakeRequests)) {
    db.retakeRequests = db.retakeRequests.map((r) => {
      const matchesTarget = requestId
        ? r.id === requestId
        : (sameStudentId(r.studentId, canonicalSid) && (!quizId || r.quizId === quizId));
      if (r.status === 'PENDING' && matchesTarget) {
        rejectedRequestCount += 1;
        if (!lastRejectedQuizTitle && r.quizTitle) lastRejectedQuizTitle = r.quizTitle;
        return {
          ...r,
          status: 'REJECTED',
          decidedAt: nowIso,
          decidedBy: adminActor,
          adminNote: cleanReason,
        };
      }
      return r;
    });
  }

  // Revoke any currently active granted permission for the same target if present
  db.retakePermissions = Array.isArray(db.retakePermissions) ? db.retakePermissions : [];
  for (const perm of db.retakePermissions) {
    if (
      perm.status === 'GRANTED' &&
      sameStudentId(perm.studentId, canonicalSid) &&
      Number(perm.roundNumber) === roundNum &&
      (!quizId || permissionQuizId(perm) === quizId)
    ) {
      perm.status = 'REVOKED';
      perm.revokedAt = nowIso;
      perm.revokedBy = adminActor;
    }
  }

  const rejectionRecord = {
    id: `PERM-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
    studentId: canonicalSid,
    studentName: participant.fullName,
    quizId: quizId || null,
    quizTitle: lastRejectedQuizTitle || null,
    roundNumber: roundNum,
    status: 'REJECTED',
    rejectedBy: adminActor,
    rejectedAt: nowIso,
    grantedBy: adminActor,
    grantedAt: nowIso,
    reason: cleanReason,
  };
  db.retakePermissions.unshift(rejectionRecord);

  await persistDB(db);

  addNotification(
    canonicalSid,
    'Retake Request Declined',
    `${lastRejectedQuizTitle ? `Your retake request for "${lastRejectedQuizTitle}" was declined.` : 'Your quiz retake request was declined.'} Reason: ${cleanReason}`,
    'warning'
  );
  addAuditLog(adminActor, 'RETAKE_REQUEST_REJECTED', 'admin_action', rejectionRecord.id, {
    studentId: canonicalSid,
    quizId: quizId || null,
    rejectedRequestCount,
    reason: cleanReason,
  });

  res.json({
    success: true,
    message: `Retake request rejected for ${participant.fullName}. Candidate remains locked.`,
    rejectedRequestCount,
    permission: rejectionRecord,
  });
});

// 4. Check Retake Permission for a Student and Round
app.get('/api/retake/check/:studentId/:roundNumber', requireParticipant, async (req, res) => {
  const { studentId, roundNumber } = req.params;
  if (req.user.role !== 'admin' && !sameStudentId(req.user.studentId, studentId)) {
    return res.status(403).json({ error: 'Access forbidden: cannot check another student retake status.' });
  }
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const perm = (db.retakePermissions || []).find(
    (p) => sameStudentId(p.studentId, studentId) && Number(p.roundNumber) === Number(roundNumber) && p.status === 'GRANTED'
  );

  res.json({
    success: true,
    hasPermission: !!perm,
    permission: perm || null,
  });
});

// ====================================================================
// PARTNER & TEAM PAIRING ROUTES (STUDENT REQUEST & ACCEPTANCE ENGINE)
// ====================================================================

// 1. Get available registered candidates for pairing
app.get('/api/partners/available', requireParticipant, (req, res) => {
  const currentStudentId = (req.user.studentId || '').toLowerCase();
  const db = readDB();
  const participants = db.participants || [];

  const available = participants
    .filter((p) => {
      const pId = (p.studentId || '').toLowerCase();
      const isNotSelf = pId !== currentStudentId;
      const isApproved = p.registrationStatus !== 'Rejected';
      const hasNoPartner = !p.partnerStudentId;
      return isNotSelf && isApproved && hasNoPartner;
    })
    .map((p) => ({
      id: p.id,
      studentId: p.studentId,
      fullName: p.fullName,
      email: p.email,
      department: p.department,
      semester: p.semester,
    }));

  res.json(available);
});

// 2. Get my partner status & requests (incoming and outgoing)
app.get('/api/partners/my-requests', requireParticipant, (req, res) => {
  const currentStudentId = (req.user.studentId || '').toLowerCase();
  const db = readDB();
  const participants = db.participants || [];
  const requests = db.partnerRequests || [];

  const me = participants.find((p) => (p.studentId || '').toLowerCase() === currentStudentId);
  let partner = null;
  if (me && me.partnerStudentId) {
    const pRecord = participants.find(
      (p) => (p.studentId || '').toLowerCase() === me.partnerStudentId.toLowerCase()
    );
    partner = {
      id: pRecord ? pRecord.id : me.partnerId,
      studentId: me.partnerStudentId,
      fullName: pRecord ? pRecord.fullName : me.partnerName,
      email: pRecord ? pRecord.email : me.partnerEmail,
      department: pRecord ? pRecord.department : me.partnerDepartment,
      semester: pRecord ? pRecord.semester : '',
      pairedAt: me.partnerPairedAt || null,
      teamId: me.teamId || null,
    };
  }

  let teamMembers = [];
  if (me && Array.isArray(me.teamMembers) && me.teamMembers.length > 0) {
    teamMembers = me.teamMembers.map((m) => {
      const pRecord = participants.find((p) => (p.studentId || '').toLowerCase() === (m.studentId || '').toLowerCase());
      return {
        id: pRecord ? pRecord.id : m.id,
        studentId: m.studentId,
        fullName: pRecord ? pRecord.fullName : m.fullName,
        email: pRecord ? pRecord.email : m.email,
        department: pRecord ? pRecord.department : m.department,
        semester: pRecord ? pRecord.semester : '',
        pairedAt: m.pairedAt || null,
        teamId: me.teamId || null,
      };
    });
  } else if (partner) {
    teamMembers = [partner];
  }

  const incoming = requests.filter(
    (r) => (r.toStudentId || '').toLowerCase() === currentStudentId && r.status === 'pending'
  );
  const outgoing = requests.filter(
    (r) => (r.fromStudentId || '').toLowerCase() === currentStudentId && r.status === 'pending'
  );

  res.json({
    partner: teamMembers[0] || partner,
    teamMembers,
    incoming,
    outgoing,
  });
});

// Direct Add Team Member (POST /api/team/add-member)
// Allows adding 2 or 3 team members (up to 4 members total in the team)
app.post('/api/team/add-member', requireParticipant, (req, res) => {
  const { targetStudentId, fullName, department } = req.body;
  if (!targetStudentId || !targetStudentId.trim()) {
    return res.status(400).json({ error: 'Team member Student ID is required.' });
  }

  const currentStudentId = (req.user.studentId || '').toLowerCase();
  const rawTargetId = targetStudentId.trim();
  const cleanTarget = rawTargetId.toLowerCase();

  const db = readDB();
  const participants = db.participants || [];

  const me = participants.find((p) => (p.studentId || '').toLowerCase() === currentStudentId);
  if (!me) {
    return res.status(404).json({ error: 'Your account was not found.' });
  }

  if (cleanTarget === currentStudentId) {
    return res.status(400).json({ error: 'You are already the group leader and cannot add yourself as a teammate.' });
  }

  if (!Array.isArray(me.teamMembers)) {
    me.teamMembers = me.partnerStudentId
      ? [{
          id: me.partnerId,
          studentId: me.partnerStudentId,
          fullName: me.partnerName,
          email: me.partnerEmail,
          department: me.partnerDepartment,
          pairedAt: me.partnerPairedAt || new Date().toISOString(),
          teamId: me.teamId,
        }]
      : [];
  }

  // Max 3 teammates (so leader + 3 members = 4 members total)
  if (me.teamMembers.length >= 3) {
    return res.status(400).json({ error: 'Maximum team size reached (Leader + 3 team members = 4 total).' });
  }

  // Check if already in current team
  const alreadyInTeam = me.teamMembers.some((m) => (m.studentId || '').toLowerCase() === cleanTarget);
  if (alreadyInTeam) {
    return res.status(400).json({ error: `Student with ID "${rawTargetId}" is already in your team.` });
  }

  // Find or auto-create target student so ANY student ID can be added
  let target = participants.find(
    (p) =>
      (p.studentId || '').toLowerCase() === cleanTarget ||
      (p.email || '').toLowerCase() === cleanTarget ||
      (p.id || '').toLowerCase() === cleanTarget
  );

  if (!target) {
    const upperId = rawTargetId.toUpperCase();
    const cleanEmail = `${rawTargetId.toLowerCase().replace(/[^a-z0-9]/g, '')}@student.comsats.edu.pk`;
    target = {
      id: `BOB-2026-${Date.now().toString().slice(-4)}`,
      fullName: fullName && fullName.trim() ? fullName.trim() : `Student ${upperId}`,
      studentId: upperId,
      universityName: 'COMSATS University Islamabad',
      campus: 'Islamabad Campus',
      region: 'Federal Capital',
      email: cleanEmail,
      phone: '+92 300 0000000',
      department: department && department.trim() ? department.trim() : 'Software Engineering',
      degreeProgram: department && department.trim() ? department.trim() : 'BS Software Engineering',
      semester: '4th Semester',
      passwordHash: bcrypt.hashSync('Student@123', 8),
      registrationStatus: 'Approved',
      role: 'Participant',
      rulesAccepted: true,
      registeredAt: new Date().toISOString(),
      partnerId: me.id,
      partnerStudentId: me.studentId,
      partnerName: me.fullName,
      partnerEmail: me.email,
      partnerDepartment: me.department,
      partnerPairedAt: new Date().toISOString(),
      teamId: me.teamId || `TEAM-${me.studentId.replace(/[^a-zA-Z0-9]/g, '')}`,
      teamMembers: [],
    };
    participants.push(target);
  }

  const teamId = me.teamId || `TEAM-${me.studentId.replace(/[^a-zA-Z0-9]/g, '')}`;
  me.teamId = teamId;
  const pairedAt = new Date().toISOString();

  const newMemberEntry = {
    id: target.id,
    studentId: target.studentId,
    fullName: target.fullName,
    email: target.email,
    department: target.department || 'Software Engineering',
    pairedAt,
    teamId,
  };

  me.teamMembers.push(newMemberEntry);
  me.partnerId = me.teamMembers[0].id;
  me.partnerStudentId = me.teamMembers[0].studentId;
  me.partnerName = me.teamMembers[0].fullName;
  me.partnerEmail = me.teamMembers[0].email;
  me.partnerDepartment = me.teamMembers[0].department;
  me.partnerPairedAt = me.teamMembers[0].pairedAt;

  // Sync target
  target.teamId = teamId;
  target.partnerId = me.id;
  target.partnerStudentId = me.studentId;
  target.partnerName = me.fullName;
  target.partnerEmail = me.email;
  target.partnerDepartment = me.department;
  target.partnerPairedAt = pairedAt;

  writeDB(db);

  addNotification(
    target.studentId,
    'Added to Team!',
    `You were added to the team led by ${me.fullName} (${me.studentId})!`,
    'success'
  );
  addAuditLog(me.studentId, 'TEAM_MEMBER_ADDED', 'team', target.studentId);

  res.json({
    success: true,
    message: `${target.fullName} (${target.studentId}) added to your team successfully!`,
    member: newMemberEntry,
    teamMembers: me.teamMembers,
  });
});

// Remove Team Member (POST /api/team/remove-member)
app.post('/api/team/remove-member', requireParticipant, (req, res) => {
  const { memberStudentId } = req.body;
  if (!memberStudentId) {
    return res.status(400).json({ error: 'Member Student ID is required.' });
  }

  const currentStudentId = (req.user.studentId || '').toLowerCase();
  const cleanMemberId = memberStudentId.trim().toLowerCase();
  const db = readDB();
  const participants = db.participants || [];

  const me = participants.find((p) => (p.studentId || '').toLowerCase() === currentStudentId);
  if (!me) {
    return res.status(404).json({ error: 'Your account was not found.' });
  }

  if (!Array.isArray(me.teamMembers)) {
    me.teamMembers = [];
  }

  me.teamMembers = me.teamMembers.filter((m) => (m.studentId || '').toLowerCase() !== cleanMemberId);

  if (me.teamMembers.length > 0) {
    me.partnerId = me.teamMembers[0].id;
    me.partnerStudentId = me.teamMembers[0].studentId;
    me.partnerName = me.teamMembers[0].fullName;
    me.partnerEmail = me.teamMembers[0].email;
    me.partnerDepartment = me.teamMembers[0].department;
    me.partnerPairedAt = me.teamMembers[0].pairedAt;
  } else {
    me.partnerId = null;
    me.partnerStudentId = null;
    me.partnerName = null;
    me.partnerEmail = null;
    me.partnerDepartment = null;
    me.partnerPairedAt = null;
    me.teamId = null;
  }

  // Clear target participant's team fields
  const target = participants.find((p) => (p.studentId || '').toLowerCase() === cleanMemberId);
  if (target) {
    target.partnerId = null;
    target.partnerStudentId = null;
    target.partnerName = null;
    target.partnerEmail = null;
    target.partnerDepartment = null;
    target.partnerPairedAt = null;
    target.teamId = null;
  }

  writeDB(db);
  res.json({
    success: true,
    message: 'Team member removed successfully.',
    teamMembers: me.teamMembers,
  });
});


// ====================================================================
// TEAM FORMATION & REGISTRATION ENDPOINTS (MIN 2, MAX 3 MEMBERS)
// ====================================================================

// Create Team & Register Team Leader (POST /api/teams/create)
app.post('/api/teams/create', (req, res) => {
  const {
    teamName,
    targetSize = 3,
    leaderFullName,
    leaderEmail,
    email,
    leaderMobile,
    leaderPassword,
    universityName,
    department,
    semester
  } = req.body;

  if (!teamName || !teamName.trim()) {
    return res.status(400).json({ error: 'Team name is strictly required.' });
  }
  const cleanTeamName = teamName.trim();

  const desiredSize = Number(targetSize);
  if (desiredSize !== 2 && desiredSize !== 3) {
    return res.status(400).json({ error: 'A team must have either 2 or 3 members (minimum 2, maximum 3).' });
  }

  const db = readDB();
  db.teams = db.teams || [];
  db.participants = db.participants || [];

  // Team Leader account: Existing logged in user or new leader registration
  let leader = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      if (decoded && decoded.id) {
        leader = db.participants.find((p) => p.id === decoded.id || p.studentId === decoded.studentId);
      }
    } catch {}
  }

  if (!leader) {
    if (!leaderFullName || !leaderFullName.trim()) {
      return res.status(400).json({ error: 'Team Leader full name is required.' });
    }
    if (!leaderMobile || !leaderMobile.trim()) {
      return res.status(400).json({ error: 'Team Leader mobile number is required.' });
    }
    const cleanLeaderMobile = normalizeMobile(leaderMobile);
    if (cleanLeaderMobile.length < 10) {
      return res.status(400).json({ error: 'Please enter a valid mobile number for Team Leader (e.g. 03001234567).' });
    }
    if (!leaderPassword || leaderPassword.length < 6) {
      return res.status(400).json({ error: 'Secure password must be at least 6 characters long.' });
    }

    // Check duplicate mobile
    const duplicate = db.participants.find((p) => {
      const ex = normalizeMobile(p.mobile || p.phone);
      return ex && ex === cleanLeaderMobile;
    });
    if (duplicate) {
      return res.status(409).json({ error: `Mobile number "${leaderMobile}" is already registered. Please log in or use another number.` });
    }

    if (!checkRegistrationCapacityOrReject(db, res)) {
      return;
    }

    // Generate Unique ID & Student ID
    const usedRefs = new Set(db.participants.map((p) => p.id));
    let newRef;
    do {
      newRef = `BOB-2026-${Math.floor(100 + Math.random() * 900)}`;
    } while (usedRefs.has(newRef));

    const generatedStudentId = `LEAD-${cleanLeaderMobile.slice(-4)}`;
    leader = {
      id: newRef,
      fullName: leaderFullName.trim(),
      studentId: generatedStudentId,
      mobile: leaderMobile.trim(),
      phone: leaderMobile.trim(),
      email: (leaderEmail || email || '').trim() || `${cleanLeaderMobile}@student.bob.pk`,
      universityName: (universityName || 'COMSATS University Islamabad').trim(),
      campus: 'Islamabad Campus',
      region: 'Federal Capital',
      department: (department || 'Computer Science').trim(),
      degreeProgram: 'BS Computer Science',
      semester: (semester || '4th Semester').trim(),
      passwordHash: bcrypt.hashSync(leaderPassword, 10),
      registrationStatus: 'Approved',
      role: 'Participant',
      rulesAccepted: true,
      isTeamLeader: true,
      registeredAt: new Date().toISOString(),
    };
    db.participants = [leader, ...db.participants];
  }

  // Generate Unique Team ID & Unique Invite Code
  const teamId = `TEAM-${Date.now().toString().slice(-6)}`;
  let inviteCode;
  const existingCodes = new Set(db.teams.map((t) => t.inviteCode));
  do {
    inviteCode = `INV-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
  } while (existingCodes.has(inviteCode));

  const newTeam = {
    id: teamId,
    name: cleanTeamName,
    inviteCode,
    leaderId: leader.id,
    leaderStudentId: leader.studentId,
    targetSize: desiredSize,
    status: 'forming',
    members: [
      {
        id: leader.id,
        studentId: leader.studentId,
        fullName: leader.fullName,
        mobile: leader.mobile || leader.phone,
        email: leader.email,
        role: 'Leader',
        joinedAt: new Date().toISOString(),
      },
    ],
    createdAt: new Date().toISOString(),
    confirmedAt: null,
  };

  leader.teamId = teamId;
  leader.isTeamLeader = true;
  db.teams.push(newTeam);
  const token = issueParticipantSessionToken(db, leader);
  writeDB(db);
  syncParticipantToSupabase(leader).catch(() => {});

  const safeLeader = sanitizeParticipantForClient(leader);

  res.json({
    success: true,
    message: 'Team created successfully! You are the Team Leader.',
    team: newTeam,
    participant: safeLeader,
    token,
    inviteCode,
  });
});

// Get Team Details by Invite Code (Public) (GET /api/teams/invite/:code)
app.get('/api/teams/invite/:code', (req, res) => {
  const code = (req.params.code || '').trim().toUpperCase();
  const db = readDB();
  const teams = db.teams || [];

  const team = teams.find((t) => (t.inviteCode || '').toUpperCase() === code);
  if (!team) {
    return res.status(404).json({ error: 'Invitation link is invalid or expired.' });
  }

  const currentCount = team.members ? team.members.length : 0;
  const targetSize = team.targetSize || 3;
  const isFull = currentCount >= targetSize || currentCount >= 3;
  const leader = (team.members || []).find((m) => m.role === 'Leader') || team.members[0];

  res.json({
    success: true,
    team: {
      id: team.id,
      name: team.name,
      inviteCode: team.inviteCode,
      targetSize,
      currentCount,
      countDisplay: `${currentCount}/${targetSize}`,
      isFull,
      status: team.status,
      leaderName: leader ? leader.fullName : 'Team Leader',
      members: (team.members || []).map((m) => ({
        fullName: m.fullName,
        role: m.role,
        joinedAt: m.joinedAt,
      })),
    },
  });
});

// Join Team via Invitation Link/Code (POST /api/teams/join)
app.post('/api/teams/join', (req, res) => {
  const { inviteCode, fullName, email, mobile, password, semester } = req.body;

  if (!inviteCode || !inviteCode.trim()) {
    return res.status(400).json({ error: 'Invitation code is required.' });
  }
  if (!fullName || !fullName.trim()) {
    return res.status(400).json({ error: 'Full student name is required.' });
  }
  if (!mobile || !mobile.trim()) {
    return res.status(400).json({ error: 'Mobile number is required.' });
  }
  const cleanMobile = normalizeMobile(mobile);
  if (cleanMobile.length < 10) {
    return res.status(400).json({ error: 'Please enter a valid mobile number (e.g. 03001234567).' });
  }
  if (!password || password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
  }

  const db = readDB();
  db.teams = db.teams || [];
  db.participants = db.participants || [];

  const team = db.teams.find((t) => (t.inviteCode || '').toUpperCase() === inviteCode.trim().toUpperCase());
  if (!team) {
    return res.status(404).json({ error: 'Invalid invitation link or team does not exist.' });
  }

  const targetSize = team.targetSize || 3;
  if (team.members.length >= 3 || team.members.length >= targetSize) {
    return res.status(400).json({ error: `Team is already full (maximum ${targetSize} members allowed).` });
  }

  // Duplicate mobile check
  const duplicate = db.participants.find((p) => {
    const ex = normalizeMobile(p.mobile || p.phone);
    return ex && ex === cleanMobile;
  });
  if (duplicate) {
    return res.status(409).json({ error: `Mobile number "${mobile}" is already registered. Each student must register with a unique mobile number.` });
  }

  if (!checkRegistrationCapacityOrReject(db, res)) {
    return;
  }

  // Create individual participant account
  const usedRefs = new Set(db.participants.map((p) => p.id));
  let newRef;
  do {
    newRef = `BOB-2026-${Math.floor(100 + Math.random() * 900)}`;
  } while (usedRefs.has(newRef));

  const generatedStudentId = `MEM-${cleanMobile.slice(-4)}`;
  const autoApproved = isAutoApproveEnabled(db);
  const newMember = {
    id: newRef,
    fullName: fullName.trim(),
    studentId: generatedStudentId,
    mobile: mobile.trim(),
    phone: mobile.trim(),
    email: (email && email.trim()) ? email.trim() : `${cleanMobile}@student.bob.pk`,
    universityName: 'COMSATS University Islamabad',
    campus: 'Islamabad Campus',
    region: 'Federal Capital',
    department: 'Computer Science',
    degreeProgram: 'BS Computer Science',
    semester: (semester || '4th Semester').trim(),
    passwordHash: bcrypt.hashSync(password, 10),
    registrationStatus: autoApproved ? 'Approved' : 'Pending',
    status: autoApproved ? 'Verified' : 'Pending',
    role: 'Participant',
    rulesAccepted: true,
    teamId: team.id,
    isTeamLeader: false,
    registeredAt: new Date().toISOString(),
  };

  db.participants = [newMember, ...db.participants];

  const memberEntry = {
    id: newMember.id,
    studentId: newMember.studentId,
    fullName: newMember.fullName,
    mobile: newMember.mobile,
    email: newMember.email,
    role: 'Member',
    status: 'confirmed',
    joinedAt: new Date().toISOString(),
  };
  team.members.push(memberEntry);

  if (team.members.length >= 2) {
    team.status = 'confirmed';
    team.confirmedAt = new Date().toISOString();
  }

  const regNotif = queueAdminRegistrationNotification(db, newMember, 'team_join');
  const token = issueParticipantSessionToken(db, newMember);
  writeDB(db);
  syncParticipantToSupabase(newMember).catch(() => {});

  const safeMember = sanitizeParticipantForClient(newMember);

  res.json({
    success: true,
    message: `You have successfully joined team "${team.name}"!`,
    team,
    participant: safeMember,
    registrationNotification: regNotif,
    token,
  });
});

// Team Leader Direct Member Addition (POST /api/teams/add-member-direct)
app.post('/api/teams/add-member-direct', requireParticipant, (req, res) => {
  const { fullName, email, mobile, password, semester } = req.body;

  if (!fullName || !fullName.trim()) {
    return res.status(400).json({ error: 'Teammate full name is required.' });
  }
  if (!mobile || !mobile.trim()) {
    return res.status(400).json({ error: 'Teammate mobile number is required.' });
  }
  const cleanMobile = normalizeMobile(mobile);
  if (cleanMobile.length < 10) {
    return res.status(400).json({ error: 'Please enter a valid mobile number (e.g. 03001234567).' });
  }
  if (!password || password.length < 6) {
    return res.status(400).json({ error: 'Individual password for teammate must be at least 6 characters.' });
  }

  const db = readDB();
  db.teams = db.teams || [];
  db.participants = db.participants || [];

  const callerId = req.user.id;
  const callerStudentId = (req.user.studentId || '').toLowerCase();

  const caller = db.participants.find((p) => p.id === callerId || (p.studentId || '').toLowerCase() === callerStudentId);
  if (!caller || !caller.teamId) {
    return res.status(404).json({ error: 'You are not part of any team.' });
  }

  const team = db.teams.find((t) => t.id === caller.teamId);
  if (!team) {
    return res.status(404).json({ error: 'Team not found.' });
  }

  if (team.leaderId !== caller.id && team.leaderStudentId !== caller.studentId) {
    return res.status(403).json({ error: 'Only the Team Leader can register and add team members directly.' });
  }

  const targetSize = team.targetSize || 3;
  if (team.members.length >= 3 || team.members.length >= targetSize) {
    return res.status(400).json({ error: `Cannot add more members. Team already reached maximum capacity of ${targetSize} members (maximum 3).` });
  }

  // Duplicate mobile check
  const duplicate = db.participants.find((p) => {
    const ex = normalizeMobile(p.mobile || p.phone);
    return ex && ex === cleanMobile;
  });
  if (duplicate) {
    return res.status(409).json({ error: `Mobile number "${mobile}" is already registered. Each student must have a unique mobile number.` });
  }

  if (!checkRegistrationCapacityOrReject(db, res)) {
    return;
  }

  // Create member account with individual login credentials
  const usedRefs = new Set(db.participants.map((p) => p.id));
  let newRef;
  do {
    newRef = `BOB-2026-${Math.floor(100 + Math.random() * 900)}`;
  } while (usedRefs.has(newRef));

  const generatedStudentId = `MEM-${cleanMobile.slice(-4)}`;
  const autoApproved = isAutoApproveEnabled(db);
  const newMember = {
    id: newRef,
    fullName: fullName.trim(),
    studentId: generatedStudentId,
    mobile: mobile.trim(),
    phone: mobile.trim(),
    email: (email && email.trim()) ? email.trim() : `${cleanMobile}@student.bob.pk`,
    universityName: caller.universityName || 'COMSATS University Islamabad',
    campus: caller.campus || 'Islamabad Campus',
    region: caller.region || 'Federal Capital',
    department: caller.department || 'Computer Science',
    degreeProgram: caller.degreeProgram || 'BS Computer Science',
    semester: (semester || caller.semester || '4th Semester').trim(),
    passwordHash: bcrypt.hashSync(password, 10),
    registrationStatus: autoApproved ? 'Approved' : 'Pending',
    status: autoApproved ? 'Verified' : 'Pending',
    role: 'Participant',
    rulesAccepted: true,
    teamId: team.id,
    isTeamLeader: false,
    registeredAt: new Date().toISOString(),
  };

  db.participants = [newMember, ...db.participants];

  const memberEntry = {
    id: newMember.id,
    studentId: newMember.studentId,
    fullName: newMember.fullName,
    mobile: newMember.mobile,
    role: 'Member',
    status: 'confirmed',
    joinedAt: new Date().toISOString(),
  };
  team.members.push(memberEntry);

  // Automatically confirm team when reaching 2 or more members
  if (team.members.length >= 2) {
    team.status = 'confirmed';
    team.confirmedAt = new Date().toISOString();
  }

  const regNotif = queueAdminRegistrationNotification(db, newMember, 'team_direct_add');
  writeDB(db);

  const safeMember = { ...newMember };
  delete safeMember.passwordHash;

  res.json({
    success: true,
    message: `${newMember.fullName} added to your team successfully! Registration confirmed.`,
    team,
    member: safeMember,
    registrationNotification: regNotif,
  });
});

// Finalize Team Registration (POST /api/teams/finalize)
app.post('/api/teams/finalize', (req, res) => {
  const { teamName, teamId } = req.body;
  const db = readDB();
  db.teams = db.teams || [];
  db.participants = db.participants || [];

  let caller = null;
  let isAdmin = false;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded.role === 'admin') {
        isAdmin = true;
      } else {
        caller = db.participants.find((p) => p.id === decoded.id || (p.studentId || '').toLowerCase() === (decoded.studentId || '').toLowerCase());
      }
    } catch {}
  }

  let team = null;
  if (teamId) team = db.teams.find((t) => t.id === teamId);
  if (!team && teamName) team = db.teams.find((t) => t.name === teamName.trim() || t.id === teamName.trim());
  if (!team && caller?.teamId) team = db.teams.find((t) => t.id === caller.teamId);
  if (!team && caller) team = db.teams.find((t) => (t.members || []).some((m) => m.id === caller.id || m.studentId === caller.studentId));

  if (!team) {
    return res.status(404).json({ error: 'Team not found.' });
  }

  if (team.members.length < 2) {
    return res.status(400).json({ error: 'A team must have at least 2 members before registration can be finalized.' });
  }

  if (teamName && teamName.trim()) {
    team.name = teamName.trim();
  }

  team.status = 'confirmed';
  team.confirmedAt = new Date().toISOString();

  // Mark all team members as confirmed & approved
  (team.members || []).forEach((m) => {
    m.status = 'confirmed';
    const p = db.participants.find((pt) => pt.id === m.id || pt.studentId === m.studentId);
    if (p) {
      p.registrationStatus = 'Approved';
      p.teamId = team.id;
    }
  });

  writeDB(db);

  res.json({
    success: true,
    message: `Team "${team.name}" registration finalized successfully with ${team.members.length} members!`,
    team,
  });
});

// Get My Active Team (GET /api/teams/my-team)
app.get('/api/teams/my-team', requireParticipant, (req, res) => {
  const db = readDB();
  db.teams = db.teams || [];
  db.participants = db.participants || [];

  const callerId = req.user.id;
  const callerStudentId = (req.user.studentId || '').toLowerCase();

  const caller = db.participants.find((p) => p.id === callerId || (p.studentId || '').toLowerCase() === callerStudentId);
  if (!caller) {
    return res.status(404).json({ error: 'Participant record not found.' });
  }

  let team = null;
  if (caller.teamId) {
    team = db.teams.find((t) => t.id === caller.teamId);
  }
  if (!team) {
    team = db.teams.find((t) => (t.members || []).some((m) => m.id === caller.id || (m.studentId || '').toLowerCase() === callerStudentId));
  }

  if (!team) {
    return res.json({ team: null });
  }

  const targetSize = team.targetSize || 3;
  const currentCount = team.members ? team.members.length : 0;
  const isLeader = team.leaderId === caller.id || team.leaderStudentId === caller.studentId;

  res.json({
    team: {
      ...team,
      currentCount,
      targetSize,
      countDisplay: `${currentCount}/${targetSize}`,
      isLeader,
      isFull: currentCount >= targetSize || currentCount >= 3,
      canFinalize: currentCount >= 2 && currentCount <= 3 && team.status !== 'confirmed',
    },
  });
});

// Get All Registered Teams (Admin / Committee View)
app.get('/api/teams/all', requireAdmin, (req, res) => {
  const db = readDB();
  db.teams = db.teams || [];
  res.json({ success: true, teams: db.teams });
});

// Admin Direct Team Creation (POST /api/teams/admin-create)
app.post('/api/teams/admin-create', requirePermission('manage_teams'), (req, res) => {
  const {
    name,
    targetSize = 3,
    leader,
    member2,
    member3,
  } = req.body;

  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Team name is strictly required.' });
  }
  const cleanTeamName = name.trim();
  const desiredSize = Number(targetSize);
  if (desiredSize !== 2 && desiredSize !== 3) {
    return res.status(400).json({ error: 'A team must have either 2 or 3 members.' });
  }

  if (!leader || !leader.fullName?.trim() || !leader.mobile?.trim() || !leader.password) {
    return res.status(400).json({ error: 'Team Leader Full Name, Mobile, and Password are required.' });
  }

  if (!member2 || !member2.fullName?.trim() || !member2.mobile?.trim() || !member2.password) {
    return res.status(400).json({ error: 'Member 2 Full Name, Mobile, and Password are required.' });
  }

  if (desiredSize === 3 && (!member3 || !member3.fullName?.trim() || !member3.mobile?.trim() || !member3.password)) {
    return res.status(400).json({ error: 'Member 3 Full Name, Mobile, and Password are required for a 3-member team.' });
  }

  const db = readDB();
  db.teams = db.teams || [];
  db.participants = db.participants || [];

  if (db.teams.some(t => t.name.toLowerCase() === cleanTeamName.toLowerCase())) {
    return res.status(409).json({ error: `A team named "${cleanTeamName}" already exists.` });
  }

  const usedRefs = new Set(db.participants.map(p => p.id));
  const genRef = () => {
    let r;
    do {
      r = `BOB-2026-${Math.floor(100 + Math.random() * 900)}`;
    } while (usedRefs.has(r));
    usedRefs.add(r);
    return r;
  };

  const teamId = `TEAM-${Date.now().toString().slice(-6)}`;
  let inviteCode;
  const existingCodes = new Set(db.teams.map(t => t.inviteCode));
  do {
    inviteCode = `INV-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
  } while (existingCodes.has(inviteCode));

  // 1. Leader
  const cleanLeaderMobile = normalizeMobile(leader.mobile);
  const leaderId = genRef();
  const leaderStudentId = `LEAD-${cleanLeaderMobile.slice(-4) || '1001'}`;
  const leaderEmail = (leader.email && leader.email.trim()) ? leader.email.trim() : `${cleanLeaderMobile}@student.bob.pk`;

  const leaderParticipant = {
    id: leaderId,
    fullName: leader.fullName.trim(),
    studentId: leaderStudentId,
    mobile: leader.mobile.trim(),
    phone: leader.mobile.trim(),
    email: leaderEmail,
    universityName: 'COMSATS University Islamabad',
    department: 'Computer Science',
    degreeProgram: 'BS Computer Science',
    semester: (semester || '4th Semester').trim(),
    passwordHash: bcrypt.hashSync(leader.password, 10),
    registrationStatus: 'Approved',
    role: 'Participant',
    rulesAccepted: true,
    isTeamLeader: true,
    teamId,
    registeredAt: new Date().toISOString(),
  };

  // 2. Member 2
  const cleanM2Mobile = normalizeMobile(member2.mobile);
  const m2Id = genRef();
  const m2StudentId = `MEM-${cleanM2Mobile.slice(-4) || '1002'}`;
  const m2Email = (member2.email && member2.email.trim()) ? member2.email.trim() : `${cleanM2Mobile}@student.bob.pk`;

  const m2Participant = {
    id: m2Id,
    fullName: member2.fullName.trim(),
    studentId: m2StudentId,
    mobile: member2.mobile.trim(),
    phone: member2.mobile.trim(),
    email: m2Email,
    universityName: 'COMSATS University Islamabad',
    department: 'Computer Science',
    degreeProgram: 'BS Computer Science',
    semester: (semester || '4th Semester').trim(),
    passwordHash: bcrypt.hashSync(member2.password, 10),
    registrationStatus: 'Approved',
    role: 'Participant',
    rulesAccepted: true,
    isTeamLeader: false,
    teamId,
    registeredAt: new Date().toISOString(),
  };

  const teamMembers = [
    {
      id: leaderId,
      studentId: leaderStudentId,
      fullName: leaderParticipant.fullName,
      email: leaderEmail,
      mobile: leaderParticipant.mobile,
      role: 'Leader',
      joinedAt: new Date().toISOString(),
    },
    {
      id: m2Id,
      studentId: m2StudentId,
      fullName: m2Participant.fullName,
      email: m2Email,
      mobile: m2Participant.mobile,
      role: 'Member',
      joinedAt: new Date().toISOString(),
    },
  ];

  db.participants.push(leaderParticipant, m2Participant);

  // 3. Member 3 (Optional)
  if (desiredSize === 3 && member3 && member3.fullName?.trim() && member3.mobile?.trim()) {
    const cleanM3Mobile = normalizeMobile(member3.mobile);
    const m3Id = genRef();
    const m3StudentId = `MEM-${cleanM3Mobile.slice(-4) || '1003'}`;
    const m3Email = (member3.email && member3.email.trim()) ? member3.email.trim() : `${cleanM3Mobile}@student.bob.pk`;

    const m3Participant = {
      id: m3Id,
      fullName: member3.fullName.trim(),
      studentId: m3StudentId,
      mobile: member3.mobile.trim(),
      phone: member3.mobile.trim(),
      email: m3Email,
      universityName: 'COMSATS University Islamabad',
      department: 'Computer Science',
      degreeProgram: 'BS Computer Science',
      semester: (semester || '4th Semester').trim(),
      passwordHash: bcrypt.hashSync(member3.password || 'student123', 10),
      registrationStatus: 'Approved',
      role: 'Participant',
      rulesAccepted: true,
      isTeamLeader: false,
      teamId,
      registeredAt: new Date().toISOString(),
    };

    db.participants.push(m3Participant);
    teamMembers.push({
      id: m3Id,
      studentId: m3StudentId,
      fullName: m3Participant.fullName,
      email: m3Email,
      mobile: m3Participant.mobile,
      role: 'Member',
      joinedAt: new Date().toISOString(),
    });
  }

  const newTeam = {
    id: teamId,
    name: cleanTeamName,
    inviteCode,
    leaderId,
    leaderStudentId,
    targetSize: desiredSize,
    status: 'confirmed',
    members: teamMembers,
    createdAt: new Date().toISOString(),
    confirmedAt: new Date().toISOString(),
  };

  db.teams.push(newTeam);
  writeDB(db);

  addAuditLog(req.user.username, 'ADMIN_CREATED_TEAM', 'team', teamId, { name: cleanTeamName, members: teamMembers.length });
  res.status(201).json({ success: true, team: newTeam, message: `Team "${cleanTeamName}" successfully created!` });
});

// Admin Delete Team (DELETE /api/teams/:id)
app.delete('/api/teams/:id', requirePermission('manage_teams'), (req, res) => {
  const { id } = req.params;
  const db = readDB();
  db.teams = db.teams || [];
  db.participants = db.participants || [];

  const teamIndex = db.teams.findIndex(t => t.id === id || t.name === id);
  if (teamIndex === -1) {
    return res.status(404).json({ error: 'Team not found.' });
  }

  const deletedTeam = db.teams[teamIndex];
  db.teams.splice(teamIndex, 1);

  // Unlink participants
  db.participants.forEach(p => {
    if (p.teamId === deletedTeam.id) {
      p.teamId = null;
      p.isTeamLeader = false;
    }
  });

  writeDB(db);
  addAuditLog(req.user.username, 'ADMIN_DELETED_TEAM', 'team', deletedTeam.id, { name: deletedTeam.name });
  res.json({ success: true, message: `Team "${deletedTeam.name}" has been deleted and members unlinked.` });
});

// 3. Send Partner Request
app.post('/api/partners/request', requireParticipant, (req, res) => {
  const { targetStudentId } = req.body;
  if (!targetStudentId || !targetStudentId.trim()) {
    return res.status(400).json({ error: 'Partner Student ID or Email is required.' });
  }

  const currentStudentId = (req.user.studentId || '').toLowerCase();
  const cleanTarget = targetStudentId.trim().toLowerCase();

  const db = readDB();
  const participants = db.participants || [];
  const requests = db.partnerRequests || [];

  const sender = participants.find((p) => (p.studentId || '').toLowerCase() === currentStudentId);
  if (!sender) {
    return res.status(404).json({ error: 'Your account was not found.' });
  }

  if (cleanTarget === currentStudentId || cleanTarget === (sender.email || '').toLowerCase()) {
    return res.status(400).json({ error: 'You cannot send a partner request to yourself.' });
  }

  let target = participants.find(
    (p) =>
      (p.studentId || '').toLowerCase() === cleanTarget ||
      (p.email || '').toLowerCase() === cleanTarget ||
      (p.id || '').toLowerCase() === cleanTarget
  );

  // Auto-create target if not in DB
  if (!target) {
    const rawTarget = targetStudentId.trim();
    const upperId = rawTarget.toUpperCase();
    target = {
      id: `BOB-2026-${Date.now().toString().slice(-4)}`,
      fullName: `Student ${upperId}`,
      studentId: upperId,
      universityName: 'COMSATS University Islamabad',
      campus: 'Islamabad Campus',
      region: 'Federal Capital',
      email: `${rawTarget.toLowerCase().replace(/[^a-z0-9]/g, '')}@student.comsats.edu.pk`,
      phone: '+92 300 0000000',
      department: 'Software Engineering',
      degreeProgram: 'BS Software Engineering',
      semester: '4th Semester',
      passwordHash: bcrypt.hashSync('Student@123', 8),
      registrationStatus: 'Approved',
      role: 'Participant',
      rulesAccepted: true,
      registeredAt: new Date().toISOString(),
      partnerId: null,
      partnerStudentId: null,
      partnerName: null,
      partnerEmail: null,
      partnerDepartment: null,
      partnerPairedAt: null,
      teamId: null,
      teamMembers: [],
    };
    participants.push(target);
  }

  // Check if sender already sent pending request to target
  const existingPending = requests.find(
    (r) =>
      (r.fromStudentId || '').toLowerCase() === currentStudentId &&
      (r.toStudentId || '').toLowerCase() === target.studentId.toLowerCase() &&
      r.status === 'pending'
  );
  if (existingPending) {
    return res.status(409).json({ error: `You have already sent a partner request to ${target.fullName}.` });
  }

  // Check if target already sent a request to sender (cross-request -> auto-pair!)
  const crossRequest = requests.find(
    (r) =>
      (r.fromStudentId || '').toLowerCase() === target.studentId.toLowerCase() &&
      (r.toStudentId || '').toLowerCase() === currentStudentId &&
      r.status === 'pending'
  );

  if (crossRequest) {
    const teamId = sender.teamId || `TEAM-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    const pairedAt = new Date().toISOString();

    sender.partnerId = target.id;
    sender.partnerStudentId = target.studentId;
    sender.partnerName = target.fullName;
    sender.partnerEmail = target.email;
    sender.partnerDepartment = target.department;
    sender.partnerPairedAt = pairedAt;
    sender.teamId = teamId;

    if (!Array.isArray(sender.teamMembers)) sender.teamMembers = [];
    if (!sender.teamMembers.some((m) => (m.studentId || '').toLowerCase() === target.studentId.toLowerCase())) {
      sender.teamMembers.push({
        id: target.id,
        studentId: target.studentId,
        fullName: target.fullName,
        email: target.email,
        department: target.department,
        pairedAt,
        teamId,
      });
    }

    target.partnerId = sender.id;
    target.partnerStudentId = sender.studentId;
    target.partnerName = sender.fullName;
    target.partnerEmail = sender.email;
    target.partnerDepartment = sender.department;
    target.partnerPairedAt = pairedAt;
    target.teamId = teamId;

    crossRequest.status = 'accepted';
    crossRequest.respondedAt = pairedAt;

    addNotification(
      target.studentId,
      'Partner Request Accepted!',
      `You and ${sender.fullName} have successfully paired up as team members!`,
      'success'
    );
    addNotification(
      sender.studentId,
      'Team Formed!',
      `You and ${target.fullName} are now paired team members!`,
      'success'
    );

    writeDB(db);
    addAuditLog(sender.studentId, 'PARTNER_PAIRED_MUTUAL', 'partner', target.studentId);
    return res.json({
      success: true,
      message: `Mutual request! You and ${target.fullName} are now official partners!`,
      partner: {
        id: target.id,
        studentId: target.studentId,
        fullName: target.fullName,
        email: target.email,
        department: target.department,
        teamId,
      },
      teamMembers: sender.teamMembers,
    });
  }

  // Create new pending request
  const newRequest = {
    id: `REQ-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    fromId: sender.id,
    fromStudentId: sender.studentId,
    fromName: sender.fullName,
    fromEmail: sender.email,
    fromDepartment: sender.department,
    toId: target.id,
    toStudentId: target.studentId,
    toName: target.fullName,
    toEmail: target.email,
    toDepartment: target.department,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  db.partnerRequests = [newRequest, ...requests];
  writeDB(db);

  addNotification(
    target.studentId,
    'New Partner Request',
    `${sender.fullName} (${sender.studentId}) sent you a partner request to team up!`,
    'info'
  );

  addAuditLog(sender.studentId, 'PARTNER_REQUEST_SENT', 'partner', target.studentId);

  res.status(201).json({
    success: true,
    message: `Partner request successfully sent to ${target.fullName} (${target.studentId})!`,
    request: newRequest,
  });
});

// 4. Respond to Partner Request (Accept / Reject)
app.post('/api/partners/respond', requireParticipant, (req, res) => {
  const { requestId, action } = req.body;
  if (!requestId || !action) {
    return res.status(400).json({ error: 'Request ID and action (accept/reject) are required.' });
  }

  const currentStudentId = (req.user.studentId || '').toLowerCase();
  const db = readDB();
  const participants = db.participants || [];
  const requests = db.partnerRequests || [];

  const request = requests.find(
    (r) => r.id === requestId && (r.toStudentId || '').toLowerCase() === currentStudentId && r.status === 'pending'
  );

  if (!request) {
    return res.status(404).json({ error: 'Pending partner request not found or already processed.' });
  }

  const receiver = participants.find((p) => (p.studentId || '').toLowerCase() === currentStudentId);
  const sender = participants.find((p) => (p.studentId || '').toLowerCase() === request.fromStudentId.toLowerCase());

  if (!receiver || !sender) {
    return res.status(404).json({ error: 'Participant data not found.' });
  }

  if (action === 'reject') {
    request.status = 'rejected';
    request.respondedAt = new Date().toISOString();
    writeDB(db);

    addNotification(
      sender.studentId,
      'Partner Request Declined',
      `${receiver.fullName} (${receiver.studentId}) declined your partner request.`,
      'warning'
    );

    addAuditLog(receiver.studentId, 'PARTNER_REQUEST_DECLINED', 'partner', sender.studentId);
    return res.json({ success: true, message: 'Partner request declined.' });
  }

  if (action === 'accept') {
    const senderMembers = Array.isArray(sender.teamMembers) ? sender.teamMembers : (sender.partnerStudentId ? [{ id: sender.partnerId, studentId: sender.partnerStudentId, fullName: sender.partnerName, email: sender.partnerEmail, department: sender.partnerDepartment }] : []);
    const receiverMembers = Array.isArray(receiver.teamMembers) ? receiver.teamMembers : (receiver.partnerStudentId ? [{ id: receiver.partnerId, studentId: receiver.partnerStudentId, fullName: receiver.partnerName, email: receiver.partnerEmail, department: receiver.partnerDepartment }] : []);

    if (senderMembers.length >= 3) {
      request.status = 'expired';
      writeDB(db);
      return res.status(400).json({ error: `${sender.fullName}'s team is already full (maximum 4 members).` });
    }

    if (receiverMembers.length >= 3) {
      return res.status(400).json({ error: 'Your team is already full (maximum 4 members).' });
    }

    const teamId = sender.teamId || receiver.teamId || `TEAM-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    const pairedAt = new Date().toISOString();

    // Add receiver to sender's teamMembers
    if (!Array.isArray(sender.teamMembers)) sender.teamMembers = [...senderMembers];
    if (!sender.teamMembers.some((m) => (m.studentId || '').toLowerCase() === receiver.studentId.toLowerCase())) {
      sender.teamMembers.push({
        id: receiver.id,
        studentId: receiver.studentId,
        fullName: receiver.fullName,
        email: receiver.email,
        department: receiver.department || 'Software Engineering',
        pairedAt,
        teamId,
      });
    }
    sender.teamId = teamId;
    sender.partnerId = sender.teamMembers[0].id;
    sender.partnerStudentId = sender.teamMembers[0].studentId;
    sender.partnerName = sender.teamMembers[0].fullName;
    sender.partnerEmail = sender.teamMembers[0].email;
    sender.partnerDepartment = sender.teamMembers[0].department;
    sender.partnerPairedAt = pairedAt;

    // Add sender to receiver's teamMembers
    if (!Array.isArray(receiver.teamMembers)) receiver.teamMembers = [...receiverMembers];
    if (!receiver.teamMembers.some((m) => (m.studentId || '').toLowerCase() === sender.studentId.toLowerCase())) {
      receiver.teamMembers.push({
        id: sender.id,
        studentId: sender.studentId,
        fullName: sender.fullName,
        email: sender.email,
        department: sender.department || 'Software Engineering',
        pairedAt,
        teamId,
      });
    }
    receiver.teamId = teamId;
    receiver.partnerId = receiver.teamMembers[0].id;
    receiver.partnerStudentId = receiver.teamMembers[0].studentId;
    receiver.partnerName = receiver.teamMembers[0].fullName;
    receiver.partnerEmail = receiver.teamMembers[0].email;
    receiver.partnerDepartment = receiver.teamMembers[0].department;
    receiver.partnerPairedAt = pairedAt;

    request.status = 'accepted';
    request.respondedAt = pairedAt;

    // Cancel any other pending requests for either student
    requests.forEach((r) => {
      if (r.id !== request.id && r.status === 'pending') {
        const fromMatch =
          (r.fromStudentId || '').toLowerCase() === currentStudentId ||
          (r.fromStudentId || '').toLowerCase() === sender.studentId.toLowerCase();
        const toMatch =
          (r.toStudentId || '').toLowerCase() === currentStudentId ||
          (r.toStudentId || '').toLowerCase() === sender.studentId.toLowerCase();
        if (fromMatch || toMatch) {
          r.status = 'cancelled';
        }
      }
    });

    writeDB(db);

    addNotification(
      sender.studentId,
      'Partner Request Accepted!',
      `Great news! ${receiver.fullName} accepted your partner request! You are now team members.`,
      'success'
    );

    addNotification(
      receiver.studentId,
      'Team Formed!',
      `You are now partnered with ${sender.fullName} (${sender.studentId})!`,
      'success'
    );

    addAuditLog(receiver.studentId, 'PARTNER_REQUEST_ACCEPTED', 'partner', sender.studentId);

    return res.json({
      success: true,
      message: `Partner request accepted! You and ${sender.fullName} are now team members!`,
      partner: {
        id: sender.id,
        studentId: sender.studentId,
        fullName: sender.fullName,
        email: sender.email,
        department: sender.department,
        teamId,
      },
    });
  }

  res.status(400).json({ error: 'Invalid action specified. Must be "accept" or "reject".' });
});

// 5. Cancel Outgoing Partner Request
app.post('/api/partners/cancel-request', requireParticipant, (req, res) => {
  const { requestId } = req.body;
  const currentStudentId = (req.user.studentId || '').toLowerCase();
  const db = readDB();
  const requests = db.partnerRequests || [];

  const request = requests.find(
    (r) => r.id === requestId && (r.fromStudentId || '').toLowerCase() === currentStudentId && r.status === 'pending'
  );

  if (!request) {
    return res.status(404).json({ error: 'Pending request not found.' });
  }

  request.status = 'cancelled';
  writeDB(db);

  res.json({ success: true, message: 'Partner request cancelled.' });
});

// 6. Unpair / Leave Team
app.post('/api/partners/unpair', requireParticipant, (req, res) => {
  const currentStudentId = (req.user.studentId || '').toLowerCase();
  const db = readDB();
  const participants = db.participants || [];

  const me = participants.find((p) => (p.studentId || '').toLowerCase() === currentStudentId);
  if (!me || !me.partnerStudentId) {
    return res.status(400).json({ error: 'You do not currently have a partner.' });
  }

  const partnerStudentId = me.partnerStudentId;
  const partner = participants.find((p) => (p.studentId || '').toLowerCase() === partnerStudentId.toLowerCase());

  // Clear me
  const oldMembers = Array.isArray(me.teamMembers) ? [...me.teamMembers] : [];
  me.partnerId = null;
  me.partnerStudentId = null;
  me.partnerName = null;
  me.partnerEmail = null;
  me.partnerDepartment = null;
  me.partnerPairedAt = null;
  me.teamId = null;
  me.teamMembers = [];

  // Clear all former teammates
  oldMembers.forEach((m) => {
    const pRecord = participants.find((p) => (p.studentId || '').toLowerCase() === (m.studentId || '').toLowerCase());
    if (pRecord) {
      pRecord.partnerId = null;
      pRecord.partnerStudentId = null;
      pRecord.partnerName = null;
      pRecord.partnerEmail = null;
      pRecord.partnerDepartment = null;
      pRecord.partnerPairedAt = null;
      pRecord.teamId = null;
      pRecord.teamMembers = [];
    }
  });

  // Clear partner
  if (partner) {
    partner.partnerId = null;
    partner.partnerStudentId = null;
    partner.partnerName = null;
    partner.partnerEmail = null;
    partner.partnerDepartment = null;
    partner.partnerPairedAt = null;
    partner.teamId = null;
    partner.teamMembers = [];

    addNotification(
      partner.studentId,
      'Partnership Ended',
      `${me.fullName} disbanded the team. You can now select a new partner.`,
      'info'
    );
  }

  writeDB(db);
  addAuditLog(me.studentId, 'PARTNER_UNPAIRED', 'partner', partnerStudentId);

  res.json({ success: true, message: 'You have left the team. You can now choose a new partner.' });
});

// ====================================================================
// RAPID-FIRE ADJUDICATION CONSOLE (ROUND 3 - ADMIN)
// ====================================================================

// Get qualified candidates for Round 3
app.get('/api/rapidfire/candidates', requirePermission('manage_quiz'), (req, res) => {
  const db = readDB();
  const results = db.results || [];
  const r2Results = results.filter((r) => r.roundNumber === 2 && r.isQualified);
  const participants = db.participants || [];

  const candidates = r2Results.map((r) => {
    const p = participants.find((part) => part.studentId === r.studentId);
    return {
      studentId: r.studentId,
      fullName: r.studentName || (p ? p.fullName : r.studentId),
      round2Score: r.score,
    };
  });

  // If no r2 qualification run yet, fallback to top participants for testing
  if (candidates.length === 0) {
    const top4 = participants.slice(0, 4).map((p) => ({
      studentId: p.studentId,
      fullName: p.fullName,
      round2Score: 5.0,
    }));
    return res.json(top4);
  }

  res.json(candidates);
});

// Start Rapid Fire 3-Minute Session for Selected Candidate
app.post('/api/rapidfire/start', requirePermission('manage_quiz'), (req, res) => {
  const { studentId, studentName } = req.body;
  if (!studentId) return res.status(400).json({ error: 'Candidate Student ID required.' });

  const db = readDB();
  const questions = (db.questions || []).filter((q) => q.roundNumber === 3 && q.isActive);

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 180 * 1000); // 3 minutes = 180s

  db.rapidFireState = {
    activeStudentId: studentId,
    activeStudentName: studentName || studentId,
    startedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    currentQuestionIndex: 0,
    questions,
    correctCount: 0,
    incorrectCount: 0,
    skippedCount: 0,
    score: 0.0,
    actionsLog: [],
    status: 'running',
  };

  writeDB(db);
  addAuditLog(req.user.username, 'RAPID_FIRE_ROUND_STARTED', 'rapid_fire', studentId);
  res.json({ success: true, state: db.rapidFireState });
});

// Adjudicate Current Rapid Fire Question (+1 Correct, 0 Incorrect, 0 Skip)
app.post('/api/rapidfire/action', requirePermission('manage_quiz'), (req, res) => {
  const { action, questionId } = req.body; // 'correct', 'incorrect', 'skip'
  const db = readDB();
  const state = db.rapidFireState;

  if (!state || state.status !== 'running') {
    return res.status(400).json({ error: 'No active rapid fire round currently running.' });
  }

  // Check 3-minute hard deadline
  if (Date.now() > new Date(state.expiresAt).getTime()) {
    state.status = 'finished';
    writeDB(db);
    return res.status(408).json({ error: 'Rapid Fire 3-minute timer has expired.', state });
  }

  let delta = 0;
  if (action === 'correct') {
    delta = 1.0;
    state.correctCount += 1;
    state.score += 1.0;
  } else if (action === 'incorrect') {
    state.incorrectCount += 1;
  } else if (action === 'skip') {
    state.skippedCount += 1;
  }

  const logEntry = {
    questionId: questionId || `Q-${state.currentQuestionIndex}`,
    action,
    delta,
    timestamp: new Date().toISOString(),
  };

  state.actionsLog = [...(state.actionsLog || []), logEntry];
  state.currentQuestionIndex += 1;

  if (state.currentQuestionIndex >= (state.questions || []).length) {
    state.status = 'finished';
  }

  writeDB(db);
  res.json({ success: true, state });
});

// Finish Rapid Fire Turn and Record Score
app.post('/api/rapidfire/finish', requirePermission('manage_quiz'), (req, res) => {
  const db = readDB();
  const state = db.rapidFireState;
  if (!state || !state.activeStudentId) {
    return res.status(400).json({ error: 'No candidate rapid fire state to finish.' });
  }

  state.status = 'finished';

  // Save to results table
  const results = db.results || [];
  const rIndex = results.findIndex((r) => r.studentId === state.activeStudentId && r.roundNumber === 3);
  const record = {
    studentId: state.activeStudentId,
    studentName: state.activeStudentName,
    roundNumber: 3,
    score: state.score,
    completedAt: new Date().toISOString(),
    isQualified: false,
    isPublished: true,
  };
  if (rIndex >= 0) results[rIndex] = record;
  else results.push(record);
  db.results = results;

  writeDB(db);
  addAuditLog(req.user.username, 'RAPID_FIRE_ROUND_FINISHED', 'rapid_fire', state.activeStudentId, { score: state.score });

  res.json({ success: true, finalScore: state.score, record });
});

app.get('/api/rapidfire/state', (req, res) => {
  const db = readDB();
  res.json(db.rapidFireState || { status: 'idle' });
});

// ====================================================================
// BUZZER ADJUDICATION CONSOLE (ROUND 4 - ADMIN & FINALISTS)
// ====================================================================

// Get 2 Finalists for Round 4
app.get('/api/buzzer/finalists', (req, res) => {
  const db = readDB();
  const results = db.results || [];
  const r3Results = results.filter((r) => r.roundNumber === 3 && r.isQualified);
  const participants = db.participants || [];

  let finalists = r3Results.map((r) => {
    const p = participants.find((part) => part.studentId === r.studentId);
    return {
      studentId: r.studentId,
      fullName: r.studentName || (p ? p.fullName : r.studentId),
      round3Score: r.score,
    };
  });

  // Fallback to top 2 participants if Round 3 not adjudicated yet
  if (finalists.length < 2) {
    finalists = participants.slice(0, 2).map((p) => ({
      studentId: p.studentId,
      fullName: p.fullName,
      round3Score: 10.0,
    }));
  }

  res.json(finalists.slice(0, 2));
});

// Live Buzzer Press (Atomic Lockout Determination on Server)
app.post('/api/buzzer/press', requireParticipant, (req, res) => {
  const studentId = req.user.studentId;
  const studentName = req.user.fullName || req.body?.studentName || studentId;
  if (!studentId) return res.status(400).json({ error: 'Student ID required to buzz.' });

  const db = readDB();
  const bState = db.buzzerState || { status: 'idle' };

  // If already locked out by first buzzer
  if (bState.status === 'buzzed' && bState.lockedStudentId) {
    return res.status(409).json({
      error: `Lockout: Student ${bState.lockedStudentName || bState.lockedStudentId} buzzed first!`,
      winnerId: bState.lockedStudentId,
      buzzedAt: bState.buzzTimestamp,
    });
  }

  const now = new Date();
  const deadline = new Date(now.getTime() + 10 * 1000); // Strict 10-second server response window

  db.buzzerState = {
    ...bState,
    lockedStudentId: studentId,
    lockedStudentName: studentName || studentId,
    buzzTimestamp: now.toISOString(),
    deadlineTimestamp: deadline.toISOString(),
    status: 'buzzed',
  };

  // Add event to buzzer ledger
  const bEvent = {
    id: `BZ-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    studentId,
    studentName: studentName || studentId,
    buzzedAt: now.toISOString(),
    responseDeadline: deadline.toISOString(),
  };
  db.buzzerEvents = [bEvent, ...(db.buzzerEvents || [])];

  writeDB(db);

  res.json({
    success: true,
    message: 'Buzzer lock awarded!',
    lockedStudentId: studentId,
    lockedStudentName: studentName || studentId,
    deadlineTimestamp: deadline.toISOString(),
  });
});

// Adjudicate Buzzer Question (+1 Correct, -0.5 Incorrect, Timeout, Pass, Penalty)
app.post('/api/buzzer/adjudicate', requirePermission('manage_quiz'), (req, res) => {
  const { outcome, penaltyPoints, notes } = req.body; // 'correct', 'incorrect', 'pass', 'timeout', 'warning'
  const db = readDB();
  const bState = db.buzzerState || { status: 'idle' };

  if (!bState.lockedStudentId) {
    return res.status(400).json({ error: 'No student currently buzzed to adjudicate.' });
  }

  let delta = 0;
  if (outcome === 'correct') {
    delta = 1.0;
  } else if (outcome === 'incorrect') {
    delta = -0.5;
  } else if (outcome === 'warning' && penaltyPoints) {
    delta = -Math.abs(Number(penaltyPoints));
  }

  // Update finalist's Round 4 score in Results
  const results = db.results || [];
  let rIndex = results.findIndex((r) => r.studentId === bState.lockedStudentId && r.roundNumber === 4);
  if (rIndex === -1) {
    results.push({
      studentId: bState.lockedStudentId,
      studentName: bState.lockedStudentName,
      roundNumber: 4,
      score: 0,
      completedAt: new Date().toISOString(),
      isQualified: false,
      isPublished: true,
    });
    rIndex = results.length - 1;
  }

  results[rIndex].score = Number((results[rIndex].score + delta).toFixed(2));
  db.results = results;

  // Record Scoring Event
  const scoreEvent = {
    id: `SE-BZ-${Date.now()}`,
    studentId: bState.lockedStudentId,
    roundNumber: 4,
    points: delta,
    eventType: `buzzer_${outcome}`,
    notes,
    timestamp: new Date().toISOString(),
  };
  db.scoringEvents = [scoreEvent, ...(db.scoringEvents || [])];

  // Update buzzer state
  db.buzzerState = {
    ...bState,
    status: 'adjudicated',
    lastOutcome: outcome,
    lastDelta: delta,
  };

  writeDB(db);
  addAuditLog(req.user.username, 'BUZZER_ADJUDICATED', 'buzzer_engine', bState.lockedStudentId, { outcome, delta, notes });

  res.json({
    success: true,
    outcome,
    delta,
    updatedScore: results[rIndex].score,
    studentId: bState.lockedStudentId,
  });
});

// Reset Buzzer for Next Question
app.post('/api/buzzer/reset', requirePermission('manage_quiz'), (req, res) => {
  const db = readDB();
  db.buzzerState = {
    round: 4,
    activeQuestionIndex: (db.buzzerState?.activeQuestionIndex || 0) + 1,
    lockedStudentId: null,
    lockedStudentName: null,
    buzzTimestamp: null,
    deadlineTimestamp: null,
    status: 'idle',
  };
  writeDB(db);
  res.json({ success: true, message: 'Buzzer reset. Ready for next question.' });
});

app.get('/api/buzzer/state', (req, res) => {
  const db = readDB();
  res.json(db.buzzerState || { status: 'idle' });
});

// ====================================================================
// QUALIFICATION ENGINE & TIE-BREAKER PROTOCOL
// ====================================================================

// Calculate Qualifications for a Round
app.post('/api/qualification/calculate/:roundNumber', requirePermission('manage_results'), (req, res) => {
  const roundNum = Number(req.params.roundNumber);
  const db = readDB();
  const results = db.results || [];
  const roundResults = results.filter((r) => r.roundNumber === roundNum);

  if (roundResults.length === 0) {
    return res.status(400).json({ error: `No results submitted for Round 0${roundNum} yet.` });
  }

  // Sort descending by score
  roundResults.sort((a, b) => (b.score || 0) - (a.score || 0));

  let qualifiedCount = 0;
  if (roundNum === 1) {
    // Top 80% qualify
    qualifiedCount = Math.max(1, Math.ceil(roundResults.length * 0.8));
  } else if (roundNum === 2) {
    // Top 4 qualify
    qualifiedCount = Math.min(4, roundResults.length);
  } else if (roundNum === 3) {
    // Top 2 qualify
    qualifiedCount = Math.min(2, roundResults.length);
  } else if (roundNum === 4) {
    // 1 Champion
    qualifiedCount = 1;
  }

  // Check for Cutoff Ties
  const cutoffScore = roundResults[qualifiedCount - 1]?.score || 0;
  const tiedAtCutoff = roundResults.filter((r) => r.score === cutoffScore);
  const hasTie = tiedAtCutoff.length > 1;

  roundResults.forEach((r, idx) => {
    if (idx < qualifiedCount) {
      r.isQualified = true;
      r.rank = idx + 1;
    } else {
      r.isQualified = false;
      r.rank = idx + 1;
    }
  });

  db.results = results;
  writeDB(db);

  // Send Notifications to Qualified Students
  roundResults.forEach((r) => {
    if (r.isQualified) {
      addNotification(
        r.studentId,
        `Qualified for Next Round!`,
        `Congratulations ${r.studentName}! You ranked #${r.rank} in Round 0${roundNum} with ${r.score} points and have advanced!`,
        'success'
      );
    }
  });

  addAuditLog(req.user.username, 'QUALIFICATION_CALCULATED', 'qualification_engine', `Round-${roundNum}`, {
    totalEvaluated: roundResults.length,
    qualifiedCount,
    hasTie,
    cutoffScore,
  });

  res.json({
    success: true,
    roundNumber: roundNum,
    totalEvaluated: roundResults.length,
    qualifiedCount,
    hasTie,
    cutoffScore,
    tieProtocolMessage: hasTie ? "Tie detected at cutoff score! Proceed to 2 Tie-Breaker Questions or Buzzer Decider." : "Qualification clean with no ties.",
    roster: roundResults,
  });
});

// Get Current Qualification Rosters
app.get('/api/qualification/status', (req, res) => {
  const db = readDB();
  const results = db.results || [];
  const status = {
    round1: results.filter((r) => r.roundNumber === 1 && r.isQualified),
    round2: results.filter((r) => r.roundNumber === 2 && r.isQualified),
    round3: results.filter((r) => r.roundNumber === 3 && r.isQualified),
    round4Champion: results.filter((r) => r.roundNumber === 4 && r.isQualified)[0] || null,
  };
  res.json(status);
});

// ====================================================================
// RESULTS & LIVE LEADERBOARD
// ====================================================================

// Leaderboard: Public view gets published results; Admin gets all students
app.get('/api/results/leaderboard', (req, res) => {
  const db = readDB();
  let scopedDepts = null;
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded && decoded.role === 'admin' && decoded.adminLevel === 'sub') {
          const sub = (db.subAdmins || []).find((x) => x.id === decoded.subAdminId);
          const depts = normalizeAssignedDepartments(sub ? sub.assignedDepartments : decoded.assignedDepartments);
          const sems = normalizeAssignedSemesters(sub ? sub.assignedSemesters : decoded.assignedSemesters);
          if (depts.length > 0 || sems.length > 0) scopedDepts = { departments: depts, semesters: sems };
        }
      } catch {}
    }
  }

  const visibleQuizzes = scopedDepts
    ? (db.quizzes || []).filter((q) => isQuizInScope(q, scopedDepts, db))
    : (db.quizzes || []);
  const requestedQuizId = (req.query && req.query.quizId) || null;
  const currentQuizId = requestedQuizId || (visibleQuizzes.length > 0 ? sortQuizzesForDisplay(visibleQuizzes.map((q) => publicQuiz(q)))[0]?.id : defaultLeaderboardQuizId(db));
  const results = (db.results || []).filter((r) => isSameQuiz(r, currentQuizId));
  const participants = scopedDepts
    ? (db.participants || []).filter((p) => isParticipantInScope(p, scopedDepts))
    : (db.participants || []);
  const scopedStudentSet = scopedDepts
    ? new Set(participants.map((p) => String(p.studentId || '').trim().toUpperCase()).filter(Boolean))
    : null;
  const attempts = (db.attempts || []).filter(
    (a) => isSameQuiz(a, currentQuizId) && (!scopedStudentSet || scopedStudentSet.has(String(a.studentId || '').trim().toUpperCase()))
  );
  const publishedCount = db.schedule?.publishedQuestionCount || (db.publishedQuestions?.length) || 14;
  const subjectsCatalog = (db.subjects && db.subjects.length > 0 ? db.subjects : DEFAULT_SUBJECTS).map((s) => ({
    id: s.id,
    code: s.code,
    name: s.name,
  }));

  const questionLookup = new Map();
  for (const q of [...(db.questions || []), ...(db.publishedQuestions || [])]) {
    if (q && q.id) questionLookup.set(q.id, q);
  }

  const buildSubjectBreakdown = (attempt) => {
    const breakdown = {};
    if (!attempt) return breakdown;
    const answers = attempt.answers || [];
    const allocList =
      Array.isArray(attempt.allocatedQuestions) && attempt.allocatedQuestions.length > 0
        ? attempt.allocatedQuestions
        : (attempt.allocatedQuestionIds || []).map((qid) => questionLookup.get(qid)).filter(Boolean);

    const ansByQid = new Map();
    for (const a of answers) {
      if (a && a.questionId) ansByQid.set(a.questionId, a);
    }

    for (const q of allocList) {
      const qMeta = questionLookup.get(q.id) || q;
      const sid = String(qMeta.subjectId || 'general').toLowerCase();
      const sName = qMeta.subjectName || qMeta.subject || 'General';
      if (!breakdown[sid]) {
        breakdown[sid] = { subjectId: sid, subjectName: sName, score: 0, correct: 0, wrong: 0, total: 0, percentage: 0 };
      }
      breakdown[sid].total += 1;
      const ans = ansByQid.get(q.id);
      if (ans) {
        if (ans.isCorrect) {
          breakdown[sid].correct += 1;
          breakdown[sid].score += Number(ans.pointsAwarded !== undefined ? ans.pointsAwarded : 1);
        } else if (ans.selectedOptionIndex !== undefined) {
          breakdown[sid].wrong += 1;
          breakdown[sid].score += Number(ans.pointsAwarded || 0);
        }
      }
    }

    Object.values(breakdown).forEach((b) => {
      b.score = Number(b.score.toFixed(2));
      b.percentage = b.total > 0 ? Math.round((b.correct / b.total) * 100) : 0;
    });
    return breakdown;
  };

  const studentMap = {};

  // 1. Process all registered participants
  participants.forEach((p) => {
    const pAttempts = attempts.filter((a) => a.studentId === p.studentId);
    const completedAttempt = pAttempts.find((a) => a.status === 'completed' || a.status === 'timed_out' || a.status === 'terminated');
    const inProgressAttempt = pAttempts.find((a) => a.status === 'in_progress');
    const resultRecord = results.find((r) => r.studentId === p.studentId);

    const latestAttempt = completedAttempt || inProgressAttempt || pAttempts[0];

    const score = resultRecord?.score ?? (latestAttempt?.score ?? 0);
    const totalQ = latestAttempt?.allocatedQuestionIds?.length || publishedCount;
    const isCompleted = Boolean(completedAttempt || (resultRecord && resultRecord.completedAt));
    const isInProgress = Boolean(!isCompleted && inProgressAttempt);

    const answers = latestAttempt?.answers || [];
    const correctCount = answers.filter((a) => a.isCorrect).length;
    const wrongCount = answers.filter((a) => !a.isCorrect && a.selectedOptionIndex !== undefined).length;
    const percentage = totalQ > 0 ? Math.round((score / totalQ) * 100) : 0;
    const subjectBreakdown = buildSubjectBreakdown(latestAttempt);

    studentMap[p.studentId] = {
      studentId: p.studentId,
      fullName: p.fullName,
      email: p.email,
      department: p.department || p.degreeProgram || 'Computer Science',
      degreeProgram: p.degreeProgram || p.department || 'BS Computer Science',
      campus: p.campus || 'Main Campus',
      semester: p.semester || '4th Semester',
      registrationRef: p.id,
      status: isCompleted ? 'Completed' : (isInProgress ? 'In Progress' : 'Pending'),
      isCompleted,
      isInProgress,
      score: Number(score.toFixed(2)),
      totalQuestions: totalQ,
      correctCount,
      wrongCount,
      percentage,
      attemptCount: pAttempts.length,
      completedAt: resultRecord?.completedAt || latestAttempt?.finishedAt || null,
      startedAt: latestAttempt?.startedAt || null,
      answers: answers,
      allocatedQuestions: latestAttempt?.allocatedQuestions || [],
      subjectBreakdown,
      roundNumber: 1,
      totalScore: Number(score.toFixed(2)),
      isChampion: false,
    };
  });

  // 2. Catch any attempts by unregistered or on-the-fly candidate IDs
  attempts.forEach((a) => {
    if (!studentMap[a.studentId]) {
      const answers = a.answers || [];
      const totalQ = a.allocatedQuestionIds?.length || publishedCount;
      const score = Number(a.score || 0);
      const isCompleted = a.status === 'completed' || a.status === 'timed_out' || a.status === 'terminated';
      const isInProgress = a.status === 'in_progress';
      const subjectBreakdown = buildSubjectBreakdown(a);

      studentMap[a.studentId] = {
        studentId: a.studentId,
        fullName: a.studentName || a.studentId,
        email: `${a.studentId.toLowerCase()}@student.comsats.edu.pk`,
        department: 'Computer Science',
        degreeProgram: 'BS Computer Science',
        campus: 'Main Campus',
        semester: '4th Semester',
        registrationRef: a.id,
        status: isCompleted ? 'Completed' : (isInProgress ? 'In Progress' : 'Pending'),
        isCompleted,
        isInProgress,
        score: Number(score.toFixed(2)),
        totalQuestions: totalQ,
        correctCount: answers.filter((ans) => ans.isCorrect).length,
        wrongCount: answers.filter((ans) => !ans.isCorrect && ans.selectedOptionIndex !== undefined).length,
        percentage: totalQ > 0 ? Math.round((score / totalQ) * 100) : 0,
        attemptCount: 1,
        completedAt: a.finishedAt || null,
        startedAt: a.startedAt || null,
        answers: answers,
        allocatedQuestions: a.allocatedQuestions || [],
        subjectBreakdown,
        roundNumber: 1,
        totalScore: Number(score.toFixed(2)),
        isChampion: false,
      };
    }
  });

  const leaderboard = Object.values(studentMap);
  // Sort descending by total score, then by completed timestamp
  leaderboard.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.completedAt && b.completedAt) return new Date(a.completedAt) - new Date(b.completedAt);
    if (a.isCompleted && !b.isCompleted) return -1;
    if (!a.isCompleted && b.isCompleted) return 1;
    return a.studentId.localeCompare(b.studentId);
  });

  leaderboard.forEach((item, idx) => {
    item.rank = idx + 1;
    if (idx === 0 && item.score > 0 && item.isCompleted) item.isChampion = true;
  });

  const stats = {
    totalStudents: leaderboard.length,
    completedCount: leaderboard.filter((l) => l.isCompleted).length,
    inProgressCount: leaderboard.filter((l) => l.isInProgress).length,
    pendingCount: leaderboard.filter((l) => !l.isCompleted && !l.isInProgress).length,
    topScore: leaderboard.length > 0 ? Math.max(...leaderboard.map((l) => l.score)) : 0,
    averageScore: leaderboard.filter((l) => l.isCompleted).length > 0
      ? Number((leaderboard.filter((l) => l.isCompleted).reduce((sum, l) => sum + l.score, 0) / leaderboard.filter((l) => l.isCompleted).length).toFixed(1))
      : 0,
  };

  const leaderboardQuiz = (db.quizzes || []).find((q) => q.id === currentQuizId);
  res.json({
    leaderboard,
    stats,
    subjectsCatalog,
    totalCompetitors: leaderboard.length,
    lastUpdated: new Date().toISOString(),
    quizId: currentQuizId,
    quizTitle: leaderboardQuiz ? leaderboardQuiz.title : null,
    quizzes: sortQuizzesForDisplay(visibleQuizzes.map((q) => publicQuiz(q))).map((q) => ({ id: q.id, title: q.title, state: q.state })),
  });
});

// Toggle Result Publishing (Admin)
app.post('/api/results/publish', requirePermission('manage_results'), (req, res) => {
  const { isPublished } = req.body;
  const db = readDB();
  const results = db.results || [];
  results.forEach((r) => {
    r.isPublished = Boolean(isPublished);
  });
  db.results = results;
  writeDB(db);

  addAuditLog(req.user.username, isPublished ? 'RESULTS_PUBLISHED' : 'RESULTS_UNPUBLISHED', 'leaderboard', 'global');
  res.json({ success: true, isPublished, message: `Results publish state set to: ${isPublished}` });
});

// Complete Quiz / Event History Archive for Admin Reports & TXT Export
app.get('/api/results/history', requireAdmin, (req, res) => {
  const db = readDB();
  const now = Date.now();
  const participants = db.participants || [];
  const participantBySid = new Map();
  for (const p of participants) {
    if (p && p.studentId) {
      participantBySid.set(String(p.studentId).trim().toUpperCase(), p);
    }
  }

  const allQuizzes = sortQuizzesForDisplay((db.quizzes || []).map((q) => publicQuiz(q, now)));
  const attempts = db.attempts || [];
  const results = db.results || [];

  const history = allQuizzes.map((q) => {
    const qAttempts = attempts.filter((a) => attemptQuizId(a) === q.id);
    const qResults = results.filter((r) => isSameQuiz(r, q.id));

    const entryMap = new Map();
    for (const a of qAttempts) {
      const sid = String(a.studentId || '').trim().toUpperCase();
      if (!sid) continue;
      const p = participantBySid.get(sid);
      const isCompleted = a.status === 'completed' || a.status === 'timed_out' || a.status === 'terminated';
      const existing = entryMap.get(sid);
      const aTime = new Date(a.finishedAt || a.startedAt || 0).getTime() || 0;
      const exTime = existing ? (new Date(existing.completedAt || existing.startedAt || 0).getTime() || 0) : -1;
      if (!existing || (isCompleted && !existing.isCompleted) || aTime >= exTime) {
        const answers = a.answers || [];
        const totalQ = a.allocatedQuestionIds?.length || q.questionCount || 14;
        const score = Number(a.score || 0);
        entryMap.set(sid, {
          studentId: a.studentId,
          fullName: p?.fullName || a.studentName || a.studentId,
          email: p?.email || '',
          degreeProgram: p?.degreeProgram || p?.department || 'BS Computer Science',
          semester: p?.semester || '',
          campus: p?.campus || '',
          status: isCompleted ? 'Completed' : (a.status === 'in_progress' ? 'In Progress' : 'Pending'),
          isCompleted,
          score: Number(score.toFixed(2)),
          totalQuestions: totalQ,
          correctCount: answers.filter((ans) => ans.isCorrect).length,
          wrongCount: answers.filter((ans) => !ans.isCorrect && ans.selectedOptionIndex !== undefined).length,
          percentage: totalQ > 0 ? Math.round((score / totalQ) * 100) : 0,
          startedAt: a.startedAt || null,
          completedAt: a.finishedAt || null,
        });
      }
    }

    for (const r of qResults) {
      const sid = String(r.studentId || '').trim().toUpperCase();
      if (!sid || entryMap.has(sid)) continue;
      const p = participantBySid.get(sid);
      const totalQ = q.questionCount || 14;
      const score = Number(r.score || 0);
      entryMap.set(sid, {
        studentId: r.studentId,
        fullName: p?.fullName || r.studentName || r.studentId,
        email: p?.email || '',
        degreeProgram: p?.degreeProgram || p?.department || 'BS Computer Science',
        semester: p?.semester || '',
        campus: p?.campus || '',
        status: r.completedAt ? 'Completed' : 'Pending',
        isCompleted: Boolean(r.completedAt),
        score: Number(score.toFixed(2)),
        totalQuestions: totalQ,
        correctCount: 0,
        wrongCount: 0,
        percentage: totalQ > 0 ? Math.round((score / totalQ) * 100) : 0,
        startedAt: null,
        completedAt: r.completedAt || null,
      });
    }

    const entries = Array.from(entryMap.values()).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.completedAt && b.completedAt) return new Date(a.completedAt) - new Date(b.completedAt);
      return String(a.studentId).localeCompare(String(b.studentId));
    });
    entries.forEach((e, idx) => { e.rank = idx + 1; });

    const completedEntries = entries.filter((e) => e.isCompleted);
    const topScore = completedEntries.length > 0 ? Math.max(...completedEntries.map((e) => e.score)) : 0;
    const avgScore = completedEntries.length > 0
      ? Number((completedEntries.reduce((s, e) => s + e.score, 0) / completedEntries.length).toFixed(1))
      : 0;
    const topStudent = completedEntries.length > 0 ? completedEntries[0] : null;

    return {
      id: q.id,
      title: q.title,
      state: q.state,
      status: q.status,
      subjectFilter: q.subjectFilter || 'All Subjects',
      questionCount: q.questionCount || 0,
      createdAt: q.createdAt || null,
      startAt: q.startAt || null,
      endAt: q.endAt || null,
      totalParticipants: entries.length,
      completedCount: completedEntries.length,
      inProgressCount: entries.filter((e) => e.status === 'In Progress').length,
      topScore,
      averageScore: avgScore,
      topStudent: topStudent ? {
        studentId: topStudent.studentId,
        fullName: topStudent.fullName,
        score: topStudent.score,
        totalQuestions: topStudent.totalQuestions,
      } : null,
      entries,
    };
  });

  res.json({
    success: true,
    history,
    totalQuizzes: history.length,
    totalRegisteredStudents: participants.length,
    generatedAt: new Date().toISOString(),
  });
});

// ====================================================================
// ANNOUNCEMENTS & IN-APP NOTIFICATIONS
// ====================================================================

app.get('/api/announcements', (req, res) => {
  const db = readDB();
  res.json(db.announcements || INITIAL_ANNOUNCEMENTS);
});

app.post('/api/announcements', requirePermission('manage_announcements'), (req, res) => {
  const { title, content, category, isPublished } = req.body;
  if (!title || !content) {
    return res.status(400).json({ error: 'Title and content are required.' });
  }

  const db = readDB();
  const newAnn = {
    id: `ANN-${Date.now()}`,
    title: title.trim(),
    content: content.trim(),
    category: category || 'General',
    isPublished: isPublished !== undefined ? isPublished : true,
    createdAt: new Date().toISOString(),
  };

  db.announcements = [newAnn, ...(db.announcements || [])];

  // AUTOMATIC EMAIL & IN-APP NOTIFICATION DISPATCH TO ALL STUDENTS
  const participants = db.participants || [];
  let dispatchedCount = 0;
  const dispatchedEmails = [];

  db.notifications = db.notifications || [];
  db.emailOutbox = db.emailOutbox || [];

  participants.forEach((p) => {
    // 1. In-App Notification
    db.notifications.unshift({
      id: `NOTIF-${Date.now()}-${p.id || Math.floor(Math.random() * 1000)}`,
      studentId: p.studentId,
      participantId: p.id,
      title: `[Announcement] ${newAnn.title}`,
      message: newAnn.content,
      category: newAnn.category,
      type: 'announcement',
      isRead: false,
      createdAt: new Date().toISOString(),
    });

    // 2. Email Dispatch to Student Email
    const targetEmail = p.email || (p.mobile ? `${normalizeMobile(p.mobile)}@student.bob.pk` : null);
    if (targetEmail) {
      db.emailOutbox.unshift({
        id: `EML-${Date.now()}-${p.id || Math.floor(Math.random() * 1000)}`,
        recipient: targetEmail,
        studentId: p.studentId,
        studentName: p.fullName,
        subject: `[Battle of Brains Alert] ${newAnn.title}`,
        body: `Dear ${p.fullName},\n\nAn official tournament announcement has been published by the administration:\n\n===============================\n${newAnn.title.toUpperCase()}\nCategory: ${newAnn.category}\nDate: ${new Date().toLocaleDateString()}\n===============================\n\n${newAnn.content}\n\nPlease check your Student Portal dashboard for competition updates.\n\nBest Regards,\nAdmin Secretariat Desk,\nDepartment of Computer Science,\nCOMSATS University Islamabad`,
        status: 'Delivered',
        sentAt: new Date().toISOString(),
      });
      dispatchedCount++;
      dispatchedEmails.push(targetEmail);
    }
  });

  db.notifications = db.notifications.slice(0, 500);
  db.emailOutbox = db.emailOutbox.slice(0, 500);
  newAnn.emailDispatchedCount = dispatchedCount;

  writeDB(db);

  addAuditLog(req.user.username, 'ANNOUNCEMENT_CREATED', 'announcement', newAnn.id, { 
    title: newAnn.title,
    emailsDispatched: dispatchedCount 
  });

  console.log(`[EMAIL DISPATCH] Broadcasted announcement "${newAnn.title}" to ${dispatchedCount} student email(s).`);

  res.status(201).json({ 
    success: true, 
    announcement: newAnn, 
    emailsDispatched: dispatchedCount,
    recipients: dispatchedEmails 
  });
});

app.put('/api/announcements/:id', requirePermission('manage_announcements'), (req, res) => {
  const { id } = req.params;
  const changes = req.body;
  const db = readDB();
  const announcements = db.announcements || [];

  const index = announcements.findIndex((a) => a.id === id);
  if (index === -1) return res.status(404).json({ error: 'Announcement not found.' });

  announcements[index] = { ...announcements[index], ...changes, updatedAt: new Date().toISOString() };
  db.announcements = announcements;
  writeDB(db);

  addAuditLog(req.user.username, 'ANNOUNCEMENT_UPDATED', 'announcement', id);
  res.json({ success: true, announcement: announcements[index] });
});

app.delete('/api/announcements/:id', requirePermission('manage_announcements'), (req, res) => {
  const { id } = req.params;
  const db = readDB();
  db.announcements = (db.announcements || []).filter((a) => a.id !== id);
  writeDB(db);

  addAuditLog(req.user.username, 'ANNOUNCEMENT_DELETED', 'announcement', id);
  res.json({ success: true, message: 'Announcement deleted.' });
});

// Notifications for Logged-In Student
app.get('/api/notifications/my', requireParticipant, (req, res) => {
  const studentId = req.user.studentId;
  const db = readDB();
  const notifs = (db.notifications || []).filter((n) => n.studentId === studentId);
  res.json(notifs);
});

app.post('/api/notifications/mark-read', requireParticipant, (req, res) => {
  const studentId = req.user.studentId;
  const db = readDB();
  const notifs = db.notifications || [];
  notifs.forEach((n) => {
    if (n.studentId === studentId) n.isRead = true;
  });
  db.notifications = notifs;
  writeDB(db);
  res.json({ success: true });
});

// ====================================================================
// AUDIT LOGS (ADMIN)
// ====================================================================

app.get('/api/audit-logs', requirePermission('view_audit_logs'), (req, res) => {
  const db = readDB();
  res.json((db.auditLogs || []).slice(0, 150));
});

// ====================================================================
// REAL-TIME ANTI-CHEAT PROCTORING & SIREN SYSTEM (ADMIN & STUDENT)
// ====================================================================

// Student client reports infraction
app.post('/api/proctor/report-infraction', requireParticipant, (req, res) => {
  const { infractionType, details, roundNumber } = req.body;
  const db = readDB();
  const student = (db.participants || []).find((p) => p.studentId === req.user.studentId) || req.user;

  const alert = {
    id: `ALERT-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    studentId: student.studentId || req.user.studentId,
    studentName: student.fullName || req.user.fullName || 'Contestant',
    studentEmail: student.email || req.user.email || 'student@comsats.edu.pk',
    campus: student.campus || 'Islamabad Campus',
    degreeProgram: student.degreeProgram || 'BS Computer Science',
    semester: student.semester || '4th Semester',
    roundNumber: Number(roundNumber) || 1,
    infractionType: infractionType || 'TAB_SWITCH',
    details: details || 'Student switched tabs, opened another browser, or minimized examination window.',
    timestamp: new Date().toISOString(),
    acknowledged: false,
    status: 'ACTIVE_MALPRACTICE',
  };

  db.liveProctorAlerts = [alert, ...(db.liveProctorAlerts || [])].slice(0, 100);
  addAuditLog(student.studentId, 'PROCTOR_INFRACTION_DETECTED', 'proctor', alert.id, {
    fullName: student.fullName,
    email: student.email,
    infractionType: alert.infractionType,
    details: alert.details,
  }, { persist: false });
  writeDB(db);

  res.json({ success: true, alert });
});

// Admin polls active live alerts
app.get('/api/proctor/live-alerts', requirePermission('proctoring'), (req, res) => {
  const db = readDB();
  const scopedDepts = getScopedDepartments(req.user);
  const attemptsById = new Map((db.attempts || []).map((a) => [a.id, a]));
  // attemptStatus tells the admin whether the student is still locked and waiting for a decision
  const alerts = (db.liveProctorAlerts || []).filter((a) => {
    if (!scopedDepts) return true;
    const p = findParticipantRecord(db, a.studentId);
    return p ? isParticipantInScope(p, scopedDepts) : false;
  });
  res.json(alerts.map((a) => {
    const att = a.attemptId ? attemptsById.get(a.attemptId) : null;
    return att
      ? { ...a, attemptStatus: att.status, awaitingDecision: att.status === 'locked' && (!a.lockId || a.lockId === att.lockId) }
      : a;
  }));
});

// Admin acknowledges / decides locked exam: ALLOW_CONTINUE | CANCEL_QUIZ | DISQUALIFY_STUDENT | WARN_STUDENT | DISMISS
app.post('/api/proctor/acknowledge-alert', requirePermission('proctoring'), async (req, res) => {
  const { alertId, action } = req.body;
  if (getSupabaseServerClient()) {
    try { await refreshFromSupabase({ force: true }); } catch {}
  }
  const db = readDB();
  const alerts = db.liveProctorAlerts || [];
  const alert = alerts.find((a) => a.id === alertId);

  if (!alert) {
    return res.status(404).json({ error: 'Alert not found.' });
  }
  const scopedDepts = getScopedDepartments(req.user);
  if (scopedDepts) {
    const p = findParticipantRecord(db, alert.studentId);
    if (p && !isParticipantInScope(p, scopedDepts)) {
      return res.status(403).json({ error: `Access forbidden: your sub-admin account is restricted to ${formatScopeLabel(scopedDepts)}.` });
    }
  }

  const nowIso = new Date().toISOString();
  alert.acknowledged = true;
  alert.actionTaken = action || 'DISMISSED';

  const attempts = db.attempts || [];
  const targetAttempt = alert.attemptId
    ? attempts.find((att) => att.id === alert.attemptId)
    : attempts.find((att) => att.studentId === alert.studentId && (att.status === 'locked' || att.status === 'in_progress'));

  if (action === 'DISMISS' && targetAttempt && targetAttempt.status === 'locked') {
    // Dismissing would leave the student locked forever
    alert.acknowledged = false;
    alert.actionTaken = null;
    return res.status(409).json({ error: 'This student is locked and waiting. Choose "Allow & Continue" or "Cancel Quiz" instead of dismissing.' });
  }

  if (action === 'ALLOW_CONTINUE') {
    if (targetAttempt && targetAttempt.status === 'locked') {
      unlockAttemptForContinue(db, targetAttempt, req.user.username);
    }
    alerts.forEach((a) => {
      if (a.studentId === alert.studentId && !a.acknowledged) {
        a.acknowledged = true;
        a.actionTaken = 'ALLOW_CONTINUE';
      }
    });
    addNotification(alert.studentId, 'Exam Unlocked by Admin', 'The administrator approved continuation. Please re-enter Fullscreen and continue from the next question.', 'success');
  } else if (action === 'CANCEL_QUIZ' || action === 'DISQUALIFY_STUDENT') {
    if (action === 'DISQUALIFY_STUDENT') {
      const p = (db.participants || []).find((cand) => cand.studentId === alert.studentId);
      if (p) p.registrationStatus = 'Disqualified';
    }
    if (targetAttempt) {
      const totalQuestions = (targetAttempt.allocatedQuestionIds || targetAttempt.allocatedQuestions || []).length;
      const answersList = targetAttempt.answers || [];
      targetAttempt.status = action === 'DISQUALIFY_STUDENT' ? 'disqualified' : 'cancelled';
      targetAttempt.adminDecision = 'CANCELLED';
      targetAttempt.isFinished = true;
      targetAttempt.finishedAt = nowIso;
      targetAttempt.terminationReason = alert.details || 'Quiz permanently cancelled by administrator due to rule violation.';
      targetAttempt.score = 0;

      const results = db.results || [];
      const rIndex = results.findIndex(
        (r) => r.studentId === alert.studentId && r.roundNumber === targetAttempt.roundNumber && isSameQuiz(r, targetAttempt.quizId)
      );
      const resultRecord = {
        studentId: alert.studentId,
        studentName: targetAttempt.studentName || alert.studentName,
        quizId: targetAttempt.quizId || null,
        roundNumber: targetAttempt.roundNumber || 1,
        score: 0,
        completedAt: nowIso,
        isQualified: false,
        isPublished: true,
        terminated: true,
        cancelled: true,
        terminationReason: targetAttempt.terminationReason,
        answeredCount: answersList.length,
        unansweredCount: Math.max(0, totalQuestions - answersList.length),
      };
      if (rIndex >= 0) results[rIndex] = resultRecord;
      else results.push(resultRecord);
      db.results = results;
    }
    alerts.forEach((a) => {
      if (a.studentId === alert.studentId && !a.acknowledged) {
        a.acknowledged = true;
        a.actionTaken = action;
      }
    });
    addNotification(
      alert.studentId,
      action === 'DISQUALIFY_STUDENT' ? 'Disqualification Notice' : 'Quiz Cancelled Permanently',
      'Your quiz has been permanently cancelled due to an exam violation and cannot be reopened.',
      'danger'
    );
  } else if (action === 'WARN_STUDENT') {
    if (targetAttempt && targetAttempt.status === 'locked') {
      unlockAttemptForContinue(db, targetAttempt, req.user.username);
      targetAttempt.warnedAt = nowIso;
    }
    addNotification(alert.studentId, 'Official Admin Warning', 'The invigilator issued a warning for rule violation. Another violation will cancel your quiz permanently.', 'warning');
  }

  await persistDB(db, { snapshotOnly: true });
  addAuditLog(req.user.username, 'PROCTOR_ALERT_ACTION', 'proctor', alertId, { action, studentId: alert.studentId });
  res.json({
    success: true,
    alert,
    actionTaken: action,
    attemptStatus: targetAttempt ? targetAttempt.status : null,
    resumeQuestionIndex: targetAttempt ? targetAttempt.resumeQuestionIndex : null,
  });
});

// Admin dismisses all pending alerts at once
app.post('/api/proctor/dismiss-all', requirePermission('proctoring'), (req, res) => {
  const db = readDB();
  const alerts = db.liveProctorAlerts || [];
  const lockedAttemptIds = new Set((db.attempts || []).filter((a) => a.status === 'locked').map((a) => a.id));
  let count = 0;
  let keptLocked = 0;
  alerts.forEach((a) => {
    if (a.acknowledged) return;
    // Students still locked keep their alert until the admin allows or cancels
    if (a.attemptId && lockedAttemptIds.has(a.attemptId)) { keptLocked += 1; return; }
    a.acknowledged = true;
    a.actionTaken = 'DISMISSED';
    count += 1;
  });
  writeDB(db);
  addAuditLog(req.user.username, 'PROCTOR_ALERTS_DISMISS_ALL', 'proctor', 'all', { count, keptLocked });
  res.json({ success: true, count, keptLocked });
});

// Admin clears all malpractice alerts for a specific student ID
app.delete('/api/proctor/alerts/student/:studentId', requireAdmin, (req, res) => {
  const targetId = decodeURIComponent(req.params.studentId || '').trim();
  const db = readDB();
  const existing = db.liveProctorAlerts || [];
  const lockedAttemptIds = new Set((db.attempts || []).filter((a) => a.status === 'locked').map((a) => a.id));
  const remaining = existing.filter(
    (a) => String(a.studentId || 'UNKNOWN_STUDENT').trim() !== targetId || (a.attemptId && lockedAttemptIds.has(a.attemptId))
  );
  const removedCount = existing.length - remaining.length;
  db.liveProctorAlerts = remaining;
  writeDB(db);
  addAuditLog(req.user.username, 'PROCTOR_STUDENT_ALERTS_CLEARED', 'proctor', targetId, { removedCount });
  res.json({ success: true, removedCount, remainingCount: remaining.length });
});

// Admin clears a single malpractice alert by ID
app.delete('/api/proctor/alerts/:alertId', requireAdmin, (req, res) => {
  const alertId = decodeURIComponent(req.params.alertId || '').trim();
  const db = readDB();
  const existing = db.liveProctorAlerts || [];
  const lockedAttemptIds = new Set((db.attempts || []).filter((a) => a.status === 'locked').map((a) => a.id));
  const target = existing.find((a) => a.id === alertId);
  if (target && target.attemptId && lockedAttemptIds.has(target.attemptId)) {
    return res.status(409).json({ error: 'This student is locked and waiting. Allow or cancel their quiz first.' });
  }
  const remaining = existing.filter((a) => a.id !== alertId);
  const removedCount = existing.length - remaining.length;
  db.liveProctorAlerts = remaining;
  writeDB(db);
  addAuditLog(req.user.username, 'PROCTOR_ALERT_CLEARED', 'proctor', alertId, { removedCount });
  res.json({ success: true, removedCount, remainingCount: remaining.length });
});

// Admin clears all malpractice alerts from the live monitor
app.delete('/api/proctor/alerts', requireAdmin, (req, res) => {
  const db = readDB();
  const removedCount = (db.liveProctorAlerts || []).length;
  db.liveProctorAlerts = [];
  writeDB(db);
  addAuditLog(req.user.username, 'PROCTOR_ALERTS_CLEARED_ALL', 'proctor', 'all', { removedCount });
  res.json({ success: true, removedCount, remainingCount: 0 });
});

// ====================================================================
// SEMESTER COHORT & STUDENT PROGRESSION MANAGEMENT (ADMIN)
// ====================================================================

app.get('/api/participants/cohorts', requirePermission('manage_students'), (req, res) => {
  const db = readDB();
  const scopedDepts = getScopedDepartments(req.user);
  const participants = (db.participants || []).filter((p) => isParticipantInScope(p, scopedDepts));

  const semesters = scopedDepts?.semesters?.length ? scopedDepts.semesters : ['7th Semester', '8th Semester'];

  const cohorts = semesters.map((sem) => {
    const students = participants.filter((p) => (p.semester || '').toLowerCase().trim() === sem.toLowerCase().trim());
    return {
      semester: sem,
      count: students.length,
      students,
    };
  });

  res.json({ cohorts, totalParticipants: participants.length });
});

app.post('/api/participants/promote-semester', requirePermission('manage_students'), (req, res) => {
  const { studentIds, targetSemester } = req.body;
  if (!targetSemester) {
    return res.status(400).json({ error: 'Target semester is required.' });
  }

  const db = readDB();
  const scopedDepts = getScopedDepartments(req.user);
  const participants = db.participants || [];
  let updatedCount = 0;

  participants.forEach((p) => {
    if (!isParticipantInScope(p, scopedDepts)) return;
    if (!studentIds || studentIds.length === 0 || studentIds.includes(p.id) || studentIds.includes(p.studentId)) {
      const pastSem = p.semester || 'Unassigned';
      p.semesterHistory = [
        ...(p.semesterHistory || []),
        { fromSemester: pastSem, toSemester: targetSemester, promotedAt: new Date().toISOString() }
      ];
      p.semester = targetSemester;
      updatedCount++;
    }
  });

  writeDB(db);
  addAuditLog(req.user.username, 'SEMESTER_PROGRESSION_PROMOTED', 'cohort', targetSemester, { updatedCount, targetSemester });
  res.json({ success: true, updatedCount, targetSemester, message: `Successfully transitioned ${updatedCount} students to ${targetSemester}!` });
});

// Outbox / Automated Emails History
app.get('/api/admin/outbox-emails', requirePermission('approve_registrations', 'manage_students'), (req, res) => {
  const db = readDB();
  res.json(db.emailOutbox || []);
});

// ====================================================================

// ====================================================================
// SPEC 1-9: DOCUMENT SECURITY & ZERO-KNOWLEDGE CRYPTOGRAPHY ENGINE
// 1. AES-256-GCM Authenticated Encryption
// 2. Unique SHA-256 Hash Generation
// 3. Zero-Knowledge Encrypted Storage (Plaintext Never Stored)
// 4. Zero-Knowledge Admin Lockout (Admin cannot preview/read/download)
// 5. Authorized Decryption Verification
// 6. Secure Server Vault Key Management (Isolated from Documents)
// 7. Cryptographic Tamper Detection & Integrity Verification
// 8. Security Audit Logs
// 9. Role-Based Access Control & Secure APIs
// ====================================================================

const VAULT_DIR = path.join(__dirname, 'server_vault');
const MASTER_KEY_FILE = path.join(VAULT_DIR, 'doc_master_aes256.key');

function getOrInitServerMasterKey() {
  const envDocKey = String(process.env.DOC_MASTER_KEY || '').trim();
  if (envDocKey) {
    const buf = Buffer.from(envDocKey, 'base64');
    if (buf.length === 32) {
      return buf;
    }
    console.error('❌ Invalid DOC_MASTER_KEY environment variable: expected 32 base64-encoded bytes.');
    return null;
  }

  if (process.env.VERCEL || process.env.NOW_REGION) {
    console.error('❌ Missing DOC_MASTER_KEY environment variable on Vercel. Document vault encryption is disabled.');
    return null;
  }

  try {
    if (!fs.existsSync(VAULT_DIR)) {
      fs.mkdirSync(VAULT_DIR, { recursive: true });
    }
    if (fs.existsSync(MASTER_KEY_FILE)) {
      return fs.readFileSync(MASTER_KEY_FILE);
    }
    const newKey = crypto.randomBytes(32); // 256 bits
    fs.writeFileSync(MASTER_KEY_FILE, newKey);
    return newKey;
  } catch (err) {
    console.error('❌ Vault key initialization error (no DOC_MASTER_KEY set):', err.message);
    return null;
  }
}

const SERVER_MASTER_ENCRYPTION_KEY = getOrInitServerMasterKey();
const AUTHORIZED_PROCTOR_PASSKEY = String(process.env.PROCTOR_PASSKEY || '').trim();

function addDocumentSecurityLog(db, type, details, docId = '', docName = '', sha256 = '') {
  if (!db.documentSecurityLogs) db.documentSecurityLogs = [];
  db.documentSecurityLogs.unshift({
    id: `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    type,
    docId,
    docName,
    sha256,
    algorithm: 'AES-256-GCM',
    details
  });
  if (db.documentSecurityLogs.length > 200) db.documentSecurityLogs.length = 200;
}

// GET /api/documents - List all encrypted documents (Metadata only, Zero plaintext)
app.get('/api/documents', requirePermission('manage_documents'), (req, res) => {
  try {
    const db = readDB();
    const docs = (db.encryptedDocuments || []).map(d => ({
      id: d.id,
      fileName: d.fileName,
      fileSize: d.fileSize,
      mimeType: d.mimeType,
      sha256Hash: d.sha256Hash,
      category: d.category || (d.fileName && (d.fileName.toLowerCase().includes('solution') || d.fileName.toLowerCase().includes('template') || d.fileName.toLowerCase().includes('bank')) ? 'BANK_SOLUTION_QUESTION_TEMPLATE' : 'EXAMINATION_DOCUMENT'),
      encryptionAlgorithm: d.encryptionAlgorithm || 'AES-256-GCM',
      uploadedAt: d.uploadedAt,
      uploadedBy: d.uploadedBy,
      status: d.status || 'ENCRYPTED_STORED',
      integrityStatus: d.integrityStatus || 'AUTHENTIC',
      accessPolicy: 'ZERO_KNOWLEDGE_ADMIN_LOCKOUT',
      authorizedRoles: d.authorizedRoles || ['CHIEF_PROCTOR', 'EXAM_CONTROLLER']
    }));
    res.json({ success: true, documents: docs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/documents/upload - Automatically encrypts document with AES-256-GCM & SHA-256 hash
app.post('/api/documents/upload', requirePermission('manage_documents'), (req, res) => {
  try {
    const { fileName, mimeType, fileBase64, authorizedRoles, category } = req.body;

    if (!fileName || !fileBase64) {
      return res.status(400).json({ error: 'File name and file content are required.' });
    }

    // Spec 9: File validation
    const allowedExts = ['.pdf', '.docx', '.xlsx', '.xls', '.csv', '.txt', '.json', '.png', '.jpg', '.jpeg', '.zip'];
    const ext = path.extname(fileName).toLowerCase();
    if (!allowedExts.includes(ext)) {
      return res.status(400).json({ error: `Unsupported file type ${ext}. Allowed formats: PDF, DOCX, XLSX, XLS, CSV, TXT, JSON, ZIP, Images.` });
    }

    const rawBuffer = Buffer.from(fileBase64, 'base64');
    if (rawBuffer.length > 25 * 1024 * 1024) {
      return res.status(400).json({ error: 'File size exceeds 25MB security limit.' });
    }

    // Spec 2: Generate unique SHA-256 hash before storing
    const sha256Hash = crypto.createHash('sha256').update(rawBuffer).digest('hex');

    // Spec 1: Encrypt with AES-256-GCM
    if (!SERVER_MASTER_ENCRYPTION_KEY) {
      rawBuffer.fill(0);
      return res.status(500).json({ error: 'Server is missing DOC_MASTER_KEY for document encryption.' });
    }
    const iv = crypto.randomBytes(12); // 96-bit random IV
    const cipher = crypto.createCipheriv('aes-256-gcm', SERVER_MASTER_ENCRYPTION_KEY, iv);
    const encryptedBuffer = Buffer.concat([cipher.update(rawBuffer), cipher.final()]);
    const authTag = cipher.getAuthTag(); // 128-bit authentication tag

    // Spec 3: Wipe raw readable bytes from memory immediately
    rawBuffer.fill(0);

    const detectedCategory = category || (
      fileName.toLowerCase().includes('solution') ||
      fileName.toLowerCase().includes('template') ||
      fileName.toLowerCase().includes('bank')
        ? 'BANK_SOLUTION_QUESTION_TEMPLATE'
        : 'EXAMINATION_DOCUMENT'
    );

    const docId = `doc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const docRecord = {
      id: docId,
      fileName: fileName.replace(/[^a-zA-Z0-9._-]/g, '_'),
      fileSize: encryptedBuffer.length,
      mimeType: mimeType || 'application/octet-stream',
      sha256Hash: sha256Hash,
      category: detectedCategory,
      encryptionAlgorithm: 'AES-256-GCM',
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
      encryptedData: encryptedBuffer.toString('base64'),
      uploadedAt: new Date().toISOString(),
      uploadedBy: req.user?.adminEmail || 'ADMIN',
      status: 'ENCRYPTED_STORED',
      integrityStatus: 'AUTHENTIC',
      accessPolicy: 'ZERO_KNOWLEDGE_ADMIN_LOCKOUT',
      authorizedRoles: authorizedRoles || ['CHIEF_PROCTOR', 'EXAM_CONTROLLER']
    };

    const db = readDB();
    if (!db.encryptedDocuments) db.encryptedDocuments = [];
    db.encryptedDocuments.unshift(docRecord);

    addDocumentSecurityLog(
      db,
      'DOCUMENT_ENCRYPTED_STORED',
      `Document "${docRecord.fileName}" encrypted with AES-256-GCM. SHA-256 checksum generated. Stored in zero-knowledge vault.`,
      docId,
      docRecord.fileName,
      sha256Hash
    );

    writeDB(db);

    res.json({
      success: true,
      message: 'Document encrypted with AES-256-GCM and stored successfully.',
      document: {
        id: docRecord.id,
        fileName: docRecord.fileName,
        fileSize: docRecord.fileSize,
        mimeType: docRecord.mimeType,
        sha256Hash: docRecord.sha256Hash,
        encryptionAlgorithm: docRecord.encryptionAlgorithm,
        uploadedAt: docRecord.uploadedAt,
        status: docRecord.status,
        integrityStatus: docRecord.integrityStatus,
        accessPolicy: docRecord.accessPolicy
      }
    });
  } catch (err) {
    console.error('Document encryption error:', err);
    res.status(500).json({ error: 'Encryption failure: ' + err.message });
  }
});

// POST /api/documents/:id/verify-integrity - Cryptographically verifies SHA-256 & GCM Auth Tag
app.post('/api/documents/:id/verify-integrity', requirePermission('manage_documents'), (req, res) => {
  try {
    const db = readDB();
    const doc = (db.encryptedDocuments || []).find(d => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    if (!SERVER_MASTER_ENCRYPTION_KEY) {
      return res.status(500).json({ error: 'Server is missing DOC_MASTER_KEY for document verification.' });
    }
    const iv = Buffer.from(doc.iv, 'base64');
    const authTag = Buffer.from(doc.authTag, 'base64');
    const encryptedData = Buffer.from(doc.encryptedData, 'base64');

    const decipher = crypto.createDecipheriv('aes-256-gcm', SERVER_MASTER_ENCRYPTION_KEY, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()]);
    const currentHash = crypto.createHash('sha256').update(decrypted).digest('hex');
    decrypted.fill(0); // Wipe decrypted plaintext from memory immediately

    if (currentHash === doc.sha256Hash) {
      addDocumentSecurityLog(
        db,
        'INTEGRITY_VERIFICATION_PASSED',
        `SHA-256 fingerprint and AES-GCM authentication tag matched. Document is authentic and unmodified.`,
        doc.id,
        doc.fileName,
        doc.sha256Hash
      );
      writeDB(db);

      res.json({
        success: true,
        authentic: true,
        sha256: doc.sha256Hash,
        algorithm: 'AES-256-GCM',
        verifiedAt: new Date().toISOString(),
        status: 'AUTHENTIC_VERIFIED'
      });
    } else {
      throw new Error('SHA-256 Hash Mismatch: Document has been modified or corrupted!');
    }
  } catch (err) {
    const db = readDB();
    addDocumentSecurityLog(
      db,
      'TAMPER_ALERT',
      `SECURITY ALERT: Document integrity failure! ${err.message}`,
      req.params.id,
      '',
      ''
    );
    writeDB(db);

    res.json({
      success: false,
      authentic: false,
      error: 'TAMPER_DETECTED: Cryptographic authentication tag or SHA-256 checksum mismatch!',
      verifiedAt: new Date().toISOString(),
      status: 'TAMPER_DETECTED'
    });
  }
});

// POST /api/documents/:id/decrypt - Auth & Permission Protected Decryption Verification
app.post('/api/documents/:id/decrypt', requirePermission('manage_documents'), (req, res) => {
  try {
    const { passkey } = req.body || {};
    const db = readDB();
    const doc = (db.encryptedDocuments || []).find(d => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    if (!AUTHORIZED_PROCTOR_PASSKEY) {
      return res.status(503).json({
        error: 'Document decryption passkey (PROCTOR_PASSKEY) is not configured on this server.'
      });
    }

    if (passkey !== AUTHORIZED_PROCTOR_PASSKEY) {
      addDocumentSecurityLog(
        db,
        'UNAUTHORIZED_DECRYPTION_BLOCKED',
        `Decryption attempt blocked: Invalid authorization passkey.`,
        doc.id,
        doc.fileName
      );
      writeDB(db);

      return res.status(401).json({ error: 'Unauthorized: Invalid authorization passkey.' });
    }

    // Decrypt file for authorized proctor
    if (!SERVER_MASTER_ENCRYPTION_KEY) {
      return res.status(500).json({ error: 'Server is missing DOC_MASTER_KEY for document verification.' });
    }
    const iv = Buffer.from(doc.iv, 'base64');
    const authTag = Buffer.from(doc.authTag, 'base64');
    const encryptedData = Buffer.from(doc.encryptedData, 'base64');

    const decipher = crypto.createDecipheriv('aes-256-gcm', SERVER_MASTER_ENCRYPTION_KEY, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()]);

    const currentHash = crypto.createHash('sha256').update(decrypted).digest('hex');
    if (currentHash !== doc.sha256Hash) {
      decrypted.fill(0);
      return res.status(500).json({ error: 'Integrity Check Failed: Decrypted file does not match original SHA-256 checksum!' });
    }

    addDocumentSecurityLog(
      db,
      'AUTHORIZED_DECRYPTION_GRANTED',
      `Authorized proctor successfully authenticated and decrypted document.`,
      doc.id,
      doc.fileName
    );
    writeDB(db);

    res.json({
      success: true,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      fileBase64: decrypted.toString('base64')
    });
  } catch (err) {
    res.status(500).json({ error: 'Decryption failure: ' + err.message });
  }
});

// GET /api/documents/security-logs - Spec 8: Security and cryptographic audit logs
app.get('/api/documents/security-logs', requirePermission('manage_documents'), (req, res) => {
  try {
    const db = readDB();
    res.json({ success: true, logs: db.documentSecurityLogs || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/documents/:id/simulate-tamper - Simulates tampering by altering 1 byte in ciphertext
app.post('/api/documents/:id/simulate-tamper', requirePermission('manage_documents'), (req, res) => {
  try {
    const db = readDB();
    const doc = (db.encryptedDocuments || []).find(d => d.id === req.params.id);
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    const buffer = Buffer.from(doc.encryptedData, 'base64');
    buffer[Math.floor(buffer.length / 2)] ^= 0xff; // Invert one byte
    doc.encryptedData = buffer.toString('base64');
    doc.integrityStatus = 'TAMPERED_IN_SIMULATION';

    addDocumentSecurityLog(
      db,
      'SIMULATION_TAMPER_APPLIED',
      `[TESTING SIMULATION] Inverted one byte in ciphertext to verify cryptographic tamper detection.`,
      doc.id,
      doc.fileName
    );
    writeDB(db);

    res.json({ success: true, message: 'Tamper simulation applied. Run integrity verification to observe cryptographic failure.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/documents/:id - Delete encrypted document record
app.delete('/api/documents/:id', requirePermission('manage_documents'), (req, res) => {
  try {
    const db = readDB();
    if (!db.encryptedDocuments) db.encryptedDocuments = [];
    const idx = db.encryptedDocuments.findIndex(d => d.id === req.params.id);
    if (idx >= 0) {
      const removed = db.encryptedDocuments.splice(idx, 1)[0];
      addDocumentSecurityLog(
        db,
        'DOCUMENT_PURGED',
        `Encrypted document record "${removed.fileName}" purged from vault.`,
        removed.id,
        removed.fileName
      );
      writeDB(db);
    }
    res.json({ success: true, message: 'Document removed from encrypted vault.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ====================================================================
// AI PROVIDER CONFIGURATION (SUPER ADMIN ONLY) & QUESTION GENERATOR
// ====================================================================

const VALID_AI_PROVIDERS = ['gemini', 'sensenova', 'sambanova', 'openai', 'anthropic'];
const DEFAULT_AI_MODELS = DEFAULT_MODELS_BY_PROVIDER;
const AI_DAILY_QUESTION_LIMIT = 200;

function detectAiProviderFromKey(apiKey, explicitProvider = '') {
  return detectAiProvider(apiKey, explicitProvider);
}

function getAiKeyEncryptionSecret() {
  const raw = String(process.env.AI_KEY_ENCRYPTION_SECRET || '').trim();
  if (raw.length < 32) {
    return null;
  }
  return crypto.createHash('sha256').update(raw).digest();
}

function encryptAiApiKey(plainKey) {
  const secret = getAiKeyEncryptionSecret();
  if (!secret) {
    throw new Error('Server is missing AI_KEY_ENCRYPTION_SECRET');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainKey), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptAiApiKey(encryptedObj) {
  if (!encryptedObj || !encryptedObj.iv || !encryptedObj.authTag || !encryptedObj.ciphertext) return '';
  const secret = getAiKeyEncryptionSecret();
  if (!secret) {
    throw new Error('Server is missing AI_KEY_ENCRYPTION_SECRET');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    secret,
    Buffer.from(encryptedObj.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(encryptedObj.authTag, 'base64'));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(encryptedObj.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return dec.toString('utf8');
}

function publicAiProviderConfig(cfg) {
  const configured = Boolean(cfg && cfg.encryptedKey && cfg.keyLast4);
  return {
    configured,
    provider: cfg?.provider || 'gemini',
    model: cfg?.model || DEFAULT_AI_MODELS[cfg?.provider || 'gemini'],
    keyLast4: configured ? cfg.keyLast4 : '',
    updatedAt: cfg?.updatedAt || null,
  };
}

function extractJsonPayload(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  if (!cleaned) throw new Error('Empty AI response.');
  try {
    return JSON.parse(cleaned);
  } catch (err) {
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    const arrStart = cleaned.indexOf('[');
    const arrEnd = cleaned.lastIndexOf(']');
    if (arrStart !== -1 && arrEnd > arrStart && (objStart === -1 || arrStart < objStart)) {
      return JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
    }
    if (objStart !== -1 && objEnd > objStart) {
      return JSON.parse(cleaned.slice(objStart, objEnd + 1));
    }
    throw err;
  }
}

function normalizePastedApiKey(raw) {
  let k = String(raw || '').trim();
  if (k.startsWith('[') && k.endsWith(']')) {
    k = k.slice(1, -1).trim();
  }
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    k = k.slice(1, -1).trim();
  }
  return k;
}

function isTimeoutOrNetworkError(err) {
  if (!err) return false;
  const name = String(err.name || '');
  const msg = String(err.message || '');
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    /timed?\s*out|aborted due to timeout|fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND/i.test(msg)
  );
}

async function callOpenAiCompatibleProvider({
  providerKey,
  endpoint,
  alternateEndpoints = [],
  providerLabel,
  defaultModel,
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  onModelUsed,
  timeoutMs = 24000,
  maxTokens = 4096,
}) {
  const wantAuto = !model || String(model).toLowerCase() === 'auto' || model === 'sensenova-6.7-flash-lite';
  const discovered = wantAuto ? await discoverLatestModelsForKey(providerKey, apiKey) : { models: FALLBACK_MODELS_BY_PROVIDER[providerKey] || [] };
  const initialModels = wantAuto
    ? discovered.models
    : [...new Set([model, ...(discovered.models || []), defaultModel].filter(Boolean))];
  const modelsToTry = (initialModels.length > 0 ? initialModels : [defaultModel]).slice(0, 4);
  const endpoints = [endpoint, ...alternateEndpoints].filter(Boolean);

  let lastErr = `${providerLabel} request failed.`;
  let lastStatus = 0;
  let refreshedModels = false;

  for (const targetUrl of endpoints) {
    for (let i = 0; i < modelsToTry.length; i++) {
      const candidateModel = modelsToTry[i];
      try {
        const res = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: candidateModel,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.4,
            max_tokens: maxTokens,
            stream: false,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        lastStatus = res.status;
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (typeof onModelUsed === 'function') onModelUsed(candidateModel);
          const content = data?.choices?.[0]?.message?.content || '';
          return extractJsonPayload(content);
        }
        lastErr = data?.error?.message || data?.message || `${providerLabel} HTTP ${res.status}`;
        const isModelOrRetryErr = res.status === 404 || res.status === 503 || /model.*not found|not available|deprecated|unknown model/i.test(lastErr);
        if (!isModelOrRetryErr) {
          const authErr = new Error(lastErr);
          authErr.status = res.status;
          throw authErr;
        }
        if (!refreshedModels && !wantAuto) {
          refreshedModels = true;
          const live = await discoverLatestModelsForKey(providerKey, apiKey, { forceRefresh: true });
          for (const m of live.models || []) {
            if (!modelsToTry.includes(m) && modelsToTry.length < 5) modelsToTry.push(m);
          }
        }
      } catch (err) {
        if (err && typeof err.status === 'number' && err.status !== 404 && err.status !== 503 && err.status !== 408 && err.status !== 504) {
          throw err;
        }
        if (isTimeoutOrNetworkError(err)) {
          lastErr = `${providerLabel} (${candidateModel}) timed out or could not connect.`;
          continue;
        }
        throw err;
      }
    }
  }
  const finalErr = new Error(lastErr);
  if (lastStatus) finalErr.status = lastStatus;
  throw finalErr;
}

async function callAdminAiProvider({
  provider,
  model,
  apiKey,
  systemPrompt,
  userPrompt,
  onModelUsed,
  timeoutMs = 24000,
  maxTokens = 4096,
}) {
  const cleanKey = normalizePastedApiKey(apiKey);
  if (!cleanKey) throw new Error('API key is missing.');
  const rawProvInput = String(provider || 'auto').toLowerCase().trim();
  const cleanProvider = detectAiProviderFromKey(cleanKey, rawProvInput);
  const rawModel = String(model || '').trim();
  const wantAuto = !rawModel || rawModel.toLowerCase() === 'auto' || rawModel === 'gemini-2.5-flash';

  if (cleanProvider === 'gemini') {
    const discovered = await discoverLatestModelsForKey('gemini', cleanKey);
    const preferred = !wantAuto ? [rawModel] : [];
    const candidateModels = [...new Set([...preferred, ...(discovered.models || []), ...(FALLBACK_MODELS_BY_PROVIDER.gemini || [])])].slice(0, 5);
    const baseContents = [{ role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }];
    const bodyFast = JSON.stringify({
      contents: baseContents,
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.4,
        thinkingConfig: { thinkingBudget: 0 },
      },
    });
    const bodyPlain = JSON.stringify({
      contents: baseContents,
      generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
    });

    const genErrors = [];
    for (const modelId of candidateModels) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
      try {
        let res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
          body: bodyFast,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok && res.status === 400) {
          const checkErr = await res.json().catch(() => ({}));
          const checkMsg = checkErr?.error?.message || '';
          if (/thinking|thinkingConfig|thinking_config/i.test(checkMsg)) {
            res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
              body: bodyPlain,
              signal: AbortSignal.timeout(timeoutMs),
            });
          } else {
            genErrors.push(checkMsg || `Gemini HTTP 400`);
            break;
          }
        }
        if (res.ok) {
          if (typeof onModelUsed === 'function') onModelUsed(modelId);
          const data = await res.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          return extractJsonPayload(text);
        }
        const errData = await res.json().catch(() => ({}));
        const msg = errData?.error?.message || `Gemini HTTP ${res.status}`;
        genErrors.push(msg);
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          break;
        }
      } catch (err) {
        genErrors.push(isTimeoutOrNetworkError(err) ? `Gemini (${modelId}) timed out.` : (err?.message || 'Gemini request failed.'));
      }
    }

    if (cleanKey.startsWith('AQ.') && !genErrors.some((m) => /high demand|503|quota|RESOURCE_EXHAUSTED|429/i.test(m))) {
      const vertexModel = candidateModels[0] || DEFAULT_AI_MODELS.gemini;
      try {
        const res = await fetch(`https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(vertexModel)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
          body: bodyPlain,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) {
          if (typeof onModelUsed === 'function') onModelUsed(vertexModel);
          const data = await res.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          return extractJsonPayload(text);
        }
        const errData = await res.json().catch(() => ({}));
        const vMsg = errData?.error?.message || '';
        if (vMsg && genErrors.length === 0) genErrors.push(vMsg);
      } catch {}
    }

    throw new Error(describeGeminiError(genErrors, cleanKey));
  }

  if (cleanProvider === 'sensenova') {
    try {
      return await callOpenAiCompatibleProvider({
        providerKey: 'sensenova',
        endpoint: 'https://token.sensenova.ai/v1/chat/completions',
        alternateEndpoints: ['https://token.sensenova.cn/v1/chat/completions'],
        providerLabel: 'SenseNova',
        defaultModel: DEFAULT_AI_MODELS.sensenova,
        apiKey: cleanKey,
        model: rawModel || 'auto',
        systemPrompt,
        userPrompt,
        onModelUsed,
        timeoutMs,
        maxTokens,
      });
    } catch (err) {
      if ((rawProvInput === 'auto' || !rawProvInput) && err && (err.status === 401 || err.status === 403)) {
        return callOpenAiCompatibleProvider({
          providerKey: 'openai',
          endpoint: 'https://api.openai.com/v1/chat/completions',
          providerLabel: 'OpenAI',
          defaultModel: DEFAULT_AI_MODELS.openai,
          apiKey: cleanKey,
          model: 'auto',
          systemPrompt,
          userPrompt,
          onModelUsed,
          timeoutMs,
          maxTokens,
        });
      }
      throw err;
    }
  }

  if (cleanProvider === 'sambanova') {
    return callOpenAiCompatibleProvider({
      providerKey: 'sambanova',
      endpoint: 'https://api.sambanova.ai/v1/chat/completions',
      providerLabel: 'SambaNova',
      defaultModel: DEFAULT_AI_MODELS.sambanova,
      apiKey: cleanKey,
      model: rawModel || 'auto',
      systemPrompt,
      userPrompt,
      onModelUsed,
      timeoutMs,
      maxTokens,
    });
  }

  if (cleanProvider === 'openai') {
    try {
      return await callOpenAiCompatibleProvider({
        providerKey: 'openai',
        endpoint: 'https://api.openai.com/v1/chat/completions',
        providerLabel: 'OpenAI',
        defaultModel: DEFAULT_AI_MODELS.openai,
        apiKey: cleanKey,
        model: rawModel || 'auto',
        systemPrompt,
        userPrompt,
        onModelUsed,
        timeoutMs,
        maxTokens,
      });
    } catch (err) {
      if ((rawProvInput === 'auto' || !rawProvInput) && err && (err.status === 401 || err.status === 403)) {
        return callOpenAiCompatibleProvider({
          providerKey: 'sensenova',
          endpoint: 'https://token.sensenova.ai/v1/chat/completions',
          alternateEndpoints: ['https://token.sensenova.cn/v1/chat/completions'],
          providerLabel: 'SenseNova',
          defaultModel: DEFAULT_AI_MODELS.sensenova,
          apiKey: cleanKey,
          model: 'auto',
          systemPrompt,
          userPrompt,
          onModelUsed,
          timeoutMs,
          maxTokens,
        });
      }
      throw err;
    }
  }

  if (cleanProvider === 'anthropic') {
    const discovered = wantAuto ? await discoverLatestModelsForKey('anthropic', cleanKey) : { models: [rawModel] };
    const candidateModels = [...new Set([!wantAuto ? rawModel : '', ...(discovered.models || []), ...(FALLBACK_MODELS_BY_PROVIDER.anthropic || [])].filter(Boolean))].slice(0, 4);
    let lastErr = 'Anthropic request failed.';
    for (const candidateModel of candidateModels) {
      try {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': cleanKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: candidateModel,
            max_tokens: maxTokens,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (typeof onModelUsed === 'function') onModelUsed(candidateModel);
          const content = data?.content?.[0]?.text || '';
          return extractJsonPayload(content);
        }
        lastErr = data?.error?.message || `Anthropic HTTP ${res.status}`;
        if (res.status !== 404 && res.status !== 529 && res.status !== 503) {
          throw new Error(lastErr);
        }
      } catch (err) {
        if (isTimeoutOrNetworkError(err)) {
          lastErr = `Anthropic (${candidateModel}) timed out.`;
          continue;
        }
        throw err;
      }
    }
    throw new Error(lastErr);
  }

  throw new Error(`Unsupported AI provider: ${cleanProvider}`);
}

app.get('/api/admin/ai-provider', requireSuperAdmin, (req, res) => {
  const db = readDB();
  res.json({ success: true, ...publicAiProviderConfig(db.aiProviderConfig) });
});

app.put('/api/admin/ai-provider', requireSuperAdmin, async (req, res) => {
  if (!getAiKeyEncryptionSecret()) {
    return res.status(400).json({ error: 'Server is missing AI_KEY_ENCRYPTION_SECRET' });
  }
  const { provider, model, apiKey } = req.body || {};
  const rawProvider = String(provider || 'auto').toLowerCase().trim();
  const cleanKey = normalizePastedApiKey(apiKey);
  const db = readDB();
  const existing = db.aiProviderConfig || null;
  if (!cleanKey && (!existing || !existing.encryptedKey)) {
    return res.status(400).json({ error: 'API key is required.' });
  }

  const cleanProvider = rawProvider === 'auto'
    ? (cleanKey ? detectAiProviderFromKey(cleanKey, 'auto') : (existing?.provider || 'gemini'))
    : rawProvider;
  if (!VALID_AI_PROVIDERS.includes(cleanProvider)) {
    return res.status(400).json({ error: `Provider must be one of: ${VALID_AI_PROVIDERS.join(', ')}` });
  }
  const cleanModel = String(model || 'auto').trim().slice(0, 120) || 'auto';

  const encryptedKey = cleanKey ? encryptAiApiKey(cleanKey) : existing.encryptedKey;
  const keyLast4 = cleanKey ? cleanKey.slice(-4) : existing.keyLast4;
  const nowIso = new Date().toISOString();

  db.aiProviderConfig = {
    provider: cleanProvider,
    model: cleanModel,
    keyLast4,
    encryptedKey,
    updatedAt: nowIso,
  };

  await syncAiProviderConfigToSupabase(db.aiProviderConfig);
  await persistDB(db);
  addAuditLog(req.user?.username || 'SUPER_ADMIN', 'AI_PROVIDER_UPDATED', 'settings', cleanProvider, {
    model: cleanModel,
    keyLast4,
  });

  res.json({ success: true, ...publicAiProviderConfig(db.aiProviderConfig) });
});

app.delete('/api/admin/ai-provider', requireSuperAdmin, async (req, res) => {
  const db = readDB();
  db.aiProviderConfig = null;
  await syncAiProviderConfigToSupabase(null);
  await persistDB(db);
  addAuditLog(req.user?.username || 'SUPER_ADMIN', 'AI_PROVIDER_REMOVED', 'settings', 'ai_provider');
  res.json({ success: true, ...publicAiProviderConfig(null) });
});

app.post('/api/admin/ai-provider/detect-model', requireSuperAdmin, async (req, res) => {
  try {
    const db = readDB();
    const body = req.body || {};
    const cfg = db.aiProviderConfig || {};
    const rawKey = normalizePastedApiKey(body.apiKey) || decryptAiApiKey(cfg.encryptedKey);
    if (!rawKey) {
      return res.status(400).json({ error: 'Paste an API key first to detect the latest model.' });
    }
    const provider = detectAiProviderFromKey(rawKey, body.provider || cfg.provider || 'auto');
    const info = await discoverLatestModelsForKey(provider, rawKey, { forceRefresh: true });
    res.json({
      success: true,
      provider,
      latestModel: info.latestModel,
      models: info.models,
      discovered: info.discovered,
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message || 'Could not detect latest model.' });
  }
});

app.post('/api/admin/ai-provider/test', requireSuperAdmin, async (req, res) => {
  try {
    const db = readDB();
    const body = req.body || {};
    const cfg = db.aiProviderConfig || {};
    const rawKey = normalizePastedApiKey(body.apiKey) || decryptAiApiKey(cfg.encryptedKey);
    if (!rawKey) {
      return res.status(400).json({ error: 'No API key configured or provided to test.' });
    }
    const provider = detectAiProviderFromKey(rawKey, body.provider || cfg.provider || 'auto');
    const model = String(body.model || cfg.model || 'auto').trim();
    const t0 = Date.now();
    let usedModel = model;
    await callAdminAiProvider({
      provider,
      model,
      apiKey: rawKey,
      systemPrompt: 'Respond strictly with JSON.',
      userPrompt: 'Return {"ok": true}',
      onModelUsed: (m) => { usedModel = m; },
    });
    res.json({
      success: true,
      provider,
      model: usedModel,
      message: `Connected to ${provider} (${usedModel}) successfully.`,
      latencyMs: Date.now() - t0,
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message || 'Connection test failed.' });
  }
});

app.post('/api/admin/ai/generate-questions', requirePermission('manage_quiz'), async (req, res) => {
  const { subject, topics, difficulty = 'Moderate', count = 10, quizId } = req.body || {};
  const cleanCount = Number(count);
  if (!Number.isInteger(cleanCount) || cleanCount < 1 || cleanCount > 50) {
    return res.status(400).json({ error: 'Count must be an integer between 1 and 50.' });
  }

  const db = readDB();
  const cfg = db.aiProviderConfig;
  if (!cfg || !cfg.encryptedKey) {
    return res.status(400).json({ error: 'AI Provider is not configured. Ask the Super Admin to set an API key under Settings → AI Provider.' });
  }

  let apiKey = '';
  try {
    apiKey = decryptAiApiKey(cfg.encryptedKey);
  } catch (err) {
    if (err && String(err.message || '').includes('AI_KEY_ENCRYPTION_SECRET')) {
      return res.status(400).json({ error: 'Server is missing AI_KEY_ENCRYPTION_SECRET' });
    }
    return res.status(500).json({ error: 'Could not decrypt stored AI API key.' });
  }
  if (!apiKey) {
    return res.status(400).json({ error: 'Stored AI API key is empty.' });
  }

  const adminKey = String(req.user?.subAdminId || req.user?.username || 'ADMIN').toLowerCase();
  const todayStr = new Date().toISOString().slice(0, 10);
  if (!db.aiGenerationUsage || typeof db.aiGenerationUsage !== 'object') db.aiGenerationUsage = {};
  const usageEntry = db.aiGenerationUsage[adminKey];
  const usedToday = (usageEntry && usageEntry.date === todayStr) ? (Number(usageEntry.count) || 0) : 0;
  if (usedToday + cleanCount > AI_DAILY_QUESTION_LIMIT) {
    return res.status(429).json({
      error: `Daily limit of ${AI_DAILY_QUESTION_LIMIT} generated questions per admin reached (used ${usedToday} today, requested ${cleanCount}).`,
      usedToday,
      limit: AI_DAILY_QUESTION_LIMIT,
    });
  }

  const cleanSubject = String(subject || 'Computer Science').trim();
  const topicList = cleanTextList(Array.isArray(topics) ? topics : (typeof topics === 'string' ? topics.split(',') : []));
  const topicInstruction = topicList.length > 0 ? topicList.join(', ') : 'Core concepts of the subject';
  const cleanDifficulty = normalizeDifficultyLabel(difficulty);

  try {
    const startedAt = Date.now();
    let usedModel = cfg.model || 'auto';
    // Pass 1: Generate questions
    const genPayload = await callAdminAiProvider({
      provider: cfg.provider,
      model: cfg.model,
      apiKey,
      timeoutMs: 25000,
      maxTokens: Math.min(6000, Math.max(1500, cleanCount * 240)),
      onModelUsed: (m) => { usedModel = m; },
      systemPrompt: 'You are an expert university examiner. Output strictly valid JSON with no markdown or extra commentary.',
      userPrompt: `Generate exactly ${cleanCount} original multiple-choice questions for "${cleanSubject}" covering topics: [${topicInstruction}] at "${cleanDifficulty}" difficulty.
Return a JSON array of objects, each with exact keys:
{
  "question": "string",
  "options": ["option A", "option B", "option C", "option D"],
  "correctIndex": 0,
  "explanation": "brief rationale",
  "topic": "one of the requested topics",
  "difficulty": "${cleanDifficulty}"
}
Rules:
- Exactly 4 distinct options per question, correctIndex must be 0, 1, 2, or 3.
${ANTI_BIAS_MCQ_RULES}`,
    });

    const rawList = Array.isArray(genPayload) ? genPayload : (Array.isArray(genPayload?.questions) ? genPayload.questions : []);
    const generatedRaw = [];
    for (const item of rawList) {
      if (!item || !String(item.question || '').trim()) continue;
      const opts = Array.isArray(item.options) ? item.options.slice(0, 4).map((o) => String(o ?? '').trim()) : [];
      if (opts.length < 2 || opts.some((o) => o === '')) continue;
      const cIdx = Number(item.correctIndex);
      if (!Number.isInteger(cIdx) || cIdx < 0 || cIdx >= opts.length) continue;
      generatedRaw.push({
        subject: cleanSubject,
        question: String(item.question).trim(),
        options: opts,
        correctIndex: cIdx,
        explanation: String(item.explanation || '').trim(),
        topic: String(item.topic || topicList[0] || '').trim(),
        difficulty: normalizeDifficultyLabel(item.difficulty || cleanDifficulty),
        needsReview: false,
      });
    }

    if (generatedRaw.length === 0) {
      return res.status(502).json({ error: 'AI provider did not return valid questions.' });
    }

    const generated = balanceAndShuffleMcqList(generatedRaw);

    // Pass 2: Independent verification pass (only if time budget permits; bounded to avoid gateway timeout)
    let answerByIdx = new Map();
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs < 28000) {
      try {
        const verifyPayload = await callAdminAiProvider({
          provider: cfg.provider,
          model: usedModel || cfg.model,
          apiKey,
          timeoutMs: Math.max(8000, Math.min(18000, 45000 - elapsedMs)),
          maxTokens: 1500,
          systemPrompt: 'You are verifying multiple-choice questions independently. Output strictly valid JSON.',
          userPrompt: `Answer each multiple-choice question below. Return a JSON array of objects [{"idx": number, "answerIndex": 0|1|2|3}].\n\n${JSON.stringify(
            generated.map((g, idx) => ({ idx, question: g.question, options: g.options }))
          )}`,
        });
        const vList = Array.isArray(verifyPayload)
          ? verifyPayload
          : (Array.isArray(verifyPayload?.answers) ? verifyPayload.answers : (Array.isArray(verifyPayload?.results) ? verifyPayload.results : []));
        for (const v of vList) {
          if (v && Number.isInteger(Number(v.idx)) && Number.isInteger(Number(v.answerIndex))) {
            answerByIdx.set(Number(v.idx), Number(v.answerIndex));
          }
        }
      } catch {
        // If verification call fails or times out, flag questions for manual review
      }
    }

    const finalQuestions = generated.map((g, idx) => {
      const verifiedIdx = answerByIdx.get(idx);
      const agrees = verifiedIdx !== undefined && verifiedIdx === g.correctIndex;
      return {
        ...g,
        needsReview: !agrees,
      };
    });

    db.aiGenerationUsage[adminKey] = {
      date: todayStr,
      count: usedToday + finalQuestions.length,
    };
    await persistDB(db);

    const needsReviewCount = finalQuestions.filter((q) => q.needsReview).length;
    addAuditLog(req.user?.username || 'ADMIN', 'AI_QUESTIONS_GENERATED', 'ai_generator', quizId || cleanSubject, {
      count: finalQuestions.length,
      needsReviewCount,
      subject: cleanSubject,
      provider: cfg.provider,
    });

    res.json({
      success: true,
      questions: finalQuestions,
      needsReviewCount,
      remainingToday: Math.max(0, AI_DAILY_QUESTION_LIMIT - (usedToday + finalQuestions.length)),
      provider: cfg.provider,
      model: cfg.model,
    });
  } catch (err) {
    res.status(502).json({ error: err.message || 'AI generation failed.' });
  }
});

// ====================================================================
// SERVE STATIC CLIENT IN PRODUCTION
// ====================================================================

const distPath = path.join(__dirname, 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.use((req, res) => {
    if (req.path.startsWith('/api')) {
      return res.status(404).json({ error: 'Endpoint not found' });
    }
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

// ====================================================================
// SERVER START
// ====================================================================

if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Battle of Brains 2026 Authoritative Central API Server`);
    console.log(`📡 Local:   http://localhost:${PORT}`);
    console.log(`🌐 Network: http://0.0.0.0:${PORT}`);
    console.log(`🛡️  RBAC & Server Scoring: ACTIVE`);
    if (getPostgresPool()) {
      initNeonPostgresSeed(readDB())
        .then(() => refreshFromSupabase({ force: true }))
        .catch(() => {});
    }
  });
}

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  if (res.headersSent) {
    return next(err);
  }
  res.status(err.status || 500).json({
    error: err.message || 'Internal Server Error',
    path: req.originalUrl || req.url
  });
});

export default app;
