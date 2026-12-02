import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  PlusCircle,
  Play,
  Square,
  Trash2,
  Pencil,
  Save,
  X,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Users,
  Clock,
  ListChecks,
  Shuffle,
  UserCheck,
  Search,
  Download,
  Upload,
  FileCheck2,
  Sparkles,
  CopyPlus,
  AlertTriangle,
} from 'lucide-react';
import {
  apiAdminListQuizzes,
  apiAdminCreateQuiz,
  apiAdminUpdateQuiz,
  apiAdminStartQuiz,
  apiAdminStopQuiz,
  apiAdminDeleteQuiz,
  apiAdminBulkDeleteQuizzes,
  apiAdminDeleteAllQuizzes,
  apiAdminImportAndStartQuiz,
  apiAdminImportQuizQuestions,
  apiAdminCopyQuizToBank,
  apiGetCompetition,
  apiGetQuestions,
  apiGetParticipants,
  getAdminProfile,
} from '../../utils/api';
import {
  downloadPerQuizTemplate,
  validateQuizExcelFile,
} from '../../utils/storage';
import AiGenerateModal from './AiGenerateModal';

// <input type="datetime-local"> works in the browser's local time (PKT for the admins)
const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null);
const formatWhen = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';

const STATE_STYLES = {
  LIVE: 'bg-emerald-500/15 text-emerald-600 border-emerald-500/40',
  AWAITING_QUESTIONS: 'bg-amber-500/15 text-amber-600 border-amber-500/40',
  UPCOMING: 'bg-amber-500/15 text-amber-600 border-amber-500/40',
  ENDED: 'bg-slate-500/15 text-slate-500 border-slate-500/30',
};

const EMPTY_AUDIENCE = { type: 'all', departments: [], semesters: [], studentIds: [] };

const isApprovedParticipant = (p) =>
  p && (p.registrationStatus === 'Approved' || p.status === 'Verified' || p.status === 'Approved');
const participantDept = (p) => String(p?.department || p?.degreeProgram || '').trim();
const participantSem = (p) => String(p?.semester || '').trim();

// Turn a saved quiz audience into editor state (and back)
const audienceToForm = (audience) => ({
  ...EMPTY_AUDIENCE,
  type: audience?.type || 'all',
  departments: audience?.departments || [],
  semesters: audience?.semesters || [],
  studentIds: audience?.studentIds || [],
});
const audienceFromForm = (a) => {
  if (a.type === 'students') return { type: 'students', studentIds: a.studentIds };
  if (a.type === 'batch') return { type: 'batch', departments: a.departments, semesters: a.semesters };
  return { type: 'all' };
};

const audienceSummary = (audience) => {
  if (!audience || audience.type === 'all' || !audience.type) return 'All students';
  if (audience.type === 'students') return `${(audience.studentIds || []).length} selected student(s)`;
  const parts = [...(audience.departments || []), ...(audience.semesters || [])];
  return `Batch: ${parts.join(' · ') || '—'}`;
};

const ALLOWED_PROGRAM_DEPARTMENTS = ['BS Computer Science', 'BS Software Engineering'];
const TARGET_BATCH_SEMESTERS = ['7th Semester', '8th Semester'];

const canonicalProgramDept = (raw) => {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('computer science') || s === 'bscs' || s === 'bs cs' || s === 'bs-cs') return 'BS Computer Science';
  if (s.includes('software engineering') || s === 'bsse' || s === 'bs se' || s === 'bs-se') return 'BS Software Engineering';
  return '';
};

function AudiencePicker({
  value,
  onChange,
  participants,
  isDark,
  input,
  muted,
  scopedDepartments = [],
  scopedSemesters = [],
}) {
  const [search, setSearch] = useState('');
  const hasDeptScope = Array.isArray(scopedDepartments) && scopedDepartments.length > 0;
  const hasSemScope = Array.isArray(scopedSemesters) && scopedSemesters.length > 0;
  const isScoped = hasDeptScope || hasSemScope;
  const approved = useMemo(() => {
    const base = (participants || []).filter(isApprovedParticipant);
    if (!isScoped) return base;
    return base.filter((p) => {
      const deptOk = !hasDeptScope || scopedDepartments.includes(canonicalProgramDept(participantDept(p)));
      const semOk = !hasSemScope || scopedSemesters.includes(participantSem(p));
      return deptOk && semOk;
    });
  }, [participants, isScoped, hasDeptScope, hasSemScope, scopedDepartments, scopedSemesters]);
  const departments = useMemo(() => {
    if (hasDeptScope) return scopedDepartments;
    return [...ALLOWED_PROGRAM_DEPARTMENTS];
  }, [hasDeptScope, scopedDepartments]);
  const semesters = useMemo(() => {
    if (hasSemScope) return scopedSemesters;
    const list = [...TARGET_BATCH_SEMESTERS];
    (value.semesters || []).forEach((s) => {
      if (s && !list.includes(s)) list.push(s);
    });
    return list;
  }, [hasSemScope, scopedSemesters, value.semesters]);
  const shownStudents = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return approved;
    return approved.filter((p) =>
      [p.fullName, p.studentId, p.email, participantDept(p), participantSem(p)]
        .some((v) => String(v || '').toLowerCase().includes(term))
    );
  }, [approved, search]);

  const batchMatches = useMemo(() => {
    if (value.type !== 'batch') return 0;
    return approved.filter((p) => {
      const pDeptCanon = canonicalProgramDept(participantDept(p)) || participantDept(p);
      const deptOk =
        !value.departments.length ||
        value.departments.some((d) => (canonicalProgramDept(d) || d) === pDeptCanon);
      const semOk = !value.semesters.length || value.semesters.includes(participantSem(p));
      return deptOk && semOk;
    }).length;
  }, [approved, value]);

  const toggle = (key, item) => {
    const list = value[key] || [];
    onChange({ ...value, [key]: list.includes(item) ? list.filter((x) => x !== item) : [...list, item] });
  };
  const chip = (active) =>
    `px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
      active
        ? 'bg-blue-600 border-blue-600 text-white'
        : isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-100'
    }`;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5">
        {(isScoped
          ? [
              ['batch', `Batch (${[...scopedDepartments, ...scopedSemesters].join(' • ') || 'scoped'})`],
              ['students', 'Specific students'],
            ]
          : [
              ['all', 'All approved students'],
              ['batch', 'Batch (department / semester)'],
              ['students', 'Specific students'],
            ]
        ).map(([type, label]) => (
          <button key={type} type="button" onClick={() => onChange({ ...value, type })} className={chip(value.type === type)}>
            {label}
          </button>
        ))}
      </div>

      {value.type === 'batch' && (
        <div className="space-y-2">
          <div>
            <div className={`text-[11px] font-bold uppercase mb-1 ${muted}`}>Departments (none = any)</div>
            <div className="flex flex-wrap gap-1.5">
              {departments.length === 0 && <span className={`text-xs ${muted}`}>No approved students yet.</span>}
              {departments.map((d) => (
                <button key={d} type="button" onClick={() => toggle('departments', d)} className={chip(value.departments.includes(d))}>{d}</button>
              ))}
            </div>
          </div>
          <div>
            <div className={`text-[11px] font-bold uppercase mb-1 ${muted}`}>Semesters (none = any)</div>
            <div className="flex flex-wrap gap-1.5">
              {semesters.map((s) => (
                <button key={s} type="button" onClick={() => toggle('semesters', s)} className={chip(value.semesters.includes(s))}>{s}</button>
              ))}
            </div>
          </div>
          <div className={`text-[11px] ${muted}`}>{batchMatches} approved student(s) match this batch right now.</div>
        </div>
      )}

      {value.type === 'students' && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${muted}`} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, ID, department…"
                className={`w-full pl-8 pr-3 py-2 rounded-xl border text-xs ${input}`}
              />
            </div>
            <button
              type="button"
              onClick={() => onChange({ ...value, studentIds: Array.from(new Set([...value.studentIds, ...shownStudents.map((p) => p.studentId)])) })}
              className={chip(false)}
            >
              Select shown
            </button>
            <button type="button" onClick={() => onChange({ ...value, studentIds: [] })} className={chip(false)}>
              Clear
            </button>
          </div>
          <div className={`max-h-56 overflow-y-auto rounded-xl border divide-y ${isDark ? 'border-slate-800 divide-slate-800' : 'border-slate-200 divide-slate-200'}`}>
            {shownStudents.length === 0 && <div className={`p-3 text-xs ${muted}`}>No approved students found.</div>}
            {shownStudents.map((p) => (
              <label key={p.studentId} className={`flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'}`}>
                <input
                  type="checkbox"
                  checked={value.studentIds.includes(p.studentId)}
                  onChange={() => toggle('studentIds', p.studentId)}
                  className="w-4 h-4 accent-blue-600"
                />
                <span className="font-semibold">{p.fullName}</span>
                <span className={`font-mono ${muted}`}>{p.studentId}</span>
                <span className={`ml-auto ${muted}`}>{[participantDept(p), participantSem(p)].filter(Boolean).join(' • ')}</span>
              </label>
            ))}
          </div>
          <div className={`text-[11px] font-bold ${muted}`}>
            <UserCheck className="w-3.5 h-3.5 inline mr-1" />
            {value.studentIds.length} student(s) selected
          </div>
        </div>
      )}
    </div>
  );
}

