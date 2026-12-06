import React, { useEffect, useRef, useState } from 'react';
import { Zap, Clock, CalendarClock, RotateCcw, CheckCircle2, AlertCircle, Send, Hourglass, PlayCircle, XCircle, Ban, Lock } from 'lucide-react';
import { apiGetStudentQuizzes, apiRequestQuizRetake } from '../utils/api';
import { getLoggedInStudent } from '../utils/storage';

const formatWhen = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';

const formatCountdown = (ms) => {
  if (ms <= 0) return 'Starting…';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  return `${m}m ${sec}s`;
};

const STATE_BADGE_LIGHT = {
  LIVE: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  AWAITING_QUESTIONS: 'bg-amber-100 text-amber-800 border-amber-300',
  UPCOMING: 'bg-amber-100 text-amber-800 border-amber-300',
  ENDED: 'bg-slate-100 text-slate-600 border-slate-300',
};

const STATE_BADGE_DARK = {
  LIVE: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  AWAITING_QUESTIONS: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  UPCOMING: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  ENDED: 'bg-slate-800 text-slate-300 border-slate-700',
};

// All quizzes the admin created: join live ones, wait for upcoming ones, request retakes for past ones
export default function StudentQuizList({ onStartQuiz, onReviewQuiz, isDark = false }) {
  const [quizzes, setQuizzes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [clockOffset, setClockOffset] = useState(0); // server time - local time
  const [now, setNow] = useState(Date.now());
  const [requestingFor, setRequestingFor] = useState(null);
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const pendingStartRef = useRef(new Set());

  const loadInFlightRef = useRef(false);
  const load = async (quiet = false) => {
    if (quiet && (loadInFlightRef.current || document.hidden)) return;
    loadInFlightRef.current = true;
    if (!quiet) setLoading(true);
    try {
      const res = await apiGetStudentQuizzes();
      if (res.success) {
        setQuizzes(res.quizzes || []);
        if (res.serverTime) setClockOffset(res.serverTime - Date.now());
        setError('');
      } else if (!quiet || quizzes.length === 0) {
        setError(res.status === 401 || res.status === 403 ? 'Please log in again to see your quizzes.' : res.error || 'Could not load quizzes.');
      }
    } finally {
      loadInFlightRef.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const refresh = setInterval(() => load(true), 10000);
    const onFocus = () => load(true);
    const onVis = () => { if (!document.hidden) load(true); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(refresh);
      clearInterval(tick);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // When an upcoming quiz reaches its start time, refresh so the student can join right away
  const serverNow = now + clockOffset;
  useEffect(() => {
    quizzes.forEach((q) => {
      if (q.state === 'UPCOMING' && q.startAt && new Date(q.startAt).getTime() <= serverNow && !pendingStartRef.current.has(q.id)) {
        pendingStartRef.current.add(q.id);
        setTimeout(() => {
          pendingStartRef.current.delete(q.id);
          load(true);
        }, 1500);
      }
    });
  }, [serverNow, quizzes]);

  const submitRetakeRequest = async (quiz) => {
    setSending(true);
    const res = await apiRequestQuizRetake(quiz.id, reason);
    setSending(false);
    if (res.success) {
      setNotice(`Retake request for "${quiz.title}" sent. You'll be able to start it as soon as the admin approves.`);
      setRequestingFor(null);
      setReason('');
      load(true);
    } else {
      setNotice('');
      setError(res.error || 'Could not send the retake request.');
    }
  };

  const live = quizzes.filter((q) => q.state === 'LIVE');
  const upcoming = quizzes.filter((q) => q.state === 'UPCOMING' || q.state === 'AWAITING_QUESTIONS');
  const past = quizzes.filter((q) => q.state === 'ENDED');

  const cancelledLocalSet = (() => {
    try {
      const stu = getLoggedInStudent();
      const raw = stu?.studentId ? localStorage.getItem(`bob_cancelled_quizzes_${stu.studentId}`) : null;
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch { return new Set(); }
  })();

  const renderAction = (q) => {
    const isCancelled = q.myStatus === 'CANCELLED' || q.isCancelled || cancelledLocalSet.has(q.id);
    if (isCancelled) {
      return (
        <div className="px-4 py-2 rounded-xl bg-rose-100 border border-rose-300 text-rose-800 text-xs font-black flex items-center gap-1.5">
          <Ban className="w-4 h-4" />
          <span>Quiz Cancelled (Locked)</span>
        </div>
      );
    }
    if (q.myStatus === 'LOCKED' || q.isLockedPendingAdmin) {
      return (
        <div className="px-4 py-2 rounded-xl bg-amber-100 border border-amber-300 text-amber-900 text-xs font-black flex items-center gap-1.5">
          <Lock className="w-4 h-4" />
          <span>Locked — Wait for Admin</span>
        </div>
      );
    }
    if (q.canStart) {
      const label = q.myStatus === 'IN_PROGRESS'
        ? 'Resume Quiz'
        : q.hasRetakePermission
          ? 'Start Retake (Approved)'
          : 'Start Quiz';
      return (
        <button
          type="button"
          onClick={() => onStartQuiz(q.id)}
          className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-heading font-black text-xs shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2 cursor-pointer transition-all hover:scale-[1.02]"
        >
          {q.myStatus === 'IN_PROGRESS' ? <PlayCircle className="w-4 h-4" /> : <Zap className="w-4 h-4" />}
          <span>{label}</span>
        </button>
      );
    }
    if (q.state === 'AWAITING_QUESTIONS') {
      return (
        <div className="px-4 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-2">
          <Hourglass className="w-4 h-4 animate-pulse shrink-0 text-amber-600" />
          <span>Be Ready! Admin is preparing questions — quiz will start shortly</span>
        </div>
      );
    }
    if (q.state === 'UPCOMING') {
      const startMs = q.startAt ? new Date(q.startAt).getTime() : null;
      return (
        <div className="px-4 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-2">
          <Hourglass className="w-4 h-4 animate-pulse shrink-0 text-amber-600" />
          <span>
            {startMs
              ? `Be Ready! Opens in ${formatCountdown(startMs - serverNow)}`
              : 'Be Ready! Waiting for the admin to start the quiz'}
          </span>
        </div>
      );
    }
    if (q.retakeRequest?.status === 'PENDING') {
      return (
        <div className="px-4 py-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 text-xs font-bold flex items-center gap-2">
          <Clock className="w-4 h-4" />
          <span>Retake request pending approval</span>
        </div>
      );
    }
    if (q.canRequestRetake) {
      return (
        <button
          type="button"
          onClick={() => {
            setRequestingFor(q.id);
            setReason('');
            setError('');
          }}
          className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-heading font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
          <span>Request Retake</span>
        </button>
      );
    }
    return null;
  };

  const STATE_BADGE = isDark ? STATE_BADGE_DARK : STATE_BADGE_LIGHT;

  const statusLine = (q) => {
    if (q.myStatus === 'CANCELLED' || q.isCancelled || cancelledLocalSet.has(q.id)) {
      return (
        <span className={`inline-flex items-center gap-1 font-bold ${isDark ? 'text-rose-400' : 'text-rose-700'}`}>
          <Ban className="w-3.5 h-3.5" />
          Cancelled by Admin — permanently blocked and cannot be reopened.
        </span>
      );
    }
    if (q.myStatus === 'LOCKED' || q.isLockedPendingAdmin) {
      return (
        <span className={`inline-flex items-center gap-1 font-bold ${isDark ? 'text-amber-300' : 'text-amber-800'}`}>
          <Lock className="w-3.5 h-3.5" />
          Locked for security rule violation — waiting for admin decision.
        </span>
      );
    }
    switch (q.myStatus) {
      case 'ATTEMPTED':
        return (
          <span className={`inline-flex items-center gap-1 ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
            <CheckCircle2 className="w-3.5 h-3.5" />
            Attempted{q.attemptsCount > 1 ? ` ${q.attemptsCount}×` : ''} • Score {q.lastScore ?? 0}/{q.questionCount}
            {q.lastAttemptStatus === 'terminated' ? ' (closed for rule violation)' : ''}
          </span>
        );
      case 'MISSED':
        return (
          <span className={`inline-flex items-center gap-1 ${isDark ? 'text-rose-400' : 'text-rose-700'}`}>
            <XCircle className="w-3.5 h-3.5" /> Missed — you did not attempt this quiz
          </span>
        );
      case 'IN_PROGRESS':
        return <span className={isDark ? 'text-blue-400' : 'text-blue-700'}>In progress — resume before the timer runs out</span>;
      case 'AVAILABLE':
        return <span className={isDark ? 'text-emerald-400' : 'text-emerald-700'}>Live now — you can join</span>;
      case 'AWAITING_QUESTIONS':
        return <span className={`font-bold ${isDark ? 'text-amber-300' : 'text-amber-800'}`}>Starting shortly — the administrator is loading the questions</span>;
      default:
        return <span className={isDark ? 'text-amber-400' : 'text-amber-700'}>Upcoming</span>;
    }
  };

  const renderQuiz = (q) => (
    <div key={q.id} className={`p-3.5 sm:p-4 rounded-lg border space-y-2.5 text-left ${
      isDark ? 'bg-slate-800/75 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-200 text-slate-900'
    }`}>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className={`font-heading font-black text-sm sm:text-base ${isDark ? 'text-white' : 'text-slate-900'}`}>{q.title}</h4>
            <span className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${STATE_BADGE[q.state] || ''}`}>
              {q.state === 'LIVE' ? '● Live' : q.state === 'AWAITING_QUESTIONS' ? 'Starting Shortly' : q.state === 'UPCOMING' ? 'Upcoming' : 'Ended'}
            </span>
            {q.subjectFilter && q.subjectFilter !== 'All Subjects' && (
              <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                isDark ? 'bg-slate-900 text-slate-200 border-slate-700' : 'bg-white text-slate-700 border-slate-200'
              }`}>
                {q.subjectFilter}
              </span>
            )}
            {q.questionSet && (
              <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                isDark ? 'bg-slate-900 text-slate-200 border-slate-700' : 'bg-white text-slate-700 border-slate-200'
              }`}>
                {q.questionSet}
              </span>
            )}
            {q.difficultyFilter && q.difficultyFilter !== 'All Levels' && (
              <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                isDark ? 'bg-amber-500/20 text-amber-300 border-amber-500/30' : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}>
                {q.difficultyFilter}
              </span>
            )}
          </div>
          <div className={`text-xs flex flex-wrap gap-x-4 gap-y-0.5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="w-3.5 h-3.5" />
              {q.startAt ? formatWhen(q.startAt) : 'Start time not set'}
              {q.endAt ? ` → ${formatWhen(q.endAt)}` : ''}
            </span>
            <span>{q.questionCount} questions • {q.timePerQuestionSeconds}s each</span>
          </div>
          <div className="text-xs font-semibold">{statusLine(q)}</div>
          {q.retakeRequest?.status === 'REJECTED' && (
            <div className={`text-[11px] ${isDark ? 'text-rose-400' : 'text-rose-700'}`}>
              Your last retake request was declined{q.retakeRequest.adminNote ? `: "${q.retakeRequest.adminNote}"` : '.'}
            </div>
          )}
          {q.hasRetakePermission && q.myStatus !== 'IN_PROGRESS' && (
            <div className={`text-[11px] font-bold ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>Retake approved by the admin — you have one more attempt.</div>
          )}
        </div>
        <div className="shrink-0 flex flex-wrap items-center gap-2">
          {q.myStatus === 'ATTEMPTED' && q.state === 'ENDED' && typeof onReviewQuiz === 'function' && (
            <button
              type="button"
              onClick={() => onReviewQuiz(q.id)}
              className={`w-full sm:w-auto px-3.5 py-2.5 rounded-xl border font-heading font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                isDark
                  ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-300'
                  : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-800'
              }`}
              title="See your answers vs correct answers & class difficulty tags"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Mistake X-Ray</span>
            </button>
          )}
          {q.myStatus === 'ATTEMPTED' && q.state === 'LIVE' && (
            <span className={`px-3 py-2 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 ${
              isDark
                ? 'bg-slate-900 border-slate-700 text-slate-400'
                : 'bg-slate-100 border-slate-300 text-slate-600'
            }`}>
              <Lock className="w-3 h-3" />
              <span>X-Ray Unlocks After Quiz Ends</span>
            </span>
          )}
          {renderAction(q)}
        </div>
      </div>

      {requestingFor === q.id && (
        <div className={`p-3 rounded-xl border space-y-2 ${
          isDark ? 'bg-indigo-950/60 border-indigo-500/40' : 'bg-indigo-50 border-indigo-200'
        }`}>
          <label className={`text-xs font-bold block ${isDark ? 'text-indigo-200' : 'text-indigo-900'}`}>
            Why do you need a retake? (the admin will see this)
          </label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder={q.myStatus === 'MISSED' ? 'e.g. I could not attend because…' : 'e.g. My internet disconnected during the quiz…'}
            className={`w-full px-3 py-2 rounded-lg border text-sm ${
              isDark ? 'bg-slate-900 border-indigo-500/40 text-white placeholder-slate-400' : 'bg-white border-indigo-200 text-slate-900'
            }`}
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={sending}
              onClick={() => submitRetakeRequest(q)}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" /> {sending ? 'Sending…' : 'Send Request'}
            </button>
            <button
              type="button"
              onClick={() => setRequestingFor(null)}
              className={`px-4 py-2 rounded-lg border text-xs font-bold cursor-pointer ${
                isDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-white border-slate-300 text-slate-700'
              }`}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const section = (title, list, empty) => (
    <div className="space-y-3">
      <h3 className={`text-xs font-black uppercase tracking-wider ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{title} ({list.length})</h3>
      {list.length === 0 ? <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{empty}</p> : list.map(renderQuiz)}
    </div>
  );

  return (
    <div className={`p-4 sm:p-5 rounded-xl border space-y-4 ${
      isDark ? 'bg-slate-900/90 border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
    }`}>
      <div className={`flex items-center justify-between gap-3 pb-3 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <div>
          <h3 className={`text-base sm:text-lg font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>Published Quizzes &amp; Exam Schedule</h3>
          <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            Select a live quiz to enter full-screen exam mode, track upcoming schedules, or request a retake.
          </p>
        </div>
        <button
          type="button"
          onClick={() => load()}
          className={`p-2 rounded-lg border cursor-pointer ${
            isDark ? 'bg-slate-800 border-slate-700 hover:bg-slate-700 text-slate-200' : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-700'
          }`}
          title="Refresh"
        >
          <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {notice && (
        <div className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
          isDark ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' : 'bg-emerald-50 border-emerald-300 text-emerald-800'
        }`}>
          <CheckCircle2 className="w-4 h-4 shrink-0" /> <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
          isDark ? 'bg-rose-500/15 border-rose-500/40 text-rose-300' : 'bg-rose-50 border-rose-300 text-rose-800'
        }`}>
          <AlertCircle className="w-4 h-4 shrink-0" /> <span>{error}</span>
        </div>
      )}

      {loading && quizzes.length === 0 ? (
        <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Loading quizzes…</p>
      ) : quizzes.length === 0 && !error ? (
        <p className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>No quizzes have been published yet. Check back soon.</p>
      ) : (
        <>
          {section('Live now', live, 'No quiz is live right now.')}
          {section('Upcoming', upcoming, 'No upcoming quizzes.')}
          {section('Past quizzes', past, 'No past quizzes yet.')}
        </>
      )}
    </div>
  );
}
