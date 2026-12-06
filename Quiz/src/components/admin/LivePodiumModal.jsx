import React, { useEffect, useState, useCallback } from 'react';
import {
  Trophy,
  Zap,
  Flame,
  RefreshCw,
  X,
  Maximize2,
  Minimize2,
  Award,
  Clock,
  HelpCircle,
  Users,
} from 'lucide-react';
import { apiAdminGetLivePodium } from '../../utils/api';

function formatDuration(sec) {
  if (sec === null || sec === undefined) return '—';
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${String(rem).padStart(2, '0')}s`;
}

export default function LivePodiumModal({ isOpen, onClose, initialQuizId = '', isDark = true }) {
  const [selectedQuizId, setSelectedQuizId] = useState(initialQuizId || '');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (isOpen && initialQuizId) {
      setSelectedQuizId(initialQuizId);
    }
  }, [isOpen, initialQuizId]);

  const fetchPodium = useCallback(async (qId = selectedQuizId) => {
    const res = await apiAdminGetLivePodium(qId);
    if (res && res.success) {
      setData(res);
      setError('');
      if (!qId && res.quiz?.id) {
        setSelectedQuizId(res.quiz.id);
      }
      if (res.quiz?.state === 'ENDED') {
        setAutoRefresh(false);
      }
    } else {
      setError((res && res.error) || 'Failed to load live auditorium podium.');
    }
    setLoading(false);
  }, [selectedQuizId]);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    fetchPodium(selectedQuizId);
  }, [isOpen, selectedQuizId, fetchPodium]);

  // Lightweight 8s projector poll ONLY while modal open AND quiz is LIVE
  useEffect(() => {
    if (!isOpen || !autoRefresh) return;
    if (data?.quiz?.state && data.quiz.state !== 'LIVE') return;
    const timer = setInterval(() => {
      fetchPodium(selectedQuizId);
    }, 8000);
    return () => clearInterval(timer);
  }, [isOpen, autoRefresh, data?.quiz?.state, selectedQuizId, fetchPodium]);

  if (!isOpen) return null;

  const toggleProjectorFullscreen = () => {
    try {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.();
        setIsFullscreen(true);
      } else {
        document.exitFullscreen?.();
        setIsFullscreen(false);
      }
    } catch {}
  };

  const quiz = data?.quiz;
  const podium = data?.podium || [];
  const leaderboard = data?.leaderboard || [];
  const stats = data?.stats || {};
  const hardest = data?.hardestQuestion || null;
  const availableQuizzes = data?.availableQuizzes || [];
  const isLive = quiz?.state === 'LIVE';

  const shellCls = isDark
    ? 'bg-slate-950 text-slate-100 border-slate-800'
    : 'bg-slate-50 text-slate-900 border-slate-300';
  const cardCls = isDark
    ? 'bg-slate-900/90 border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900 shadow-sm';
  const mutedCls = isDark ? 'text-slate-400' : 'text-slate-600';

  const podiumColors = [
    {
      label: '1ST PLACE',
      ring: isDark ? 'border-amber-400/60 bg-gradient-to-br from-amber-500/20 via-slate-900 to-slate-950' : 'border-amber-400 bg-gradient-to-br from-amber-50 via-white to-amber-50/40 shadow-md',
      badge: 'bg-amber-500 text-slate-950',
      iconColor: 'text-amber-400',
    },
    {
      label: '2ND PLACE',
      ring: isDark ? 'border-slate-400/50 bg-gradient-to-br from-slate-500/15 via-slate-900 to-slate-950' : 'border-slate-300 bg-gradient-to-br from-slate-100 via-white to-slate-50 shadow-sm',
      badge: 'bg-slate-300 text-slate-900',
      iconColor: 'text-slate-300',
    },
    {
      label: '3RD PLACE',
      ring: isDark ? 'border-orange-500/50 bg-gradient-to-br from-orange-500/15 via-slate-900 to-slate-950' : 'border-orange-300 bg-gradient-to-br from-orange-50 via-white to-white shadow-sm',
      badge: 'bg-orange-500 text-white',
      iconColor: 'text-orange-400',
    },
  ];

  return (
    <div className="fixed inset-0 z-[85] bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className={`w-full max-w-6xl max-h-[95vh] rounded-3xl border shadow-2xl flex flex-col overflow-hidden ${shellCls}`}>
        {/* Top Auditorium Header */}
        <div className={`px-4 sm:px-6 py-4 border-b flex flex-wrap items-center justify-between gap-3 ${isDark ? 'border-slate-800 bg-slate-900/90' : 'border-slate-200 bg-white'}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shadow-lg shrink-0">
              <Trophy className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-heading font-black truncate">
                  {quiz?.title || 'Auditorium Live Podium'}
                </h2>
                {quiz && (
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase tracking-wider border ${
                    isLive
                      ? 'bg-rose-500/15 text-rose-500 border-rose-500/40 animate-pulse'
                      : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40'
                  }`}>
                    {isLive ? '● LIVE NOW' : quiz.state}
                  </span>
                )}
              </div>
              <p className={`text-[11px] ${mutedCls}`}>
                Ranked by Marks → Streak → Solve Speed • Privacy-Safe Projector Display
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {availableQuizzes.length > 1 && (
              <select
                value={selectedQuizId}
                onChange={(e) => {
                  setSelectedQuizId(e.target.value);
                  setAutoRefresh(true);
                }}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold focus:outline-none ${
                  isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                }`}
              >
                {availableQuizzes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title} ({q.state})
                  </option>
                ))}
              </select>
            )}

            {isLive && (
              <button
                type="button"
                onClick={() => setAutoRefresh((v) => !v)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                  autoRefresh
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
                    : isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-300 text-slate-700'
                }`}
              >
                Auto: {autoRefresh ? 'ON (8s)' : 'OFF'}
              </button>
            )}

            <button
              type="button"
              onClick={() => fetchPodium(selectedQuizId)}
              className={`p-2 rounded-xl border cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-300 hover:bg-slate-100'}`}
              title="Refresh Leaderboard"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-blue-500' : ''}`} />
            </button>

            <button
              type="button"
              onClick={toggleProjectorFullscreen}
              className={`p-2 rounded-xl border cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 hover:bg-slate-700' : 'bg-white border-slate-300 hover:bg-slate-100'}`}
              title="Toggle Projector Fullscreen"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onClose}
              className={`p-2 rounded-xl border cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 hover:bg-rose-500/20 hover:text-rose-400' : 'bg-white border-slate-300 hover:bg-rose-50 hover:text-rose-600'}`}
              title="Close Podium"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Podium Content */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-500 text-xs font-semibold">
              {error}
            </div>
          )}

          {!loading && !quiz ? (
            <div className={`p-12 rounded-2xl border text-center ${cardCls}`}>
              <Trophy className={`w-10 h-10 mx-auto mb-2 ${mutedCls}`} />
              <p className="text-sm font-bold">No quizzes found yet.</p>
              <p className={`text-xs mt-1 ${mutedCls}`}>Create or start a quiz from Quizzes & Schedule to launch the Live Podium.</p>
            </div>
          ) : (
            <>
              {/* Quick Highlights Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className={`p-3.5 rounded-2xl border ${cardCls}`}>
                  <div className={`flex items-center justify-between text-[11px] font-bold uppercase ${mutedCls}`}>
                    <span>Participation</span>
                    <Users className="w-4 h-4 text-blue-500" />
                  </div>
                  <div className="mt-1 text-xl font-heading font-black">
                    {stats.completedCount || 0} <span className={`text-xs font-normal ${mutedCls}`}>/ {stats.totalParticipants || 0} finished</span>
                  </div>
                </div>

                <div className={`p-3.5 rounded-2xl border ${cardCls}`}>
                  <div className={`flex items-center justify-between text-[11px] font-bold uppercase ${mutedCls}`}>
                    <span>Fastest Brain</span>
                    <Zap className="w-4 h-4 text-amber-500" />
                  </div>
                  <div className="mt-1 text-sm font-heading font-black truncate">
                    {stats.fastestSolver ? `${stats.fastestSolver.fullName}` : 'Awaiting finishes'}
                  </div>
                  <div className="text-[11px] font-mono text-amber-500 font-bold">
                    {stats.fastestSolver ? `${stats.fastestSolver.avgAnswerSeconds}s / question` : '—'}
                  </div>
                </div>

                <div className={`p-3.5 rounded-2xl border ${cardCls}`}>
                  <div className={`flex items-center justify-between text-[11px] font-bold uppercase ${mutedCls}`}>
                    <span>Streak Champion</span>
                    <Flame className="w-4 h-4 text-orange-500" />
                  </div>
                  <div className="mt-1 text-sm font-heading font-black truncate">
                    {stats.topStreakHolder ? `${stats.topStreakHolder.fullName}` : 'No streak yet'}
                  </div>
                  <div className="text-[11px] font-mono text-orange-500 font-bold">
                    {stats.topStreakHolder ? `${stats.topStreakHolder.maxStreak}x consecutive correct` : '—'}
                  </div>
                </div>

                <div className={`p-3.5 rounded-2xl border ${cardCls}`}>
                  <div className={`flex items-center justify-between text-[11px] font-bold uppercase ${mutedCls}`}>
                    <span>Hardest Question</span>
                    <HelpCircle className="w-4 h-4 text-rose-500" />
                  </div>
                  <div className="mt-1 text-sm font-heading font-black">
                    {hardest ? `${hardest.accuracyPercentage}% Class Accuracy` : 'No data yet'}
                  </div>
                  <div className={`text-[11px] truncate ${mutedCls}`} title={hardest?.prompt || ''}>
                    {hardest ? hardest.prompt : 'Appears once answers arrive'}
                  </div>
                </div>
              </div>

              {/* Top 3 Podium Cards */}
              {podium.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {podium.map((entry, idx) => {
                    const style = podiumColors[idx] || podiumColors[2];
                    return (
                      <div key={entry.studentId} className={`rounded-2xl border-2 p-5 relative overflow-hidden transition-all ${style.ring}`}>
                        <div className="flex items-center justify-between mb-3">
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black tracking-wider ${style.badge}`}>
                            {style.label}
                          </span>
                          <Award className={`w-5 h-5 ${style.iconColor}`} />
                        </div>
                        <h3 className="text-lg font-heading font-black truncate">{entry.fullName}</h3>
                        <p className={`text-xs font-mono ${mutedCls}`}>
                          {entry.studentId} • {entry.department}
                        </p>

                        <div className="mt-4 flex items-baseline justify-between">
                          <div>
                            <span className="text-3xl font-heading font-black text-blue-500">{entry.score}</span>
                            <span className={`text-xs font-mono ml-1 ${mutedCls}`}>/ {entry.totalQuestions}</span>
                          </div>
                          <span className="text-sm font-mono font-black text-emerald-500">{entry.percentage}%</span>
                        </div>

                        <div className="mt-3 pt-3 border-t border-slate-500/20 flex flex-wrap items-center gap-2 text-[11px] font-mono">
                          <span className="px-2 py-0.5 rounded-lg bg-orange-500/15 text-orange-500 font-bold">
                            🔥 {entry.maxStreak || 0}x Streak
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-500 font-bold">
                            ⚡ {entry.avgAnswerSeconds !== null ? `${entry.avgAnswerSeconds}s/Q` : formatDuration(entry.durationSeconds)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Full Tie-Breaker Standings Table */}
              <div className={`rounded-2xl border overflow-hidden ${cardCls}`}>
                <div className={`px-4 py-3 border-b flex items-center justify-between ${isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'}`}>
                  <span className="text-xs font-heading font-black uppercase tracking-wider">
                    Live Standings & Smart Tie-Breaker Board
                  </span>
                  <span className={`text-[11px] font-mono ${mutedCls}`}>
                    Tie-Break Order: Score → Streak → Duration
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className={`border-b text-[11px] font-mono uppercase ${isDark ? 'border-slate-800 text-slate-400 bg-slate-950/40' : 'border-slate-200 text-slate-500 bg-slate-50'}`}>
                        <th className="py-2.5 px-4">Rank</th>
                        <th className="py-2.5 px-4">Contestant</th>
                        <th className="py-2.5 px-4">Score</th>
                        <th className="py-2.5 px-4">Streak</th>
                        <th className="py-2.5 px-4">Solve Speed</th>
                        <th className="py-2.5 px-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isDark ? 'divide-slate-800/80' : 'divide-slate-200'}`}>
                      {leaderboard.length === 0 ? (
                        <tr>
                          <td colSpan={6} className={`py-8 text-center ${mutedCls}`}>
                            No students have started this quiz yet. Standings will appear live as students answer.
                          </td>
                        </tr>
                      ) : (
                        leaderboard.map((row) => (
                          <tr key={row.studentId} className={isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}>
                            <td className="py-2.5 px-4 font-mono font-black">
                              #{row.rank} {row.isWinner ? '👑' : ''}
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="font-bold">{row.fullName}</div>
                              <div className={`text-[11px] font-mono ${mutedCls}`}>{row.studentId}</div>
                            </td>
                            <td className="py-2.5 px-4 font-mono font-black text-blue-500 whitespace-nowrap">
                              {row.score} / {row.totalQuestions} ({row.percentage}%)
                            </td>
                            <td className="py-2.5 px-4 font-mono font-bold text-orange-500 whitespace-nowrap">
                              🔥 {row.maxStreak || 0}x
                            </td>
                            <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3 text-amber-500" />
                                {row.avgAnswerSeconds !== null ? `${row.avgAnswerSeconds}s/Q` : '—'}
                                {row.durationSeconds !== null ? ` (${formatDuration(row.durationSeconds)})` : ''}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 font-mono">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                row.isCompleted
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'bg-blue-500/15 text-blue-500'
                              }`}>
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
