import React, { useState, useEffect, useMemo } from 'react';
import {
  Trophy,
  Award,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  RefreshCw,
  Users,
  Search,
  Download,
  Printer,
  Clock,
  X,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  FileText,
  RotateCcw,
  BookOpen,
  GraduationCap,
  History,
} from 'lucide-react';
import {
  apiGetLeaderboard,
  apiGetResultsHistory,
  apiPublishResults,
  getAdminProfile,
} from '../../utils/api';
import { getStoredParticipants } from '../../utils/storage';
import { COMPETITION_SUBJECTS } from '../../data/competitionData';
import { downloadCompactResultsPdf } from '../../utils/resultsPdfReport';

const SORT_LABELS = {
  score_desc: 'Marks: Top to Bottom (Highest First)',
  score_asc: 'Marks: Bottom to Top (Lowest First)',
  name_asc: 'Student Name (A → Z)',
};

const canonicalProgramDept = (raw) => {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('computer science') || s === 'bscs' || s === 'bs cs' || s === 'bs-cs') return 'BS Computer Science';
  if (s.includes('software engineering') || s === 'bsse' || s === 'bs se' || s === 'bs-se') return 'BS Software Engineering';
  return String(raw || '').trim();
};

export default function ResultsManagement({ isDark = true }) {
  const [adminProfile, setAdminProfileState] = useState(() => getAdminProfile());
  useEffect(() => {
    const syncProfile = () => setAdminProfileState(getAdminProfile());
    window.addEventListener('bob_admin_profile_updated', syncProfile);
    return () => window.removeEventListener('bob_admin_profile_updated', syncProfile);
  }, []);

  const scopedDepartments = useMemo(() => {
    if (!adminProfile || adminProfile.adminLevel !== 'sub') return [];
    const list = Array.isArray(adminProfile.assignedDepartments) ? adminProfile.assignedDepartments : [];
    return [...new Set(list.map(canonicalProgramDept).filter(Boolean))];
  }, [adminProfile]);

  const scopedSemesters = useMemo(() => {
    if (!adminProfile || adminProfile.adminLevel !== 'sub') return [];
    const list = Array.isArray(adminProfile.assignedSemesters) ? adminProfile.assignedSemesters : [];
    return [...new Set(list.filter(Boolean))];
  }, [adminProfile]);

  const [leaderboardData, setLeaderboardData] = useState({
    leaderboard: [],
    stats: null,
    subjectsCatalog: [],
    totalCompetitors: 0,
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'COMPLETED' | 'IN_PROGRESS' | 'PENDING'
  const [subjectFilter, setSubjectFilter] = useState('ALL'); // 'ALL' | subjectId
  const [classFilter, setClassFilter] = useState(() =>
    scopedDepartments.length === 1 ? scopedDepartments[0] : 'ALL'
  );
  const [semesterFilter, setSemesterFilter] = useState(() =>
    scopedSemesters.length === 1 ? scopedSemesters[0] : 'ALL'
  );

  useEffect(() => {
    if (scopedDepartments.length === 1) setClassFilter(scopedDepartments[0]);
    if (scopedSemesters.length === 1) setSemesterFilter(scopedSemesters[0]);
  }, [scopedDepartments, scopedSemesters]);
  const [studentFilter, setStudentFilter] = useState('ALL'); // 'ALL' | studentId
  const [sortOrder, setSortOrder] = useState('score_desc'); // 'score_desc' | 'score_asc' | 'name_asc'
  const [isPublished, setIsPublished] = useState(true);
  const [loading, setLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [statusMessage, setStatusMessage] = useState({ text: '', isError: false });
  const [selectedStudentDetail, setSelectedStudentDetail] = useState(null);
  const [selectedQuizId, setSelectedQuizId] = useState(null);
  const [viewMode, setViewMode] = useState('results'); // 'results' | 'history'
  const [historyData, setHistoryData] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const fetchHistory = async () => {
    setHistoryLoading(true);
    try {
      const res = await apiGetResultsHistory();
      if (res && res.success && Array.isArray(res.history)) {
        setHistoryData(res.history);
      }
    } catch {} finally {
      setHistoryLoading(false);
    }
  };

  const fetchResults = async () => {
    setLoading(true);
    try {
      const lb = await apiGetLeaderboard(selectedQuizId);
      if (lb && Array.isArray(lb.leaderboard) && lb.leaderboard.length > 0) {
        setLeaderboardData(lb);
      } else {
        const localParticipants = getStoredParticipants() || [];
        const built = localParticipants.map((p, idx) => {
          let score = 0;
          let completed = false;
          let answers = [];
          try {
            const hist = localStorage.getItem(`bob_student_history_${p.studentId}`);
            if (hist) {
              const parsed = JSON.parse(hist);
              if (Array.isArray(parsed) && parsed.length > 0) {
                const latest = parsed[parsed.length - 1];
                score = Number(latest.score || 0);
                completed = true;
                answers = latest.answers || [];
              }
            }
          } catch {}

          return {
            rank: idx + 1,
            studentId: p.studentId,
            fullName: p.fullName,
            email: p.email,
            department: p.department || p.degreeProgram || 'Computer Science',
            degreeProgram: p.degreeProgram || p.department || 'BS Computer Science',
            campus: p.campus || 'Main Campus',
            semester: p.semester || '4th Semester',
            status: completed ? 'Completed' : 'Pending',
            isCompleted: completed,
            isInProgress: false,
            score,
            totalQuestions: 14,
            percentage: Math.round((score / 14) * 100),
            attemptCount: completed ? 1 : 0,
            completedAt: null,
            answers,
            subjectBreakdown: {},
            isChampion: idx === 0 && score > 0,
          };
        });

        setLeaderboardData({
          leaderboard: built,
          subjectsCatalog: COMPETITION_SUBJECTS.map((s) => ({ id: s.id, code: s.code, name: s.name })),
          stats: {
            totalStudents: built.length,
            completedCount: built.filter((b) => b.isCompleted).length,
            inProgressCount: 0,
            pendingCount: built.filter((b) => !b.isCompleted).length,
            topScore: built.length > 0 ? Math.max(...built.map((b) => b.score)) : 0,
            averageScore: built.filter((b) => b.isCompleted).length > 0
              ? Number((built.filter((b) => b.isCompleted).reduce((s, b) => s + b.score, 0) / built.filter((b) => b.isCompleted).length).toFixed(1))
              : 0,
          },
          totalCompetitors: built.length,
        });
      }
    } catch (err) {
      console.error('Error fetching results:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchResults();
    fetchHistory();
  }, [selectedQuizId]);

  const handleTogglePublish = async () => {
    const nextState = !isPublished;
    try {
      const res = await apiPublishResults(nextState);
      if (res.success) {
        setIsPublished(nextState);
        setStatusMessage({ text: `Public leaderboard is now ${nextState ? 'PUBLISHED' : 'HIDDEN'}!`, isError: false });
      }
    } catch (err) {
      setStatusMessage({ text: err.message, isError: true });
    }
  };

  // Build dropdown options from live data
  const subjectOptions = useMemo(() => {
    const map = new Map();
    const catalog = (leaderboardData.subjectsCatalog && leaderboardData.subjectsCatalog.length > 0)
      ? leaderboardData.subjectsCatalog
      : COMPETITION_SUBJECTS;
    catalog.forEach((s) => {
      if (s && s.id) {
        map.set(String(s.id).toLowerCase(), {
          id: String(s.id).toLowerCase(),
          code: s.code || '',
          name: s.name,
        });
      }
    });
    (leaderboardData.leaderboard || []).forEach((item) => {
      const bd = item.subjectBreakdown || {};
      Object.values(bd).forEach((entry) => {
        if (entry && entry.subjectId && !map.has(entry.subjectId)) {
          map.set(entry.subjectId, {
            id: entry.subjectId,
            code: '',
            name: entry.subjectName || entry.subjectId.toUpperCase(),
          });
        }
      });
    });
    return Array.from(map.values());
  }, [leaderboardData.subjectsCatalog, leaderboardData.leaderboard]);

  const classOptions = useMemo(() => {
    if (scopedDepartments.length > 0) return scopedDepartments;
    return ['BS Computer Science', 'BS Software Engineering'];
  }, [scopedDepartments]);

  const semesterOptions = useMemo(() => {
    if (scopedSemesters.length > 0) return scopedSemesters;
    return ['7th Semester', '8th Semester'];
  }, [scopedSemesters]);

  const studentOptions = useMemo(() => {
    return [...(leaderboardData.leaderboard || [])]
      .sort((a, b) => String(a.fullName || '').localeCompare(String(b.fullName || '')))
      .map((s) => ({
        studentId: s.studentId,
        label: `${s.fullName} (${s.studentId})`,
      }));
  }, [leaderboardData.leaderboard]);

  const activeSubjectInfo = useMemo(() => {
    if (subjectFilter === 'ALL') return null;
    return subjectOptions.find((s) => s.id === subjectFilter) || { id: subjectFilter, name: subjectFilter.toUpperCase() };
  }, [subjectFilter, subjectOptions]);

  // Base filtered by Subject, Class, Semester, Student, Search (before status tabs so tab counts stay accurate)
  const preStatusStudents = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return (leaderboardData.leaderboard || [])
      .map((item) => {
        const subEntry = subjectFilter !== 'ALL' ? item.subjectBreakdown?.[subjectFilter] : null;
        const effectiveScore = subjectFilter !== 'ALL' ? Number(subEntry?.score || 0) : Number(item.score || 0);
        const effectiveTotal = subjectFilter !== 'ALL' ? Number(subEntry?.total || 0) : Number(item.totalQuestions || 14);
        const effectiveCorrect = subjectFilter !== 'ALL' ? Number(subEntry?.correct || 0) : Number(item.correctCount ?? item.score ?? 0);
        const effectivePercentage = subjectFilter !== 'ALL'
          ? Number(subEntry?.percentage || 0)
          : Number(item.percentage || 0);

        return {
          ...item,
          effectiveScore,
          effectiveTotal,
          effectiveCorrect,
          effectivePercentage,
          hasSubjectData: subjectFilter === 'ALL' ? true : Boolean(subEntry && subEntry.total > 0),
        };
      })
      .filter((item) => {
        if (classFilter !== 'ALL') {
          const itemClass = String(item.degreeProgram || item.department || '').trim();
          if (itemClass !== classFilter) return false;
        }
        if (semesterFilter !== 'ALL') {
          if (String(item.semester || '').trim() !== semesterFilter) return false;
        }
        if (studentFilter !== 'ALL') {
          if (item.studentId !== studentFilter) return false;
        }
        if (q) {
          const matchQuery =
            (item.studentId || '').toLowerCase().includes(q) ||
            (item.fullName || '').toLowerCase().includes(q) ||
            (item.email || '').toLowerCase().includes(q) ||
            (item.degreeProgram || '').toLowerCase().includes(q) ||
            (item.department || '').toLowerCase().includes(q) ||
            (item.semester || '').toLowerCase().includes(q) ||
            (item.campus || '').toLowerCase().includes(q);
          if (!matchQuery) return false;
        }
        return true;
      });
  }, [leaderboardData.leaderboard, subjectFilter, classFilter, semesterFilter, studentFilter, searchQuery]);

  // Status filter + Dynamic Ascending / Descending Sorting
  const filteredStudents = useMemo(() => {
    const list = preStatusStudents.filter((item) => {
      if (statusFilter === 'ALL') return true;
      if (statusFilter === 'COMPLETED') return item.isCompleted || item.status === 'Completed';
      if (statusFilter === 'IN_PROGRESS') return item.isInProgress || item.status === 'In Progress';
      if (statusFilter === 'PENDING') return !item.isCompleted && !item.isInProgress && item.status !== 'Completed';
      return true;
    });

    const sorted = [...list].sort((a, b) => {
      if (sortOrder === 'score_asc') {
        if (a.effectiveScore !== b.effectiveScore) return a.effectiveScore - b.effectiveScore;
        return String(a.fullName || '').localeCompare(String(b.fullName || ''));
      }
      if (sortOrder === 'name_asc') {
        return String(a.fullName || '').localeCompare(String(b.fullName || ''));
      }
      // Default: 'score_desc' (Top to Bottom)
      if (b.effectiveScore !== a.effectiveScore) return b.effectiveScore - a.effectiveScore;
      if (a.isCompleted && !b.isCompleted) return -1;
      if (!a.isCompleted && b.isCompleted) return 1;
      if (a.completedAt && b.completedAt) return new Date(a.completedAt) - new Date(b.completedAt);
      return String(a.studentId || '').localeCompare(String(b.studentId || ''));
    });

    return sorted.map((item, idx) => ({
      ...item,
      displayRank: idx + 1,
    }));
  }, [preStatusStudents, statusFilter, sortOrder]);

  const tabCounts = useMemo(() => ({
    all: preStatusStudents.length,
    completed: preStatusStudents.filter((l) => l.isCompleted || l.status === 'Completed').length,
    inProgress: preStatusStudents.filter((l) => l.isInProgress || l.status === 'In Progress').length,
    pending: preStatusStudents.filter((l) => !l.isCompleted && !l.isInProgress && l.status !== 'Completed').length,
  }), [preStatusStudents]);

  const viewStats = useMemo(() => {
    const completedRows = filteredStudents.filter((l) => l.isCompleted || l.status === 'Completed');
    const scores = filteredStudents.map((l) => l.effectiveScore);
    const completedScores = completedRows.map((l) => l.effectiveScore);
    return {
      totalStudents: filteredStudents.length,
      completedCount: completedRows.length,
      inProgressCount: filteredStudents.filter((l) => l.isInProgress || l.status === 'In Progress').length,
      pendingCount: filteredStudents.filter((l) => !l.isCompleted && !l.isInProgress && l.status !== 'Completed').length,
      topScore: scores.length > 0 ? Math.max(...scores) : 0,
      lowestScore: completedScores.length > 0 ? Math.min(...completedScores) : (scores.length > 0 ? Math.min(...scores) : 0),
      averageScore: completedScores.length > 0
        ? Number((completedScores.reduce((s, n) => s + n, 0) / completedScores.length).toFixed(1))
        : 0,
    };
  }, [filteredStudents]);

  const hasActiveFilters =
    subjectFilter !== 'ALL' ||
    classFilter !== 'ALL' ||
    semesterFilter !== 'ALL' ||
    studentFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    searchQuery.trim() !== '' ||
    sortOrder !== 'score_desc';

  const resetFilters = () => {
    setSubjectFilter('ALL');
    setClassFilter('ALL');
    setSemesterFilter('ALL');
    setStudentFilter('ALL');
    setStatusFilter('ALL');
    setSearchQuery('');
    setSortOrder('score_desc');
  };

  const exportCSV = () => {
    if (!filteredStudents || filteredStudents.length === 0) return;
    const subjectCol = activeSubjectInfo ? `${activeSubjectInfo.name} Score` : 'Total Score';
    const headers = [
      '#',
      'Student ID',
      'Full Name',
      'Email',
      'Class / Program',
      'Semester',
      'Campus',
      'Status',
      subjectCol,
      'Out Of',
      'Accuracy %',
      'Attempts',
      'Completed At',
    ];
    const rows = filteredStudents.map((item, idx) => [
      `"${item.displayRank || idx + 1}"`,
      `"${item.studentId}"`,
      `"${item.fullName}"`,
      `"${item.email || ''}"`,
      `"${item.degreeProgram || item.department || 'BS Computer Science'}"`,
      `"${item.semester || '4th Semester'}"`,
      `"${item.campus || 'Main Campus'}"`,
      `"${item.status || (item.isCompleted ? 'Completed' : 'Pending')}"`,
      `"${item.effectiveScore}"`,
      `"${item.effectiveTotal}"`,
      `"${item.effectivePercentage}%"`,
      `"${item.attemptCount || 0}"`,
      `"${item.completedAt ? new Date(item.completedAt).toLocaleString() : 'N/A'}"`,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `COMSATS_Quiz_Results_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDownloadPdf = async () => {
    if (!filteredStudents || filteredStudents.length === 0) {
      setStatusMessage({ text: 'No records to export in current filter.', isError: true });
      return;
    }
    setExportingPdf(true);
    try {
      await downloadCompactResultsPdf({
        rows: filteredStudents,
        quizTitle: leaderboardData.quizTitle || 'Battle of Brains 2026',
        subjectLabel: activeSubjectInfo ? `${activeSubjectInfo.code ? `${activeSubjectInfo.code} ` : ''}${activeSubjectInfo.name}` : 'All Subjects (Overall)',
        classLabel: classFilter === 'ALL' ? 'All Classes' : classFilter,
        semesterLabel: semesterFilter === 'ALL' ? 'All Semesters' : semesterFilter,
        statusLabel: statusFilter === 'ALL' ? 'All Statuses' : statusFilter,
        sortLabel: SORT_LABELS[sortOrder] || SORT_LABELS.score_desc,
        searchQuery: studentFilter !== 'ALL' ? studentFilter : searchQuery.trim(),
        stats: viewStats,
      });
      setStatusMessage({ text: 'Compact COMSATS PDF report downloaded!', isError: false });
    } catch (err) {
      setStatusMessage({ text: `PDF export failed: ${err.message}`, isError: true });
    } finally {
      setExportingPdf(false);
    }
  };

  const downloadTxtFile = (filename, content) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const buildQuizTxtReport = ({ title, rows, statsObj, filterSummary = '' }) => {
    const pad = (val, len) => String(val ?? '').slice(0, len).padEnd(len, ' ');
    const lines = [];
    lines.push('====================================================================================================');
    lines.push('  BATTLE OF BRAINS 2026 - OFFICIAL QUIZ RESULTS REPORT');
    lines.push('  COMSATS University Islamabad • Department of Computer Science');
    lines.push('====================================================================================================');
    lines.push(`Event / Quiz : ${title || 'Battle of Brains 2026'}`);
    lines.push(`Generated At : ${new Date().toLocaleString()}`);
    if (filterSummary) lines.push(`Filters      : ${filterSummary}`);
    lines.push('');
    lines.push('SUMMARY');
    lines.push('----------------------------------------------------------------------------------------------------');
    lines.push(`Total Students : ${statsObj?.totalStudents ?? rows.length}`);
    lines.push(`Completed      : ${statsObj?.completedCount ?? rows.filter((r) => r.isCompleted || r.status === 'Completed').length}`);
    lines.push(`Pending        : ${statsObj?.pendingCount ?? rows.filter((r) => !r.isCompleted && r.status !== 'In Progress').length}`);
    lines.push(`Highest Marks  : ${statsObj?.topScore ?? 0}`);
    lines.push(`Average Marks  : ${statsObj?.averageScore ?? 0}`);
    if (statsObj?.lowestScore !== undefined) lines.push(`Lowest Marks   : ${statsObj.lowestScore}`);
    lines.push('');
    lines.push('RANKED STUDENT RESULTS');
    lines.push('----------------------------------------------------------------------------------------------------');
    lines.push(
      `${pad('Rank', 6)} ${pad('Student ID', 16)} ${pad('Full Name', 24)} ${pad('Program', 22)} ${pad('Status', 13)} ${pad('Score', 12)} ${pad('Acc%', 6)} Completed At`
    );
    lines.push('----------------------------------------------------------------------------------------------------');

    rows.forEach((item, idx) => {
      const rank = `#${item.displayRank || item.rank || idx + 1}`;
      const scoreVal = item.effectiveScore !== undefined ? item.effectiveScore : (item.score ?? 0);
      const totalVal = item.effectiveTotal !== undefined ? item.effectiveTotal : (item.totalQuestions || 14);
      const accVal = item.effectivePercentage !== undefined ? item.effectivePercentage : (item.percentage ?? 0);
      const compAt = item.completedAt ? new Date(item.completedAt).toLocaleString() : 'N/A';
      lines.push(
        `${pad(rank, 6)} ${pad(item.studentId, 16)} ${pad(item.fullName, 24)} ${pad(item.degreeProgram || item.department || 'BS CS', 22)} ${pad(item.status || 'Pending', 13)} ${pad(`${scoreVal}/${totalVal}`, 12)} ${pad(`${accVal}%`, 6)} ${compAt}`
      );
    });

    lines.push('====================================================================================================');
    return lines.join('\r\n');
  };

  const handleDownloadTxt = () => {
    if (!filteredStudents || filteredStudents.length === 0) {
      setStatusMessage({ text: 'No records to export in current filter.', isError: true });
      return;
    }
    const title = leaderboardData.quizTitle || 'Battle of Brains 2026';
    const filterSummary = [
      activeSubjectInfo ? `Subject: ${activeSubjectInfo.name}` : 'All Subjects',
      classFilter === 'ALL' ? 'All Classes' : classFilter,
      semesterFilter === 'ALL' ? 'All Semesters' : semesterFilter,
      statusFilter === 'ALL' ? 'All Statuses' : statusFilter,
    ].join(' | ');
    const content = buildQuizTxtReport({
      title,
      rows: filteredStudents,
      statsObj: viewStats,
      filterSummary,
    });
    const safeSlug = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    downloadTxtFile(`BattleOfBrains_${safeSlug || 'Report'}_${new Date().toISOString().slice(0, 10)}.txt`, content);
    setStatusMessage({ text: 'TXT report downloaded successfully!', isError: false });
  };

  const handleDownloadHistoryEventTxt = (ev) => {
    if (!ev) return;
    const rows = ev.entries || [];
    const content = buildQuizTxtReport({
      title: `${ev.title} (${ev.state || ev.status || 'ARCHIVE'})`,
      rows,
      statsObj: {
        totalStudents: ev.totalParticipants || rows.length,
        completedCount: ev.completedCount || 0,
        pendingCount: Math.max(0, (ev.totalParticipants || rows.length) - (ev.completedCount || 0)),
        topScore: ev.topScore || 0,
        averageScore: ev.averageScore || 0,
      },
      filterSummary: `Subject: ${ev.subjectFilter || 'All Subjects'} | Questions: ${ev.questionCount || 0}`,
    });
    const safeSlug = String(ev.title || ev.id).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    downloadTxtFile(`History_${safeSlug}_${new Date().toISOString().slice(0, 10)}.txt`, content);
    setStatusMessage({ text: `TXT report for "${ev.title}" downloaded!`, isError: false });
  };

  const handleDownloadAllHistoryTxt = () => {
    if (!historyData || historyData.length === 0) {
      setStatusMessage({ text: 'No quiz history available to export.', isError: true });
      return;
    }
    const blocks = historyData.map((ev) =>
      buildQuizTxtReport({
        title: `${ev.title} [${ev.state || ev.status || 'ARCHIVE'}]`,
        rows: ev.entries || [],
        statsObj: {
          totalStudents: ev.totalParticipants || 0,
          completedCount: ev.completedCount || 0,
          pendingCount: Math.max(0, (ev.totalParticipants || 0) - (ev.completedCount || 0)),
          topScore: ev.topScore || 0,
          averageScore: ev.averageScore || 0,
        },
        filterSummary: `Quiz ID: ${ev.id} | Created: ${ev.createdAt ? new Date(ev.createdAt).toLocaleString() : 'N/A'}`,
      })
    );
    downloadTxtFile(
      `BattleOfBrains_Complete_History_${new Date().toISOString().slice(0, 10)}.txt`,
      blocks.join('\r\n\r\n')
    );
    setStatusMessage({ text: 'Complete quiz history (.txt) downloaded!', isError: false });
  };

  // Theme Helpers
  const cardTheme = isDark
    ? 'bg-slate-900/90 border-slate-800 text-slate-100 shadow-xl'
    : 'bg-white border-slate-200 text-slate-900 shadow-sm';
  const inputTheme = isDark
    ? 'bg-slate-950 border-slate-700 text-white placeholder-slate-500 focus:border-blue-500'
    : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-blue-600 focus:bg-white';

  const headingColor = isDark ? 'text-white' : 'text-slate-900';
  const subtextColor = isDark ? 'text-slate-400' : 'text-slate-600';
  const tableHeaderBg = isDark ? 'bg-slate-950/80 text-slate-400 border-slate-800' : 'bg-slate-50 text-slate-700 border-slate-200';
  const tableRowHover = isDark ? 'hover:bg-slate-800/40 border-slate-800/70' : 'hover:bg-blue-50/40 border-slate-200';

  return (
    <div className="space-y-5">
      {/* Top Header Card */}
      <div className={`p-5 sm:p-6 rounded-2xl border ${cardTheme}`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <img
              src="/images/comsats-logo.jpg"
              alt="COMSATS University Islamabad Logo"
              className="w-11 h-11 rounded-full object-cover bg-white p-0.5 border border-slate-200 shadow-sm shrink-0"
            />
            <div>
              <h1 className={`text-xl sm:text-2xl font-heading font-black tracking-tight ${headingColor}`}>
                Quiz Results & Official Reporting
              </h1>
              <p className={`text-xs sm:text-sm mt-0.5 font-medium ${subtextColor}`}>
                Filter by Subject, Class, Semester, or Student • Sort Top↔Bottom • Export Compact COMSATS PDF
              </p>
              {Array.isArray(leaderboardData.quizzes) && leaderboardData.quizzes.length > 0 && (
                <select
                  value={selectedQuizId || leaderboardData.quizId || ''}
                  onChange={(e) => setSelectedQuizId(e.target.value || null)}
                  className={`mt-2.5 px-3 py-1.5 rounded-lg border text-xs font-bold ${inputTheme}`}
                >
                  {leaderboardData.quizzes.map((q) => (
                    <option key={q.id} value={q.id}>{q.title} ({q.state.toLowerCase()})</option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadTxt}
              disabled={filteredStudents.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-heading font-bold text-xs shadow-md transition-all cursor-pointer"
              title="Download all student results as a plain .txt report"
            >
              <FileText className="w-4 h-4" />
              <span>Download TXT Report</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={exportingPdf || filteredStudents.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1d4ed8] hover:bg-blue-600 disabled:opacity-50 text-white font-heading font-bold text-xs shadow-md transition-all cursor-pointer"
              title="Download current filtered & sorted results as a compact PDF with COMSATS logo"
            >
              <FileText className="w-4 h-4" />
              <span>{exportingPdf ? 'Generating PDF...' : 'Download PDF Report'}</span>
            </button>

            <button
              type="button"
              onClick={exportCSV}
              disabled={filteredStudents.length === 0}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-heading font-bold text-xs shadow-md transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>CSV / Excel</span>
            </button>

            <button
              type="button"
              onClick={handleTogglePublish}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-xs font-heading font-bold transition-all cursor-pointer ${
                isPublished
                  ? isDark
                    ? 'bg-slate-800 hover:bg-slate-700 text-emerald-400 border-emerald-500/30'
                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                  : isDark
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
              }`}
            >
              {isPublished ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              <span>{isPublished ? 'Published' : 'Hidden'}</span>
            </button>

            <button
              type="button"
              onClick={fetchResults}
              disabled={loading}
              className={`p-2.5 rounded-xl border transition-all cursor-pointer ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
              }`}
              title="Refresh results"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Notifications */}
      {statusMessage.text && (
        <div className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
          statusMessage.isError
            ? 'bg-rose-500/15 border-rose-500/30 text-rose-500'
            : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600'
        }`}>
          <span>{statusMessage.text}</span>
          <button type="button" onClick={() => setStatusMessage({ text: '', isError: false })} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* View Mode Switcher: Current Results vs Event History */}
      <div className={`p-1.5 rounded-2xl border flex items-center gap-1.5 ${
        isDark ? 'bg-slate-900/90 border-slate-800' : 'bg-slate-100 border-slate-200'
      }`}>
        <button
          type="button"
          onClick={() => setViewMode('results')}
          className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-heading font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${
            viewMode === 'results'
              ? 'bg-blue-600 text-white shadow-md'
              : isDark ? 'text-slate-400 hover:text-white hover:bg-white/5' : 'text-slate-600 hover:text-slate-900 hover:bg-white'
          }`}
        >
          <Trophy className="w-4 h-4" />
          <span>Current Quiz Results</span>
        </button>
        <button
          type="button"
          onClick={() => { setViewMode('history'); fetchHistory(); }}
          className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-heading font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${
            viewMode === 'history'
              ? 'bg-indigo-600 text-white shadow-md'
              : isDark ? 'text-slate-400 hover:text-white hover:bg-white/5' : 'text-slate-600 hover:text-slate-900 hover:bg-white'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Event History &amp; TXT Archive</span>
          <span className="ml-1 px-2 py-0.5 rounded-full text-[10px] bg-black/25">
            {historyData.length}
          </span>
        </button>
      </div>

      {viewMode === 'history' ? (
        <div className={`p-5 sm:p-6 rounded-2xl border space-y-4 ${cardTheme}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className={`text-lg font-heading font-black ${headingColor}`}>
                Past &amp; Active Quiz Event History
              </h2>
              <p className={`text-xs ${subtextColor}`}>
                Complete archive of every quiz/event conducted. View full leaderboard or download any report as a .TXT file.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadAllHistoryTxt}
                disabled={historyData.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-heading font-bold text-xs shadow-md cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Download All History (.TXT)</span>
              </button>
              <button
                type="button"
                onClick={fetchHistory}
                disabled={historyLoading}
                className={`p-2 rounded-xl border cursor-pointer ${
                  isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-300 text-slate-700'
                }`}
              >
                <RefreshCw className={`w-4 h-4 ${historyLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {historyData.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No quiz history recorded yet. Once an event/quiz is created and attempted, its archive appears here.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className={`border-b text-[11px] font-heading font-black uppercase tracking-wider ${tableHeaderBg}`}>
                  <tr>
                    <th className="p-3">Quiz / Event</th>
                    <th className="p-3 text-center">State</th>
                    <th className="p-3 text-center">Questions</th>
                    <th className="p-3 text-center">Attempted / Completed</th>
                    <th className="p-3 text-center">Top Scorer</th>
                    <th className="p-3 text-center">Average</th>
                    <th className="p-3 text-right">Reports &amp; Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                  {historyData.map((ev) => (
                    <tr key={ev.id} className={tableRowHover}>
                      <td className="p-3">
                        <div className={`font-heading font-black text-sm ${headingColor}`}>{ev.title}</div>
                        <div className="text-[11px] text-slate-400">
                          {ev.subjectFilter} • {ev.createdAt ? new Date(ev.createdAt).toLocaleString() : '—'}
                        </div>
                      </td>
                      <td className="p-3 text-center">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-mono font-bold border ${
                          ev.state === 'LIVE'
                            ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                            : ev.state === 'ENDED'
                              ? 'bg-slate-500/15 text-slate-400 border-slate-500/30'
                              : 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                        }`}>
                          {ev.state || ev.status}
                        </span>
                      </td>
                      <td className="p-3 text-center font-mono font-bold">{ev.questionCount}</td>
                      <td className="p-3 text-center font-mono">
                        <span className="font-bold text-blue-500">{ev.totalParticipants}</span>
                        <span className="text-slate-400"> ({ev.completedCount} done)</span>
                      </td>
                      <td className="p-3 text-center">
                        {ev.topStudent ? (
                          <div>
                            <div className={`font-bold ${headingColor}`}>{ev.topStudent.fullName}</div>
                            <div className="text-[11px] font-mono text-emerald-500">
                              {ev.topStudent.score}/{ev.topStudent.totalQuestions}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="p-3 text-center font-mono font-bold">{ev.averageScore}</td>
                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedQuizId(ev.id);
                              setViewMode('results');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-blue-600/15 hover:bg-blue-600/25 text-blue-500 border border-blue-500/30 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                          >
                            View Results
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadHistoryEventTxt(ev)}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>.TXT</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
      <>
      {/* 4 Summary Metric Cards (Reflect Current Filter) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className={`p-4 rounded-2xl border ${cardTheme}`}>
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {hasActiveFilters ? 'Filtered Students' : 'Total Enrolled'}
            </span>
            <Users className="w-4 h-4 text-blue-500" />
          </div>
          <div className={`text-2xl font-heading font-black mt-1.5 ${headingColor}`}>
            {viewStats.totalStudents}
          </div>
          <span className="text-[11px] text-blue-500 font-medium">
            {activeSubjectInfo ? activeSubjectInfo.name : 'All Registered Candidates'}
          </span>
        </div>

        <div className={`p-4 rounded-2xl border ${cardTheme}`}>
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Completed</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className={`text-2xl font-heading font-black mt-1.5 ${headingColor}`}>
            {viewStats.completedCount}
          </div>
          <span className="text-[11px] text-emerald-500 font-medium">
            {viewStats.pendingCount} Pending
          </span>
        </div>

        <div className={`p-4 rounded-2xl border ${cardTheme}`}>
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Highest Marks</span>
            <Trophy className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-heading font-black mt-1.5 text-amber-500">
            {viewStats.topScore} <span className="text-xs font-normal text-slate-400">pts</span>
          </div>
          <span className="text-[11px] text-slate-400 font-medium">
            Lowest: {viewStats.lowestScore} pts
          </span>
        </div>

        <div className={`p-4 rounded-2xl border ${cardTheme}`}>
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Average Marks</span>
            <Award className="w-4 h-4 text-indigo-500" />
          </div>
          <div className={`text-2xl font-heading font-black mt-1.5 ${headingColor}`}>
            {viewStats.averageScore} <span className="text-xs font-normal text-slate-400">pts</span>
          </div>
          <span className="text-[11px] text-slate-400 font-medium">Across Completed</span>
        </div>
      </div>

      {/* Multi-Dimensional Reporting Filters + Asc/Desc Sort Bar */}
      <div className={`p-4 rounded-2xl border ${cardTheme} space-y-3.5`}>
        {/* Row 1: Subject-wise, Class-wise, Semester, Student-wise, Search */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {/* Subject-wise */}
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
              <BookOpen className="w-3 h-3 text-blue-500" />
              <span>Subject-Wise</span>
            </label>
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold focus:outline-none ${inputTheme}`}
            >
              <option value="ALL">All Subjects (Total Score)</option>
              {subjectOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code ? `${s.code} — ${s.name}` : s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Class-wise */}
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
              <GraduationCap className="w-3 h-3 text-indigo-500" />
              <span>Class-Wise</span>
            </label>
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              disabled={classOptions.length === 1}
              className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold focus:outline-none ${inputTheme}`}
            >
              {classOptions.length > 1 && <option value="ALL">All Classes / Programs</option>}
              {classOptions.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          {/* Semester */}
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 block">
              Semester
            </label>
            <select
              value={semesterFilter}
              onChange={(e) => setSemesterFilter(e.target.value)}
              disabled={semesterOptions.length === 1}
              className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold focus:outline-none ${inputTheme}`}
            >
              {semesterOptions.length > 1 && <option value="ALL">All Semesters</option>}
              {semesterOptions.map((sem) => (
                <option key={sem} value={sem}>{sem}</option>
              ))}
            </select>
          </div>

          {/* Student-wise picker */}
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 block">
              Student-Wise
            </label>
            <select
              value={studentFilter}
              onChange={(e) => setStudentFilter(e.target.value)}
              className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold focus:outline-none ${inputTheme}`}
            >
              <option value="ALL">All Students ({studentOptions.length})</option>
              {studentOptions.map((st) => (
                <option key={st.studentId} value={st.studentId}>{st.label}</option>
              ))}
            </select>
          </div>

          {/* Search */}
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 block">
              Quick Search
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ID, Name, Email, Campus..."
                className={`w-full pl-8 pr-3 py-2 rounded-xl border text-xs font-medium focus:outline-none ${inputTheme}`}
              />
            </div>
          </div>
        </div>

        {/* Row 2: Status Tabs + Ascending / Descending Marks Sort + Reset */}
        <div className={`pt-3 border-t flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          {/* Status Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'ALL', label: 'All', count: tabCounts.all },
              { id: 'COMPLETED', label: 'Completed', count: tabCounts.completed },
              { id: 'IN_PROGRESS', label: 'In Progress', count: tabCounts.inProgress },
              { id: 'PENDING', label: 'Pending', count: tabCounts.pending },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  statusFilter === tab.id
                    ? 'bg-blue-600 text-white shadow-sm'
                    : isDark
                      ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                  statusFilter === tab.id ? 'bg-white/20 text-white' : isDark ? 'bg-slate-700 text-slate-300' : 'bg-slate-200 text-slate-700'
                }`}>
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {/* Ascending / Descending Sort Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-400 mr-1">Sort Marks:</span>
            <button
              type="button"
              onClick={() => setSortOrder('score_desc')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                sortOrder === 'score_desc'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : isDark
                    ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
              title="Highest marks on top (Descending)"
            >
              <ArrowDownWideNarrow className="w-3.5 h-3.5" />
              <span>Top → Bottom (Desc)</span>
            </button>

            <button
              type="button"
              onClick={() => setSortOrder('score_asc')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                sortOrder === 'score_asc'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : isDark
                    ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
              title="Lowest marks on top (Ascending)"
            >
              <ArrowUpNarrowWide className="w-3.5 h-3.5" />
              <span>Bottom → Top (Asc)</span>
            </button>

            <button
              type="button"
              onClick={() => setSortOrder('name_asc')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                sortOrder === 'name_asc'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : isDark
                    ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              A → Z
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-rose-500 hover:bg-rose-500/10 border border-rose-500/30 inline-flex items-center gap-1 cursor-pointer ml-1"
                title="Reset all filters"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Results Table */}
      <div className={`rounded-2xl border overflow-hidden ${cardTheme}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className={`border-b text-[11px] font-heading font-black uppercase tracking-wider ${tableHeaderBg}`}>
              <tr>
                <th className="p-3.5 w-14 text-center">#</th>
                <th className="p-3.5">Candidate Information</th>
                <th className="p-3.5">Class & Semester</th>
                <th className="p-3.5 text-center">Status</th>
                <th className="p-3.5 text-center">
                  {activeSubjectInfo ? `${activeSubjectInfo.name} Marks` : 'Score / Out of'}
                </th>
                <th className="p-3.5 text-center">Accuracy %</th>
                <th className="p-3.5 text-center">Attempt</th>
                <th className="p-3.5 text-center">Completed At</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan="9" className="p-10 text-center text-slate-400">
                    <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-50" />
                    <p className="font-heading font-bold text-sm">No student records matching your filter</p>
                    <p className="text-xs mt-1">Try adjusting Subject, Class, Semester, or Search filters above.</p>
                  </td>
                </tr>
              ) : (
                filteredStudents.map((item, idx) => {
                  const isCompleted = item.isCompleted || item.status === 'Completed';
                  const isInProg = item.isInProgress || item.status === 'In Progress';
                  const rank = item.displayRank || idx + 1;

                  return (
                    <tr key={item.studentId} className={`transition-colors ${tableRowHover}`}>
                      {/* Rank / Row Order */}
                      <td className="p-3.5 text-center">
                        {sortOrder === 'score_desc' && isCompleted && rank === 1 ? (
                          <span className="w-7 h-7 rounded-full bg-amber-400/20 text-amber-500 font-black text-xs inline-flex items-center justify-center border border-amber-400/40">
                            🥇
                          </span>
                        ) : sortOrder === 'score_desc' && isCompleted && rank === 2 ? (
                          <span className="w-7 h-7 rounded-full bg-slate-300/20 text-slate-400 font-black text-xs inline-flex items-center justify-center border border-slate-400/40">
                            🥈
                          </span>
                        ) : sortOrder === 'score_desc' && isCompleted && rank === 3 ? (
                          <span className="w-7 h-7 rounded-full bg-amber-700/20 text-amber-600 font-black text-xs inline-flex items-center justify-center border border-amber-700/40">
                            🥉
                          </span>
                        ) : (
                          <span className="font-mono font-bold text-slate-400">
                            #{rank}
                          </span>
                        )}
                      </td>

                      {/* Candidate Information */}
                      <td className="p-3.5">
                        <div className="flex items-center gap-2.5">
                          <span className="px-2.5 py-1 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-600 dark:text-blue-400 font-mono font-bold text-xs select-all shrink-0">
                            {item.studentId}
                          </span>
                          <div className="min-w-0">
                            <strong className={`font-heading font-black block text-sm truncate ${headingColor}`}>
                              {item.fullName}
                            </strong>
                            <span className="text-[11px] text-slate-400 truncate block">{item.email}</span>
                          </div>
                        </div>
                      </td>

                      {/* Class & Semester */}
                      <td className="p-3.5">
                        <div className={`font-semibold ${headingColor}`}>
                          {item.degreeProgram || item.department || 'BS Computer Science'}
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {item.semester || '4th Semester'} • {item.campus || 'Main Campus'}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="p-3.5 text-center">
                        {isCompleted ? (
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 whitespace-nowrap">
                            ✓ Completed
                          </span>
                        ) : isInProg ? (
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 animate-pulse whitespace-nowrap">
                            ⏳ In Progress
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-300 dark:border-slate-700 whitespace-nowrap">
                            Pending
                          </span>
                        )}
                      </td>

                      {/* Score */}
                      <td className="p-3.5 text-center">
                        <span className={`text-base font-heading font-black font-mono ${
                          isCompleted ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                        }`}>
                          {item.effectiveScore}
                        </span>
                        <span className="text-[11px] text-slate-400 font-mono"> / {item.effectiveTotal}</span>
                        {subjectFilter !== 'ALL' && (
                          <div className="text-[10px] text-slate-400">
                            Overall: {item.score} / {item.totalQuestions}
                          </div>
                        )}
                      </td>

                      {/* Accuracy */}
                      <td className="p-3.5 text-center">
                        <div className="flex flex-col items-center">
                          <span className={`font-mono font-bold ${
                            item.effectivePercentage >= 80 ? 'text-emerald-500' : item.effectivePercentage >= 50 ? 'text-blue-500' : 'text-slate-400'
                          }`}>
                            {item.effectivePercentage}%
                          </span>
                          <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden mt-1">
                            <div
                              className={`h-full ${
                                item.effectivePercentage >= 80 ? 'bg-emerald-500' : item.effectivePercentage >= 50 ? 'bg-blue-500' : 'bg-slate-400'
                              }`}
                              style={{ width: `${Math.min(100, Math.max(0, item.effectivePercentage || 0))}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      {/* Attempt Count */}
                      <td className="p-3.5 text-center font-mono font-medium">
                        {item.attemptCount > 1 ? (
                          <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 text-[10px] font-bold">
                            #{item.attemptCount} (Retake)
                          </span>
                        ) : (
                          <span className="text-slate-500 text-[11px]">
                            #{item.attemptCount || 0}
                          </span>
                        )}
                      </td>

                      {/* Completion Time */}
                      <td className="p-3.5 text-center font-mono text-[11px] text-slate-400">
                        {item.completedAt ? (
                          <span>{new Date(item.completedAt).toLocaleString()}</span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedStudentDetail(item)}
                            className={`p-2 rounded-lg border transition-all cursor-pointer ${
                              isDark
                                ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 shadow-sm'
                            }`}
                            title="View student breakdown & subject scores"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-500" />
                          </button>

                          <button
                            type="button"
                            onClick={() => downloadCompactResultsPdf({
                              rows: [item],
                              quizTitle: leaderboardData.quizTitle || 'Battle of Brains 2026',
                              subjectLabel: activeSubjectInfo ? activeSubjectInfo.name : 'All Subjects (Overall)',
                              classLabel: item.degreeProgram || item.department || 'All',
                              semesterLabel: item.semester || 'All',
                              statusLabel: item.status,
                              sortLabel: 'Individual Student Report',
                              searchQuery: `${item.fullName} (${item.studentId})`,
                              stats: {
                                totalStudents: 1,
                                completedCount: isCompleted ? 1 : 0,
                                topScore: item.effectiveScore,
                                averageScore: item.effectiveScore,
                              },
                            })}
                            className={`p-2 rounded-lg border transition-all cursor-pointer ${
                              isDark
                                ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 shadow-sm'
                            }`}
                            title="Download Individual Compact COMSATS PDF"
                          >
                            <FileText className="w-3.5 h-3.5 text-emerald-500" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}

      {/* Detailed Student Answer & Subject Breakdown Modal */}
      {selectedStudentDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fadeIn">
          <div className={`w-full max-w-3xl rounded-3xl border ${cardTheme} shadow-2xl p-6 sm:p-8 space-y-6 max-h-[90vh] overflow-y-auto`}>
            <div className="flex items-start justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <img
                  src="/images/comsats-logo.jpg"
                  alt="COMSATS"
                  className="w-10 h-10 rounded-full object-cover bg-white p-0.5 border border-slate-200 shrink-0"
                />
                <div>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-blue-500/10 text-blue-500 border border-blue-500/20">
                    Candidate Result Transcript
                  </span>
                  <h3 className={`text-xl font-heading font-black mt-1 ${headingColor}`}>
                    {selectedStudentDetail.fullName} ({selectedStudentDetail.studentId})
                  </h3>
                  <p className={`text-xs mt-0.5 ${subtextColor}`}>
                    {selectedStudentDetail.degreeProgram || selectedStudentDetail.department} • {selectedStudentDetail.semester} • {selectedStudentDetail.campus}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedStudentDetail(null)}
                className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 hover:text-slate-600 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scorecard Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-slate-800/60 border border-blue-200 dark:border-slate-700 text-center">
                <span className="text-[10px] font-bold uppercase text-slate-400">Total Score</span>
                <div className="text-xl font-black font-heading text-blue-600 dark:text-blue-400 mt-0.5">
                  {selectedStudentDetail.score} pts
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-slate-800/60 border border-emerald-200 dark:border-slate-700 text-center">
                <span className="text-[10px] font-bold uppercase text-slate-400">Correct Answers</span>
                <div className="text-xl font-black font-heading text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {selectedStudentDetail.correctCount || selectedStudentDetail.score} MCQs
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-slate-800/60 border border-rose-200 dark:border-slate-700 text-center">
                <span className="text-[10px] font-bold uppercase text-slate-400">Wrong Answers</span>
                <div className="text-xl font-black font-heading text-rose-600 dark:text-rose-400 mt-0.5">
                  {selectedStudentDetail.wrongCount || Math.max(0, (selectedStudentDetail.totalQuestions || 14) - selectedStudentDetail.score)} MCQs
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-slate-800/60 border border-indigo-200 dark:border-slate-700 text-center">
                <span className="text-[10px] font-bold uppercase text-slate-400">Accuracy %</span>
                <div className="text-xl font-black font-heading text-indigo-600 dark:text-indigo-400 mt-0.5">
                  {selectedStudentDetail.percentage}%
                </div>
              </div>
            </div>

            {/* Subject-Wise Breakdown */}
            {selectedStudentDetail.subjectBreakdown && Object.keys(selectedStudentDetail.subjectBreakdown).length > 0 && (
              <div className="space-y-2.5">
                <h4 className={`text-xs font-heading font-black uppercase tracking-wider ${headingColor}`}>
                  Subject-Wise Performance Breakdown
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {Object.values(selectedStudentDetail.subjectBreakdown).map((sb) => (
                    <div
                      key={sb.subjectId}
                      className={`p-3 rounded-xl border flex items-center justify-between text-xs ${
                        isDark ? 'bg-slate-800/40 border-slate-700' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div>
                        <div className={`font-bold ${headingColor}`}>{sb.subjectName}</div>
                        <div className="text-[11px] text-slate-400">
                          {sb.correct} correct • {sb.wrong} wrong
                        </div>
                      </div>
                      <div className="text-right font-mono">
                        <div className="font-black text-blue-500">{sb.score} / {sb.total}</div>
                        <div className="text-[10px] text-slate-400">{sb.percentage}%</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Question-by-Question Log */}
            <div className="space-y-3">
              <h4 className={`text-xs font-heading font-black uppercase tracking-wider ${headingColor}`}>
                Question-by-Question Evaluation Breakdown
              </h4>

              {selectedStudentDetail.allocatedQuestions && selectedStudentDetail.allocatedQuestions.length > 0 ? (
                <div className="space-y-3">
                  {selectedStudentDetail.allocatedQuestions.map((q, qIdx) => {
                    const ans = (selectedStudentDetail.answers || []).find((a) => a.questionId === q.id);
                    const isCorrect = ans ? ans.isCorrect : false;
                    const hasAnswered = ans && ans.selectedOptionIndex !== undefined;

                    return (
                      <div
                        key={q.id || qIdx}
                        className={`p-4 rounded-xl border text-xs space-y-2 ${
                          isCorrect
                            ? 'bg-emerald-500/5 border-emerald-500/30'
                            : hasAnswered
                              ? 'bg-rose-500/5 border-rose-500/30'
                              : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-400 font-mono">
                            Question #{qIdx + 1} • {q.subjectName || q.subject || 'Computer Science'}
                          </span>
                          {isCorrect ? (
                            <span className="px-2 py-0.5 rounded-md font-mono font-bold text-[10px] bg-emerald-500/20 text-emerald-500 border border-emerald-500/30">
                              +1.0 Pt • Correct
                            </span>
                          ) : hasAnswered ? (
                            <span className="px-2 py-0.5 rounded-md font-mono font-bold text-[10px] bg-rose-500/20 text-rose-500 border border-rose-500/30">
                              0.0 Pt • Incorrect
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md font-mono font-bold text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-500">
                              Unanswered / Skipped
                            </span>
                          )}
                        </div>

                        <p className={`font-semibold ${headingColor}`}>{q.question}</p>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                          {(q.options || []).map((opt, optIdx) => {
                            const isSelected = ans && ans.selectedOptionIndex === optIdx;
                            return (
                              <div
                                key={optIdx}
                                className={`p-2 rounded-lg border text-[11px] font-medium flex items-center justify-between ${
                                  isSelected
                                    ? isCorrect
                                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-500 font-bold'
                                      : 'bg-rose-500/20 border-rose-500/40 text-rose-500 font-bold'
                                    : 'bg-slate-100/50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                <span>{String.fromCharCode(65 + optIdx)}. {opt}</span>
                                {isSelected && (
                                  <span className="text-[10px] font-mono uppercase font-bold">Selected</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 text-center text-xs text-slate-400">
                  <p className="font-bold">No individual question log recorded for this attempt.</p>
                  <p className="mt-1">Candidate status: {selectedStudentDetail.status} • Total Points: {selectedStudentDetail.score}</p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => window.print()}
                className="py-2.5 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-2 cursor-pointer shadow-md"
              >
                <Printer className="w-4 h-4" />
                <span>Print Transcript</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedStudentDetail(null)}
                className="py-2.5 px-5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold text-xs cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