export default function QuizzesManager({ isDark = true }) {
  const adminProfile = useMemo(() => getAdminProfile(), []);
  const scopedDepartments = useMemo(() => {
    if (!adminProfile || adminProfile.adminLevel !== 'sub') return [];
    return Array.isArray(adminProfile.assignedDepartments) ? adminProfile.assignedDepartments.filter(Boolean) : [];
  }, [adminProfile]);
  const scopedSemesters = useMemo(() => {
    if (!adminProfile || adminProfile.adminLevel !== 'sub') return [];
    return Array.isArray(adminProfile.assignedSemesters) ? adminProfile.assignedSemesters.filter(Boolean) : [];
  }, [adminProfile]);
  const defaultAudience = useMemo(
    () => (scopedDepartments.length > 0 || scopedSemesters.length > 0
      ? { type: 'batch', departments: [...scopedDepartments], semesters: [...scopedSemesters] }
      : { ...EMPTY_AUDIENCE }),
    [scopedDepartments, scopedSemesters]
  );

  const [quizzes, setQuizzes] = useState([]);
  const [subjectsCatalog, setSubjectsCatalog] = useState([]);
  const [questionBank, setQuestionBank] = useState([]);
  const [participants, setParticipants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [selectedQuizIds, setSelectedQuizIds] = useState([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [message, setMessage] = useState({ text: '', isError: false });

  const [form, setForm] = useState({
    title: '',
    questionSource: 'bank',
    subject: 'all',
    questionSet: 'all',
    topicsText: '',
    difficulty: 'All',
    questionCount: 14,
    startNow: false,
    startAt: '',
    endAt: '',
    timePerQuestionSeconds: 15,
    audience: defaultAudience,
    shuffleQuestions: true,
    shuffleOptions: true,
  });
  const [creating, setCreating] = useState(false);
  const [breakdown, setBreakdown] = useState(null);

  const [editing, setEditing] = useState(null); // { id, title, startAt, endAt, audience, shuffleQuestions, shuffleOptions }
  const [validationReportModal, setValidationReportModal] = useState(null); // { quiz, fileName, report }
  const [importModal, setImportModal] = useState(null); // { quiz, mode: 'start'|'scheduled', fileName, report, extendEndTime, submitting, serverResult, mismatchInfo }
  const [aiModalQuiz, setAiModalQuiz] = useState(null);

  const card = isDark ? 'bg-slate-900/90 border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900 shadow-sm';
  const input = isDark
    ? 'bg-slate-950 border-slate-700 text-white placeholder-slate-500'
    : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  const flash = (text, isError = false) => {
    setMessage({ text, isError });
    setTimeout(() => setMessage((m) => (m.text === text ? { text: '', isError: false } : m)), 5000);
  };

  const load = async (quiet = false) => {
    if (!quiet) setLoading(true);
    const [res, comp, qList, people] = await Promise.all([
      apiAdminListQuizzes(),
      apiGetCompetition().catch(() => null),
      apiGetQuestions().catch(() => []),
      apiGetParticipants().catch(() => []),
    ]);
    if (Array.isArray(people)) setParticipants(people);
    if (res.success) setQuizzes(res.quizzes || []);
    else if (!quiet) flash(res.error || 'Could not load quizzes.', true);
    if (comp && Array.isArray(comp.subjects)) setSubjectsCatalog(comp.subjects);
    if (Array.isArray(qList)) setQuestionBank(qList);
    setLoading(false);
  };

  useEffect(() => {
    load();
    const timer = setInterval(() => load(true), 30000);
    return () => clearInterval(timer);
  }, []);

  const subjectOptions = useMemo(() => {
    const map = new Map();
    (subjectsCatalog || []).forEach((s) => {
      if (s?.name) map.set(s.name.trim().toLowerCase(), s.name.trim());
    });
    (questionBank || []).forEach((q) => {
      const name = String(q?.subjectName || q?.subject || '').trim();
      if (name && !map.has(name.toLowerCase())) map.set(name.toLowerCase(), name);
    });
    return Array.from(map.values());
  }, [subjectsCatalog, questionBank]);

  const setTopicOptions = useMemo(() => {
    const sets = new Set();
    (questionBank || []).forEach((q) => {
      const qSubj = String(q?.subjectName || q?.subject || '').trim();
      if (form.subject !== 'all' && qSubj.toLowerCase() !== form.subject.toLowerCase()) return;
      const tag = String(q?.questionSet || q?.topic || '').trim();
      if (tag) sets.add(tag);
    });
    return Array.from(sets);
  }, [questionBank, form.subject]);

  const matchingQuestionsCount = useMemo(() => {
    return (questionBank || []).filter((q) => {
      if (!q || q.isActive === false) return false;
      const qSubj = String(q.subjectName || q.subject || '').trim();
      const qSet = String(q.questionSet || q.topic || '').trim();
      const qDiff = String(q.difficulty || 'Moderate').trim().toLowerCase();
      if (form.subject !== 'all' && qSubj.toLowerCase() !== form.subject.toLowerCase()) return false;
      if (form.questionSet !== 'all' && qSet.toLowerCase() !== form.questionSet.toLowerCase()) return false;
      if (form.difficulty !== 'All') {
        if (form.difficulty === 'Advance') {
          if (qDiff !== 'advance' && qDiff !== 'advanced' && qDiff !== 'hard') return false;
        } else if (form.difficulty === 'Moderate') {
          if (qDiff !== 'moderate' && qDiff !== 'medium' && qDiff !== 'intermediate') return false;
        } else if (qDiff !== form.difficulty.toLowerCase()) {
          return false;
        }
      }
      return true;
    }).length;
  }, [questionBank, form.subject, form.questionSet, form.difficulty]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setBreakdown(null);
    const isImport = form.questionSource === 'import';
    if (isImport && !form.startAt) {
      flash('Start date & time is required for import-at-start quizzes.', true);
      return;
    }
    if (!isImport && !form.startNow && !form.startAt) {
      flash('Choose a start date & time, or tick "Start immediately".', true);
      return;
    }
    if (form.audience.type === 'students' && form.audience.studentIds.length === 0) {
      flash('Select at least one student, or choose "All approved students".', true);
      return;
    }
    if (form.audience.type === 'batch' && !form.audience.departments.length && !form.audience.semesters.length) {
      flash('Choose at least one department or semester for the batch.', true);
      return;
    }
    setCreating(true);
    const startIso = !isImport && form.startNow ? new Date().toISOString() : fromLocalInput(form.startAt);
    const topics = isImport
      ? form.topicsText.split(',').map((t) => t.trim()).filter(Boolean)
      : (form.questionSet && form.questionSet !== 'all' ? [form.questionSet] : []);
    const res = await apiAdminCreateQuiz({
      title: form.title,
      questionSource: form.questionSource,
      subject: form.subject,
      questionSet: isImport ? (topics[0] || '') : form.questionSet,
      topics,
      difficulty: form.difficulty,
      questionCount: Number(form.questionCount),
      plannedQuestionCount: Number(form.questionCount),
      startAt: startIso,
      endAt: fromLocalInput(form.endAt),
      timePerQuestionSeconds: Number(form.timePerQuestionSeconds),
      audience: audienceFromForm(form.audience),
      shuffleQuestions: form.shuffleQuestions,
      shuffleOptions: form.shuffleOptions,
    });
    setCreating(false);
    if (res.success) {
      flash(
        isImport
          ? `"${res.quiz?.title}" scheduled (Just-in-time import). Download its template and import questions at start time.`
          : `"${res.quiz?.title}" created. ${form.startNow ? 'It is live now.' : 'Students will be able to join when it starts.'}`
      );
      setForm((f) => ({ ...f, title: '', topicsText: '', startAt: '', endAt: '', startNow: false }));
      load(true);
    } else {
      flash(res.error || 'Failed to create quiz.', true);
      if (res.subjectBreakdown) setBreakdown(res.subjectBreakdown);
    }
  };

  // Pure client-side validation (no network call)
  const handleValidateFileOnly = async (e, quiz) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !quiz) return;
    try {
      const report = await validateQuizExcelFile(file, {
        defaultSubject: quiz.subjectFilter !== 'All Subjects' ? quiz.subjectFilter : '',
        defaultSet: quiz.topics?.[0] || quiz.questionSet || '',
        expectedQuizId: quiz.id,
      });
      setValidationReportModal({ quiz, fileName: file.name, report });
    } catch (err) {
      flash(err?.message || 'Could not parse file.', true);
    }
  };

  const openImportDialog = (quiz, mode = 'start') => {
    if (mode === 'scheduled') {
      const ok = window.confirm(
        'Warning: Importing now will store the questions on the server before the quiz starts. Are you sure you want to continue?'
      );
      if (!ok) return;
    }
    setImportModal({
      quiz,
      mode,
      fileName: '',
      report: null,
      parseError: '',
      extendEndTime: true,
      confirmQuizIdMismatch: false,
      submitting: false,
      serverError: '',
      mismatchInfo: null,
    });
  };

  const handleImportDialogFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !importModal?.quiz) return;
    const quiz = importModal.quiz;
    try {
      const report = await validateQuizExcelFile(file, {
        defaultSubject: quiz.subjectFilter !== 'All Subjects' ? quiz.subjectFilter : '',
        defaultSet: quiz.topics?.[0] || quiz.questionSet || '',
        expectedQuizId: quiz.id,
      });
      setImportModal((prev) => prev ? {
        ...prev,
        fileName: file.name,
        report,
        parseError: '',
        confirmQuizIdMismatch: false,
        serverError: '',
        mismatchInfo: null,
      } : prev);
    } catch (err) {
      setImportModal((prev) => prev ? {
        ...prev,
        fileName: file.name,
        report: null,
        parseError: err?.message || 'Could not parse Excel/CSV file.',
      } : prev);
    }
  };

  const submitImportDialog = async (allowCountMismatch = false) => {
    if (!importModal?.quiz || !importModal?.report) return;
    const { quiz, mode, report, extendEndTime, confirmQuizIdMismatch } = importModal;
    if (report.quizIdMismatch && !confirmQuizIdMismatch) {
      setImportModal((prev) => prev ? {
        ...prev,
        serverError: `This file was created for quiz "${report.fileQuizId}". Tick the confirmation checkbox to allow importing into "${quiz.title}".`,
      } : prev);
      return;
    }
    if (report.rejected.length > 0) {
      setImportModal((prev) => prev ? { ...prev, serverError: 'Fix rejected rows in the file before importing.' } : prev);
      return;
    }
    if (report.validQuestions.length === 0) {
      setImportModal((prev) => prev ? { ...prev, serverError: 'No valid questions found in the file.' } : prev);
      return;
    }
    setImportModal((prev) => prev ? { ...prev, submitting: true, serverError: '', mismatchInfo: null } : prev);
    const payload = {
      questions: report.validQuestions,
      allowCountMismatch,
      extendEndTime: mode === 'start' ? Boolean(extendEndTime) : false,
      fileQuizId: report.fileQuizId || '',
      allowQuizIdMismatch: Boolean(confirmQuizIdMismatch),
    };
    const res = mode === 'start'
      ? await apiAdminImportAndStartQuiz(quiz.id, payload)
      : await apiAdminImportQuizQuestions(quiz.id, payload);

    if (res.success) {
      setImportModal(null);
      flash(
        mode === 'start'
          ? `"${quiz.title}" imported ${res.importedCount} question(s) and is now LIVE.`
          : `"${quiz.title}" imported ${res.importedCount} question(s). It will open at its scheduled start time.`
      );
      load(true);
    } else if (res.status === 409 && res.expected !== undefined && res.got !== undefined) {
      setImportModal((prev) => prev ? {
        ...prev,
        submitting: false,
        mismatchInfo: { expected: res.expected, got: res.got },
        serverError: res.error || `Expected ${res.expected} questions, got ${res.got}.`,
      } : prev);
    } else {
      setImportModal((prev) => prev ? {
        ...prev,
        submitting: false,
        serverError: res.error || 'Import failed.',
      } : prev);
    }
  };

  const runAction = async (id, fn, okText) => {
    setBusyId(id);
    const res = await fn();
    setBusyId(null);
    if (res.success) {
      flash(okText);
      load(true);
    } else {
      flash(res.error || 'Action failed.', true);
    }
  };

  const handleDelete = async (quiz) => {
    if (!window.confirm(`Delete "${quiz.title}"? Students will no longer see it. Their past attempts and results are kept.`)) return;
    setBusyId(quiz.id);
    const res = await apiAdminDeleteQuiz(quiz.id);
    setBusyId(null);
    if (res.success) {
      setQuizzes((prev) => prev.filter((q) => q.id !== quiz.id));
      setSelectedQuizIds((prev) => prev.filter((id) => id !== quiz.id));
      flash('Quiz deleted.');
      load(true);
    } else {
      flash(res.error || 'Failed to delete quiz.', true);
    }
  };

  const toggleSelectQuiz = (id) => {
    setSelectedQuizIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllQuizzes = () => {
    if (quizzes.length === 0) return;
    if (selectedQuizIds.length === quizzes.length) {
      setSelectedQuizIds([]);
    } else {
      setSelectedQuizIds(quizzes.map((q) => q.id));
    }
  };

  const handleBulkDeleteQuizzes = async () => {
    if (selectedQuizIds.length === 0) return;
    if (!window.confirm(`Delete ${selectedQuizIds.length} selected quiz(zes)? Students' past attempts and results are kept.`)) return;
    setBulkDeleting(true);
    const res = await apiAdminBulkDeleteQuizzes(selectedQuizIds);
    setBulkDeleting(false);
    if (res.success) {
      const idSet = new Set(selectedQuizIds);
      setQuizzes((prev) => prev.filter((q) => !idSet.has(q.id)));
      setSelectedQuizIds([]);
      flash(`Deleted ${res.removed ?? idSet.size} quiz(zes).`);
      load(true);
    } else {
      flash(res.error || 'Failed to delete selected quizzes.', true);
    }
  };

  const handleDeleteAllQuizzes = async () => {
    if (quizzes.length === 0) return;
    const typed = window.prompt(
      `DANGER: This will permanently delete ALL ${quizzes.length} quizzes (students' past attempts/results are kept).\n\nType DELETE ALL to confirm:`
    );
    if (typed !== 'DELETE ALL') {
      if (typed !== null) flash('Confirmation did not match "DELETE ALL". Cancelled.', true);
      return;
    }
    setBulkDeleting(true);
    const res = await apiAdminDeleteAllQuizzes();
    setBulkDeleting(false);
    if (res.success) {
      setQuizzes([]);
      setSelectedQuizIds([]);
      flash(`Deleted all ${res.removed ?? ''} quizzes.`);
      load(true);
    } else {
      flash(res.error || 'Failed to delete all quizzes.', true);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    await runAction(
      editing.id,
      () => apiAdminUpdateQuiz(editing.id, {
        title: editing.title,
        startAt: fromLocalInput(editing.startAt),
        endAt: fromLocalInput(editing.endAt),
        audience: audienceFromForm(editing.audience),
        shuffleQuestions: editing.shuffleQuestions,
        shuffleOptions: editing.shuffleOptions,
      }),
      'Quiz updated.'
    );
    setEditing(null);
  };

  const counts = {
    LIVE: quizzes.filter((q) => q.state === 'LIVE').length,
    AWAITING_QUESTIONS: quizzes.filter((q) => q.state === 'AWAITING_QUESTIONS').length,
    UPCOMING: quizzes.filter((q) => q.state === 'UPCOMING').length,
    ENDED: quizzes.filter((q) => q.state === 'ENDED').length,
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className={`pb-3 border-b ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
        <h1 className={`text-xl sm:text-2xl font-heading font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
          <CalendarClock className="w-6 h-6 text-blue-500" />
          <span>Quizzes</span>
        </h1>
        <p className={`text-xs sm:text-sm mt-1 ${muted}`}>
          Create bank-based or just-in-time import quizzes and assign each one to all students, a batch, or specific students. Assigned students
          can take a quiz once while it is live, and need your approval (Retake Permissions tab) to retake it or take one they missed.
        </p>
        <div className="flex flex-wrap gap-2 mt-3 text-[11px] font-bold">
          <span className={`px-2.5 py-1 rounded-full border ${STATE_STYLES.LIVE}`}>{counts.LIVE} Live</span>
          {counts.AWAITING_QUESTIONS > 0 && (
            <span className={`px-2.5 py-1 rounded-full border ${STATE_STYLES.AWAITING_QUESTIONS}`}>{counts.AWAITING_QUESTIONS} Awaiting Questions</span>
          )}
          <span className={`px-2.5 py-1 rounded-full border ${STATE_STYLES.UPCOMING}`}>{counts.UPCOMING} Upcoming</span>
          <span className={`px-2.5 py-1 rounded-full border ${STATE_STYLES.ENDED}`}>{counts.ENDED} Ended</span>
        </div>
      </div>

      {message.text && (
        <div className={`flex items-center gap-2 p-3 rounded-xl border text-xs font-semibold ${
          message.isError ? 'bg-rose-500/10 border-rose-500/30 text-rose-500' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600'
        }`}>
          {message.isError ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{message.text}</span>
        </div>
      )}

      {/* Create quiz */}
      <form onSubmit={handleCreate} className={`p-5 rounded-2xl border space-y-4 ${card}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading font-bold text-sm flex items-center gap-2">
            <PlusCircle className="w-4 h-4 text-blue-500" />
            <span>Create New Quiz</span>
          </h2>
          <div className={`inline-flex p-1 rounded-xl border text-xs font-bold ${isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'}`}>
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, questionSource: 'bank' }))}
              className={`px-3 py-1 rounded-lg cursor-pointer transition-colors ${
                form.questionSource === 'bank' ? 'bg-blue-600 text-white' : muted
              }`}
            >
              From Question Bank
            </button>
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, questionSource: 'import', startNow: false }))}
              className={`px-3 py-1 rounded-lg cursor-pointer transition-colors ${
                form.questionSource === 'import' ? 'bg-purple-600 text-white' : muted
              }`}
            >
              Just-in-time Import (at start)
            </button>
          </div>
        </div>
        {form.questionSource === 'import' && (
          <div className={`p-3 rounded-xl border text-xs ${isDark ? 'bg-purple-950/20 border-purple-500/30 text-purple-200' : 'bg-purple-50 border-purple-200 text-purple-900'}`}>
            Questions will <strong>not</strong> be stored on the server when creating this quiz. Download its Excel template, prepare questions offline, and use <strong>Import &amp; Start</strong> when it is time to begin.
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="sm:col-span-2 space-y-1">
            <span className={`text-[11px] font-bold uppercase ${muted}`}>Title</span>
            <input
              type="text"
              required
              maxLength={150}
              placeholder="e.g. Web Security - Set 1 (2026-12-01)"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className={`w-full px-3 py-2.5 rounded-xl border text-sm ${input}`}
            />
          </label>
          <label className="space-y-1">
            <span className={`text-[11px] font-bold uppercase ${muted}`}>
              {form.questionSource === 'import' ? 'Planned Questions (1-200)' : `Questions (Avail: ${matchingQuestionsCount})`}
            </span>
            <input
              type="number"
              min={1}
              max={200}
              required
              value={form.questionCount}
              onChange={(e) => setForm({ ...form, questionCount: e.target.value })}
              className={`w-full px-3 py-2.5 rounded-xl border text-sm ${input}`}
            />
          </label>
          <label className="space-y-1">
            <span className={`text-[11px] font-bold uppercase ${muted}`}>Seconds / question</span>
            <input
              type="number"
              min={5}
              max={300}
              value={form.timePerQuestionSeconds}
              onChange={(e) => setForm({ ...form, timePerQuestionSeconds: e.target.value })}
              className={`w-full px-3 py-2.5 rounded-xl border text-sm ${input}`}
            />
          </label>
          <label className="space-y-1">
            <span className={`text-[11px] font-bold uppercase ${muted}`}>Subject Scope</span>
            <select
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value, questionSet: 'all' })}
              className={`w-full px-3 py-2.5 rounded-xl border text-sm ${input}`}
            >
              <option value="all">All Active Subjects (Balanced)</option>
              {subjectOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          {form.questionSource === 'import' ? (
            <label className="space-y-1">
              <span className={`text-[11px] font-bold uppercase ${muted}`}>Topics (comma separated)</span>
              <input
                type="text"
                placeholder="e.g. SQL Injection, XSS"
                value={form.topicsText}
                onChange={(e) => setForm({ ...form, topicsText: e.target.value })}
                className={`w-full px-3 py-2.5 rounded-xl border text-sm ${input}`}
              />
            </label>
          ) : (
            <label className="space-y-1">
              <span className={`text-[11px] font-bold uppercase ${muted}`}>Set / Topic / Date</span>
              <select
                value={form.questionSet}
                onChange={(e) => setForm({ ...form, questionSet: e.target.value })}
                className={`w-full px-3 py-2.5 rounded-xl border text-sm ${input}`}
              >
                <option value="all">All Sets / Topics</option>
                {setTopicOptions.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
          )}
          <label className="space-y-1">
            <span className={`text-[11px] font-bold uppercase ${muted}`}>Difficulty Level</span>
            <select
              value={form.difficulty}
              onChange={(e) => setForm({ ...form, difficulty: e.target.value })}
              className={`w-full px-3 py-2.5 rounded-xl border text-sm ${input}`}
            >
              <option value="All">All Levels (Mixed)</option>
              <option value="Easy">Easy Only</option>
              <option value="Moderate">Moderate Only</option>
              <option value="Advance">Advance / Hard Only</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className={`text-[11px] font-bold uppercase ${muted}`}>
              Starts at {form.questionSource === 'import' ? '*' : ''}
            </span>
            <input
              type="datetime-local"
              required={form.questionSource === 'import'}
              disabled={form.questionSource === 'bank' && form.startNow}
              value={form.startAt}
              onChange={(e) => setForm({ ...form, startAt: e.target.value })}
              className={`w-full px-3 py-2.5 rounded-xl border text-sm ${input} ${form.questionSource === 'bank' && form.startNow ? 'opacity-50' : ''}`}
            />
          </label>
          <label className="space-y-1">
            <span className={`text-[11px] font-bold uppercase ${muted}`}>Ends at (optional)</span>
            <input
              type="datetime-local"
              value={form.endAt}
              onChange={(e) => setForm({ ...form, endAt: e.target.value })}
              className={`w-full px-3 py-2.5 rounded-xl border text-sm ${input}`}
            />
          </label>
          {form.questionSource === 'bank' && (
            <label className="sm:col-span-2 flex items-center gap-2 text-sm cursor-pointer self-end pb-2.5">
              <input
                type="checkbox"
                checked={form.startNow}
                onChange={(e) => setForm({ ...form, startNow: e.target.checked })}
                className="w-4 h-4 accent-blue-600"
              />
              <span>Start immediately</span>
            </label>
          )}
        </div>
        <div className={`p-3 rounded-xl border space-y-2 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <div className={`text-[11px] font-bold uppercase flex items-center gap-1.5 ${muted}`}>
            <Users className="w-3.5 h-3.5" /> Assign to
          </div>
          <AudiencePicker
            value={form.audience}
            onChange={(audience) => setForm((f) => ({ ...f, audience }))}
            participants={participants}
            isDark={isDark}
            input={input}
            muted={muted}
            scopedDepartments={scopedDepartments}
            scopedSemesters={scopedSemesters}
          />
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.shuffleQuestions}
              onChange={(e) => setForm({ ...form, shuffleQuestions: e.target.checked })}
              className="w-4 h-4 accent-blue-600"
            />
            <span>Shuffle question order for each student</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.shuffleOptions}
              onChange={(e) => setForm({ ...form, shuffleOptions: e.target.checked })}
              className="w-4 h-4 accent-blue-600"
            />
            <span>Shuffle answer options</span>
          </label>
        </div>
        <p className={`text-[11px] ${muted}`}>
          Questions are picked at random from the question bank, spread evenly across your active subjects. Without an end time the quiz stays live until you stop it.
        </p>
        {breakdown && (
          <div className={`p-3 rounded-xl border text-xs ${isDark ? 'border-rose-500/30 bg-rose-500/5' : 'border-rose-200 bg-rose-50'}`}>
            <div className="font-bold mb-1.5">Questions available per subject:</div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(breakdown).map(([k, v]) => (
                <span
                  key={k}
                  className={`px-2 py-0.5 rounded-lg border font-mono text-[11px] ${
                    v && typeof v === 'object' && v.hasEnough === false
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-500 font-bold'
                      : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                  }`}
                >
                  {v && typeof v === 'object' ? `${v.name || k}: ${v.available} avail / ${v.required} req` : `${k}: ${v}`}
                </span>
              ))}
            </div>
          </div>
        )}
        <button
          type="submit"
          disabled={creating}
          className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-heading font-bold text-sm flex items-center gap-2 cursor-pointer"
        >
          <PlusCircle className="w-4 h-4" />
          <span>{creating ? 'Creating…' : 'Create Quiz'}</span>
        </button>
      </form>

      {/* Quiz list */}
      <div className={`p-5 rounded-2xl border space-y-4 ${card}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            {quizzes.length > 0 && (
              <input
                type="checkbox"
                checked={quizzes.length > 0 && selectedQuizIds.length === quizzes.length}
                onChange={toggleSelectAllQuizzes}
                aria-label="Select all quizzes"
                title="Select / Deselect All Quizzes"
                className="w-4 h-4 rounded accent-rose-600 cursor-pointer"
              />
            )}
            <h2 className="font-heading font-bold text-sm flex items-center gap-2">
              <ListChecks className="w-4 h-4 text-blue-500" />
              <span>All Quizzes ({quizzes.length})</span>
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedQuizIds.length > 0 && (
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={handleBulkDeleteQuizzes}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{bulkDeleting ? 'Deleting…' : `Delete Selected (${selectedQuizIds.length})`}</span>
              </button>
            )}
            {quizzes.length > 0 && (
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={handleDeleteAllQuizzes}
                className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-60 text-rose-500 border border-rose-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                title="Delete all quizzes"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{bulkDeleting ? 'Deleting…' : `Delete All (${quizzes.length})`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => load()}
              className={`p-2 rounded-lg cursor-pointer ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {!loading && quizzes.length === 0 && <p className={`text-sm ${muted}`}>No quizzes yet. Create the first one above.</p>}

        <div className="space-y-3">
          {quizzes.map((quiz) => {
            const isEditing = editing?.id === quiz.id;
            const busy = busyId === quiz.id;
            const isSelected = selectedQuizIds.includes(quiz.id);
            return (
              <div key={quiz.id} className={`p-4 rounded-xl border space-y-3 ${
                isSelected
                  ? isDark ? 'border-rose-500/50 bg-rose-950/20' : 'border-rose-300 bg-rose-50/50'
                  : isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50/60'
              }`}>
                {!isEditing ? (
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectQuiz(quiz.id)}
                        aria-label={`Select ${quiz.title}`}
                        className="mt-1 w-4 h-4 rounded accent-rose-600 cursor-pointer shrink-0"
                      />
                      <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-heading font-bold text-sm">{quiz.title}</span>
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-black ${STATE_STYLES[quiz.state] || ''}`}>
                          {quiz.state}
                        </span>
                        {quiz.subjectFilter && quiz.subjectFilter !== 'All Subjects' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-400 border border-indigo-500/30">
                            {quiz.subjectFilter}
                          </span>
                        )}
                        {quiz.questionSet && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-400 border border-purple-500/30">
                            {quiz.questionSet}
                          </span>
                        )}
                        {quiz.difficultyFilter && quiz.difficultyFilter !== 'All Levels' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                            {quiz.difficultyFilter}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-500 border border-sky-500/30 flex items-center gap-1">
                          <Users className="w-3 h-3" /> {audienceSummary(quiz.audience)}
                        </span>
                        {(quiz.shuffleQuestions || quiz.shuffleOptions) && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/15 text-teal-500 border border-teal-500/30 flex items-center gap-1">
                            <Shuffle className="w-3 h-3" /> {quiz.shuffleQuestions && quiz.shuffleOptions ? 'Questions + options shuffled' : quiz.shuffleQuestions ? 'Questions shuffled' : 'Options shuffled'}
                          </span>
                        )}
                        {quiz.stats?.pendingRetakeRequests > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-500/15 text-blue-500 border border-blue-500/40">
                            {quiz.stats.pendingRetakeRequests} retake request(s)
                          </span>
                        )}
                      </div>
                      <div className={`text-xs flex flex-wrap gap-x-4 gap-y-1 ${muted}`}>
                        <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> Start: {formatWhen(quiz.startAt)}</span>
                        <span>End: {quiz.endAt ? formatWhen(quiz.endAt) : 'until stopped'}</span>
                        <span>{quiz.questionCount} questions • {quiz.timePerQuestionSeconds}s each</span>
                        <span className="flex items-center gap-1">
                          <Users className="w-3.5 h-3.5" />
                          {quiz.stats?.studentsFinished || 0} finished
                          {quiz.stats?.studentsInProgress ? ` • ${quiz.stats.studentsInProgress} taking it now` : ''}
                        </span>
                      </div>
                    </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {quiz.questionSource === 'import' && !quiz.hasQuestions && quiz.state !== 'ENDED' && (() => {
                        const startMs = quiz.startAt ? new Date(quiz.startAt).getTime() : null;
                        const canImportAndStart = !startMs || Date.now() >= (startMs - 30 * 60 * 1000);
                        return (
                          <>
                            <button
                              type="button"
                              onClick={() => downloadPerQuizTemplate(quiz)}
                              className="px-2.5 py-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/30 text-xs font-bold flex items-center gap-1 cursor-pointer"
                              title="Download per-quiz Excel template"
                            >
                              <Download className="w-3.5 h-3.5" /> Download template
                            </button>
                            <label className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 text-xs font-bold flex items-center gap-1 cursor-pointer">
                              <FileCheck2 className="w-3.5 h-3.5" /> Validate file
                              <input
                                type="file"
                                accept=".xlsx,.xls,.csv"
                                onChange={(e) => handleValidateFileOnly(e, quiz)}
                                className="hidden"
                              />
                            </label>
                            <button
                              type="button"
                              disabled={!canImportAndStart || busy}
                              onClick={() => openImportDialog(quiz, 'start')}
                              title={canImportAndStart ? 'Import questions and start quiz now' : 'Enabled 30 minutes before startAt'}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Upload className="w-3.5 h-3.5" /> Import &amp; Start
                            </button>
                            {quiz.state === 'UPCOMING' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openImportDialog(quiz, 'scheduled')}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-[11px] font-bold cursor-pointer"
                                title="Import questions now and start automatically at start time"
                              >
                                Import now, start at start time
                              </button>
                            )}
                          </>
                        );
                      })()}
                      {quiz.questionSource === 'import' && quiz.state === 'ENDED' && quiz.hasQuestions && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => runAction(quiz.id, () => apiAdminCopyQuizToBank(quiz.id), 'Quiz questions copied to Question Bank.')}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <CopyPlus className="w-3.5 h-3.5" /> Copy questions to bank
                        </button>
                      )}
                      {quiz.state !== 'LIVE' && (quiz.questionSource !== 'import' || quiz.hasQuestions) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => runAction(quiz.id, () => apiAdminStartQuiz(quiz.id), `"${quiz.title}" is live now.`)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" /> {quiz.state === 'ENDED' ? 'Re-open' : 'Start now'}
                        </button>
                      )}
                      {quiz.state === 'LIVE' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(`Stop "${quiz.title}" now? Students still taking it will not be able to submit more answers.`)) {
                              runAction(quiz.id, () => apiAdminStopQuiz(quiz.id), `"${quiz.title}" stopped.`);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5" /> Stop
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditing({
                          id: quiz.id,
                          title: quiz.title,
                          startAt: toLocalInput(quiz.startAt),
                          endAt: toLocalInput(quiz.endAt),
                          audience: audienceToForm(quiz.audience),
                          shuffleQuestions: quiz.shuffleQuestions !== false,
                          shuffleOptions: quiz.shuffleOptions === true,
                        })}
                        className="px-3 py-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-500 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" /> Edit
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDelete(quiz)}
                        className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 cursor-pointer"
                        title="Delete quiz"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <input
                        type="text"
                        value={editing.title}
                        onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                        className={`px-3 py-2 rounded-xl border text-sm ${input}`}
                        placeholder="Title"
                      />
                      <input
                        type="datetime-local"
                        value={editing.startAt}
                        onChange={(e) => setEditing({ ...editing, startAt: e.target.value })}
                        className={`px-3 py-2 rounded-xl border text-sm ${input}`}
                        title="Starts at"
                      />
                      <input
                        type="datetime-local"
                        value={editing.endAt}
                        onChange={(e) => setEditing({ ...editing, endAt: e.target.value })}
                        className={`px-3 py-2 rounded-xl border text-sm ${input}`}
                        title="Ends at (empty = until stopped)"
                      />
                    </div>
                    <div className={`p-3 rounded-xl border space-y-2 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                      <div className={`text-[11px] font-bold uppercase flex items-center gap-1.5 ${muted}`}>
                        <Users className="w-3.5 h-3.5" /> Assign to
                      </div>
                      <AudiencePicker
                        value={editing.audience}
                        onChange={(audience) => setEditing((ed) => ({ ...ed, audience }))}
                        participants={participants}
                        isDark={isDark}
                        input={input}
                        muted={muted}
                        scopedDepartments={scopedDepartments}
                        scopedSemesters={scopedSemesters}
                      />
                    </div>
                    <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editing.shuffleQuestions}
                          onChange={(e) => setEditing({ ...editing, shuffleQuestions: e.target.checked })}
                          className="w-4 h-4 accent-blue-600"
                        />
                        <span>Shuffle question order</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editing.shuffleOptions}
                          onChange={(e) => setEditing({ ...editing, shuffleOptions: e.target.checked })}
                          className="w-4 h-4 accent-blue-600"
                        />
                        <span>Shuffle answer options</span>
                      </label>
                      <span className={`text-[11px] self-center ${muted}`}>(applies to attempts started after saving)</span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleSaveEdit}
                        className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" /> Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-700'}`}
                      >
                        <X className="w-3.5 h-3.5" /> Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Browser-only File Validation Report Modal */}
      {validationReportModal && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className={`w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border p-5 sm:p-6 shadow-2xl space-y-4 ${card}`}>
            <div className={`flex items-center justify-between pb-3 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="font-heading font-black text-base">Local File Validation Report</h3>
                  <p className={`text-xs ${muted}`}>{validationReportModal.fileName} • Checked in browser (no upload)</p>
                </div>
              </div>
              <button type="button" onClick={() => setValidationReportModal(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const r = validationReportModal.report;
              const expected = validationReportModal.quiz.plannedQuestionCount || validationReportModal.quiz.questionCount;
              return (
                <div className="space-y-3 text-xs">
                  {r.quizIdMismatch && (
                    <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-500 font-bold flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Quiz ID mismatch: file meta says "{r.fileQuizId}", expected "{validationReportModal.quiz.id}".</span>
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className={`p-3 rounded-xl border ${isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                      <span className={muted}>Valid Rows</span>
                      <div className="text-lg font-mono font-black text-emerald-500">{r.validQuestions.length}</div>
                    </div>
                    <div className={`p-3 rounded-xl border ${isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                      <span className={muted}>Planned</span>
                      <div className="text-lg font-mono font-black">{expected}</div>
                    </div>
                    <div className={`p-3 rounded-xl border ${isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                      <span className={muted}>Rejected</span>
                      <div className="text-lg font-mono font-black text-rose-500">{r.rejected.length}</div>
                    </div>
                    <div className={`p-3 rounded-xl border ${isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                      <span className={muted}>Duplicates</span>
                      <div className="text-lg font-mono font-black text-amber-500">{r.duplicatesCount}</div>
                    </div>
                  </div>
                  {r.rejected.length > 0 && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 space-y-1">
                      <div className="font-bold">Rejected Rows ({r.rejected.length}):</div>
                      <ul className="list-disc pl-4 font-mono space-y-0.5 max-h-40 overflow-y-auto">
                        {r.rejected.map((rej, idx) => (
                          <li key={idx}>Row {rej.row}: {rej.reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {r.duplicateRows.length > 0 && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 space-y-1">
                      <div className="font-bold">Duplicate Statements inside File ({r.duplicateRows.length}):</div>
                      <ul className="list-disc pl-4 font-mono space-y-0.5 max-h-32 overflow-y-auto">
                        {r.duplicateRows.map((d, idx) => (
                          <li key={idx}>Row {d.row}: {d.question}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Import & Start / Scheduled Import Modal */}
      {importModal && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className={`w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border p-5 sm:p-6 shadow-2xl space-y-4 ${card}`}>
            <div className={`flex items-center justify-between pb-3 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <div className="flex items-center gap-2">
                <Upload className="w-5 h-5 text-emerald-500" />
                <div>
                  <h3 className="font-heading font-black text-base">
                    {importModal.mode === 'start' ? 'Import Questions & Start Quiz' : 'Import Questions (Start at Scheduled Time)'}
                  </h3>
                  <p className={`text-xs ${muted}`}>{importModal.quiz.title} • Planned: {importModal.quiz.plannedQuestionCount || importModal.quiz.questionCount} questions</p>
                </div>
              </div>
              <button type="button" onClick={() => setImportModal(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <label className={`flex flex-col items-center justify-center p-5 rounded-xl border-2 border-dashed cursor-pointer transition-colors ${
                isDark ? 'border-slate-700 hover:border-emerald-500 bg-slate-950/40' : 'border-slate-300 hover:border-emerald-500 bg-slate-50'
              }`}>
                <Upload className="w-6 h-6 text-emerald-500 mb-1.5" />
                <span className="text-xs font-bold">{importModal.fileName || 'Click to choose Excel (.xlsx / .xls) or CSV file'}</span>
                <input type="file" accept=".xlsx,.xls,.csv" onChange={handleImportDialogFile} className="hidden" />
              </label>

              {importModal.parseError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs font-bold">
                  {importModal.parseError}
                </div>
              )}

              {importModal.report && (
                <div className="space-y-2.5 text-xs">
                  {importModal.report.quizIdMismatch && (
                    <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-500 space-y-2">
                      <div className="font-bold">
                        Import blocked: this file's meta quizId ("{importModal.report.fileQuizId}") does not match "{importModal.quiz.id}".
                      </div>
                      <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(importModal.confirmQuizIdMismatch)}
                          onChange={(e) => setImportModal((prev) => prev ? { ...prev, confirmQuizIdMismatch: e.target.checked } : prev)}
                          className="w-4 h-4 accent-amber-500"
                        />
                        <span>I understand this file was made for another quiz</span>
                      </label>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-3 font-bold">
                    <span className="text-emerald-500">Valid: {importModal.report.validQuestions.length}</span>
                    <span className={muted}>Planned: {importModal.quiz.plannedQuestionCount || importModal.quiz.questionCount}</span>
                    <span className={importModal.report.rejected.length ? 'text-rose-500' : muted}>Rejected: {importModal.report.rejected.length}</span>
                    <span className={importModal.report.duplicatesCount ? 'text-amber-500' : muted}>Duplicates: {importModal.report.duplicatesCount}</span>
                  </div>
                  {importModal.report.rejected.length > 0 && (
                    <ul className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 list-disc pl-6 font-mono space-y-0.5 max-h-36 overflow-y-auto">
                      {importModal.report.rejected.map((rej, idx) => (
                        <li key={idx}>Row {rej.row}: {rej.reason}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {importModal.mode === 'start' && (
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importModal.extendEndTime}
                    onChange={(e) => setImportModal((prev) => prev ? { ...prev, extendEndTime: e.target.checked } : prev)}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  <span>Extend end time by the delay (if starting after scheduled start time)</span>
                </label>
              )}

              {importModal.serverError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs font-bold space-y-2">
                  <div>{importModal.serverError}</div>
                  {importModal.mismatchInfo && (
                    <button
                      type="button"
                      disabled={importModal.submitting}
                      onClick={() => submitImportDialog(true)}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer"
                    >
                      Start with {importModal.mismatchInfo.got} questions
                    </button>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setImportModal(null)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-700'}`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    !importModal.report ||
                    importModal.report.rejected.length > 0 ||
                    importModal.report.validQuestions.length === 0 ||
                    (importModal.report.quizIdMismatch && !importModal.confirmQuizIdMismatch) ||
                    importModal.submitting
                  }
                  onClick={() => submitImportDialog(false)}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {importModal.submitting
                    ? 'Importing…'
                    : importModal.mode === 'start'
                      ? 'Import & Start now'
                      : 'Import questions'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Generate with AI Modal */}
      <AiGenerateModal
        isOpen={Boolean(aiModalQuiz)}
        onClose={() => setAiModalQuiz(null)}
        isDark={isDark}
        initialSubject={aiModalQuiz?.subjectFilter || ''}
        initialTopics={aiModalQuiz?.topics || []}
        initialDifficulty={aiModalQuiz?.difficultyFilter || 'Moderate'}
        initialCount={aiModalQuiz?.plannedQuestionCount || aiModalQuiz?.questionCount || 10}
        quizId={aiModalQuiz?.id || ''}
        quizTitle={aiModalQuiz?.title || ''}
        subjects={subjectsCatalog}
      />
    </div>
  );
}
