import React, { useEffect, useState } from 'react';
import {
  History,
  Trophy,
  Users,
  FileText,
  Download,
  Upload,
  Calendar,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  Trash2,
  BookOpen,
  BarChart3,
  AlertTriangle,
} from 'lucide-react';
import {
  apiAdminGetQuizHistory,
  apiAdminImportHistoryToBank,
  apiAdminDeleteQuizHistory,
  apiAdminGetQuizInsights,
} from '../../utils/api';

function formatDateTime(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(iso);
  }
}

function slugify(str) {
  return String(str || 'quiz')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'quiz';
}

export default function QuizHistoryManager({ isDark = true, onBankUpdated, onOpenPodium }) {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [detailTab, setDetailTab] = useState('students'); // 'students' | 'questions' | 'insights'
  const [importingId, setImportingId] = useState('');
  const [insights, setInsights] = useState(null);
  const [insightsLoading, setInsightsLoading] = useState(false);

  useEffect(() => {
    if (detailTab !== 'insights' || !selectedId) return;
    let cancelled = false;
    setInsightsLoading(true);
    apiAdminGetQuizInsights(selectedId).then((res) => {
      if (cancelled) return;
      if (res && res.success) setInsights(res);
      else setInsights(null);
      setInsightsLoading(false);
    });
    return () => { cancelled = true; };
  }, [detailTab, selectedId]);

  const loadHistory = async () => {
    setLoading(true);
    setError('');
    const res = await apiAdminGetQuizHistory();
    if (res && res.success && Array.isArray(res.history)) {
      setHistory(res.history);
      if (res.history.length > 0 && !res.history.some((h) => h.id === selectedId)) {
        setSelectedId(res.history[0].id);
      }
    } else {
      setError((res && res.error) || 'Could not load quiz history.');
    }
    setLoading(false);
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const selected = history.find((h) => h.id === selectedId) || history[0] || null;

  const downloadStudentsTxt = (quiz) => {
    if (!quiz) return;
    const students = Array.isArray(quiz.students) ? quiz.students : [];
    const winners = Array.isArray(quiz.winners) && quiz.winners.length > 0
      ? quiz.winners
      : students.filter((s) => s.isWinner);

    const lines = [
      'BATTLE OF BRAINS — COMPLETED QUIZ STUDENT REPORT',
      '='.repeat(80),
      `Quiz Title : ${quiz.title || 'Untitled Quiz'}`,
      `Completed  : ${formatDateTime(quiz.completedAt)}`,
      `Subject    : ${quiz.subjectFilter || 'All Subjects'}`,
      `Questions  : ${quiz.questionCount || (quiz.questions || []).length || 0}`,
      `Total Students: ${students.length}`,
      '',
    ];

    if (winners.length > 0) {
      lines.push('WINNER(S):');
      winners.forEach((w) => {
        lines.push(
          `  * ${w.fullName || 'N/A'} (${w.studentId || 'N/A'}) | Email: ${w.email || '—'} | Score: ${w.score}/${w.totalQuestions || quiz.questionCount || 0} (${w.percentage ?? 0}%)`
        );
      });
      lines.push('');
    } else {
      lines.push('WINNER(S): No completed high-score submissions recorded.', '');
    }

    lines.push('PARTICIPATING STUDENTS:', '-'.repeat(80));
    if (students.length === 0) {
      lines.push('No student attempts recorded for this quiz.');
    } else {
      students.forEach((s, idx) => {
        const tag = s.isWinner ? ' [WINNER]' : '';
        lines.push(
          `${String(idx + 1).padStart(2, '0')}. Rank #${s.rank || idx + 1}${tag} | Name: ${s.fullName || 'N/A'} | Roll No: ${s.studentId || 'N/A'} | Email: ${s.email || '—'} | Dept: ${s.department || '—'} | Score: ${s.score}/${s.totalQuestions || quiz.questionCount || 0} (${s.percentage ?? 0}%) | Status: ${s.status || 'Completed'}`
        );
      });
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugify(quiz.title)}-students-${String(quiz.completedAt || '').slice(0, 10) || 'report'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadQuestionsTxt = (quiz) => {
    if (!quiz) return;
    const qs = Array.isArray(quiz.questions) ? quiz.questions : [];
    const labels = ['A', 'B', 'C', 'D'];
    const lines = [
      'BATTLE OF BRAINS — ASSIGNED QUIZ QUESTIONS',
      '='.repeat(80),
      `Quiz Title : ${quiz.title || 'Untitled Quiz'}`,
      `Completed  : ${formatDateTime(quiz.completedAt)}`,
      `Subject    : ${quiz.subjectFilter || 'All Subjects'}`,
      `Total Questions Assigned: ${qs.length}`,
      '='.repeat(80),
      '',
    ];

    qs.forEach((q, idx) => {
      const opts = Array.isArray(q.options) ? q.options : [];
      const correctIdx = typeof q.correctOptionIndex === 'number'
        ? q.correctOptionIndex
        : typeof q.correctAnswer === 'number'
          ? q.correctAnswer
          : 0;
      lines.push(
        `Q${idx + 1}. [${q.subjectName || q.subject || quiz.subjectFilter || 'General'} | ${q.difficulty || 'Moderate'}] ${q.question || ''}`
      );
      opts.forEach((opt, oIdx) => {
        const mark = oIdx === correctIdx ? ' (CORRECT)' : '';
        lines.push(`   ${labels[oIdx] || oIdx + 1}) ${opt}${mark}`);
      });
      if (q.explanation) {
        lines.push(`   Explanation: ${q.explanation}`);
      }
      lines.push('');
    });

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugify(quiz.title)}-questions-${String(quiz.completedAt || '').slice(0, 10) || 'export'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportToBank = async (quiz) => {
    if (!quiz) return;
    setImportingId(quiz.id);
    setError('');
    setStatusMsg('');
    const res = await apiAdminImportHistoryToBank(quiz.id);
    setImportingId('');
    if (res && res.success) {
      setStatusMsg(
        `Imported ${res.importedCount} question(s) into Question Bank` +
          (res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} duplicates skipped)` : '') +
          '.'
      );
      if (typeof onBankUpdated === 'function') {
        try { await onBankUpdated(); } catch {}
      }
      loadHistory();
    } else {
      setError((res && res.error) || 'Failed to import questions to Question Bank.');
    }
  };

  const handleDeleteRecord = async (quiz) => {
    if (!quiz) return;
    if (!window.confirm(`Delete history record for "${quiz.title}"?`)) return;
    const res = await apiAdminDeleteQuizHistory(quiz.id);
    if (res && res.success) {
      setHistory((prev) => prev.filter((h) => h.id !== quiz.id));
      if (selectedId === quiz.id) setSelectedId('');
    }
  };

  const card = isDark
    ? 'bg-slate-900/90 border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const subCard = isDark
    ? 'bg-slate-950/70 border-slate-800'
    : 'bg-slate-50 border-slate-200';

  return (
    <div className="space-y-6">
      <div className={`rounded-2xl border p-6 shadow-sm ${card}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center shrink-0">
              <History className="w-5 h-5 text-blue-500" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-heading font-black">Quiz History</h2>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-mono font-bold border ${
                  isDark ? 'bg-blue-500/15 text-blue-400 border-blue-500/30' : 'bg-blue-50 text-blue-700 border-blue-200'
                }`}>
                  {history.length} Completed
                </span>
              </div>
              <p className={`text-xs mt-1 ${muted}`}>
                Completed quizzes saved with Quiz Name & Date. Click any quiz to view/download Students & Winner or Assigned Questions.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadHistory}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
              isDark
                ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-500 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-500 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {loading ? (
        <div className={`rounded-2xl border p-12 text-center text-sm ${card} ${muted}`}>
          Loading completed quiz history...
        </div>
      ) : history.length === 0 ? (
        <div className={`rounded-2xl border p-12 text-center space-y-2 ${card}`}>
          <History className={`w-10 h-10 mx-auto ${muted}`} />
          <h3 className="font-heading font-bold text-base">No Completed Quizzes Yet</h3>
          <p className={`text-xs max-w-md mx-auto ${muted}`}>
            When a quiz ends or is stopped in Quizzes & Schedule, it is automatically saved here with its students, winner, and assigned questions.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Completed Quizzes List */}
          <div className={`lg:col-span-4 rounded-2xl border p-4 space-y-2.5 ${card}`}>
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider px-1 pb-1 border-b border-slate-700/30">
              Completed Quizzes ({history.length})
            </div>
            <div className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
              {history.map((item) => {
                const isSelected = selected && selected.id === item.id;
                const winner = (item.winners && item.winners[0]) || (item.students || []).find((s) => s.isWinner);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? isDark
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-blue-50 border-blue-500 text-slate-900'
                        : isDark
                          ? 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                          : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <strong className="font-heading font-bold text-sm leading-snug line-clamp-1">
                        {item.title || 'Untitled Quiz'}
                      </strong>
                      <ChevronRight className={`w-4 h-4 shrink-0 mt-0.5 ${isSelected ? 'text-blue-500' : muted}`} />
                    </div>
                    <div className={`mt-1.5 flex items-center gap-1.5 text-[11px] font-mono ${muted}`}>
                      <Calendar className="w-3 h-3 shrink-0" />
                      <span>{formatDateTime(item.completedAt)}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-mono font-bold">
                      <span className={`px-2 py-0.5 rounded border ${
                        isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-white border-slate-200 text-slate-700'
                      }`}>
                        {(item.students || []).length} Students
                      </span>
                      <span className={`px-2 py-0.5 rounded border ${
                        isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-white border-slate-200 text-slate-700'
                      }`}>
                        {(item.questions || []).length || item.questionCount || 0} Qs
                      </span>
                      {winner && (
                        <span className={`px-2 py-0.5 rounded border truncate max-w-full ${
                          isDark ? 'bg-amber-500/15 border-amber-500/30 text-amber-300' : 'bg-amber-50 border-amber-200 text-amber-700'
                        }`}>
                          Winner: {winner.fullName}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Selected Quiz Detail (2 Options: Students & Winner | Assigned Questions) */}
          {selected && (
            <div className={`lg:col-span-8 rounded-2xl border p-5 space-y-5 ${card}`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-700/30">
                <div>
                  <h3 className="text-lg font-heading font-black">{selected.title}</h3>
                  <div className={`text-xs mt-1 flex flex-wrap items-center gap-3 ${muted}`}>
                    <span>Completed: {formatDateTime(selected.completedAt)}</span>
                    <span>•</span>
                    <span>Subject: {selected.subjectFilter || 'All Subjects'}</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {typeof onOpenPodium === 'function' && (
                    <button
                      type="button"
                      onClick={() => onOpenPodium(selected.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white shadow-sm cursor-pointer"
                      title="Open Auditorium Winner Podium for this quiz"
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      <span>Winner Podium</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteRecord(selected)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                      isDark
                        ? 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border-rose-500/30'
                        : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                    }`}
                    title="Delete history entry"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>

              {/* 2-Option Switcher */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDetailTab('students')}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-heading font-bold border transition-all cursor-pointer ${
                    detailTab === 'students'
                      ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                      : isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>1. Students & Winner ({(selected.students || []).length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDetailTab('questions')}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-heading font-bold border transition-all cursor-pointer ${
                    detailTab === 'questions'
                      ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                      : isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                  <span>2. Assigned Questions ({(selected.questions || []).length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDetailTab('insights')}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-heading font-bold border transition-all cursor-pointer ${
                    detailTab === 'insights'
                      ? 'bg-amber-600 text-white border-amber-500 shadow-sm'
                      : isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <BarChart3 className="w-4 h-4" />
                  <span>3. Weak-Topic Class Heatmap</span>
                </button>
              </div>

              {/* OPTION 1: STUDENTS & WINNER */}
              {detailTab === 'students' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className={`text-xs ${muted}`}>
                      All students who attempted this quiz, ranked by score & completion time.
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadStudentsTxt(selected)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Students & Winner (.txt)</span>
                    </button>
                  </div>

                  {/* Winner Card */}
                  {(() => {
                    const winners = (selected.winners && selected.winners.length > 0)
                      ? selected.winners
                      : (selected.students || []).filter((s) => s.isWinner);
                    if (winners.length === 0) return null;
                    return (
                      <div className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                        isDark
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                          : 'bg-amber-50 border-amber-300 text-amber-900'
                      }`}>
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                            <Trophy className="w-5 h-5" />
                          </div>
                          <div>
                            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-amber-500">
                              Quiz Winner{winners.length > 1 ? 's' : ''}
                            </div>
                            {winners.map((w) => (
                              <div key={w.studentId} className="text-sm font-heading font-black">
                                {w.fullName} <span className="font-mono text-xs font-semibold">({w.studentId})</span>
                                <span className={`ml-2 text-xs font-normal ${isDark ? 'text-amber-200/80' : 'text-amber-800'}`}>
                                  {w.email}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="text-right font-mono">
                          <div className="text-base font-black">
                            {winners[0].score} / {winners[0].totalQuestions || selected.questionCount || 0}
                          </div>
                          <div className="text-xs font-bold">{winners[0].percentage ?? 0}%</div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Students Table */}
                  <div className={`rounded-xl border overflow-hidden ${subCard}`}>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className={`border-b text-[11px] font-mono uppercase ${
                            isDark ? 'border-slate-800 text-slate-400' : 'border-slate-200 text-slate-500'
                          }`}>
                            <th className="py-2.5 px-3">Rank</th>
                            <th className="py-2.5 px-3">Name & Roll No</th>
                            <th className="py-2.5 px-3">Email</th>
                            <th className="py-2.5 px-3">Score</th>
                            <th className="py-2.5 px-3">Streak & Speed</th>
                            <th className="py-2.5 px-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className={`divide-y ${isDark ? 'divide-slate-800/80' : 'divide-slate-200'}`}>
                          {(selected.students || []).length === 0 ? (
                            <tr>
                              <td colSpan={6} className={`py-8 text-center ${muted}`}>
                                No student attempts were recorded for this quiz.
                              </td>
                            </tr>
                          ) : (
                            (selected.students || []).map((s, idx) => (
                              <tr key={`${s.studentId}-${idx}`}>
                                <td className="py-2.5 px-3 font-mono font-bold">
                                  #{s.rank || idx + 1}
                                  {s.isWinner && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-bold">
                                      WINNER
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="font-bold">{s.fullName}</div>
                                  <div className={`text-[11px] font-mono ${muted}`}>{s.studentId}</div>
                                </td>
                                <td className="py-2.5 px-3 font-mono">{s.email || '—'}</td>
                                <td className="py-2.5 px-3 font-mono font-bold">
                                  {s.score} / {s.totalQuestions || selected.questionCount || 0} ({s.percentage ?? 0}%)
                                </td>
                                <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                                  <span className="text-orange-500 font-bold">🔥 {s.maxStreak || 0}x</span>
                                  {s.avgAnswerSeconds !== null && s.avgAnswerSeconds !== undefined && (
                                    <span className={`ml-1.5 ${muted}`}>⚡ {s.avgAnswerSeconds}s/Q</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                    s.isCompleted
                                      ? isDark ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : isDark ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-amber-50 text-amber-700 border-amber-200'
                                  }`}>
                                    {s.status || 'Completed'}
                                  </span>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* OPTION 2: ASSIGNED QUESTIONS */}
              {detailTab === 'questions' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className={`text-xs ${muted}`}>
                      Exact questions assigned in this quiz ({(selected.questions || []).length}).
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={importingId === selected.id || (selected.questions || []).length === 0}
                        onClick={() => handleImportToBank(selected)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{importingId === selected.id ? 'Importing...' : 'One-Click Import to Bank'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={(selected.questions || []).length === 0}
                        onClick={() => downloadQuestionsTxt(selected)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Download Questions (.txt)</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                    {(selected.questions || []).length === 0 ? (
                      <div className={`p-8 rounded-xl border text-center text-xs ${subCard} ${muted}`}>
                        No assigned questions recorded for this quiz.
                      </div>
                    ) : (
                      (selected.questions || []).map((q, idx) => {
                        const opts = Array.isArray(q.options) ? q.options : [];
                        const correctIdx = typeof q.correctOptionIndex === 'number'
                          ? q.correctOptionIndex
                          : typeof q.correctAnswer === 'number'
                            ? q.correctAnswer
                            : 0;
                        const labels = ['A', 'B', 'C', 'D'];
                        return (
                          <div key={q.id || idx} className={`p-4 rounded-xl border space-y-2 ${subCard}`}>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                              <span className="font-bold text-blue-500">
                                Q{idx + 1} • {q.subjectName || q.subject || selected.subjectFilter || 'General'}
                              </span>
                              <span className={`px-2 py-0.5 rounded border ${
                                isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-white border-slate-200 text-slate-700'
                              }`}>
                                {q.difficulty || 'Moderate'}
                              </span>
                            </div>
                            <p className="text-xs sm:text-sm font-semibold">{q.question}</p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                              {opts.map((opt, oIdx) => {
                                const isAns = oIdx === correctIdx;
                                return (
                                  <div
                                    key={oIdx}
                                    className={`px-2.5 py-1.5 rounded-lg border text-xs ${
                                      isAns
                                        ? isDark
                                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-bold'
                                          : 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold'
                                        : isDark
                                          ? 'bg-slate-900 border-slate-800 text-slate-300'
                                          : 'bg-white border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    {labels[oIdx] || oIdx + 1}) {opt}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
              {/* OPTION 3: WEAK-TOPIC CLASS HEATMAP & TOP 3 FAILED QUESTIONS */}
              {detailTab === 'insights' && (
                <div className="space-y-5">
                  {insightsLoading ? (
                    <div className={`p-8 rounded-xl border text-center text-xs ${subCard} ${muted}`}>
                      Calculating class heatmap & weak topics...
                    </div>
                  ) : !insights || (insights.subjectBreakdown || []).length === 0 ? (
                    <div className={`p-8 rounded-xl border text-center text-xs ${subCard} ${muted}`}>
                      Not enough student answers yet to generate a subject heatmap for this quiz.
                    </div>
                  ) : (
                    <>
                      <div className={`p-4 rounded-xl border space-y-3 ${subCard}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="text-sm font-heading font-black">Subject-Wise Class Accuracy Heatmap</h4>
                            <p className={`text-[11px] ${muted}`}>
                              Sorted from weakest topic to strongest ({insights.totalAttempts} student attempts, {insights.overallAccuracyPercentage}% overall class accuracy)
                            </p>
                          </div>
                        </div>

                        <div className="space-y-2.5">
                          {(insights.subjectBreakdown || []).map((subj) => {
                            const pct = subj.accuracyPercentage || 0;
                            const barColor =
                              pct < 45 ? 'bg-rose-500' : pct < 75 ? 'bg-amber-500' : 'bg-emerald-500';
                            const textColor =
                              pct < 45 ? 'text-rose-500' : pct < 75 ? 'text-amber-500' : 'text-emerald-500';
                            return (
                              <div key={subj.subject} className="space-y-1">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-bold">{subj.subject}</span>
                                  <span className={`font-mono font-black ${textColor}`}>
                                    {pct}% ({subj.correctCount}/{subj.totalAnswered} correct)
                                  </span>
                                </div>
                                <div className={`w-full h-2.5 rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
                                  <div
                                    className={`h-full rounded-full transition-all ${barColor}`}
                                    style={{ width: `${Math.max(4, pct)}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <h4 className="text-sm font-heading font-black flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-rose-500" />
                          <span>Top 3 Most Failed Questions (Lecture Focus Alerts)</span>
                        </h4>
                        {(insights.topFailedQuestions || []).map((fq, fIdx) => (
                          <div key={fq.questionId || fIdx} className={`p-4 rounded-xl border space-y-1.5 ${subCard}`}>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                              <span className="font-bold text-rose-500">
                                #{fIdx + 1} Weakest • {fq.subject} ({fq.difficulty})
                              </span>
                              <span className={`px-2 py-0.5 rounded-full font-bold ${
                                fq.accuracyPercentage < 40
                                  ? 'bg-rose-500/15 text-rose-500'
                                  : 'bg-amber-500/15 text-amber-500'
                              }`}>
                                Only {fq.accuracyPercentage}% got this right ({fq.correctCount}/{fq.attemptsCount})
                              </span>
                            </div>
                            <p className="text-xs sm:text-sm font-semibold">{fq.question}</p>
                            {fq.correctOptionText && (
                              <p className="text-xs text-emerald-500 font-bold">
                                ✓ Correct Answer: {fq.correctOptionText}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
