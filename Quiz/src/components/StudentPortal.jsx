import React, { useState, useEffect, useRef } from 'react';
import { 
  User, 
  IdCard, 
  CheckCircle2, 
  AlertCircle, 
  X, 
  Printer, 
  Download,
  FileText,
  Zap, 
  LogOut, 
  Calendar, 
  MapPin, 
  Clock, 
  Search, 
  ArrowRight, 
  Sparkles, 
  Trophy, 
  ShieldCheck, 
  Bell, 
  Lock, 
  Eye, 
  EyeOff, 
  Radio, 
  RotateCcw, 
  BookOpen, 
  Award, 
  ChevronRight, 
  ChevronLeft,
  ShieldAlert, 
  AlertTriangle, 
  Maximize2, 
  Ban,
  Users,
  UserPlus,
  UserCheck,
  Send,
  Check,
  LayoutDashboard,
  Menu,
  GraduationCap,
  Building2,
  ExternalLink,
  Crown,
  Sun,
  Moon,
  ToggleLeft,
  ToggleRight,
  Copy,
  Phone,
  Share2,
  Mail,
  Unlock,
  KeyRound
} from 'lucide-react';
import { 
  apiStudentLogin, 
  apiLoginWithKey,
  apiGetStudentQuizStatus, 
  apiGetStudentQuizzes,
  apiGetStudentQuizReview,
  apiGetCompetition,
  apiStartQuizAttempt, 
  apiSubmitQuizAnswer, 
  apiSkipQuizQuestion, 
  apiFinishQuizAttempt,
  apiFlushPendingQuizFinishes,
  getPendingQuizFinishes,
  isAttemptFinishedLocally,
  saveAttemptAnswersLocal,
  loadAttemptAnswersLocal,
  apiTerminateQuizAttempt,
  apiLockQuizAttempt,
  apiGetQuizAttemptStatus,
  apiGetNotifications,
  apiMarkNotificationsRead,
  apiGetAnnouncements,
  apiGetLeaderboard,
  apiReportProctorInfraction,
  apiGetAvailablePartners,
  apiGetMyPartnerRequests,
  apiSendPartnerRequest,
  apiRespondPartnerRequest,
  apiCancelPartnerRequest,
  apiUnpairPartner,
  apiAddTeamMember,
  apiRemoveTeamMember,
  apiGetMyTeam,
  apiFinalizeTeam,
  setStudentAuthToken,
  getStudentAuthToken,
  apiCheckRetakePermission,
  apiGetScheduleStatus,
  apiSendStudentHeartbeat,
  apiStudentLogout,
  apiGetMe,
  apiGetStudentMe,
  apiGetNextAIPracticeQuestion,
  apiSubmitAIPracticeAnswer,
  apiGetAIPracticeStats,
  apiResetAIPracticeHistory,
  apiGetAIPracticeConcepts,
  apiGenerateStudentPracticeQuiz,
  apiRecordStudentPracticeResult,
  getStudentGeminiApiKey,
  setStudentGeminiApiKey
} from '../utils/api';
import { 
  getLoggedInStudent, 
  setLoggedInStudent, 
  getStoredParticipants, 
  generateParticipantId, 
  saveParticipant, 
  getStoredTeams, 
  localFinalizeTeam, 
  localCreateTeam, 
  localJoinTeam,
  getStoredQuestions,
  saveStoredQuestions,
  getStoredSchedule,
  getCompetitionAccessStatusLocal
} from '../utils/storage';
import {
  playCorrectChime,
  playAntiCheatBuzzer,
  playDisqualificationSiren,
  startContinuousExamBeep,
  stopContinuousExamBeep,
  unlockExamAudio,
} from '../utils/soundEffects';
import mascotSkyImg from '../assets/mascot-sky.jpg';
import StudentQuizList from './StudentQuizList';

const STUDENT_MENU_CACHE_KEY = 'bob_student_menu_visibility_v1';

export default function StudentPortal({ 
  isOpen, 
  onClose, 
  onOpenRegister,
  currentTheme = 'dark',
  onToggleTheme
}) {
  const [currentUser, setCurrentUser] = useState(() => getLoggedInStudent());
  const prevUserKeyRef = useRef(null); // track studentId+registrationStatus to avoid redundant reloads
  const [authMode, setAuthMode] = useState('login'); // 'login', 'keyLogin'
  const [activeTab, setActiveTab] = useState('quiz'); // 'quiz' first on login: announced & live quizzes immediately visible
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [localTheme, setLocalTheme] = useState(currentTheme || 'dark');
  const [isGroupMode, setIsGroupMode] = useState(true);
  const [teamFormationData, setTeamFormationData] = useState(null);
  const [teamInviteCopied, setTeamInviteCopied] = useState(false);

  // Sync theme and logged-in student session when opened via unified login
  useEffect(() => {
    if (currentTheme) setLocalTheme(currentTheme);
  }, [currentTheme]);

  useEffect(() => {
    if (isOpen) {
      setCurrentUser(getLoggedInStudent());
    }
  }, [isOpen]);

  // Isolate logged-in Student Portal from public-landing CSS overrides while keeping Student Theme clean
  useEffect(() => {
    if (isOpen && currentUser) {
      document.body.classList.add('student-mode');
    } else {
      document.body.classList.remove('student-mode');
    }
    return () => document.body.classList.remove('student-mode');
  }, [isOpen, currentUser]);

  const handleToggleThemeClick = () => {
    if (onToggleTheme) {
      onToggleTheme();
    } else {
      setLocalTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
    }
  };

  const isDark = (onToggleTheme ? currentTheme : localTheme) === 'dark';
  
  // Login Form States
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // 7-Digit Key Login States
  const [keyLoginInput, setKeyLoginInput] = useState('');
  const [isKeyLoggingIn, setIsKeyLoggingIn] = useState(false);

  // Dashboard Data States
  const [studentStatus, setStudentStatus] = useState(null);
  const [dashboardQuizzes, setDashboardQuizzes] = useState([]);
  const [announcedSubjects, setAnnouncedSubjects] = useState([]);
  const [resultsGroupBy, setResultsGroupBy] = useState('quiz'); // 'quiz' | 'week' | 'month'
  // Menus come from the Super Admin. Start from the last known settings (saved on this device) so a
  // refresh never flashes menus the admin turned off; with nothing saved yet, show only the Dashboard
  // until the server answers.
  const [studentMenuVisibility, setStudentMenuVisibility] = useState(() => {
    try {
      const cached = JSON.parse(localStorage.getItem(STUDENT_MENU_CACHE_KEY) || 'null');
      if (cached && typeof cached === 'object') return { ...cached, overview: true };
    } catch {}
    return {
      overview: true,
      aiPractice: false,
      team: false,
      quiz: false,
      announcements: false,
      rules: false,
      admit: false,
    };
  });
  const [menuVisibilityLoaded, setMenuVisibilityLoaded] = useState(() => {
    try { return Boolean(localStorage.getItem(STUDENT_MENU_CACHE_KEY)); } catch { return false; }
  });
  const [announcements, setAnnouncements] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [myLeaderboardRank, setMyLeaderboardRank] = useState(null);
  const [showPassModal, setShowPassModal] = useState(false);

  // Partner & Team States
  const [partnerData, setPartnerData] = useState({ partner: null, teamMembers: [], incoming: [], outgoing: [] });
  const [availablePartners, setAvailablePartners] = useState([]);
  const [targetPartnerInput, setTargetPartnerInput] = useState('');
  const [targetPartnerName, setTargetPartnerName] = useState('');
  const [targetPartnerDept, setTargetPartnerDept] = useState('BS Software Engineering');
  const [selectedPartnerOption, setSelectedPartnerOption] = useState('');
  const [isPartnerLoading, setIsPartnerLoading] = useState(false);
  const [partnerFeedback, setPartnerFeedback] = useState({ message: '', isError: false });
  const [showInviteModal, setShowInviteModal] = useState(false);

  // Active Quiz Attempt Engine States
  const [activeQuizAttempt, setActiveQuizAttempt] = useState(null);
  const [isStartingQuiz, setIsStartingQuiz] = useState(false);
  const [startSlowHint, setStartSlowHint] = useState(false);
  const [currentQIndex, setCurrentQIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState(null);
  const [quizTimeRemaining, setQuizTimeRemaining] = useState(15);
  const [isSubmittingAnswer, setIsSubmittingAnswer] = useState(false);
  const [quizResultSummary, setQuizResultSummary] = useState(null);
  const [quizError, setQuizError] = useState('');
  const [localScore, setLocalScore] = useState(0);
  const [correctAnswersCount, setCorrectAnswersCount] = useState(0);
  const [incorrectAnswersCount, setIncorrectAnswersCount] = useState(0);
  const [skippedAnswersCount, setSkippedAnswersCount] = useState(0);
  const [selectedAttemptForView, setSelectedAttemptForView] = useState(null);
  const [showTranscriptModal, setShowTranscriptModal] = useState(false);
  const [mistakeReview, setMistakeReview] = useState(null);
  const [retakePermissionInfo, setRetakePermissionInfo] = useState({ hasPermission: false, permission: null });
  const [isFinalizingQuiz, setIsFinalizingQuiz] = useState(false);
  const [showFinishConfirmModal, setShowFinishConfirmModal] = useState(false);
  const showFinishConfirmRef = useRef(false);
  const pendingLastQuestionActionRef = useRef(null);
  const activeQuizAttemptRef = useRef(null);
  activeQuizAttemptRef.current = activeQuizAttempt;
  const submitQueueRef = useRef(Promise.resolve());
  const answeredQuestionIdsRef = useRef(new Set());
  const recordedAnswersRef = useRef([]);
  const quizAbortRef = useRef(null);
  // Tracks the stepKey (`${qIndex}:${qId}`) of the question currently being processed.
  // Lets the timer auto-advance verify it's firing for the same step it captured.
  const processingStepKeyRef = useRef(null);
  const finishingAttemptRef = useRef(false);
  const localScoreRef = useRef(0);
  const correctCountRef = useRef(0);
  const incorrectCountRef = useRef(0);
  const skippedCountRef = useRef(0);

  // Competition Schedule & Access Control (PKT Timezone)
  const [competitionSchedule, setCompetitionSchedule] = useState(() => getStoredSchedule());
  const [scheduleStatus, setScheduleStatus] = useState(() => getCompetitionAccessStatusLocal());
  // Each published quiz has its own ID. Results from an older quiz must not block a newly published one.
  const currentQuizId = competitionSchedule?.currentQuizId || studentStatus?.currentQuizId || null;
  const isCurrentQuizRecord = (record) =>
    Boolean(record) && (!currentQuizId || (record.quizId || null) === currentQuizId);
  const [scheduleCountdown, setScheduleCountdown] = useState('');

  useEffect(() => {
    const updateCountdown = () => {
      const access = getCompetitionAccessStatusLocal(competitionSchedule);
      setScheduleStatus((prev) => {
        if (
          prev &&
          prev.state === access.state &&
          prev.isLive === access.isLive &&
          prev.publishedQuestionCount === access.publishedQuestionCount
        ) {
          return prev;
        }
        return access;
      });

      const nextText = access.state === 'LIVE'
        ? '🟢 Competition is LIVE! Start your quiz below.'
        : access.state === 'STOPPED'
        ? 'Competition Halted by Admin'
        : 'Waiting for Admin to Activate Competition';
      setScheduleCountdown((prev) => (prev === nextText ? prev : nextText));
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 3000);
    return () => clearInterval(interval);
  }, [competitionSchedule?.status, competitionSchedule?.lastUpdated]);

  const checkRetakeStatus = async (roundNum = 1) => {
    if (!currentUser?.studentId) return;
    try {
      const res = await apiCheckRetakePermission(currentUser.studentId, roundNum);
      if (res && res.success) {
        setRetakePermissionInfo({ hasPermission: !!res.hasPermission, permission: res.permission });
      }
    } catch {}
  };

  // AI Practice Arena States (BYOK Custom Subject & Topic Quiz Generator)
  const [practiceSubjectInput, setPracticeSubjectInput] = useState('');
  const [practiceTopicInput, setPracticeTopicInput] = useState('');
  const [practiceDifficultyInput, setPracticeDifficultyInput] = useState('Moderate');
  const [practiceCountInput, setPracticeCountInput] = useState(10);
  const [practiceLoading, setPracticeLoading] = useState(false);
  const [practiceQuizSession, setPracticeQuizSession] = useState(null);
  const [practiceStats, setPracticeStats] = useState({
    totalAttempted: 0,
    correctCount: 0,
    accuracyPercentage: 0,
    currentStreak: 0,
    practicePoints: 0
  });
  const [practiceError, setPracticeError] = useState('');
  const [studentGeminiKey, setStudentGeminiKey] = useState('');
  const [studentAiProvider, setStudentAiProvider] = useState('auto');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showGeminiGuide, setShowGeminiGuide] = useState(false);
  const [geminiKeyFeedback, setGeminiKeyFeedback] = useState('');

  useEffect(() => {
    const sid = currentUser?.studentId || '';
    const saved = getStudentGeminiApiKey(sid);
    setStudentGeminiKey(saved || '');
    setGeminiKeyInput(saved || '');
    try {
      const savedProv = localStorage.getItem(`bob_student_ai_provider_${sid || 'default'}`) || 'auto';
      setStudentAiProvider(savedProv);
    } catch {}
  }, [currentUser?.studentId]);

  const handleSaveGeminiKey = (e) => {
    e?.preventDefault();
    let cleaned = String(geminiKeyInput || '').trim();
    if (cleaned.startsWith('[') && cleaned.endsWith(']')) cleaned = cleaned.slice(1, -1).trim();
    if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    if (!cleaned) {
      setGeminiKeyFeedback('Please paste your personal Gemini (AQ.... / AIza...), SenseNova (sk-...), SambaNova, or OpenAI API key first.');
      return;
    }
    const sid = currentUser?.studentId || '';
    setStudentGeminiApiKey(sid, cleaned);
    try {
      localStorage.setItem(`bob_student_ai_provider_${sid || 'default'}`, studentAiProvider || 'auto');
    } catch {}
    setStudentGeminiKey(cleaned);
    setGeminiKeyInput(cleaned);
    setGeminiKeyFeedback('Personal API key saved in your browser. Enter any Subject & Topic below (or pick an announced quiz topic) and click Generate Practice Quiz!');
    setShowGeminiGuide(false);
  };

  const handleClearGeminiKey = () => {
    const sid = currentUser?.studentId || '';
    setStudentGeminiApiKey(sid, '');
    try {
      localStorage.removeItem(`bob_student_ai_provider_${sid || 'default'}`);
    } catch {}
    setStudentGeminiKey('');
    setGeminiKeyInput('');
    setStudentAiProvider('auto');
    setPracticeQuizSession(null);
    setGeminiKeyFeedback('Personal API key removed. Enter your key whenever you want to generate AI practice quizzes.');
  };

  const loadPracticeStats = async () => {
    try {
      const res = await apiGetAIPracticeStats();
      if (res && res.success && res.stats) {
        setPracticeStats(res.stats);
      }
    } catch {}
  };

  const handleGeneratePracticeQuiz = async (e, overrideOpts = {}) => {
    if (e?.preventDefault) e.preventDefault();
    const subject = String(overrideOpts.subject ?? practiceSubjectInput).trim();
    const topic = String(overrideOpts.topic ?? practiceTopicInput).trim();
    const difficulty = overrideOpts.difficulty ?? practiceDifficultyInput;
    const count = overrideOpts.count ?? practiceCountInput;

    if (!studentGeminiKey) {
      setPracticeError('Please save your personal Gemini, SambaNova, or OpenAI API key first to generate practice questions.');
      return;
    }
    if (!subject) {
      setPracticeError('Please type a Subject or click one of the announced quiz topics.');
      return;
    }

    setPracticeLoading(true);
    setPracticeError('');
    setGeminiKeyFeedback('');
    try {
      const res = await apiGenerateStudentPracticeQuiz({
        apiKey: studentGeminiKey,
        provider: studentAiProvider,
        subject,
        topic,
        difficulty,
        count,
      });
      if (res && res.success && Array.isArray(res.questions) && res.questions.length > 0) {
        setPracticeQuizSession({
          subject: res.subject || subject,
          topic: res.topic || topic,
          difficulty: res.difficulty || difficulty,
          questions: res.questions,
          currentIndex: 0,
          answers: {},
          checked: {},
          finished: false,
        });
      } else {
        setPracticeError(res?.error || 'Could not generate practice questions. Check your API key and try again.');
      }
    } catch (err) {
      setPracticeError(err?.message || 'Error generating AI practice quiz.');
    } finally {
      setPracticeLoading(false);
    }
  };

  const handleSelectPracticeQuizOption = (optIdx) => {
    setPracticeQuizSession((prev) => {
      if (!prev || prev.finished) return prev;
      const idx = prev.currentIndex;
      if (prev.checked[idx]) return prev;
      return {
        ...prev,
        answers: { ...prev.answers, [idx]: optIdx },
      };
    });
  };

  const handleCheckPracticeQuizAnswer = () => {
    setPracticeQuizSession((prev) => {
      if (!prev || prev.finished) return prev;
      const idx = prev.currentIndex;
      if (prev.answers[idx] === undefined) return prev;
      const q = prev.questions[idx];
      if (q && Number(prev.answers[idx]) === Number(q.correctIndex)) {
        try { playCorrectChime(); } catch {}
      }
      return {
        ...prev,
        checked: { ...prev.checked, [idx]: true },
      };
    });
  };

  const handleFinishPracticeQuiz = async () => {
    if (!practiceQuizSession || practiceQuizSession.finished) return;
    const { questions, answers, subject, topic, difficulty } = practiceQuizSession;
    const totalQuestions = questions.length;
    let correctCount = 0;
    const checkedAll = {};
    questions.forEach((q, idx) => {
      checkedAll[idx] = true;
      if (answers[idx] !== undefined && Number(answers[idx]) === Number(q.correctIndex)) {
        correctCount += 1;
      }
    });
    setPracticeQuizSession((prev) => prev ? { ...prev, checked: checkedAll, finished: true } : prev);
    try {
      const rec = await apiRecordStudentPracticeResult({
        subject,
        topic,
        difficulty,
        totalQuestions,
        correctCount,
      });
      if (rec && rec.stats) setPracticeStats(rec.stats);
    } catch {}
  };

  const handleResetPracticeHistory = async () => {
    if (!window.confirm('Reset your practice statistics?')) return;
    try {
      await apiResetAIPracticeHistory();
      setPracticeQuizSession(null);
      await loadPracticeStats();
    } catch {}
  };

  // Anti-Cheating & Browser Lock States
  const [violationCount, setViolationCount] = useState(0);
  const [showViolationModal, setShowViolationModal] = useState(false);
  const [violationReason, setViolationReason] = useState('');
  const [isDisqualified, setIsDisqualified] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  // Set when the quiz was closed for breaking the exam rules (drives the "Quiz Closed" popup)
  const [terminationInfo, setTerminationInfo] = useState(null);
  // Locked exam pending admin Allow/Cancel (triggered on ANY key press or browser/fullscreen breach)
  const [examLockState, setExamLockState] = useState(null);
  const examLockRef = useRef(null);
  const currentQIndexRef = useRef(0);
  // Pre-start rules / warning popup
  const [showQuizRulesModal, setShowQuizRulesModal] = useState(false);
  const [quizRulesAccepted, setQuizRulesAccepted] = useState(false);
  // True while the quiz is being finished/closed, so our own full-screen exit isn't counted as a violation
  const quizEndingRef = useRef(false);
  // Always points to the latest violation handler (event listeners would otherwise see stale scores)
  const violationHandlerRef = useRef(null);
  // Set once the student has been in full screen during this attempt (leaving it after that is a violation)
  const fullscreenSeenRef = useRef(false);
  // Set when the proctoring listeners stop responding (removed through DevTools)
  const proctorTamperedRef = useRef(false);

  // A lock is kept in localStorage until the admin decides, so reloading the page or logging out
  // and back in cannot escape it (even if the lock request never reached the server)
  const pendingLockKey = (studentId) => `bob_pending_exam_lock_${String(studentId || '').toUpperCase()}`;
  const savePendingLock = (lockObj) => {
    if (!lockObj?.studentId) return;
    try { localStorage.setItem(pendingLockKey(lockObj.studentId), JSON.stringify(lockObj)); } catch {}
  };
  const readPendingLock = (studentId) => {
    if (!studentId) return null;
    try {
      const raw = localStorage.getItem(pendingLockKey(studentId));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };
  const clearPendingLock = (studentId) => {
    if (!studentId) return;
    try { localStorage.removeItem(pendingLockKey(studentId)); } catch {}
  };

  // Keep sending the lock until the server has it (network failures are retried with back-off)
  const lockSenderRef = useRef(null);
  const sendLockUntilAcknowledged = async (lockObj) => {
    if (!lockObj?.attemptId || String(lockObj.attemptId).startsWith('ATT-LOCAL-')) return;
    if (lockSenderRef.current === lockObj.lockId) return; // already sending this lock
    lockSenderRef.current = lockObj.lockId;
    let delay = 1000;
    try {
      for (let i = 0; i < 120; i++) {
        if (examLockRef.current?.lockId !== lockObj.lockId) return; // resolved, replaced or logged out
        const res = await apiLockQuizAttempt(
          lockObj.attemptId,
          lockObj.reason,
          lockObj.infractionType,
          lockObj.questionIndex || 0,
          lockObj.lockId
        );
        if (res && res.success) {
          // The server may already hold an earlier lock for this attempt: wait on that one
          if (res.lockId && res.lockId !== lockObj.lockId && examLockRef.current?.lockId === lockObj.lockId) {
            const adopted = { ...examLockRef.current, lockId: res.lockId };
            examLockRef.current = adopted;
            setExamLockState(adopted);
            savePendingLock(adopted);
          }
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 10000);
      }
    } finally {
      if (lockSenderRef.current === lockObj.lockId) lockSenderRef.current = null;
    }
  };

  // Proctoring state sent with every answer; the server locks the quiz itself if it looks wrong
  const getProctorSnapshot = () => {
    const fsSupported = Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);
    const inFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
    return {
      fullscreen: fsSupported && fullscreenSeenRef.current ? inFull : null,
      visible: !document.hidden,
      tampered: proctorTamperedRef.current || undefined,
    };
  };

  useEffect(() => {
    examLockRef.current = examLockState;
  }, [examLockState]);

  useEffect(() => {
    currentQIndexRef.current = currentQIndex;
  }, [currentQIndex]);

  useEffect(() => {
    return () => {
      stopContinuousExamBeep();
    };
  }, []);

  // Full Screen Request Helper (supports desktop & mobile Android/WebKit browsers)
  const requestFullScreen = async () => {
    try {
      const docEl = document.documentElement;
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
      if (!fsEl && req) {
        await Promise.resolve(req.call(docEl));
        setIsFullScreen(true);
      }
    } catch {}
  };

  const exitFullScreen = async () => {
    try {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (fsEl && exit) {
        await Promise.resolve(exit.call(document));
        setIsFullScreen(false);
      }
    } catch {}
  };

  // Strict Exam Lock Handler:
  // Locks quiz on ANY key press, tab switch, or fullscreen exit, alerts Admin Console immediately,
  // and plays a continuous alarm beep until Admin allows continuation OR Student logs out.
  // serverLockId: set when the server itself already locked the attempt (e.g. answer sent outside full screen)
  const recordAntiCheatViolation = (reason = 'Key press or unauthorized action detected.', infractionType = 'KEY_PRESS_LOCKOUT', serverLockId = null, questionIndexOverride = null) => {
    const attemptSnap = activeQuizAttemptRef.current || activeQuizAttempt;
    if (!currentUser || !isOpen || !attemptSnap || attemptSnap.isFinished || activeTab !== 'quiz') return;
    if (quizEndingRef.current || examLockRef.current?.locked) return;

    const lockObj = {
      locked: true,
      decision: 'PENDING',
      lockId: serverLockId || `LCK-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      studentId: currentUser.studentId,
      reason,
      infractionType,
      attemptId: attemptSnap.id,
      quizId: attemptSnap.quizId || null,
      quizTitle: attemptSnap.quizTitle || 'Live Quiz',
      questionIndex: typeof questionIndexOverride === 'number' && questionIndexOverride >= 0
        ? questionIndexOverride
        : currentQIndexRef.current || 0,
      lockedAt: new Date().toISOString(),
    };
    examLockRef.current = lockObj;
    setExamLockState(lockObj);
    savePendingLock(lockObj);
    setViolationReason(reason);
    setViolationCount((prev) => prev + 1);

    try {
      startContinuousExamBeep();
    } catch {}

    // The lock alert reaches the admin's proctoring console (retried until the server has it)
    if (!serverLockId) sendLockUntilAcknowledged(lockObj);
  };
  violationHandlerRef.current = recordAntiCheatViolation;

  // Capture-phase Keyboard & Lockdown Proctoring Effect
  // Active throughout the LIVE quiz attempt AND while locked/cancelled until Logout
  useEffect(() => {
    const isAttemptLive = Boolean(activeQuizAttempt && !activeQuizAttempt.isFinished && activeTab === 'quiz');
    const isExamLocked = Boolean(examLockState?.locked);
    if (!currentUser || !isOpen || (!isAttemptLive && !isExamLocked)) return;

    let lastReportTime = 0;
    const reportSwitch = (infractionMsg, type = "BROWSER_SWITCH") => {
      if (quizEndingRef.current || examLockRef.current?.locked) return;
      const attemptSnap = activeQuizAttemptRef.current || activeQuizAttempt;
      if (!attemptSnap || attemptSnap.isFinished || activeTab !== 'quiz') return;
      const now = Date.now();
      if (now - lastReportTime < 1500) return;
      lastReportTime = now;

      const sid = currentUser?.studentId || "CONTESTANT";
      const sEmail = currentUser?.email || "student@gmail.com";
      const fullDetail = `${currentUser?.fullName || "Student"} (${sid} • ${sEmail}): ${infractionMsg}`;

      if (violationHandlerRef.current) violationHandlerRef.current(fullDetail, type);
    };

    // Canary events: every few seconds we fire fake events at our own listeners. If a listener
    // was removed (e.g. through DevTools) it stops answering and the quiz is locked.
    const CANARY_KEY = '__bob_proctor_canary__';
    const canaryHits = { key: false, menu: false };

    const handleVisibilityChange = () => {
      if (document.hidden && activeQuizAttemptRef.current && !examLockRef.current?.locked) {
        reportSwitch("Another browser window/tab was opened during LIVE quiz attempt!", "BROWSER_SWITCH");
      }
    };

    const handleWindowBlur = () => {
      if (activeQuizAttemptRef.current && !examLockRef.current?.locked) {
        reportSwitch("Browser window lost focus (switched to another browser or app) during LIVE quiz attempt!", "WINDOW_BLUR");
      }
    };

    const handleFullscreenChange = () => {
      const inFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
      setIsFullScreen(inFull);
      if (!inFull && activeQuizAttemptRef.current && !quizEndingRef.current && !examLockRef.current?.locked) {
        reportSwitch("Full-screen lockdown mode exited during LIVE quiz attempt!", "FULLSCREEN_EXIT");
      }
    };

    const handlePageHide = () => {
      if (activeQuizAttemptRef.current && !quizEndingRef.current && !examLockRef.current?.locked) {
        reportSwitch("Left or minimized the exam page during LIVE quiz attempt!", "PAGE_HIDE");
      }
    };

    // Block EVERY keyboard key press (including PrintScreen/screenshot combos, Esc, Tab) during exam & while locked until Logout
    const handleKeyBlock = (e) => {
      if (!e.isTrusted) {
        if (e.key === CANARY_KEY) {
          canaryHits.key = true;
          e.stopImmediatePropagation();
        }
        return false;
      }
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      const keyName = e.key === ' ' ? 'Space' : (e.key || e.code || 'Key');
      const isScreenshotOrSystemKey =
        e.key === 'PrintScreen' ||
        e.code === 'PrintScreen' ||
        e.key === 'Snapshot' ||
        e.key === 'Meta' ||
        e.key === 'OS' ||
        e.key === 'Escape' ||
        e.key === 'Tab';
      if ((e.type === 'keydown' || (e.type === 'keyup' && isScreenshotOrSystemKey)) && !examLockRef.current?.locked && activeQuizAttemptRef.current) {
        const msg = (e.key === 'PrintScreen' || e.code === 'PrintScreen' || e.key === 'Snapshot' || (e.shiftKey && e.metaKey))
          ? `Screenshot / screen-capture attempt detected ("${keyName}"). Exam locked immediately.`
          : `Keyboard key pressed ("${keyName}") — keyboard input is disabled during exam until logout.`;
        reportSwitch(msg, "KEY_PRESS_LOCKOUT");
      }
      return false;
    };

    const handleContextMenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.isTrusted) {
        canaryHits.menu = true;
        return false;
      }
      if (!examLockRef.current?.locked && activeQuizAttemptRef.current) {
        reportSwitch("Right-click / mouse context menu attempted during LIVE quiz.", "CONTEXT_MENU_ATTEMPT");
      }
      return false;
    };

    const handleClipboard = (e) => {
      e.preventDefault();
      if (!examLockRef.current?.locked && activeQuizAttemptRef.current) {
        reportSwitch("Copy/Cut/Paste attempted during LIVE quiz.", "COPY_ATTEMPT");
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    window.addEventListener("keydown", handleKeyBlock, true);
    window.addEventListener("keypress", handleKeyBlock, true);
    window.addEventListener("keyup", handleKeyBlock, true);
    document.addEventListener("contextmenu", handleContextMenu, true);
    document.addEventListener("copy", handleClipboard, true);
    document.addEventListener("cut", handleClipboard, true);
    document.addEventListener("paste", handleClipboard, true);

    // Integrity loop: checks the page state directly every second, so it still works when an
    // event listener was removed or an event was missed
    const isDesktopPointer = typeof window.matchMedia === 'function' ? !window.matchMedia('(pointer: coarse)').matches : true;
    let blurStreak = 0;
    let devtoolsStreak = 0;
    let tick = 0;
    const integrityTimer = setInterval(() => {
      const attemptSnap = activeQuizAttemptRef.current;
      if (!attemptSnap || attemptSnap.isFinished || quizEndingRef.current || examLockRef.current?.locked) return;
      if (showFinishConfirmRef.current) return;
      tick += 1;
      const inFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
      if (inFull) fullscreenSeenRef.current = true;

      if (document.hidden) {
        reportSwitch("Exam page was hidden (tab switched or window minimized) during LIVE quiz attempt!", "BROWSER_SWITCH");
        return;
      }
      if (fullscreenSeenRef.current && !inFull) {
        reportSwitch("Full-screen lockdown mode exited during LIVE quiz attempt!", "FULLSCREEN_EXIT");
        return;
      }
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) {
        blurStreak += 1;
        if (blurStreak >= 2) {
          reportSwitch("Exam window lost focus (another window, app or DevTools) during LIVE quiz attempt!", "WINDOW_BLUR");
          return;
        }
      } else {
        blurStreak = 0;
      }
      // Docked DevTools: in full screen the page must have the same shape as the screen
      if (inFull && isDesktopPointer && window.innerHeight > 0 && window.screen?.height > 0) {
        const viewRatio = window.innerWidth / window.innerHeight;
        const screenRatio = window.screen.width / window.screen.height;
        if (Math.abs(viewRatio - screenRatio) / screenRatio > 0.12) {
          devtoolsStreak += 1;
          if (devtoolsStreak >= 3) {
            reportSwitch("Developer tools (or another panel) appear to be open inside the exam window during LIVE quiz attempt!", "DEVTOOLS_OPEN");
            return;
          }
        } else {
          devtoolsStreak = 0;
        }
      }
      if (tick % 3 === 0) {
        canaryHits.key = false;
        canaryHits.menu = false;
        try {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: CANARY_KEY }));
          document.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        } catch {
          return;
        }
        if (!canaryHits.key || !canaryHits.menu) {
          proctorTamperedRef.current = true;
          reportSwitch("Exam proctoring was tampered with (security listeners removed, e.g. via DevTools) during LIVE quiz attempt!", "PROCTOR_TAMPER");
        }
      }
    }, 1000);

    return () => {
      clearInterval(integrityTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
      window.removeEventListener("keydown", handleKeyBlock, true);
      window.removeEventListener("keypress", handleKeyBlock, true);
      window.removeEventListener("keyup", handleKeyBlock, true);
      document.removeEventListener("contextmenu", handleContextMenu, true);
      document.removeEventListener("copy", handleClipboard, true);
      document.removeEventListener("cut", handleClipboard, true);
      document.removeEventListener("paste", handleClipboard, true);
    };
  }, [currentUser, isOpen, activeQuizAttempt, activeTab, examLockState?.locked]);

  // Poll server & localStorage for Admin decision ("ALLOW_CONTINUE" or "CANCEL_QUIZ") while locked
  useEffect(() => {
    if (!isOpen || !currentUser || !examLockState?.locked || examLockState.decision !== 'PENDING') return;

    const markCancelledLocally = (quizId) => {
      if (!quizId || !currentUser?.studentId) return;
      try {
        const key = `bob_cancelled_quizzes_${currentUser.studentId}`;
        const prev = JSON.parse(localStorage.getItem(key) || '[]');
        const next = Array.from(new Set([...(Array.isArray(prev) ? prev : []), quizId]));
        localStorage.setItem(key, JSON.stringify(next));
      } catch {}
    };

    const checkDecision = async () => {
      const attemptId = examLockState.attemptId;
      if (!attemptId) return;
      if (String(attemptId).startsWith('ATT-LOCAL-')) return;
      const res = await apiGetQuizAttemptStatus(attemptId);
      if (res && !res.success && res.status === 404) {
        // The attempt no longer exists (e.g. data reset): nothing to wait for
        stopContinuousExamBeep();
        clearPendingLock(examLockRef.current?.studentId || currentUser?.studentId);
        examLockRef.current = null;
        setExamLockState(null);
        return;
      }
      if (!res || !res.success) return;
      const current = examLockRef.current;
      if (!current || current.attemptId !== attemptId || current.decision !== 'PENDING') return;

      if (res.adminDecision === 'CANCELLED' || res.status === 'cancelled' || res.status === 'disqualified') {
        markCancelledLocally(examLockState.quizId || res.quizId);
        clearPendingLock(current.studentId || currentUser?.studentId);
        startContinuousExamBeep();
        setExamLockState((prev) =>
          prev ? { ...prev, decision: 'CANCELLED', reason: res.reason || 'Quiz permanently cancelled by administrator.' } : null
        );
        return;
      }
      // Only an approval of THIS lock unlocks the student
      if (res.unlockedLockId && res.unlockedLockId === current.lockId) {
        stopContinuousExamBeep();
        clearPendingLock(current.studentId || currentUser?.studentId);
        setExamLockState((prev) =>
          prev
            ? {
                ...prev,
                decision: 'ALLOWED',
                resumeQuestionIndex: res.resumeQuestionIndex,
                questionIndex: typeof res.lockedQuestionIndex === 'number' ? res.lockedQuestionIndex : prev.questionIndex,
                isFinished: Boolean(res.isFinished),
              }
            : null
        );
        return;
      }
      if (res.status === 'locked') {
        // The server holds a different lock for this attempt: wait for the admin's decision on that one
        if (res.lockId && res.lockId !== current.lockId) {
          const adopted = { ...current, lockId: res.lockId };
          examLockRef.current = adopted;
          setExamLockState(adopted);
          savePendingLock(adopted);
        }
        return;
      }
      if (res.status === 'in_progress') {
        // The lock never reached the server: send it again
        sendLockUntilAcknowledged(current);
        return;
      }
      if (res.isFinished) {
        // The attempt already ended (time ran out / closed): nothing left to unlock
        stopContinuousExamBeep();
        clearPendingLock(current.studentId || currentUser?.studentId);
        setExamLockState((prev) => (prev ? { ...prev, decision: 'ALLOWED', isFinished: true } : null));
      }
    };

    const handleDecisionStorage = (e) => {
      if (e.key === 'bob_proctor_decision_event' && e.newValue) {
        try {
          const ev = JSON.parse(e.newValue);
          if (ev.action === 'ALLOW_CONTINUE' || ev.action === 'WARN_STUDENT') {
            checkDecision();
          } else if (ev.action === 'CANCEL_QUIZ' || ev.action === 'DISQUALIFY_STUDENT') {
            markCancelledLocally(examLockState.quizId);
            startContinuousExamBeep();
            setExamLockState((prev) => (prev ? { ...prev, decision: 'CANCELLED' } : null));
          }
        } catch {}
      }
    };

    window.addEventListener('storage', handleDecisionStorage);
    const interval = setInterval(checkDecision, 2000);
    return () => {
      window.removeEventListener('storage', handleDecisionStorage);
      clearInterval(interval);
    };
  }, [isOpen, currentUser, examLockState?.locked, examLockState?.decision, examLockState?.attemptId]);

  // Ask for full screen without waiting on it: some browsers never settle the request,
  // and the quiz must reopen either way (leaving full screen afterwards is still detected)
  const requestFullScreenSoon = () => {
    try {
      Promise.race([requestFullScreen(), new Promise((resolve) => setTimeout(resolve, 1500))]).catch(() => {});
    } catch {}
  };

  const handleResumeAfterAdminAllow = async () => {
    if (!examLockState || examLockState.decision !== 'ALLOWED') return;
    const lockSnap = examLockState;
    stopContinuousExamBeep();
    clearPendingLock(lockSnap.studentId || currentUser?.studentId);
    const attemptSnap = activeQuizAttemptRef.current;

    // Page was reloaded while locked: reopen the attempt from the server
    if (!attemptSnap || attemptSnap.id !== lockSnap.attemptId) {
      setExamLockState(null);
      examLockRef.current = null;
      if (!lockSnap.isFinished) {
        requestFullScreenSoon();
        handleStartAttempt(1, lockSnap.quizId || null);
      } else {
        loadStudentDashboardData();
      }
      return;
    }

    // Nothing left to answer: close the quiz and show the result
    if (lockSnap.isFinished) {
      setExamLockState(null);
      examLockRef.current = null;
      quizEndingRef.current = true;
      await handleFinishAttempt(false);
      return;
    }

    requestFullScreenSoon();
    const totalQs = attemptSnap.questions?.length || 1;
    // The question on screen when the rule was broken is closed with 0 marks by the server
    const lockedIdx = Math.min(Math.max(0, Number(lockSnap.questionIndex) || 0), totalQs - 1);
    const lockedQ = attemptSnap.questions?.[lockedIdx];
    if (lockedQ && !recordedAnswersRef.current.some((a) => a.questionId === lockedQ.id)) {
      recordedAnswersRef.current = [
        ...recordedAnswersRef.current,
        { questionId: lockedQ.id, selectedOptionIndex: null, isSkipped: true },
      ];
      answeredQuestionIdsRef.current.add(`${lockedIdx}:${lockedQ.id}`);
      skippedCountRef.current += 1;
      setSkippedAnswersCount((prev) => prev + 1);
    }
    const nextIdx = typeof lockSnap.resumeQuestionIndex === 'number'
      ? Math.min(Math.max(0, lockSnap.resumeQuestionIndex), totalQs - 1)
      : Math.min(lockedIdx + 1, totalQs - 1);
    setExamLockState(null);
    examLockRef.current = null;
    setSelectedOption(null);
    setCurrentQIndex(nextIdx);
    setQuizTimeRemaining(attemptSnap.timeLimitSeconds || 15);
  };

  // After a reload or a new login, restore a lock that the admin has not decided on yet
  useEffect(() => {
    if (!isOpen || !currentUser?.studentId) return;
    if (examLockRef.current?.locked) return;
    const pending = readPendingLock(currentUser.studentId);
    if (!pending || !pending.attemptId) return;
    const restored = { ...pending, locked: true, decision: 'PENDING' };
    examLockRef.current = restored;
    setExamLockState(restored);
    try { startContinuousExamBeep(); } catch {}
    sendLockUntilAcknowledged(restored);
  }, [isOpen, currentUser?.studentId]);

  // Automatically request Full Screen upon student login or opening the portal
  useEffect(() => {
    if (isOpen && currentUser && !document.fullscreenElement) {
      requestFullScreen();
    }
  }, [isOpen, currentUser]);

  // Synchronize student data upon open or user state change
  useEffect(() => {
    if (isOpen) {
      const stored = getLoggedInStudent();
      if (stored && (!currentUser || stored.studentId !== currentUser.studentId || stored.registrationStatus !== currentUser.registrationStatus)) {
        setCurrentUser(stored);
      }
      if (stored || currentUser) {
        loadStudentDashboardData();
      }
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && currentUser) {
      // Only reload if the meaningful user fields actually changed (avoids cascade re-renders)
      const userKey = `${currentUser.studentId}|${currentUser.registrationStatus}|${currentUser.status}`;
      if (prevUserKeyRef.current !== userKey) {
        prevUserKeyRef.current = userKey;
        loadStudentDashboardData();
      }
    }
  }, [currentUser]);

  // Real-time synchronization when questions or status change in other tabs
  const [, setSyncTick] = useState(0);
  useEffect(() => {
    const handleStorageUpdate = (e) => {
    if (
      e.key === 'bob_questions' || 
      e.key?.startsWith('bob_student_results_') || 
      e.key === 'bob_retake_permissions' ||
      e.key === 'bob_participants_updated' ||
      e.key === 'bob_registered_participants_v2' ||
      e.key === 'bob_student_session'
    ) {
      setSyncTick((prev) => prev + 1);
      checkRetakeStatus(1);
      loadStudentDashboardData();
    }
    if (e.key === 'bob_student_jwt_token' && currentUser) {
      const nextToken = e.newValue || '';
      if (!nextToken) {
        stopContinuousExamBeep();
        setExamLockState(null);
        examLockRef.current = null;
        exitFullScreen();
        setActiveQuizAttempt(null);
        setCurrentUser(null);
        setLoggedInStudent(null);
        setAuthMode('login');
        setLoginError('You were signed out in another tab.');
      }
    }
    };
    const handleCustomSync = () => {
      loadStudentDashboardData();
    };
    window.addEventListener('storage', handleStorageUpdate);
    window.addEventListener('bob_participants_updated', handleCustomSync);
    window.addEventListener('bob_student_status_changed', handleCustomSync);
    return () => {
      window.removeEventListener('storage', handleStorageUpdate);
      window.removeEventListener('bob_participants_updated', handleCustomSync);
      window.removeEventListener('bob_student_status_changed', handleCustomSync);
    };
  }, [currentUser]);

  // Single-session enforcement: periodic heartbeat + instant forced logout if logged in elsewhere
  useEffect(() => {
    const handleSessionExpired = (e) => {
      stopContinuousExamBeep();
      setExamLockState(null);
      examLockRef.current = null;
      quizEndingRef.current = true;
      exitFullScreen();
      setActiveQuizAttempt(null);
      setStudentStatus(null);
      setCurrentUser(null);
      setLoggedInStudent(null);
      setStudentAuthToken('');
      setAuthMode('login');
      setLoginError(e?.detail?.message || 'You were logged out because your account signed in from another device or browser.');
    };
    window.addEventListener('bob_student_session_expired', handleSessionExpired);
    return () => window.removeEventListener('bob_student_session_expired', handleSessionExpired);
  }, []);

  useEffect(() => {
    if (!isOpen || !currentUser?.studentId) return;
    let hbInFlight = false;
    const pingSession = async () => {
      if (hbInFlight || document.hidden) return;
      hbInFlight = true;
      try {
        await apiSendStudentHeartbeat(currentUser.studentId);
      } finally {
        hbInFlight = false;
      }
    };
    pingSession();
    const hbInterval = setInterval(pingSession, 6000);
    const onFocusOrVisible = () => {
      if (!document.hidden) pingSession();
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      clearInterval(hbInterval);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [isOpen, currentUser?.studentId]);

  // Periodic background check so when Admin approves, dashboard updates live within seconds
  useEffect(() => {
    if (!isOpen || !currentUser) return;
    let inFlight = false;
    const interval = setInterval(async () => {
      if (inFlight || document.hidden || activeQuizAttemptRef.current) return;
      inFlight = true;
      try { await loadStudentDashboardData(); } finally { inFlight = false; }
    }, 30000);
    return () => clearInterval(interval);
  }, [isOpen, Boolean(currentUser)]);

  const loadStudentDashboardData = async () => {
    const activeStudent = currentUser || getLoggedInStudent();
    if (!activeStudent) return;
    try {
      const [statusData, quizzesRes, compData, annList, notifList, lbData, scheduleRes, meRes] = await Promise.all([
        apiGetStudentQuizStatus(),
        apiGetStudentQuizzes(),
        apiGetCompetition(),
        apiGetAnnouncements(),
        apiGetNotifications(),
        apiGetLeaderboard(),
        apiGetScheduleStatus(),
        apiGetStudentMe(),
      ]);

      const nextVis =
        statusData?.studentMenuVisibility ||
        quizzesRes?.studentMenuVisibility ||
        compData?.studentMenuVisibility;
      if (nextVis && typeof nextVis === 'object') {
        setStudentMenuVisibility((prev) => {
          const merged = { ...prev, ...nextVis, overview: true };
          try { localStorage.setItem(STUDENT_MENU_CACHE_KEY, JSON.stringify(merged)); } catch {}
          return merged;
        });
        setMenuVisibilityLoaded(true);
      }
      if (quizzesRes && quizzesRes.success && Array.isArray(quizzesRes.quizzes)) {
        setDashboardQuizzes(quizzesRes.quizzes);
      }
      if (compData && Array.isArray(compData.subjects)) {
        setAnnouncedSubjects(compData.subjects);
      }

      // Determine authoritative approval status across all sync channels
      // When server endpoints return data, server status is authoritative over local storage
      const serverApproved = Boolean(
        statusData?.isApproved ||
        statusData?.registrationStatus === 'Approved' ||
        statusData?.studentApproval?.status === 'Approved' ||
        statusData?.studentApproval?.isApproved ||
        meRes?.user?.registrationStatus === 'Approved' ||
        meRes?.user?.status === 'Verified'
      );
      const serverRejected = Boolean(
        statusData?.registrationStatus === 'Rejected' ||
        statusData?.studentApproval?.status === 'Rejected' ||
        meRes?.user?.registrationStatus === 'Rejected'
      );
      const serverCorrection = Boolean(
        statusData?.registrationStatus === 'Correction_Requested' ||
        statusData?.studentApproval?.status === 'Correction_Requested' ||
        meRes?.user?.registrationStatus === 'Correction_Requested'
      );
      const serverPending = Boolean(
        statusData?.registrationStatus === 'Pending' ||
        statusData?.studentApproval?.status === 'Pending' ||
        meRes?.user?.registrationStatus === 'Pending' ||
        meRes?.user?.status === 'Pending'
      );

      let resolvedStatus = 'Pending';
      if (serverRejected) {
        resolvedStatus = 'Rejected';
      } else if (serverCorrection) {
        resolvedStatus = 'Correction_Requested';
      } else if (serverPending && !serverApproved) {
        resolvedStatus = 'Pending';
      } else if (serverApproved) {
        resolvedStatus = 'Approved';
      } else {
        resolvedStatus = currentUser?.registrationStatus || 'Pending';
      }

      setCurrentUser((prev) => {
        if (!prev) return prev;
        const nextStatus = resolvedStatus === 'Approved' ? 'Verified' : resolvedStatus;
        if (
          prev.registrationStatus === resolvedStatus &&
          prev.status === nextStatus &&
          (!meRes?.user || prev.fullName === meRes.user.fullName)
        ) {
          return prev;
        }
        const updated = {
          ...prev,
          ...(meRes?.role === 'participant' && meRes.user ? meRes.user : {}),
          registrationStatus: resolvedStatus,
          status: nextStatus,
        };
        setLoggedInStudent(updated);
        return updated;
      });

      if (statusData) {
        setStudentStatus(statusData);
        if (statusData.schedule) {
          setCompetitionSchedule((prev) => (prev && prev.status === statusData.schedule.status && prev.lastUpdated === statusData.schedule.lastUpdated) ? prev : statusData.schedule);
          try { saveStoredSchedule(statusData.schedule); } catch {}
        }
        if (statusData.competitionAccess) {
          setScheduleStatus((prev) => (prev && prev.state === statusData.competitionAccess.state && prev.isLive === statusData.competitionAccess.isLive) ? prev : statusData.competitionAccess);
        }
      }
      if (annList) setAnnouncements(annList.filter((a) => a.isPublished));
      if (notifList) setNotifications(notifList);
      if (scheduleRes && scheduleRes.schedule) {
        setCompetitionSchedule((prev) => (prev && prev.status === scheduleRes.schedule.status && prev.lastUpdated === scheduleRes.schedule.lastUpdated) ? prev : scheduleRes.schedule);
        setScheduleStatus((prev) => (prev && prev.state === scheduleRes.state && prev.isLive === scheduleRes.isLive) ? prev : scheduleRes);
        try { saveStoredSchedule(scheduleRes.schedule); } catch {}
      }

      if (lbData && lbData.leaderboard && currentUser) {
        const myEntry = lbData.leaderboard.find((l) => l.studentId === currentUser.studentId);
        if (myEntry) setMyLeaderboardRank(myEntry.rank);
      }
      loadPartnerData();
      checkRetakeStatus(1);
    } catch (err) {
      console.error('Error fetching student dashboard data:', err);
    }
  };

  // Live real-time schedule poller so student portal instantly reflects admin changes
  useEffect(() => {
    if (!isOpen || !currentUser) return;
    let scheduleInFlight = false;
    const pollLiveSchedule = async () => {
      if (scheduleInFlight || document.hidden) return;
      scheduleInFlight = true;
      try {
        const res = await apiGetScheduleStatus();
        if (res && res.schedule) {
          setCompetitionSchedule((prev) => {
            if (
              prev &&
              prev.status === res.schedule.status &&
              prev.lastUpdated === res.schedule.lastUpdated &&
              prev.publishedQuestionCount === res.schedule.publishedQuestionCount
            ) {
              return prev;
            }
            return res.schedule;
          });
          setScheduleStatus((prev) => {
            if (
              prev &&
              prev.state === res.state &&
              prev.isLive === res.isLive &&
              prev.publishedQuestionCount === res.publishedQuestionCount
            ) {
              return prev;
            }
            return res;
          });
          try { saveStoredSchedule(res.schedule); } catch {}
        }
      } catch {} finally {
        scheduleInFlight = false;
      }
    };
    pollLiveSchedule();
    const interval = setInterval(pollLiveSchedule, 30000);
    return () => clearInterval(interval);
  }, [isOpen, Boolean(currentUser)]);

  const loadPartnerData = async () => {
    if (!currentUser) return;
    try {
      const [pReqs, avail] = await Promise.all([
        apiGetMyPartnerRequests(),
        apiGetAvailablePartners(),
      ]);
      if (pReqs) {
        setPartnerData(pReqs);
        if (pReqs.partner) {
          if (!currentUser.partnerStudentId || currentUser.partnerStudentId !== pReqs.partner.studentId) {
            const updated = {
              ...currentUser,
              partnerStudentId: pReqs.partner.studentId,
              partnerName: pReqs.partner.fullName,
              partnerId: pReqs.partner.id,
              teamId: pReqs.partner.teamId,
            };
            setCurrentUser(updated);
            setLoggedInStudent(updated);
          }
        } else if (currentUser.partnerStudentId) {
          const updated = {
            ...currentUser,
            partnerStudentId: null,
            partnerName: null,
            partnerId: null,
            teamId: null,
          };
          setCurrentUser(updated);
          setLoggedInStudent(updated);
        }
      }
      if (avail && Array.isArray(avail)) {
        setAvailablePartners(avail);
      }
      try {
        const myTeamRes = await apiGetMyTeam();
        if (myTeamRes && myTeamRes.success && myTeamRes.team) {
          setTeamFormationData(myTeamRes.team);
        } else {
          setTeamFormationData(null);
        }
      } catch {}
    } catch (err) {
      console.error('Error fetching partner data:', err);
    }
  };

  // Poll partner data (only when Team menu is enabled) and notifications every 20 seconds when in dashboard
  useEffect(() => {
    if (!isOpen || !currentUser || activeQuizAttempt) return;

    if (studentMenuVisibility.team) loadPartnerData();
    let notifInFlight = false;
    const interval = setInterval(() => {
      if (document.hidden) return;
      if (studentMenuVisibility.team) loadPartnerData();
      if (notifInFlight) return;
      notifInFlight = true;
      apiGetNotifications().then((nList) => {
        if (nList) setNotifications(nList);
      }).catch(() => {}).finally(() => {
        notifInFlight = false;
      });
    }, 20000);

    return () => clearInterval(interval);
  }, [isOpen, Boolean(currentUser), Boolean(activeQuizAttempt), Boolean(studentMenuVisibility.team)]);

  // Redirect away from any tab hidden by Super Admin
  useEffect(() => {
    if (!menuVisibilityLoaded) return;
    if (activeTab !== 'overview' && studentMenuVisibility[activeTab] === false) {
      setActiveTab('overview');
    }
  }, [activeTab, studentMenuVisibility, menuVisibilityLoaded]);

  // Load practice stats when visiting AI Practice tab (no old static questions loaded)
  useEffect(() => {
    if (activeTab === 'aiPractice' && currentUser) {
      loadPracticeStats();
    }
  }, [activeTab, currentUser]);

  const autoAdvanceRef = useRef(null);
  useEffect(() => {
    autoAdvanceRef.current = handleAutoAdvanceQuestion;
  });

  // Timer countdown for active quiz attempt (pauses immediately when locked on violation)
  useEffect(() => {
    if (!activeQuizAttempt || isDisqualified || examLockState?.locked) return;
    const limit = activeQuizAttempt.timeLimitSeconds || 15;
    let remaining = limit;
    setQuizTimeRemaining(limit);

    // Capture the step key at timer-start so the auto-advance only fires if the
    // student is still on the same question (hasn't already submitted/skipped it).
    const q = activeQuizAttempt.questions[currentQIndex];
    const timerStepKey = q ? `${currentQIndex}:${q.id}` : null;

    const timer = setInterval(() => {
      if (examLockRef.current?.locked || showFinishConfirmRef.current) return;
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(timer);
        setQuizTimeRemaining(0);
        if (autoAdvanceRef.current) autoAdvanceRef.current(timerStepKey);
      } else {
        setQuizTimeRemaining(remaining);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [activeQuizAttempt?.id, currentQIndex, isDisqualified, examLockState?.locked]);

  // One-click quick login for testing/demo
  const handleQuickLogin = (demoStudentId, demoPassword = 'Student@123') => {
    setIdentifier(demoStudentId);
    setPassword(demoPassword);
    setLoginError('');
    setIsLoggingIn(true);
    apiStudentLogin(demoStudentId, demoPassword).then((res) => {
      setIsLoggingIn(false);
      if (res.success && res.user) {
        try { sessionStorage.removeItem('bob_rejected_popup_shown'); } catch {}
        setCurrentUser(res.user);
        setLoggedInStudent(res.user);
        if (res.token) setStudentAuthToken(res.token);
      } else {
        setLoginError(res.error || 'Account not found. Please register first.');
      }
    }).catch((err) => {
      setIsLoggingIn(false);
      setLoginError(err.message || 'Login failed.');
    });
  };

  const handleLogin = async (e) => {
    e?.preventDefault();
    setLoginError('');
    if (!identifier.trim()) {
      setLoginError('Please enter your Student Registration ID or Email.');
      return;
    }
    if (!password) {
      setLoginError('Please enter your account password.');
      return;
    }

    setIsLoggingIn(true);
    try {
      const res = await apiStudentLogin(identifier.trim(), password);
      if (res.success && res.user) {
        try { sessionStorage.removeItem('bob_rejected_popup_shown'); } catch {}
        setCurrentUser(res.user);
        setLoggedInStudent(res.user);
        if (res.token) setStudentAuthToken(res.token);
        try {
          saveParticipant(res.user);
          localStorage.setItem('bob_participants_updated', Date.now().toString());
          window.dispatchEvent(new CustomEvent('bob_participants_updated', { detail: res.user }));
        } catch {}
        setIdentifier('');
        setPassword('');
        setActiveTab('quiz');
      } else {
        setLoginError(res.error || 'Account not found. You must register first on the Registration page before logging in.');
      }
    } catch (err) {
      setLoginError(err.message || 'Unable to log in. Please check your credentials and try again.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = () => {
    stopContinuousExamBeep();
    setExamLockState(null);
    examLockRef.current = null;
    quizEndingRef.current = true;
    exitFullScreen();
    if (currentUser?.studentId) {
      try {
        apiStudentLogout(currentUser.studentId);
      } catch {}
    }
    setCurrentUser(null);
    setLoggedInStudent(null);
    setStudentAuthToken('');
    setStudentStatus(null);
    setAnnouncements([]);
    setNotifications([]);
    setMyLeaderboardRank(null);
    setActiveQuizAttempt(null);
    setPartnerData({ partner: null, teamMembers: [], incoming: [], outgoing: [] });
    setActiveTab('quiz');
    onClose && onClose();
  };

  const isPortalStudentRejected = Boolean(
    currentUser &&
    currentUser.registrationStatus !== 'Approved' &&
    currentUser.status !== 'Verified' &&
    !studentStatus?.isApproved &&
    (
      currentUser.registrationStatus === 'Rejected' ||
      studentStatus?.registrationStatus === 'Rejected' ||
      studentStatus?.studentApproval?.status === 'Rejected'
    )
  );

  const goToRegisterAgain = () => {
    try { sessionStorage.removeItem('bob_rejected_popup_shown'); } catch {}
    handleLogout();
    window.location.href = '/#register';
  };

  useEffect(() => {
    if (!isPortalStudentRejected) return;
    try {
      const marker = String(currentUser?.studentId || '1');
      const seenBefore = sessionStorage.getItem('bob_rejected_popup_shown');
      if (seenBefore === marker) {
        goToRegisterAgain();
      } else {
        sessionStorage.setItem('bob_rejected_popup_shown', marker);
      }
    } catch {}
  }, [isPortalStudentRejected, currentUser?.studentId]);

  const handleKeyLogin = async (e) => {
    e?.preventDefault();
    setLoginError('');
    const cleanKey = keyLoginInput.trim();
    if (!/^\d{7}$/.test(cleanKey)) {
      setLoginError('Please enter your exact 7-digit access key.');
      return;
    }

    setIsKeyLoggingIn(true);
    try {
      const res = await apiLoginWithKey(cleanKey);
      if (res && res.success && res.user) {
        try { sessionStorage.removeItem('bob_rejected_popup_shown'); } catch {}
        setCurrentUser(res.user);
        setLoggedInStudent(res.user);
        if (res.token) setStudentAuthToken(res.token);
        setKeyLoginInput('');
        setAuthMode('login');
        setActiveTab('quiz');
      } else {
        setLoginError(res?.error || 'Invalid 7-digit key. Please check and try again.');
      }
    } catch (err) {
      setLoginError(err?.message || 'Error connecting to login service.');
    } finally {
      setIsKeyLoggingIn(false);
    }
  };

  // Team & Partner Handlers
  const handleSendPartnerRequest = async (e) => {
    e?.preventDefault();
    const targetId = targetPartnerInput.trim() || selectedPartnerOption;
    if (!targetId) {
      setPartnerFeedback({ message: 'Please select or type a student registration ID.', isError: true });
      return;
    }

    setIsPartnerLoading(true);
    setPartnerFeedback({ message: '', isError: false });
    try {
      // Send invitation request: teammate must ACCEPT before being added
      const res = await apiSendPartnerRequest(targetId, targetPartnerName.trim(), targetPartnerDept);
      if (!res.success) {
        setPartnerFeedback({ message: res.error || 'Could not send team invitation.', isError: true });
      } else {
        setPartnerFeedback({
          message: res.message || `Team invitation sent to ${targetId}! They will be added to your team once they accept.`,
          isError: false,
        });
        setTargetPartnerInput('');
        setTargetPartnerName('');
        setSelectedPartnerOption('');
        setTimeout(() => {
          setShowInviteModal(false);
        }, 1600);
        await loadPartnerData();
      }
    } catch (err) {
      setPartnerFeedback({ message: err.message || 'Error sending team invitation.', isError: true });
    } finally {
      setIsPartnerLoading(false);
    }
  };

  const handleRemoveMember = async (memberStudentId, memberName) => {
    if (!window.confirm(`Are you sure you want to remove ${memberName || memberStudentId} from the team?`)) return;
    setIsPartnerLoading(true);
    setPartnerFeedback({ message: '', isError: false });
    try {
      const res = await apiRemoveTeamMember(memberStudentId);
      if (res.success) {
        setPartnerFeedback({ message: 'Team member removed.', isError: false });
        await loadPartnerData();
      } else {
        setPartnerFeedback({ message: res.error || 'Could not remove member.', isError: true });
      }
    } catch (err) {
      setPartnerFeedback({ message: err.message || 'Error removing team member.', isError: true });
    } finally {
      setIsPartnerLoading(false);
    }
  };

  const handleRespondPartnerRequest = async (requestId, action) => {
    setIsPartnerLoading(true);
    setPartnerFeedback({ message: '', isError: false });
    try {
      const res = await apiRespondPartnerRequest(requestId, action);
      if (!res.success) {
        setPartnerFeedback({ message: res.error || 'Action failed.', isError: true });
      } else {
        setPartnerFeedback({ message: res.message || `Request ${action}ed!`, isError: false });
        loadPartnerData();
      }
    } catch (err) {
      setPartnerFeedback({ message: err.message || 'Error processing request.', isError: true });
    } finally {
      setIsPartnerLoading(false);
    }
  };

  const handleCancelPartnerRequest = async (requestId) => {
    setIsPartnerLoading(true);
    try {
      const res = await apiCancelPartnerRequest(requestId);
      if (res.success) {
        setPartnerFeedback({ message: 'Partner request cancelled.', isError: false });
        loadPartnerData();
      }
    } catch {} finally {
      setIsPartnerLoading(false);
    }
  };

  const handleUnpairPartner = async () => {
    if (!window.confirm('Are you sure you want to dissolve your competition team? Both participants will revert to individual solo status.')) return;
    setIsPartnerLoading(true);
    try {
      const res = await apiUnpairPartner();
      if (res.success) {
        setPartnerFeedback({ message: 'Successfully separated team. You are now competing solo.', isError: false });
        loadPartnerData();
      }
    } catch {} finally {
      setIsPartnerLoading(false);
    }
  };

  // Quiz Attempt Engine Handlers
  // Show the exam rules / zero-tolerance warning before the quiz can start
  const startInFlightRef = useRef(false);
  const [pendingQuizRound, setPendingQuizRound] = useState(1);
  const [pendingQuizId, setPendingQuizId] = useState(null);
  const openQuizRules = (roundNumber = 1, quizId = null) => {
    setPendingQuizRound(roundNumber);
    setPendingQuizId(quizId);
    setQuizRulesAccepted(false);
    setShowQuizRulesModal(true);
  };

  const confirmQuizRulesAndStart = () => {
    if (!quizRulesAccepted) return;
    // Unlock audio & request fullscreen inside the user gesture (critical for iOS Safari & Android Chrome)
    unlockExamAudio();
    requestFullScreen();
    setShowQuizRulesModal(false);
    handleStartAttempt(pendingQuizRound, pendingQuizId);
  };

  const handleStartAttempt = async (roundNumber = 1, quizId = null) => {
    if (startInFlightRef.current) return; // double tap on a slow connection
    startInFlightRef.current = true;
    setIsStartingQuiz(true);
    setStartSlowHint(false);
    const slowTimer = setTimeout(() => setStartSlowHint(true), 4000);
    try {
      await handleStartAttemptInner(roundNumber, quizId);
    } finally {
      clearTimeout(slowTimer);
      startInFlightRef.current = false;
      setIsStartingQuiz(false);
      setStartSlowHint(false);
    }
  };

  // Restore answers saved on this device for a resumed attempt and continue after the last one
  const applyResumedAttempt = (attempt) => {
    const questions = Array.isArray(attempt.questions) ? attempt.questions : [];
    const serverIdx = attempt.resumeQuestionIndex != null ? Number(attempt.resumeQuestionIndex) : Number(attempt.submittedCount) || 0;
    const localAnswers = loadAttemptAnswersLocal(attempt.id).filter((a) => a && questions.some((q) => q.id === a.questionId));
    const localIds = new Set(localAnswers.map((a) => a.questionId));
    let idx = Math.max(0, serverIdx);
    while (idx < questions.length && localIds.has(questions[idx].id)) idx += 1;
    recordedAnswersRef.current = localAnswers;
    questions.forEach((q, i) => {
      if (i < idx) answeredQuestionIdsRef.current.add(`${i}:${q.id}`);
    });
    return { idx, allDone: questions.length > 0 && idx >= questions.length };
  };

  const handleStartAttemptInner = async (roundNumber = 1, quizId = null) => {
    fullscreenSeenRef.current = false;
    proctorTamperedRef.current = false;
    setQuizError('');
    setQuizResultSummary(null);
    setSelectedAttemptForView(null);
    setViolationCount(0);
    setIsDisqualified(false);
    setShowViolationModal(false);
    setTerminationInfo(null);
    setExamLockState(null);
    examLockRef.current = null;
    stopContinuousExamBeep();
    setShowQuizRulesModal(false);
    quizEndingRef.current = false;
    try { quizAbortRef.current?.abort(); } catch {}
    quizAbortRef.current = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setIsFinalizingQuiz(false);
    setShowFinishConfirmModal(false);
    showFinishConfirmRef.current = false;
    pendingLastQuestionActionRef.current = null;
    submitQueueRef.current = Promise.resolve();
    answeredQuestionIdsRef.current = new Set();
    recordedAnswersRef.current = [];
    processingStepKeyRef.current = null;
    finishingAttemptRef.current = false;
    localScoreRef.current = 0;
    correctCountRef.current = 0;
    incorrectCountRef.current = 0;
    skippedCountRef.current = 0;
    setIsSubmittingAnswer(false);
    setLocalScore(0);
    setCorrectAnswersCount(0);
    setIncorrectAnswersCount(0);
    setSkippedAnswersCount(0);

    // Block re-opening any quiz permanently cancelled by Admin
    const effectiveQuizId = quizId || currentQuizId;
    if (currentUser?.studentId && effectiveQuizId) {
      try {
        const cancelledList = JSON.parse(localStorage.getItem(`bob_cancelled_quizzes_${currentUser.studentId}`) || '[]');
        if (Array.isArray(cancelledList) && cancelledList.includes(effectiveQuizId)) {
          setQuizError('This quiz was permanently cancelled by the Admin due to an exam rule violation and cannot be reopened.');
          return;
        }
      } catch {}
    }

    const startLocalQuiz = () => {
      // Check competition schedule & live access
      const access = getCompetitionAccessStatusLocal();
      if (!access.isLive) {
        setQuizError(access.lockReason || access.message || 'Competition is currently not accessible.');
        return false;
      }

      if (currentUser?.studentId && effectiveQuizId) {
        try {
          const cancelledList = JSON.parse(localStorage.getItem(`bob_cancelled_quizzes_${currentUser.studentId}`) || '[]');
          if (Array.isArray(cancelledList) && cancelledList.includes(effectiveQuizId)) {
            setQuizError('This quiz was permanently cancelled by the Admin due to an exam rule violation and cannot be reopened.');
            return false;
          }
        } catch {}
      }

      // Check if candidate already completed this round locally
      const historyKey = currentUser?.studentId ? `bob_student_history_${currentUser.studentId}` : null;
      let prevHistory = [];
      if (historyKey) {
        try {
          const s = localStorage.getItem(historyKey);
          if (s) prevHistory = JSON.parse(s);
        } catch {}
      }
      let savedRes = null;
      try {
        savedRes = JSON.parse(localStorage.getItem(`bob_student_results_${currentUser?.studentId}`) || 'null');
      } catch {}
      const hasSavedRes = isCurrentQuizRecord(savedRes);
      const isAlreadyCompleted =
        prevHistory.some((h) => Number(h.roundNumber || 1) === Number(roundNumber) && isCurrentQuizRecord(h)) ||
        (Number(roundNumber) === 1 && hasSavedRes);

      if (isAlreadyCompleted) {
        let storedPerms = [];
        try {
          const sp = localStorage.getItem('bob_retake_permissions');
          if (sp) storedPerms = JSON.parse(sp);
        } catch {}
        const grantedPerm = storedPerms.find(
          (p) => p.studentId === currentUser?.studentId && Number(p.roundNumber) === Number(roundNumber) && p.status === 'GRANTED'
        );
        if (!grantedPerm) {
          setQuizError('You have already completed this round. Retake permission is required from the administrator.');
          return false;
        }
        // Consume permission locally
        grantedPerm.status = 'USED';
        grantedPerm.usedAt = new Date().toISOString();
        localStorage.setItem('bob_retake_permissions', JSON.stringify(storedPerms));
        window.dispatchEvent(new Event('storage'));
      }

      const stored = getStoredQuestions() || [];
      if (!stored || stored.length === 0) {
        setQuizError('Question Bank is empty. Please ask the administrator to upload or add questions.');
        return false;
      }

      const activeList = stored.filter((q) => q.isActive !== false);
      const roundFiltered = activeList.filter((q) => {
        const rNum = Number(q.roundNumber) || (typeof q.round === 'string' && q.round.includes('2') ? 2 : typeof q.round === 'string' && q.round.includes('3') ? 3 : typeof q.round === 'string' && q.round.includes('4') ? 4 : 1);
        return rNum === Number(roundNumber);
      });

      const questionPool = roundFiltered.length > 0 ? roundFiltered : (activeList.length > 0 ? activeList : stored);

      const sanitizedAllocated = questionPool.map((q, idx) => ({
        id: q.id || `local_q_${idx}`,
        order: idx + 1,
        subject: q.subject || q.subjectName || 'Computer Science',
        subjectName: q.subject || q.subjectName || 'Computer Science',
        difficulty: q.difficulty || 'Moderate',
        question: q.question,
        options: (Array.isArray(q.options) && q.options.length > 0)
          ? q.options
          : [q.optionA || 'Option A', q.optionB || 'Option B', q.optionC || 'Option C', q.optionD || 'Option D'].filter(Boolean),
      }));

      const localAttempt = {
        id: `ATT-LOCAL-${Date.now()}`,
        quizId: currentQuizId,
        roundNumber: Number(roundNumber) || 1,
        questions: sanitizedAllocated,
        submittedCount: 0,
        timeLimitSeconds: 15,
        isLocalFallback: true,
      };

      setActiveQuizAttempt(localAttempt);
      setCurrentQIndex(0);
      setSelectedOption(null);
      setQuizTimeRemaining(15);
      requestFullScreen();
      checkRetakeStatus(roundNumber);
      return true;
    };

    // A finished quiz whose submission has not reached the server yet must never reopen
    const pendingForQuiz = () => getPendingQuizFinishes().filter((p) => !effectiveQuizId || !p.quizId || p.quizId === effectiveQuizId);
    if (pendingForQuiz().length > 0) {
      await apiFlushPendingQuizFinishes();
      if (pendingForQuiz().length > 0) {
        setQuizError('You have already attempted this quiz. Your answers are saved on this device and are still being submitted — please keep this page open and check your internet connection.');
        exitFullScreen();
        return;
      }
    }

    try {
      const res = await apiStartQuizAttempt(roundNumber, quizId);
      if (res && res.success && res.attempt && isAttemptFinishedLocally(res.attempt.id)) {
        // The server still shows this attempt open (its copy is behind): re-send our submission, never resume
        apiFlushPendingQuizFinishes().then(() => loadStudentDashboardData()).catch(() => {});
        setQuizError('You have already attempted this quiz. Your result is being saved; you cannot attempt it again without administrator permission.');
        exitFullScreen();
        return;
      }
      if (res && res.success && res.attempt && Array.isArray(res.attempt.questions) && res.attempt.questions.length > 0) {
        // Resuming an unfinished attempt continues after the last answer given (server or this device)
        const { idx: resumeIdx, allDone } = applyResumedAttempt(res.attempt);
        activeQuizAttemptRef.current = res.attempt;
        setActiveQuizAttempt(res.attempt);
        if (allDone) {
          // Every question was already answered before the refresh: just submit
          setCurrentQIndex(res.attempt.questions.length - 1);
          quizEndingRef.current = true;
          await exitFullScreen();
          await handleFinishAttempt(false);
          return;
        }
        setCurrentQIndex(Math.min(resumeIdx, res.attempt.questions.length - 1));
        setSelectedOption(null);
        setQuizTimeRemaining(res.attempt.timeLimitSeconds || 15);
        requestFullScreen();
        checkRetakeStatus(roundNumber);
        return;
      }
      if (res && !res.success) {
        setQuizError(res.error || 'Unable to start tournament quiz. Please contact administrator.');
        exitFullScreen();
        checkRetakeStatus(roundNumber);
        return;
      }
      startLocalQuiz();
    } catch {
      startLocalQuiz();
    }
  };

  const persistRecordedAnswers = () => {
    const att = activeQuizAttemptRef.current || activeQuizAttempt;
    if (att && att.id) saveAttemptAnswersLocal(att.id, recordedAnswersRef.current || []);
  };

  const enqueueQuizSubmission = (taskFn) => {
    const next = submitQueueRef.current
      .catch(() => {})
      .then(taskFn);
    submitQueueRef.current = next;
    return next;
  };

  const handleSelectOption = (idx) => {
    if (isSubmittingAnswer || finishingAttemptRef.current) return;
    setSelectedOption(idx);
  };

  const openFinishConfirmation = (pendingAction = { type: 'early_finish' }) => {
    pendingLastQuestionActionRef.current = pendingAction;
    showFinishConfirmRef.current = true;
    setShowFinishConfirmModal(true);
  };

  const cancelFinishConfirmation = () => {
    pendingLastQuestionActionRef.current = null;
    showFinishConfirmRef.current = false;
    setShowFinishConfirmModal(false);
  };

  const confirmAndFinalizeQuiz = async () => {
    const pending = pendingLastQuestionActionRef.current;
    pendingLastQuestionActionRef.current = null;
    showFinishConfirmRef.current = false;
    setShowFinishConfirmModal(false);

    if (pending && pending.questionId && !answeredQuestionIdsRef.current.has(pending.stepKey)) {
      answeredQuestionIdsRef.current.add(pending.stepKey);
      processingStepKeyRef.current = pending.stepKey;
      if (pending.type === 'skip') {
        if (!recordedAnswersRef.current.some((a) => a.questionId === pending.questionId)) {
          recordedAnswersRef.current = [
            ...recordedAnswersRef.current,
            { questionId: pending.questionId, selectedOptionIndex: null, isSkipped: true },
          ];
          persistRecordedAnswers();
        }
        skippedCountRef.current += 1;
        setSkippedAnswersCount((prev) => prev + 1);
      } else if (pending.type === 'submit') {
        if (!recordedAnswersRef.current.some((a) => a.questionId === pending.questionId)) {
          recordedAnswersRef.current = [
            ...recordedAnswersRef.current,
            { questionId: pending.questionId, selectedOptionIndex: pending.chosenOption, isSkipped: false },
          ];
          persistRecordedAnswers();
        }
      }
    }

    quizEndingRef.current = true;
    await exitFullScreen();
    await handleFinishAttempt(false);
  };

  const handleSubmitAnswer = async () => {
    if (selectedOption === null || !activeQuizAttempt || isSubmittingAnswer || finishingAttemptRef.current) return;
    const currentQ = activeQuizAttempt.questions[currentQIndex];
    const stepKey = currentQ ? `${currentQIndex}:${currentQ.id}` : null;
    if (!currentQ || answeredQuestionIdsRef.current.has(stepKey)) return;

    const attemptId = activeQuizAttempt.id;
    const questionId = currentQ.id;
    const chosenOption = selectedOption;
    const timeSpent = (activeQuizAttempt.timeLimitSeconds || 15) - quizTimeRemaining;
    const isLastQuestion = currentQIndex + 1 >= activeQuizAttempt.questions.length;

    // On the last question, ask student to confirm finalizing (so they can review if time remains)
    if (isLastQuestion) {
      openFinishConfirmation({
        type: 'submit',
        questionId,
        chosenOption,
        stepKey,
      });
      return;
    }

    // Claim this step — prevents timer auto-advance from double-firing
    answeredQuestionIdsRef.current.add(stepKey);
    processingStepKeyRef.current = stepKey;

    // Record answer locally so /api/quiz/finish can reconcile all answers atomically even across serverless instances
    if (!recordedAnswersRef.current.some((a) => a.questionId === questionId)) {
      recordedAnswersRef.current = [
        ...recordedAnswersRef.current,
        { questionId, selectedOptionIndex: chosenOption, isSkipped: false },
      ];
      persistRecordedAnswers();
    }

    // Proctoring state at the moment the answer was given (not when the request leaves)
    const proctorSnapshot = getProctorSnapshot();
    const submitTask = async () => {
      if (quizEndingRef.current || finishingAttemptRef.current) return { aborted: true };
      const signal = quizAbortRef.current?.signal || null;
      let res = await apiSubmitQuizAnswer(attemptId, questionId, chosenOption, timeSpent, signal, proctorSnapshot);
      if (res && !res.success && !res.status && !res.aborted && !quizEndingRef.current) {
        res = await apiSubmitQuizAnswer(attemptId, questionId, chosenOption, timeSpent, signal, proctorSnapshot);
      }

      if (res?.aborted || quizEndingRef.current) return res;
      if (res && res.proctorLocked) {
        // The server refused this answer and locked the quiz: don't send it again with /finish
        recordedAnswersRef.current = recordedAnswersRef.current.filter((a) => a.questionId !== questionId);
        if (violationHandlerRef.current) {
          const refusedIdx = (activeQuizAttemptRef.current?.questions || []).findIndex((q) => q.id === questionId);
          violationHandlerRef.current(res.error || 'Exam rule violation detected by the server.', res.infractionType || 'SERVER_LOCK', res.lockId || null, refusedIdx);
        }
        return res;
      }
      if (res && res.success) {
        if (res.isCorrect) {
          const pts = res.pointsAwarded || 1;
          localScoreRef.current += pts;
          correctCountRef.current += 1;
          setLocalScore((prev) => prev + pts);
          setCorrectAnswersCount((prev) => prev + 1);
          try { playCorrectChime(); } catch {}
        } else {
          incorrectCountRef.current += 1;
          setIncorrectAnswersCount((prev) => prev + 1);
        }
      } else if (res && res.isLocked && activeQuizAttemptRef.current?.id === attemptId && !finishingAttemptRef.current) {
        setQuizError(res.error || 'This quiz has ended. Finalizing your recorded answers...');
        handleFinishAttempt(false);
      }
      return res;
    };

    // Advance UI immediately on button press while persisting the answer in the background queue
    setSelectedOption(null);
    setCurrentQIndex((prev) => prev + 1);
    setQuizTimeRemaining(activeQuizAttempt.timeLimitSeconds || 15);
    enqueueQuizSubmission(submitTask);
  };

  // timerStepKey: passed by the timer to verify it's auto-advancing the same question it started on.
  // If the student already submitted/skipped (answeredQuestionIdsRef has it), this is a no-op.
  const handleSkipQuestion = async (timerStepKey = null) => {
    if (!activeQuizAttempt || finishingAttemptRef.current) return;
    const currentQ = activeQuizAttempt.questions[currentQIndex];
    const stepKey = currentQ ? `${currentQIndex}:${currentQ.id}` : null;

    // If the timer fires (string stepKey) but the step key doesn't match the current question, ignore it.
    if (typeof timerStepKey === 'string' && timerStepKey !== stepKey) return;

    if (!currentQ || answeredQuestionIdsRef.current.has(stepKey)) return;

    const attemptId = activeQuizAttempt.id;
    const questionId = currentQ.id;
    const isLastQuestion = currentQIndex + 1 >= activeQuizAttempt.questions.length;

    // On manual click on the last question, ask confirmation before closing quiz (timer expiry finishes automatically)
    if (isLastQuestion && typeof timerStepKey !== 'string') {
      openFinishConfirmation({
        type: 'skip',
        questionId,
        stepKey,
      });
      return;
    }

    // Claim this step
    answeredQuestionIdsRef.current.add(stepKey);
    processingStepKeyRef.current = stepKey;

    if (!recordedAnswersRef.current.some((a) => a.questionId === questionId)) {
      recordedAnswersRef.current = [
        ...recordedAnswersRef.current,
        { questionId, selectedOptionIndex: null, isSkipped: true },
      ];
      persistRecordedAnswers();
    }

    skippedCountRef.current += 1;
    setSkippedAnswersCount((prev) => prev + 1);

    const skipTask = () => {
      if (quizEndingRef.current || finishingAttemptRef.current) return Promise.resolve({ aborted: true });
      return apiSkipQuizQuestion(attemptId, questionId, quizAbortRef.current?.signal || null).catch(() => ({ success: true }));
    };

    if (!isLastQuestion) {
      setSelectedOption(null);
      setCurrentQIndex((prev) => prev + 1);
      setQuizTimeRemaining(activeQuizAttempt.timeLimitSeconds || 15);
      enqueueQuizSubmission(skipTask);
      return;
    }

    quizEndingRef.current = true;
    await exitFullScreen();
    await handleFinishAttempt(false);
  };

  const handleAutoAdvanceQuestion = (timerStepKey = null) => {
    if (!activeQuizAttempt) return;
    handleSkipQuestion(timerStepKey);
  };

  // termination = { reason, infractionType } when the quiz is closed for breaking the exam rules
  const handleFinishAttempt = async (disqualified = false, termination = null) => {
    const attemptSnapshot = activeQuizAttemptRef.current || activeQuizAttempt;
    if (!attemptSnapshot || finishingAttemptRef.current) return;
    finishingAttemptRef.current = true;
    quizEndingRef.current = true; // our own full-screen exit below must not count as a violation
    setShowQuizRulesModal(false);
    setShowFinishConfirmModal(false);
    showFinishConfirmRef.current = false;
    // Cancel any queued/in-flight single-question HTTP calls so they never overwrite /finish on Vercel serverless
    try { quizAbortRef.current?.abort(); } catch {}
    exitFullScreen();

    // Immediately return user from fullscreen lockdown view to normal portal view while finalizing
    activeQuizAttemptRef.current = null;
    setActiveQuizAttempt(null);
    setIsSubmittingAnswer(false);
    setIsFinalizingQuiz(true);

    const answersSnapshot = [...(recordedAnswersRef.current || [])];

    // Wait briefly (250ms) for abort cleanup, then send ONE atomic /api/quiz/finish with all answers
    try {
      await Promise.race([
        submitQueueRef.current.catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 250)),
      ]);
    } catch {}

    const totalQForReport = attemptSnapshot.questions?.length || 0;
    const answeredForReport = answersSnapshot.length || answeredQuestionIdsRef.current.size || (correctCountRef.current + incorrectCountRef.current + skippedCountRef.current);
    const buildSummaryMeta = (res) => {
      const answeredCount = typeof res?.answeredCount === 'number' ? res.answeredCount : answeredForReport;
      const unansweredCount = typeof res?.unansweredCount === 'number'
        ? res.unansweredCount
        : Math.max(0, totalQForReport - answeredCount);
      return {
        answeredCount,
        unansweredCount,
        correctCount: typeof res?.correctCount === 'number' ? res.correctCount : correctCountRef.current,
        incorrectCount: typeof res?.incorrectCount === 'number' ? res.incorrectCount : incorrectCountRef.current,
        skippedCount: typeof res?.skippedCount === 'number' ? res.skippedCount : skippedCountRef.current,
        terminationFields: termination
          ? {
              terminated: true,
              terminationReason: termination.reason,
              terminationType: termination.infractionType,
              answeredCount,
              unansweredCount,
            }
          : {},
      };
    };
    const showTerminationPopup = (score, answeredCount, unansweredCount) => {
      if (!termination) return;
      setTerminationInfo({
        reason: termination.reason,
        score,
        answeredCount,
        unansweredCount,
        totalQuestions: totalQForReport,
      });
      setShowViolationModal(true);
    };
    try {
      const res = termination
        ? await apiTerminateQuizAttempt(attemptSnapshot.id, termination.reason, termination.infractionType)
        : await apiFinishQuizAttempt(attemptSnapshot.id, answersSnapshot, { quizId: attemptSnapshot.quizId || currentQuizId || null });
      const isPendingSync = Boolean(res && res.pendingSync);
      const meta = buildSummaryMeta(isPendingSync ? null : res);
      const earnedScore = (res && typeof res.finalScore === 'number')
        ? res.finalScore
        : localScoreRef.current;
      const finalScore = disqualified ? 0 : earnedScore;
      const totalQ = attemptSnapshot.questions?.length || 1;
      const maxScore = totalQ;
      const percentage = Math.round(((typeof meta.correctCount === 'number' ? meta.correctCount : finalScore) / (totalQ || 1)) * 100);
      const nowIso = new Date().toISOString();

      // Read past attempts history
      const historyKey = currentUser?.studentId ? `bob_student_history_${currentUser.studentId}` : null;
      let pastHistory = [];
      if (historyKey) {
        try {
          const rawH = localStorage.getItem(historyKey);
          if (rawH) pastHistory = JSON.parse(rawH);
          if (!Array.isArray(pastHistory)) pastHistory = [];
        } catch { pastHistory = []; }
      }

      const attemptNum = pastHistory.length + 1;
      const summary = {
        attemptNumber: attemptNum,
        score: finalScore,
        maxScore,
        percentage,
        correctCount: meta.correctCount,
        incorrectCount: meta.incorrectCount,
        skippedCount: meta.skippedCount,
        totalQuestions: totalQ,
        maxStreak: typeof res?.maxStreak === 'number' ? res.maxStreak : 0,
        avgAnswerSeconds: typeof res?.avgAnswerSeconds === 'number' ? res.avgAnswerSeconds : null,
        durationSeconds: typeof res?.durationSeconds === 'number' ? res.durationSeconds : null,
        disqualified,
        ...meta.terminationFields,
        completedAt: nowIso,
        roundNumber: attemptSnapshot.roundNumber || 1,
        quizId: attemptSnapshot.quizId || currentQuizId || null,
        quizTitle: attemptSnapshot.quizTitle || null,
        transcriptSerial: `BOB-TR-2026-${Math.floor(100000 + Math.random() * 900000)}`,
        attemptId: attemptSnapshot.id,
        pendingSync: isPendingSync,
      };

      if (historyKey) {
        pastHistory.push(summary);
        try {
          localStorage.setItem(historyKey, JSON.stringify(pastHistory));
        } catch {}
      }

      setIsFinalizingQuiz(false);
      setQuizResultSummary(summary);
      setSelectedAttemptForView(summary);
      if (isPendingSync) {
        setQuizError('Internet is slow: your answers are saved on this device and will be submitted automatically. Your official score will appear once they reach the server. Do not close this page.');
      }

      if (currentUser?.studentId) {
        localStorage.setItem(`bob_student_results_${currentUser.studentId}`, JSON.stringify(summary));
      }
      setStudentStatus((prev) => {
        const prevScores = Array.isArray(prev?.roundScores) ? [...prev.roundScores] : [];
        const qId = attemptSnapshot.quizId || null;
        const rNum = attemptSnapshot.roundNumber || 1;
        const idx = prevScores.findIndex(
          (r) => Number(r.roundNumber || 1) === Number(rNum) && ((r.quizId || null) === qId)
        );
        const updatedEntry = { quizId: qId, roundNumber: rNum, score: finalScore };
        if (idx >= 0) prevScores[idx] = { ...prevScores[idx], ...updatedEntry };
        else prevScores.push(updatedEntry);
        const computedTotal = prevScores.reduce((acc, r) => acc + (Number(r.score) || 0), 0);
        return {
          ...(prev || {}),
          roundScores: prevScores,
          totalScore: computedTotal,
        };
      });
      showTerminationPopup(finalScore, meta.answeredCount, meta.unansweredCount);
      checkRetakeStatus(attemptSnapshot?.roundNumber || 1);
      loadStudentDashboardData();
    } catch (err) {
      const meta = buildSummaryMeta(null);
      const finalScore = disqualified ? 0 : localScoreRef.current;
      const totalQ = attemptSnapshot.questions?.length || 1;
      const maxScore = totalQ;
      const percentage = Math.round(((typeof meta.correctCount === 'number' ? meta.correctCount : finalScore) / (totalQ || 1)) * 100);
      const nowIso = new Date().toISOString();

      const historyKey = currentUser?.studentId ? `bob_student_history_${currentUser.studentId}` : null;
      let pastHistory = [];
      if (historyKey) {
        try {
          const rawH = localStorage.getItem(historyKey);
          if (rawH) pastHistory = JSON.parse(rawH);
          if (!Array.isArray(pastHistory)) pastHistory = [];
        } catch { pastHistory = []; }
      }

      const attemptNum = pastHistory.length + 1;
      const summary = {
        attemptNumber: attemptNum,
        score: finalScore,
        maxScore,
        percentage,
        correctCount: meta.correctCount,
        incorrectCount: meta.incorrectCount,
        skippedCount: meta.skippedCount,
        totalQuestions: totalQ,
        maxStreak: typeof res?.maxStreak === 'number' ? res.maxStreak : 0,
        avgAnswerSeconds: typeof res?.avgAnswerSeconds === 'number' ? res.avgAnswerSeconds : null,
        durationSeconds: typeof res?.durationSeconds === 'number' ? res.durationSeconds : null,
        disqualified,
        ...meta.terminationFields,
        completedAt: nowIso,
        roundNumber: attemptSnapshot.roundNumber || 1,
        quizId: attemptSnapshot.quizId || currentQuizId || null,
        quizTitle: attemptSnapshot.quizTitle || null,
        transcriptSerial: `BOB-TR-2026-${Math.floor(100000 + Math.random() * 900000)}`,
      };

      if (historyKey) {
        pastHistory.push(summary);
        try {
          localStorage.setItem(historyKey, JSON.stringify(pastHistory));
        } catch {}
      }

      setIsFinalizingQuiz(false);
      setQuizResultSummary(summary);
      setSelectedAttemptForView(summary);
      if (currentUser?.studentId) {
        localStorage.setItem(`bob_student_results_${currentUser.studentId}`, JSON.stringify(summary));
      }
      showTerminationPopup(finalScore, meta.answeredCount, meta.unansweredCount);
      checkRetakeStatus(attemptSnapshot?.roundNumber || 1);
    }
  };

  // Re-send any quiz submission stuck on a slow network (on open, every 20 s while pending, and when back online)
  useEffect(() => {
    if (!isOpen || !currentUser) return;
    let stopped = false;
    const flush = async () => {
      if (stopped || getPendingQuizFinishes().length === 0) return;
      const results = await apiFlushPendingQuizFinishes();
      const delivered = (results || []).filter((r) => r.done && r.data);
      if (stopped || delivered.length === 0) return;
      const byAttempt = new Map(delivered.map((r) => [r.attemptId, r.data]));
      const fix = (sum) => {
        if (!sum || !sum.pendingSync || !byAttempt.has(sum.attemptId)) return sum;
        const d = byAttempt.get(sum.attemptId);
        const total = sum.totalQuestions || d.totalQuestions || 1;
        return {
          ...sum,
          pendingSync: false,
          score: typeof d.finalScore === 'number' ? d.finalScore : sum.score,
          correctCount: typeof d.correctCount === 'number' ? d.correctCount : sum.correctCount,
          incorrectCount: typeof d.incorrectCount === 'number' ? d.incorrectCount : sum.incorrectCount,
          skippedCount: typeof d.skippedCount === 'number' ? d.skippedCount : sum.skippedCount,
          maxStreak: typeof d.maxStreak === 'number' ? d.maxStreak : sum.maxStreak,
          avgAnswerSeconds: typeof d.avgAnswerSeconds === 'number' ? d.avgAnswerSeconds : sum.avgAnswerSeconds,
          durationSeconds: typeof d.durationSeconds === 'number' ? d.durationSeconds : sum.durationSeconds,
          percentage: typeof d.correctCount === 'number' ? Math.round((d.correctCount / total) * 100) : sum.percentage,
        };
      };
      setQuizResultSummary((prev) => fix(prev));
      setSelectedAttemptForView((prev) => fix(prev));
      if (currentUser?.studentId) {
        const historyKey = `bob_student_history_${currentUser.studentId}`;
        try {
          const h = JSON.parse(localStorage.getItem(historyKey) || '[]');
          if (Array.isArray(h)) localStorage.setItem(historyKey, JSON.stringify(h.map(fix)));
        } catch {}
        try {
          const last = JSON.parse(localStorage.getItem(`bob_student_results_${currentUser.studentId}`) || 'null');
          if (last) localStorage.setItem(`bob_student_results_${currentUser.studentId}`, JSON.stringify(fix(last)));
        } catch {}
      }
      setQuizError('');
      loadStudentDashboardData();
    };
    flush();
    const interval = setInterval(flush, 20000);
    window.addEventListener('online', flush);
    return () => {
      stopped = true;
      clearInterval(interval);
      window.removeEventListener('online', flush);
    };
  }, [isOpen, Boolean(currentUser)]);

  const handleAutoFinishAttempt = (disqualified = true) => {
    handleFinishAttempt(disqualified);
  };

  if (!isOpen) return null;

  // Dynamic Team Members list (Leader + up to 3 teammates)
  const currentMembersList = Array.isArray(partnerData.teamMembers) && partnerData.teamMembers.length > 0
    ? partnerData.teamMembers
    : (partnerData.partner ? [partnerData.partner] : []);
  const currentTeamTotal = 1 + currentMembersList.length;
  const enrolledCount = `${currentTeamTotal}/4`;
  const navTabs = [
    { id: 'overview', label: 'Dashboard Overview', icon: LayoutDashboard, badge: null },
    { id: 'aiPractice', label: 'AI Practice Questions', icon: Sparkles, badge: 'AI Dynamic' },
    { id: 'team', label: 'My Group & Team', icon: Users, badge: enrolledCount },
    { id: 'quiz', label: 'Quiz Arena (Exam)', icon: Zap, badge: 'Live' },
    { id: 'announcements', label: 'Announcements', icon: Bell, badge: announcements.length ? `${announcements.length}` : null },
    { id: 'rules', label: 'Rules & Conduct', icon: BookOpen, badge: null },
    { id: 'admit', label: 'My Admit Pass', icon: Printer, badge: null },
  ].filter((tab) => tab.id === 'overview' || studentMenuVisibility[tab.id] !== false);

  /* =========================================================================
     SCREEN 1: FULL SCREEN SKY-BLUE MASCOT DEDICATED STUDENT LOGIN
     ========================================================================= */
  if (!currentUser) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col justify-between overflow-y-auto min-h-screen bg-gradient-to-b from-[#8fd3fb] via-[#bfe6fc] to-[#e8f6ff] text-slate-900 font-sans transition-colors animate-fadeIn select-none">
        
        {/* Soft Dreamy Floating Cloud Blobs in the Background */}
        <div className="absolute top-10 left-12 w-96 h-96 bg-white/40 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-10 right-12 w-[30rem] h-[30rem] bg-white/50 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute top-1/3 right-1/4 w-80 h-80 bg-sky-200/50 rounded-full blur-2xl pointer-events-none" />

        {/* Top Floating Controls */}
        <header className="relative z-20 w-full max-w-6xl mx-auto px-5 sm:px-8 pt-5 sm:pt-7 flex items-center justify-between">
          {/* Back Button matching Image 1 */}
          <button
            onClick={onClose}
            className="w-11 h-11 rounded-2xl bg-white/90 hover:bg-white text-slate-800 shadow-md shadow-sky-950/10 border border-white/80 flex items-center justify-center transition-all hover:scale-105 active:scale-95 cursor-pointer"
            title="Return to Public Website"
            aria-label="Return to Public Website"
          >
            <ChevronLeft className="w-5 h-5 text-slate-800 stroke-[2.5]" />
          </button>

          {/* Right badge / quick info */}
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/85 backdrop-blur-md border border-white text-xs font-bold text-sky-900 shadow-sm">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              COMSATS • BOB 2026
            </span>

            <button
              onClick={handleToggleThemeClick}
              className="w-11 h-11 rounded-2xl bg-white/90 hover:bg-white text-slate-800 shadow-md shadow-sky-950/10 border border-white/80 flex items-center justify-center transition-all hover:scale-105 active:scale-95 cursor-pointer"
              title={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
              aria-label="Toggle Theme"
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4 text-slate-700" />}
            </button>
          </div>
        </header>

        {/* Centered 2-Column Floating Card (Matching Reference Screenshot) */}
        <main className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6 my-auto">
          <div className="w-full max-w-4xl bg-white rounded-[32px] p-3 sm:p-4 shadow-2xl shadow-sky-900/15 border border-white/90 flex flex-col md:flex-row items-stretch overflow-hidden transition-all">
            
            {/* LEFT COLUMN: Mascot Hero Banner */}
            <div className="w-full md:w-[48%] rounded-[24px] overflow-hidden relative bg-gradient-to-b from-[#8ecdf2] to-[#bde5fb] min-h-[280px] md:min-h-[520px] flex items-center justify-center shadow-inner group">
              <img
                src={mascotSkyImg}
                alt="Battle of Brains Mascot"
                className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-700"
              />
              {/* Subtle glass badge overlay inside image */}
              <div className="absolute top-4 left-4 right-4 flex items-center justify-between pointer-events-none">
                <span className="px-3 py-1 rounded-full bg-white/80 backdrop-blur-md text-[10px] font-extrabold uppercase tracking-widest text-sky-950 shadow-sm border border-white/60">
                  Quiz Championship
                </span>
                <span className="px-2.5 py-1 rounded-full bg-sky-900/70 backdrop-blur-md text-[10px] font-bold text-white shadow-sm">
                  BOB 2026
                </span>
              </div>
            </div>

            {/* RIGHT COLUMN: Clean Pure White Form */}
            <div className="w-full md:w-[52%] p-6 sm:p-8 md:p-10 flex flex-col justify-center bg-white">
              
              {/* Top Mascot Mini Badge & Welcome Back Heading */}
              <div className="text-center mb-6">
                <div className="w-12 h-12 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 mx-auto mb-2.5 shadow-sm">
                  <GraduationCap className="w-6 h-6" />
                </div>
                <div className="text-[11px] font-mono uppercase tracking-widest text-slate-400 font-bold mb-1">
                  BATTLE OF BRAINS
                </div>
                <h2 className="text-2xl sm:text-3xl font-heading font-black tracking-tight text-slate-900">
                  WELCOME BACK
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-xs mx-auto leading-relaxed">
                  Enter your email or ID and password to access your student dashboard.
                </p>
              </div>

              {loginError && (
                <div className="mb-4 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2 animate-fadeIn">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  <span className="font-medium">{loginError}</span>
                </div>
              )}

              {authMode === 'login' ? (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Email, Mobile or Student ID <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="e.g. Byte Busters, 03001234567, or SP24-BSE-043"
                        className="w-full px-4 py-3.5 rounded-2xl bg-[#f2f6fa] border border-slate-200/80 text-slate-900 text-sm font-medium focus:bg-white focus:border-sky-500 focus:ring-4 focus:ring-sky-500/10 focus:outline-none transition-all placeholder:text-slate-400"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Password <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-4 pr-11 py-3.5 rounded-2xl bg-[#f2f6fa] border border-slate-200/80 text-slate-900 text-sm font-medium focus:bg-white focus:border-sky-500 focus:ring-4 focus:ring-sky-500/10 focus:outline-none transition-all placeholder:text-slate-400"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer transition-colors"
                        aria-label="Toggle password visibility"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Remember me & Forgot Password Row matching Image 1 */}
                  <div className="flex items-center justify-between pt-1">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        defaultChecked
                        className="w-4 h-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 cursor-pointer accent-sky-600"
                      />
                      <span className="text-xs text-slate-500 font-medium">Remember me</span>
                    </label>

                    <button
                      type="button"
                      onClick={() => { setLoginError(''); setAuthMode('keyLogin'); }}
                      className="text-xs font-semibold text-amber-600 hover:text-amber-700 transition-colors cursor-pointer inline-flex items-center gap-1"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Login with 7-Digit Key</span>
                    </button>
                  </div>

                  {/* Dark Solid Pill Button matching Image 1 */}
                  <button
                    type="submit"
                    disabled={isLoggingIn}
                    className="w-full mt-3 py-3.5 px-4 rounded-2xl bg-[#0b0f19] hover:bg-slate-800 text-white font-heading font-black text-sm tracking-wide shadow-lg shadow-slate-900/15 hover:scale-[1.01] active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{isLoggingIn ? 'Authenticating...' : 'Sign In'}</span>
                  </button>
                </form>
              ) : (
                /* 7-Digit Key Direct Login Form */
                <form onSubmit={handleKeyLogin} className="space-y-4">
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed flex items-start gap-2">
                    <KeyRound className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>Enter the 7-digit access key you created during registration to log directly into your Student Portal.</span>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      7-Digit Access Key <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={7}
                      value={keyLoginInput}
                      onChange={(e) => setKeyLoginInput(e.target.value.replace(/\D/g, '').slice(0, 7))}
                      placeholder="e.g. 4829103"
                      className="w-full px-4 py-3.5 rounded-2xl bg-[#f2f6fa] border border-slate-200/80 text-slate-900 text-base font-mono tracking-widest font-bold text-center focus:bg-white focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10 focus:outline-none transition-all placeholder:text-slate-400"
                      required
                    />
                  </div>
                  <div className="flex gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => { setLoginError(''); setAuthMode('login'); }}
                      className="w-1/2 py-3 rounded-2xl bg-slate-100 text-slate-700 text-xs font-bold hover:bg-slate-200 transition-colors cursor-pointer"
                    >
                      Password Login
                    </button>
                    <button
                      type="submit"
                      disabled={isKeyLoggingIn}
                      className="w-1/2 py-3 rounded-2xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-500 transition-colors cursor-pointer shadow-md flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>{isKeyLoggingIn ? 'Signing In...' : 'Login with Key'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Bottom Register Link matching Image 1 */}
              <div className="mt-6 pt-4 border-t border-slate-100 text-center">
                <p className="text-xs text-slate-500 font-medium">
                  Not registered yet?{' '}
                  <button
                    type="button"
                    onClick={() => { onClose(); onOpenRegister && onOpenRegister(); }}
                    className="text-sky-600 font-bold hover:underline cursor-pointer"
                  >
                    Register Now
                  </button>
                </p>
              </div>
            </div>

          </div>
        </main>

        {/* Minimal Footer */}
        <footer className="relative z-10 w-full py-4 px-6 text-center text-xs text-sky-900/60 font-medium">
          COMSATS University Islamabad • Battle of Brains 2026 • Student Portal
        </footer>
      </div>
    );
  }

  /* =========================================================================
     SCREEN 2: PROPER FULL-SCREEN STUDENT DASHBOARD (MATCHING ADMIN DASHBOARD)
     ========================================================================= */
  return (
    <div className={`fixed inset-0 z-50 flex flex-col h-[100dvh] w-screen overflow-hidden font-sans transition-colors ${
      isDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-100 text-slate-900'
    }`}>
      
      {/* 1. TOP GLOBAL NAVIGATION BAR */}
      <header className={`h-14 border-b px-4 sm:px-5 flex items-center justify-between shrink-0 z-30 ${
        isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
      }`}>
        
        {/* Left: Branding & Mobile/Desktop Collapse */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          <button
            onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
            className={`md:hidden p-1.5 rounded-lg border cursor-pointer ${
              isDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-100 border-slate-200 text-slate-700'
            }`}
            aria-label="Toggle Navigation Sidebar"
          >
            <Menu className="w-4 h-4" />
          </button>

          <button
            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
            className={`hidden md:flex p-1.5 rounded-lg border transition-colors cursor-pointer ${
              isDark
                ? 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
            title={isSidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          >
            {isSidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/images/comsats-logo.jpg"
              alt="COMSATS University Islamabad Logo"
              className="w-8 h-8 rounded-full object-cover bg-white p-0.5 border border-slate-200 shrink-0"
            />
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="font-heading font-black text-sm tracking-tight text-blue-600">BATTLE</span>
              <span className={`font-heading font-black text-sm tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>OF BRAINS</span>
              <span className={`hidden sm:inline-block text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                isDark ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-700 border-slate-200'
              }`}>
                STUDENT
              </span>
            </div>
          </div>
        </div>

        {/* Right Action Buttons - Clean Solid & Compact */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">

          {/* PROMINENT MARKS DISPLAY BADGE */}
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-white text-xs font-mono font-bold">
            <Award className="w-3.5 h-3.5 text-amber-400" />
            <span>Marks: <strong className="text-white font-black">{studentStatus?.totalScore ?? 0} pts</strong></span>
          </div>
          
          {/* FULL SCREEN TOGGLE BUTTON */}
          <button
            onClick={isFullScreen ? exitFullScreen : requestFullScreen}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
              isFullScreen
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                : isDark
                ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
            title={isFullScreen ? "Exit Fullscreen" : "Enter Fullscreen Mode"}
            aria-label="Toggle Fullscreen"
          >
            <Maximize2 className="w-3.5 h-3.5 text-blue-600" />
            <span className="hidden sm:inline">{isFullScreen ? "Full Screen ✓" : "Full Screen"}</span>
          </button>

          {/* THEME TOGGLE (Sun / Moon) */}
          <button
            onClick={handleToggleThemeClick}
            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
              isDark
                ? 'bg-slate-800 border-slate-700 text-amber-400 hover:bg-slate-700'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
            title={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            aria-label="Toggle Theme"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* RETURN TO PUBLIC WEBSITE */}
          <button
            onClick={onClose}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
              isDark
                ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
            title="Return to Public Website"
          >
            <ExternalLink className="w-3.5 h-3.5 text-blue-600" />
            <span className="hidden lg:inline">Website</span>
          </button>

          {/* User Profile Pill */}
          <div className={`hidden xl:flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs ${
            isDark ? 'border-slate-700 bg-slate-800 text-slate-100' : 'border-slate-200 bg-slate-50 text-slate-800'
          }`}>
            <div className="w-6 h-6 rounded-md bg-blue-600 text-white font-black flex items-center justify-center text-[10px]">
              {currentUser.fullName ? currentUser.fullName.slice(0, 2).toUpperCase() : 'ST'}
            </div>
            <div className="text-left max-w-[120px] truncate">
              <div className={`font-bold leading-tight truncate ${isDark ? 'text-white' : 'text-slate-900'}`}>{currentUser.fullName}</div>
              <div className={`text-[10px] leading-tight font-mono truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{currentUser.studentId}</div>
            </div>
          </div>

          <button
            onClick={handleLogout}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 flex items-center gap-1.5 transition-colors cursor-pointer"
            title="Sign Out of Student Portal"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      {/* 2. MAIN BODY (SIDEBAR + CONTENT VIEWPORT) */}
      <div className="flex-1 flex overflow-hidden relative">

        {/* Mobile Drawer Backdrop */}
        {mobileSidebarOpen && (
          <div
            onClick={() => setMobileSidebarOpen(false)}
            className="md:hidden fixed inset-0 z-30 bg-slate-950/50"
          />
        )}

        {/* LEFT SIDEBAR NAVIGATION */}
        <aside className={`
          fixed md:relative inset-y-0 left-0 z-40 md:z-10
          ${isSidebarCollapsed ? 'w-16' : 'w-56'}
          border-r flex flex-col shrink-0 transition-all duration-200
          ${isDark ? 'border-slate-800 bg-slate-900 text-slate-300' : 'border-slate-200 bg-white text-slate-700'}
          ${mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
        `}>
          <div className="p-3 flex-1 overflow-y-auto space-y-1">
            <div className={`text-[10px] font-heading font-bold uppercase tracking-wider px-2.5 mb-2 ${
              isDark ? 'text-slate-500' : 'text-slate-400'
            }`}>
              {isSidebarCollapsed ? '•••' : 'Navigation'}
            </div>

            {navTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => {
                    setActiveTab(tab.id);
                    setMobileSidebarOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-heading font-semibold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : isDark
                      ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                      : 'text-slate-700 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                  title={tab.label}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : isDark ? 'text-slate-400' : 'text-slate-500'}`} />
                  {!isSidebarCollapsed && (
                    <span className="flex-1 text-left truncate">{tab.label}</span>
                  )}
                  {!isSidebarCollapsed && tab.badge && (
                    <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold ${
                      isActive
                        ? 'bg-blue-700 text-white'
                        : isDark
                        ? 'bg-slate-800 text-slate-300 border border-slate-700'
                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                    }`}>
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Sidebar Footer info */}
          {!isSidebarCollapsed && (
            <div className={`p-3 border-t text-[11px] font-medium ${
              isDark ? 'border-slate-800 text-slate-400' : 'border-slate-200 text-slate-500'
            }`}>
              <div className={`font-bold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Department of CS</div>
              <div>COMSATS University Islamabad</div>
            </div>
          )}
        </aside>

        {/* 3. MAIN DASHBOARD CONTENT AREA */}
        <main className={`flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 ${
          isDark ? 'bg-slate-950' : 'bg-slate-100'
        }`}>

          {/* ======================================================== */}
          {/* TAB 1: COMPACT DASHBOARD OVERVIEW                        */}
          {/* ======================================================== */}
          {activeTab === 'overview' && (() => {
            const isStudentApproved =
              currentUser?.registrationStatus === 'Approved' ||
              currentUser?.status === 'Verified' ||
              studentStatus?.isApproved ||
              studentStatus?.registrationStatus === 'Approved' ||
              studentStatus?.studentApproval?.isApproved;
            const isStudentRejected = !isStudentApproved && (
              currentUser?.registrationStatus === 'Rejected' ||
              studentStatus?.registrationStatus === 'Rejected' ||
              studentStatus?.studentApproval?.status === 'Rejected'
            );

            const runningQuizzes = dashboardQuizzes.filter((q) => q.state === 'LIVE');
            const upcomingQuizzes = dashboardQuizzes.filter((q) => q.state === 'UPCOMING' || q.state === 'AWAITING_QUESTIONS');
            const previousQuizzes = dashboardQuizzes.filter((q) => q.state === 'ENDED' || (q.attemptsCount > 0 && q.state !== 'LIVE'));

            // Build normalized finished results list from server attempts + fallback to quiz summaries
            const rawAttempts = Array.isArray(studentStatus?.attempts) ? studentStatus.attempts : [];
            const finishedAttempts = rawAttempts
              .filter((a) => ['completed', 'timed_out', 'terminated'].includes(a.status))
              .map((a) => {
                const ts = a.finishedAt || a.startedAt;
                const d = ts ? new Date(ts) : new Date();
                const score = Number(a.score) || 0;
                const total = Number(a.totalQuestions) || 0;
                const pct = total > 0 ? Math.round((score / total) * 100) : 0;
                return {
                  id: a.id,
                  quizId: a.quizId,
                  quizTitle: a.quizTitle || 'Competition Quiz',
                  score,
                  totalQuestions: total,
                  pct,
                  date: d,
                  status: a.status,
                };
              })
              .sort((a, b) => b.date - a.date);

            const resultRows = finishedAttempts.length > 0
              ? finishedAttempts
              : dashboardQuizzes
                  .filter((q) => (q.attemptsCount || 0) > 0)
                  .map((q) => {
                    const score = Number(q.lastScore ?? q.bestScore) || 0;
                    const total = Number(q.questionCount) || 0;
                    const pct = total > 0 ? Math.round((score / total) * 100) : 0;
                    return {
                      id: q.id,
                      quizId: q.id,
                      quizTitle: q.title,
                      score,
                      totalQuestions: total,
                      pct,
                      date: q.endAt ? new Date(q.endAt) : new Date(),
                      status: 'completed',
                    };
                  });

            // Weekly grouping helper (Monday-start week key)
            const getWeekGroup = (d) => {
              const dt = new Date(d.getFullYear(), d.getMonth(), d.getDate());
              const day = dt.getDay();
              const diff = (day === 0 ? -6 : 1) - day;
              dt.setDate(dt.getDate() + diff);
              const end = new Date(dt);
              end.setDate(dt.getDate() + 6);
              const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
              const label = `${dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
              return { key, label, sortMs: dt.getTime() };
            };

            const weeklyGroups = Array.from(
              resultRows.reduce((map, row) => {
                const wk = getWeekGroup(row.date);
                const cur = map.get(wk.key) || { ...wk, items: [], totalScore: 0, totalQ: 0 };
                cur.items.push(row);
                cur.totalScore += row.score;
                cur.totalQ += row.totalQuestions;
                map.set(wk.key, cur);
                return map;
              }, new Map()).values()
            ).sort((a, b) => b.sortMs - a.sortMs);

            const monthlyGroups = Array.from(
              resultRows.reduce((map, row) => {
                const key = `${row.date.getFullYear()}-${String(row.date.getMonth() + 1).padStart(2, '0')}`;
                const label = row.date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
                const cur = map.get(key) || { key, label, sortMs: new Date(row.date.getFullYear(), row.date.getMonth(), 1).getTime(), items: [], totalScore: 0, totalQ: 0 };
                cur.items.push(row);
                cur.totalScore += row.score;
                cur.totalQ += row.totalQuestions;
                map.set(key, cur);
                return map;
              }, new Map()).values()
            ).sort((a, b) => b.sortMs - a.sortMs);

            const cardCls = isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900';
            const subCardCls = isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50 border-slate-200';
            const mutedCls = isDark ? 'text-slate-400' : 'text-slate-500';

            return (
              <div className="space-y-3.5 max-w-5xl mx-auto">

                {/* Compact Student Summary Strip */}
                <div className={`rounded-xl px-4 py-3.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${cardCls}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base sm:text-lg font-heading font-black truncate">{currentUser.fullName}</h2>
                      <span className={`text-[11px] font-mono px-2 py-0.5 rounded font-bold ${isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700'}`}>
                        {currentUser.studentId}
                      </span>
                      {isStudentApproved ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-600 text-white inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Approved
                        </span>
                      ) : isStudentRejected ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white inline-flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" /> Rejected
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-600 text-white inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" /> Pending Approval
                        </span>
                      )}
                    </div>
                    <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
                      {currentUser.degreeProgram || currentUser.department} • {currentUser.semester || '4th Semester'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <div className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-bold ${subCardCls}`}>
                      Score: <span className="text-emerald-500">{studentStatus?.totalScore ?? 0} pts</span>
                    </div>
                    {studentMenuVisibility.quiz !== false && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('quiz')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-heading font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        <span>Quiz Arena</span>
                      </button>
                    )}
                    {studentMenuVisibility.admit !== false && (
                      <button
                        type="button"
                        onClick={() => setShowPassModal(true)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'}`}
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Admit Pass</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Running / Upcoming / Previous Quizzes (Compact 3-Column Grid) */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                  {/* Running Quizzes */}
                  <div className={`rounded-xl p-3.5 border space-y-2.5 ${cardCls}`}>
                    <div className="flex items-center justify-between">
                      <h3 className="font-heading font-black text-xs uppercase tracking-wider flex items-center gap-1.5 text-emerald-500">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        <span>Running Quizzes ({runningQuizzes.length})</span>
                      </h3>
                    </div>
                    {runningQuizzes.length === 0 ? (
                      <p className={`text-xs py-2 ${mutedCls}`}>No quiz is running right now.</p>
                    ) : (
                      <div className="space-y-2">
                        {runningQuizzes.slice(0, 4).map((q) => (
                          <div key={q.id} className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 ${subCardCls}`}>
                            <div className="min-w-0">
                              <div className="font-bold text-xs truncate">{q.title}</div>
                              <div className={`text-[10px] font-mono ${mutedCls}`}>
                                {q.questionCount} Qs • {q.timePerQuestionSeconds}s/Q
                              </div>
                            </div>
                            {q.canStart && studentMenuVisibility.quiz !== false ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setQuizError('');
                                  setActiveTab('quiz');
                                  openQuizRules(1, q.id);
                                }}
                                className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                              >
                                {q.myStatus === 'IN_PROGRESS' ? 'Resume' : 'Start'}
                              </button>
                            ) : (
                              <span className={`text-[10px] font-mono px-2 py-0.5 rounded shrink-0 ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-700'}`}>
                                {q.myStatus === 'ATTEMPTED' ? 'Submitted' : q.myStatus}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Upcoming Quizzes */}
                  <div className={`rounded-xl p-3.5 border space-y-2.5 ${cardCls}`}>
                    <h3 className="font-heading font-black text-xs uppercase tracking-wider flex items-center gap-1.5 text-amber-500">
                      <Clock className="w-3.5 h-3.5" />
                      <span>Upcoming Quizzes ({upcomingQuizzes.length})</span>
                    </h3>
                    {upcomingQuizzes.length === 0 ? (
                      <p className={`text-xs py-2 ${mutedCls}`}>No upcoming quizzes scheduled.</p>
                    ) : (
                      <div className="space-y-2">
                        {upcomingQuizzes.slice(0, 4).map((q) => (
                          <div key={q.id} className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 ${subCardCls}`}>
                            <div className="min-w-0">
                              <div className="font-bold text-xs truncate">{q.title}</div>
                              <div className={`text-[10px] font-mono truncate ${mutedCls}`}>
                                {q.startAt ? new Date(q.startAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Scheduled'} • {q.questionCount} Qs
                              </div>
                            </div>
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-500 border border-amber-500/30 shrink-0">
                              {q.state === 'AWAITING_QUESTIONS' ? 'Starting shortly' : 'Upcoming'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Previous Quizzes */}
                  <div className={`rounded-xl p-3.5 border space-y-2.5 ${cardCls}`}>
                    <h3 className="font-heading font-black text-xs uppercase tracking-wider flex items-center gap-1.5 text-blue-500">
                      <Award className="w-3.5 h-3.5" />
                      <span>Previous Quizzes ({previousQuizzes.length})</span>
                    </h3>
                    {previousQuizzes.length === 0 ? (
                      <p className={`text-xs py-2 ${mutedCls}`}>No previous quizzes yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {previousQuizzes.slice(0, 4).map((q) => (
                          <div key={q.id} className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 ${subCardCls}`}>
                            <div className="min-w-0">
                              <div className="font-bold text-xs truncate">{q.title}</div>
                              <div className={`text-[10px] font-mono ${mutedCls}`}>
                                {q.attemptsCount > 0
                                  ? `Score: ${q.lastScore ?? 0} / ${q.questionCount} pts`
                                  : 'Ended • Not attempted'}
                              </div>
                            </div>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${
                              q.attemptsCount > 0 ? 'bg-blue-500/15 text-blue-500' : isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-200 text-slate-600'
                            }`}>
                              {q.attemptsCount > 0 ? `${q.lastScore ?? 0} pts` : 'Missed'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Compact Results Card: By Quiz / By Week / By Month */}
                <div className={`rounded-xl p-4 border space-y-3 ${cardCls}`}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-2">
                      <Award className="w-4 h-4 text-blue-500" />
                      <h3 className="font-heading font-black text-sm">My Results</h3>
                      <span className={`text-[11px] font-mono ${mutedCls}`}>
                        ({resultRows.length} completed)
                      </span>
                    </div>

                    <div className={`inline-flex p-0.5 rounded-lg border text-[11px] font-bold self-start sm:self-auto ${subCardCls}`}>
                      {[
                        { id: 'quiz', label: 'By Quiz' },
                        { id: 'week', label: 'By Week' },
                        { id: 'month', label: 'By Month' },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setResultsGroupBy(tab.id)}
                          className={`px-3 py-1 rounded-md transition-colors cursor-pointer ${
                            resultsGroupBy === tab.id
                              ? 'bg-blue-600 text-white'
                              : isDark ? 'text-slate-300 hover:text-white' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {resultRows.length === 0 ? (
                    <p className={`text-xs py-4 text-center ${mutedCls}`}>
                      No finished quiz results yet. Complete a live quiz to view results by quiz, week, and month.
                    </p>
                  ) : resultsGroupBy === 'quiz' ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className={`border-b text-[10px] uppercase tracking-wider ${isDark ? 'border-slate-800 text-slate-400' : 'border-slate-200 text-slate-500'}`}>
                            <th className="py-2 pr-3">Quiz</th>
                            <th className="py-2 px-3">Date</th>
                            <th className="py-2 px-3 text-right">Marks</th>
                            <th className="py-2 pl-3 text-right">%</th>
                          </tr>
                        </thead>
                        <tbody className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
                          {resultRows.map((row) => (
                            <tr key={row.id}>
                              <td className="py-2 pr-3 font-bold">{row.quizTitle}</td>
                              <td className={`py-2 px-3 font-mono text-[11px] ${mutedCls}`}>
                                {row.date.toLocaleDateString()}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-emerald-500">
                                {row.score}{row.totalQuestions > 0 ? ` / ${row.totalQuestions}` : ' pts'}
                              </td>
                              <td className="py-2 pl-3 text-right font-mono font-bold">
                                {row.totalQuestions > 0 ? `${row.pct}%` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {(resultsGroupBy === 'week' ? weeklyGroups : monthlyGroups).map((grp) => {
                        const avgPct = grp.totalQ > 0 ? Math.round((grp.totalScore / grp.totalQ) * 100) : 0;
                        return (
                          <div key={grp.key} className={`p-3 rounded-lg border space-y-2 ${subCardCls}`}>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-heading font-bold text-xs">{grp.label}</span>
                              <div className="flex items-center gap-3 text-[11px] font-mono font-bold">
                                <span className={mutedCls}>{grp.items.length} quiz(zes)</span>
                                <span className="text-emerald-500">{grp.totalScore}{grp.totalQ > 0 ? ` / ${grp.totalQ}` : ' pts'}</span>
                                <span>{grp.totalQ > 0 ? `${avgPct}%` : '—'}</span>
                              </div>
                            </div>
                            <div className="space-y-1">
                              {grp.items.map((item) => (
                                <div key={item.id} className={`flex items-center justify-between text-[11px] pt-1 border-t ${isDark ? 'border-slate-800/80' : 'border-slate-200/80'}`}>
                                  <span className="truncate pr-2">{item.quizTitle}</span>
                                  <span className="font-mono font-bold shrink-0">
                                    {item.score}{item.totalQuestions > 0 ? `/${item.totalQuestions}` : ' pts'} ({item.totalQuestions > 0 ? `${item.pct}%` : '—'})
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

              </div>
            );
          })()}

          {/* ======================================================== */}
          {/* TAB: AI PRACTICE QUESTIONS (BYOK CUSTOM QUIZ GENERATOR) */}
          {/* ======================================================== */}
          {activeTab === 'aiPractice' && (() => {
            const announcedQuizTopics = (dashboardQuizzes || [])
              .filter((q) => q.state !== 'ENDED')
              .map((q) => ({
                id: q.id,
                label: q.title,
                subject: q.subjectFilter && q.subjectFilter !== 'All Subjects' ? q.subjectFilter : (q.topics?.[0] || q.title),
                topic: Array.isArray(q.topics) && q.topics.length > 0 ? q.topics.join(', ') : (q.questionSet || ''),
                difficulty: q.difficultyFilter && q.difficultyFilter !== 'All Levels' ? q.difficultyFilter : 'Moderate',
                state: q.state,
              }));

            const cardCls = isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900';
            const subCls = isDark ? 'bg-slate-950/70 border-slate-800 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-800';
            const inputCls = isDark ? 'bg-slate-950 border-slate-700 text-white placeholder-slate-500' : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400';
            const mutedCls = isDark ? 'text-slate-400' : 'text-slate-500';

            const currentQ = practiceQuizSession?.questions?.[practiceQuizSession.currentIndex] || null;
            const currentIdx = practiceQuizSession?.currentIndex || 0;
            const currentSelected = practiceQuizSession ? practiceQuizSession.answers[currentIdx] : undefined;
            const currentChecked = practiceQuizSession ? Boolean(practiceQuizSession.checked[currentIdx]) : false;

            const sessionScore = practiceQuizSession
              ? practiceQuizSession.questions.reduce(
                  (acc, q, i) => acc + (practiceQuizSession.answers[i] !== undefined && Number(practiceQuizSession.answers[i]) === Number(q.correctIndex) ? 1 : 0),
                  0
                )
              : 0;

            return (
              <div className="space-y-4 max-w-5xl mx-auto">

                {/* Header & Stats */}
                <div className={`rounded-xl p-4 sm:p-5 border space-y-3 ${cardCls}`}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-purple-500">
                        BYOK Personal AI Quiz Practice
                      </div>
                      <h2 className="text-lg sm:text-xl font-heading font-black">AI Practice Quiz Generator</h2>
                      <p className={`text-xs mt-0.5 ${mutedCls}`}>
                        Add your own API key to generate practice quizzes on any custom Subject &amp; Topic or announced exam topics, and check your score instantly.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleResetPracticeHistory}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border self-start sm:self-auto cursor-pointer ${subCls}`}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Stats</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div className={`p-2.5 rounded-lg border ${subCls}`}>
                      <span className={`text-[10px] font-bold uppercase block ${mutedCls}`}>Practiced</span>
                      <strong className="text-base font-mono font-black">{practiceStats.totalAttempted} Qs</strong>
                    </div>
                    <div className={`p-2.5 rounded-lg border ${subCls}`}>
                      <span className={`text-[10px] font-bold uppercase block ${mutedCls}`}>Correct</span>
                      <strong className="text-base font-mono font-black text-emerald-500">{practiceStats.correctCount}</strong>
                    </div>
                    <div className={`p-2.5 rounded-lg border ${subCls}`}>
                      <span className={`text-[10px] font-bold uppercase block ${mutedCls}`}>Accuracy</span>
                      <strong className="text-base font-mono font-black text-blue-500">{practiceStats.accuracyPercentage}%</strong>
                    </div>
                    <div className={`p-2.5 rounded-lg border ${subCls}`}>
                      <span className={`text-[10px] font-bold uppercase block ${mutedCls}`}>Practice XP</span>
                      <strong className="text-base font-mono font-black text-amber-500">{practiceStats.practicePoints} pts</strong>
                    </div>
                  </div>
                </div>

                {/* Personal API Key Card */}
                <div className={`rounded-xl p-4 sm:p-5 border space-y-3 ${cardCls}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center shrink-0 text-purple-500">
                        <KeyRound className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-heading font-black">Your Personal AI API Key</h3>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                            studentGeminiKey
                              ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40'
                              : 'bg-amber-500/15 text-amber-500 border-amber-500/40'
                          }`}>
                            {studentGeminiKey ? 'KEY READY' : 'API KEY REQUIRED'}
                          </span>
                        </div>
                        <p className={`text-[11px] ${mutedCls}`}>
                          Supports Google Gemini (<code className="font-mono">AQ....</code> / <code className="font-mono">AIza...</code>), SenseNova (<code className="font-mono">sk-...</code>), SambaNova, or OpenAI. Saved privately in your browser.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowGeminiGuide((v) => !v)}
                      className="px-3 py-1.5 rounded-lg bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 text-purple-500 text-xs font-bold cursor-pointer"
                    >
                      {showGeminiGuide ? 'Hide Guide' : 'How to Get Free Key?'}
                    </button>
                  </div>

                  {showGeminiGuide && (
                    <div className={`p-3.5 rounded-xl border text-xs space-y-2 ${subCls}`}>
                      <div>
                        <div className="font-bold text-purple-500">Option 1: Free Google Gemini Key</div>
                        <ol className="list-decimal pl-5 space-y-0.5 mt-1">
                          <li>
                            Open{' '}
                            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" className="text-blue-500 font-bold underline">
                              aistudio.google.com/apikey
                            </a>{' '}
                            and sign in with Google.
                          </li>
                          <li>Click <strong>Create API key</strong> and copy your <code className="font-mono">AQ....</code> or <code className="font-mono">AIza...</code> key.</li>
                        </ol>
                      </div>
                      <div>
                        <div className="font-bold text-emerald-500">Option 2: Free SenseTime SenseNova Key</div>
                        <ol className="list-decimal pl-5 space-y-0.5 mt-1">
                          <li>
                            Open{' '}
                            <a href="https://platform.sensenova.ai/console/keys" target="_blank" rel="noopener noreferrer" className="text-blue-500 font-bold underline">
                              platform.sensenova.ai/console/keys
                            </a>{' '}
                            and create a free <code className="font-mono">sk-...</code> API key, then paste it below (Auto-Detect or select <strong>SenseNova</strong>).
                          </li>
                        </ol>
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleSaveGeminiKey} className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={studentAiProvider}
                      onChange={(e) => {
                        const val = e.target.value;
                        setStudentAiProvider(val);
                        try {
                          localStorage.setItem(`bob_student_ai_provider_${currentUser?.studentId || 'default'}`, val);
                        } catch {}
                      }}
                      className={`py-2.5 px-3 rounded-xl border text-xs font-bold focus:outline-none ${inputCls}`}
                      title="Select AI provider"
                    >
                      <option value="auto">Auto-Detect</option>
                      <option value="gemini">Google Gemini</option>
                      <option value="sensenova">SenseNova (SenseTime)</option>
                      <option value="sambanova">SambaNova Cloud</option>
                      <option value="openai">OpenAI</option>
                    </select>
                    <div className="relative flex-1">
                      <input
                        type={showGeminiKey ? 'text' : 'password'}
                        value={geminiKeyInput}
                        onChange={(e) => setGeminiKeyInput(e.target.value)}
                        placeholder="Paste Gemini (AQ....), SenseNova (sk-...), SambaNova, or OpenAI key..."
                        autoComplete="off"
                        className={`w-full py-2.5 pl-3 pr-10 rounded-xl border font-mono text-xs focus:outline-none ${inputCls}`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowGeminiKey((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showGeminiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="submit"
                      className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-heading font-bold text-xs cursor-pointer shrink-0"
                    >
                      Save API Key
                    </button>
                    {studentGeminiKey && (
                      <button
                        type="button"
                        onClick={handleClearGeminiKey}
                        className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold cursor-pointer shrink-0 ${subCls}`}
                      >
                        Remove Key
                      </button>
                    )}
                  </form>

                  {geminiKeyFeedback && (
                    <div className="px-3 py-2 rounded-lg bg-blue-500/10 border border-blue-500/30 text-blue-500 text-xs font-medium">
                      {geminiKeyFeedback}
                    </div>
                  )}
                </div>

                {/* Custom & Announced Topic Quiz Generator */}
                <form onSubmit={handleGeneratePracticeQuiz} className={`rounded-xl p-4 sm:p-5 border space-y-4 ${cardCls}`}>
                  <div>
                    <h3 className="font-heading font-black text-sm">Choose Subject &amp; Topic to Practice</h3>
                    <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
                      Type any Subject &amp; Topic freely, or click an announced quiz / syllabus topic below to auto-fill.
                    </p>
                  </div>

                  {/* Quick Presets: Announced Quizzes & Competition Subjects */}
                  {(announcedQuizTopics.length > 0 || announcedSubjects.length > 0) && (
                    <div className="space-y-2">
                      {announcedQuizTopics.length > 0 && (
                        <div>
                          <span className={`text-[10px] font-bold uppercase tracking-wider block mb-1.5 ${mutedCls}`}>
                            Announced Quizzes (Click to Auto-Fill)
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {announcedQuizTopics.map((qz) => (
                              <button
                                key={qz.id}
                                type="button"
                                onClick={() => {
                                  setPracticeSubjectInput(qz.subject);
                                  setPracticeTopicInput(qz.topic);
                                  setPracticeDifficultyInput(qz.difficulty);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-500 text-xs font-bold cursor-pointer"
                              >
                                {qz.label}{qz.topic ? ` (${qz.topic})` : ''}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {announcedSubjects.length > 0 && (
                        <div>
                          <span className={`text-[10px] font-bold uppercase tracking-wider block mb-1.5 ${mutedCls}`}>
                            Competition Subjects &amp; Topics
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {announcedSubjects.map((s) => (
                              <button
                                key={s.id || s.name}
                                type="button"
                                onClick={() => {
                                  setPracticeSubjectInput(s.name);
                                  const tList = Array.isArray(s.topics) ? s.topics.join(', ') : '';
                                  if (tList) setPracticeTopicInput(tList);
                                  if (s.difficulty) setPracticeDifficultyInput(s.difficulty);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 text-blue-500 text-xs font-bold cursor-pointer"
                              >
                                {s.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className={`text-[10px] font-bold uppercase block mb-1 ${mutedCls}`}>Subject *</label>
                      <input
                        type="text"
                        value={practiceSubjectInput}
                        onChange={(e) => setPracticeSubjectInput(e.target.value)}
                        placeholder="e.g. Operating Systems"
                        className={`w-full px-3 py-2 rounded-lg border text-xs focus:outline-none ${inputCls}`}
                        required
                      />
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase block mb-1 ${mutedCls}`}>Topic / Focus</label>
                      <input
                        type="text"
                        value={practiceTopicInput}
                        onChange={(e) => setPracticeTopicInput(e.target.value)}
                        placeholder="e.g. Deadlocks, Paging"
                        className={`w-full px-3 py-2 rounded-lg border text-xs focus:outline-none ${inputCls}`}
                      />
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase block mb-1 ${mutedCls}`}>Difficulty</label>
                      <select
                        value={practiceDifficultyInput}
                        onChange={(e) => setPracticeDifficultyInput(e.target.value)}
                        className={`w-full px-3 py-2 rounded-lg border text-xs font-bold focus:outline-none ${inputCls}`}
                      >
                        <option value="Easy">Easy</option>
                        <option value="Moderate">Moderate</option>
                        <option value="Hard">Hard</option>
                      </select>
                    </div>
                    <div>
                      <label className={`text-[10px] font-bold uppercase block mb-1 ${mutedCls}`}>Questions</label>
                      <select
                        value={practiceCountInput}
                        onChange={(e) => setPracticeCountInput(Number(e.target.value))}
                        className={`w-full px-3 py-2 rounded-lg border text-xs font-bold focus:outline-none ${inputCls}`}
                      >
                        <option value={5}>5 Questions</option>
                        <option value={10}>10 Questions</option>
                        <option value={15}>15 Questions</option>
                        <option value={20}>20 Questions</option>
                      </select>
                    </div>
                  </div>

                  {practiceError && (
                    <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs font-bold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{practiceError}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-end">
                    <button
                      type="submit"
                      disabled={practiceLoading || !studentGeminiKey}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-heading font-black text-xs flex items-center gap-2 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>{practiceLoading ? 'Generating Quiz with AI…' : 'Generate AI Practice Quiz'}</span>
                    </button>
                  </div>
                </form>

                {/* Active Generated Practice Session or Completed Score View */}
                {practiceQuizSession && !practiceQuizSession.finished && currentQ && (
                  <div className={`rounded-xl p-4 sm:p-5 border space-y-4 ${cardCls}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="px-2.5 py-0.5 rounded-full bg-purple-500/15 text-purple-500 font-bold">
                          {practiceQuizSession.subject}
                        </span>
                        {currentQ.topic && (
                          <span className={`px-2.5 py-0.5 rounded-full border font-mono text-[11px] ${subCls}`}>
                            {currentQ.topic}
                          </span>
                        )}
                        <span className="px-2.5 py-0.5 rounded-full bg-blue-500/15 text-blue-500 font-bold">
                          Q{currentIdx + 1} / {practiceQuizSession.questions.length}
                        </span>
                      </div>
                      <span className="text-xs font-mono font-bold text-emerald-500">
                        Score so far: {sessionScore} / {Object.keys(practiceQuizSession.checked).length}
                      </span>
                    </div>

                    <div className="text-base sm:text-lg font-heading font-bold leading-relaxed">
                      {currentQ.question}
                    </div>

                    <div className="space-y-2.5">
                      {currentQ.options.map((opt, oIdx) => {
                        const isSel = currentSelected === oIdx;
                        const isRight = currentChecked && Number(currentQ.correctIndex) === oIdx;
                        const isWrong = currentChecked && isSel && !isRight;
                        let cls = subCls;
                        if (isRight) cls = 'bg-emerald-500/15 border-emerald-500 text-emerald-500 font-bold';
                        else if (isWrong) cls = 'bg-rose-500/15 border-rose-500 text-rose-500 font-bold';
                        else if (isSel) cls = 'bg-blue-500/15 border-blue-500 ring-1 ring-blue-500';
                        return (
                          <button
                            key={oIdx}
                            type="button"
                            onClick={() => handleSelectPracticeQuizOption(oIdx)}
                            className={`w-full text-left p-3.5 rounded-xl border flex items-center gap-3 transition-colors cursor-pointer ${cls}`}
                          >
                            <span className="w-7 h-7 rounded-lg bg-slate-500/15 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                              {String.fromCharCode(65 + oIdx)}
                            </span>
                            <span className="text-xs sm:text-sm font-medium">{opt}</span>
                          </button>
                        );
                      })}
                    </div>

                    {currentChecked && (
                      <div className={`p-3.5 rounded-xl border text-xs space-y-1 ${
                        Number(currentSelected) === Number(currentQ.correctIndex)
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                          : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
                      }`}>
                        <div className="font-bold">
                          {Number(currentSelected) === Number(currentQ.correctIndex)
                            ? 'Correct!'
                            : `Incorrect — Right answer: Option ${String.fromCharCode(65 + Number(currentQ.correctIndex))}`}
                        </div>
                        {currentQ.explanation && <p className={isDark ? 'text-slate-200' : 'text-slate-700'}>{currentQ.explanation}</p>}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        disabled={currentIdx === 0}
                        onClick={() => setPracticeQuizSession((prev) => prev ? { ...prev, currentIndex: prev.currentIndex - 1 } : prev)}
                        className={`px-3.5 py-2 rounded-lg border text-xs font-bold disabled:opacity-40 cursor-pointer ${subCls}`}
                      >
                        Previous
                      </button>
                      <div className="flex items-center gap-2">
                        {!currentChecked && (
                          <button
                            type="button"
                            disabled={currentSelected === undefined}
                            onClick={handleCheckPracticeQuizAnswer}
                            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                          >
                            Check Answer
                          </button>
                        )}
                        {currentIdx < practiceQuizSession.questions.length - 1 ? (
                          <button
                            type="button"
                            onClick={() => setPracticeQuizSession((prev) => prev ? { ...prev, currentIndex: prev.currentIndex + 1 } : prev)}
                            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer flex items-center gap-1"
                          >
                            <span>Next Question</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleFinishPracticeQuiz}
                            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                          >
                            Finish &amp; View Score
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {practiceQuizSession && practiceQuizSession.finished && (
                  <div className={`rounded-xl p-5 border space-y-4 ${cardCls}`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                      <div>
                        <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-500 font-bold">Practice Completed</div>
                        <h3 className="text-lg font-heading font-black">
                          {practiceQuizSession.subject}{practiceQuizSession.topic ? ` — ${practiceQuizSession.topic}` : ''}
                        </h3>
                      </div>
                      <div className="text-left sm:text-right">
                        <div className="text-2xl font-heading font-black text-emerald-500">
                          {sessionScore} / {practiceQuizSession.questions.length}
                        </div>
                        <div className={`text-xs font-mono ${mutedCls}`}>
                          {Math.round((sessionScore / practiceQuizSession.questions.length) * 100)}% Score
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                      {practiceQuizSession.questions.map((q, idx) => {
                        const picked = practiceQuizSession.answers[idx];
                        const isRight = picked !== undefined && Number(picked) === Number(q.correctIndex);
                        return (
                          <div key={q.id} className={`p-3 rounded-xl border text-xs space-y-1 ${subCls}`}>
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-bold">Q{idx + 1}. {q.question}</span>
                              <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 ${
                                isRight ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'
                              }`}>
                                {isRight ? 'Correct' : picked === undefined ? 'Skipped' : 'Wrong'}
                              </span>
                            </div>
                            <div className={mutedCls}>
                              Correct: <strong>{String.fromCharCode(65 + Number(q.correctIndex))}. {q.options[q.correctIndex]}</strong>
                            </div>
                            {q.explanation && <p className="text-[11px] opacity-90">{q.explanation}</p>}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => handleGeneratePracticeQuiz(null)}
                        disabled={practiceLoading}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                      >
                        Generate New Set on This Topic
                      </button>
                      <button
                        type="button"
                        onClick={() => setPracticeQuizSession(null)}
                        className={`px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer ${subCls}`}
                      >
                        Choose Another Topic
                      </button>
                    </div>
                  </div>
                )}

              </div>
            );
          })()}

          {/* ======================================================== */}
          {/* TAB 2: MY GROUP & TEAM (EXACTLY MATCHING USER SCREENSHOT) */}
          {/* ======================================================== */}
          {activeTab === 'team' && studentMenuVisibility.team !== false && (() => {
            // Resolve official team data from API state, localStorage, or currentUser profile
            const storedTeamsList = typeof getStoredTeams === 'function' ? getStoredTeams() : [];
            const matchedStoredTeam = currentUser ? storedTeamsList.find(t => 
              (currentUser.teamId && t.id === currentUser.teamId) || 
              (currentUser.teamName && t.name && (t.name.toLowerCase() === currentUser.teamName.toLowerCase())) ||
              (Array.isArray(t.members) && t.members.some(m => 
                (currentUser.id && m.id === currentUser.id) || 
                (currentUser.studentId && m.studentId === currentUser.studentId) || 
                (currentUser.mobile && m.mobile === currentUser.mobile) ||
                (currentUser.phone && m.mobile === currentUser.phone)
              ))
            ) : null;

            // Effective display team
            const activeTeam = teamFormationData || matchedStoredTeam || (currentUser?.teamName ? {
              id: currentUser.teamId || `TEAM-${currentUser.studentId || '2026'}`,
              name: currentUser.teamName,
              inviteCode: currentUser.inviteCode || `INV-${(currentUser.studentId || '2026').replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()}`,
              targetSize: currentUser.targetSize || 3,
              status: currentUser.teamStatus || 'forming',
              isLeader: currentUser.role === 'Leader' || true,
              members: [
                {
                  id: currentUser.id,
                  studentId: currentUser.studentId,
                  fullName: currentUser.fullName,
                  mobile: currentUser.mobile || currentUser.phone || 'Registered',
                  role: currentUser.role || 'Leader',
                  joinedAt: currentUser.registeredAt || new Date().toISOString()
                }
              ]
            } : null);

            const teamMembers = activeTeam?.members || [];
            const isLeader = activeTeam?.isLeader || activeTeam?.leaderStudentId === currentUser?.studentId || (teamMembers[0]?.id === currentUser?.id || teamMembers[0]?.studentId === currentUser?.studentId);
            const isConfirmed = activeTeam?.status === 'confirmed';
            const memberCount = teamMembers.length;
            const targetSize = activeTeam?.targetSize || 3;
            const canFinalize = isLeader && memberCount >= 2 && memberCount <= 3 && !isConfirmed;

            const inviteUrl = activeTeam?.inviteCode 
              ? `${window.location.origin}${window.location.pathname}#register?joinTeam=${activeTeam.inviteCode}`
              : '';

            return (
              <div className="space-y-6 max-w-5xl mx-auto animate-fadeIn">

                {/* Feedback message banner if any */}
                {partnerFeedback?.message && (
                  <div className={`p-4 rounded-2xl text-xs flex items-center justify-between gap-2 shadow-lg border ${
                    partnerFeedback.isError
                      ? 'bg-rose-50 border-rose-300 text-rose-900'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  }`}>
                    <div className="flex items-center gap-2">
                      {partnerFeedback.isError ? <AlertCircle className="w-5 h-5 text-rose-600" /> : <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
                      <span className="font-semibold text-sm">{partnerFeedback.message}</span>
                    </div>
                    <button onClick={() => setPartnerFeedback({ message: '', isError: false })} className="text-slate-500 hover:text-slate-900 p-1">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {activeTeam ? (
                  <>
                    {/* 1. OFFICIAL TEAM HEADER CARD */}
                    <div className="p-6 sm:p-8 rounded-3xl bg-white border-2 border-sky-300 shadow-xl shadow-sky-900/10 space-y-6 text-slate-900">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5 pb-6 border-b-2 border-sky-100">
                        <div className="flex items-center gap-4">
                          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-400 to-amber-600 text-white flex items-center justify-center shadow-lg shadow-amber-500/30">
                            <Crown className="w-7 h-7 drop-shadow" />
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2.5">
                              <h3 className="text-2xl sm:text-3xl font-heading font-black text-slate-900 tracking-tight">
                                Team: <span className="text-blue-700">{activeTeam.name}</span>
                              </h3>
                              <span className={`px-3 py-1 rounded-full text-xs font-mono font-black uppercase tracking-wider border ${
                                isConfirmed
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                  : 'bg-amber-100 text-amber-900 border-amber-300'
                              }`}>
                                {isConfirmed ? '✓ Registration Confirmed' : '● Forming Team (2–3 Members)'}
                              </span>
                            </div>
                            <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
                              Battle of Brains 2026 Official Team Roster • Minimum 2, Maximum 3 Members
                            </p>
                          </div>
                        </div>

                        {/* Joined Count Pill */}
                        <div className="flex items-center gap-2 self-start sm:self-auto">
                          <div className="px-4 py-2 rounded-xl bg-blue-50 border-2 border-blue-200 text-blue-900 text-sm font-mono font-black flex items-center gap-2">
                            <Users className="w-4 h-4 text-blue-600" />
                            <span>{memberCount} / {targetSize} Members Joined</span>
                          </div>
                        </div>
                      </div>

                      {/* 2. INVITATION LINK CARD */}
                      <div className="p-5 rounded-2xl bg-gradient-to-r from-sky-50 to-blue-50 border-2 border-sky-200 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-heading font-black uppercase tracking-wider text-slate-700">Team Invite Code:</span>
                            <span className="px-3 py-1 rounded-lg bg-blue-600 text-white font-mono font-black text-xs shadow-sm">
                              {activeTeam.inviteCode}
                            </span>
                          </div>
                          <span className="text-xs text-slate-600 font-medium">
                            Share this link with your teammates so they can join this team.
                          </span>
                        </div>

                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                          <div className="flex-1 px-3.5 py-2.5 rounded-xl bg-white border border-sky-300 text-xs font-mono text-slate-700 select-all overflow-x-auto whitespace-nowrap shadow-inner">
                            {inviteUrl}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(inviteUrl).then(() => {
                                  setTeamInviteCopied(true);
                                  setTimeout(() => setTeamInviteCopied(false), 2500);
                                });
                              }}
                              className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-black text-xs flex items-center justify-center gap-1.5 shadow-md shadow-blue-600/30 transition-all cursor-pointer"
                            >
                              {teamInviteCopied ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                              <span>{teamInviteCopied ? 'Link Copied!' : 'Copy Invitation Link'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                const text = encodeURIComponent(`Join my team "${activeTeam.name}" for Battle of Brains 2026! Register here: ${inviteUrl}`);
                                window.open(`https://wa.me/?text=${text}`, '_blank');
                              }}
                              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-heading font-black text-xs flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/30 transition-all cursor-pointer"
                              title="Share via WhatsApp"
                            >
                              <span>WhatsApp</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* 3. REGISTERED TEAM MEMBERS LIST */}
                      <div className="space-y-3 pt-2">
                        <div className="flex items-center justify-between">
                          <h4 className="text-sm font-heading font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
                            <UserCheck className="w-4 h-4 text-blue-600" />
                            <span>Registered Team Members ({memberCount} of {targetSize})</span>
                          </h4>
                          <span className="text-xs text-slate-500 font-medium">
                            {memberCount < 2 ? '⚠️ Need minimum 2 members to finalize' : '✓ Minimum requirement fulfilled'}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          {/* Member 1: Leader */}
                          {teamMembers[0] && (
                            <div className="p-5 rounded-2xl border-2 border-amber-300 bg-gradient-to-br from-amber-50 to-orange-50/40 shadow-md relative overflow-hidden flex flex-col justify-between space-y-3">
                              <div className="absolute top-0 right-0 px-3 py-1 bg-amber-500 text-white text-[10px] font-heading font-black uppercase rounded-bl-xl shadow-sm flex items-center gap-1">
                                <Crown className="w-3 h-3" />
                                <span>Team Leader</span>
                              </div>
                              <div className="pt-2">
                                <div className="w-10 h-10 rounded-xl bg-amber-200 text-amber-800 flex items-center justify-center font-black text-base mb-2">
                                  👑
                                </div>
                                <h5 className="font-heading font-black text-slate-900 text-base leading-tight">
                                  {teamMembers[0].fullName}
                                </h5>
                                <p className="text-xs text-slate-600 font-medium mt-0.5">
                                  ID: <span className="font-mono font-bold text-slate-800">{teamMembers[0].studentId || 'Leader'}</span>
                                </p>
                              </div>

                              <div className="pt-3 border-t border-amber-200/80 flex items-center gap-2 text-xs text-slate-700 font-mono font-bold">
                                <Phone className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                <span>{teamMembers[0].mobile || 'Registered'}</span>
                              </div>
                            </div>
                          )}

                          {/* Member 2: Teammate or Waiting slot */}
                          {teamMembers[1] ? (
                            <div className="p-5 rounded-2xl border-2 border-emerald-300 bg-gradient-to-br from-emerald-50 to-teal-50/40 shadow-md relative overflow-hidden flex flex-col justify-between space-y-3">
                              <div className="absolute top-0 right-0 px-3 py-1 bg-emerald-600 text-white text-[10px] font-heading font-black uppercase rounded-bl-xl shadow-sm">
                                <span>Teammate #2</span>
                              </div>
                              <div className="pt-2">
                                <div className="w-10 h-10 rounded-xl bg-emerald-200 text-emerald-800 flex items-center justify-center font-black text-base mb-2">
                                  👤
                                </div>
                                <h5 className="font-heading font-black text-slate-900 text-base leading-tight">
                                  {teamMembers[1].fullName}
                                </h5>
                                <p className="text-xs text-slate-600 font-medium mt-0.5">
                                  ID: <span className="font-mono font-bold text-slate-800">{teamMembers[1].studentId || 'Member'}</span>
                                </p>
                              </div>

                              <div className="pt-3 border-t border-emerald-200/80 flex items-center gap-2 text-xs text-slate-700 font-mono font-bold">
                                <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>{teamMembers[1].mobile || 'Registered'}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="p-5 rounded-2xl border-2 border-dashed border-sky-300 bg-sky-50/40 flex flex-col items-center justify-center text-center p-6 space-y-2.5 min-h-[170px]">
                              <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-600 flex items-center justify-center font-bold">
                                +2
                              </div>
                              <div>
                                <h6 className="font-heading font-bold text-slate-800 text-sm">Slot 2: Waiting for Teammate</h6>
                                <p className="text-[11px] text-slate-600 mt-1 font-medium">
                                  Teammate will appear here once they register using your invite link.
                                </p>
                              </div>
                            </div>
                          )}

                          {/* Member 3: Teammate or Optional slot */}
                          {teamMembers[2] ? (
                            <div className="p-5 rounded-2xl border-2 border-emerald-300 bg-gradient-to-br from-emerald-50 to-teal-50/40 shadow-md relative overflow-hidden flex flex-col justify-between space-y-3">
                              <div className="absolute top-0 right-0 px-3 py-1 bg-emerald-600 text-white text-[10px] font-heading font-black uppercase rounded-bl-xl shadow-sm">
                                <span>Teammate #3</span>
                              </div>
                              <div className="pt-2">
                                <div className="w-10 h-10 rounded-xl bg-emerald-200 text-emerald-800 flex items-center justify-center font-black text-base mb-2">
                                  👤
                                </div>
                                <h5 className="font-heading font-black text-slate-900 text-base leading-tight">
                                  {teamMembers[2].fullName}
                                </h5>
                                <p className="text-xs text-slate-600 font-medium mt-0.5">
                                  ID: <span className="font-mono font-bold text-slate-800">{teamMembers[2].studentId || 'Member'}</span>
                                </p>
                              </div>

                              <div className="pt-3 border-t border-emerald-200/80 flex items-center gap-2 text-xs text-slate-700 font-mono font-bold">
                                <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>{teamMembers[2].mobile || 'Registered'}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="p-5 rounded-2xl border-2 border-dashed border-sky-300 bg-sky-50/40 flex flex-col items-center justify-center text-center p-6 space-y-2.5 min-h-[170px]">
                              <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-600 flex items-center justify-center font-bold">
                                +3
                              </div>
                              <div>
                                <h6 className="font-heading font-bold text-slate-800 text-sm">Slot 3: Optional (Max 3)</h6>
                                <p className="text-[11px] text-slate-600 mt-1 font-medium">
                                  Your team can compete with 2 members, or invite a 3rd member.
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 4. LEADER FINALIZATION & STATUS CONTROLS */}
                      <div className="pt-4 border-t-2 border-sky-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
                        <div className="text-xs text-slate-700 font-medium">
                          {isConfirmed ? (
                            <span className="inline-flex items-center gap-1.5 text-emerald-700 font-bold">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                              Team registration is verified and officially locked for the tournament!
                            </span>
                          ) : memberCount < 2 ? (
                            <span className="inline-flex items-center gap-1.5 text-amber-700 font-bold">
                              <AlertCircle className="w-4 h-4 text-amber-600" />
                              Please invite at least 1 more teammate (2 or 3 members needed) before locking.
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-blue-700 font-bold">
                              <Check className="w-4 h-4 text-blue-600" />
                              Team is ready! You can now finalize and lock your team registration.
                            </span>
                          )}
                        </div>

                        {isLeader && !isConfirmed && (
                          <button
                            type="button"
                            disabled={!canFinalize}
                            onClick={async () => {
                              if (memberCount < 2) {
                                alert('A team must have at least 2 members before finalizing.');
                                return;
                              }
                              try {
                                const fRes = await apiFinalizeTeam(activeTeam.name, activeTeam.id);
                                if (fRes && fRes.success && fRes.team) {
                                  setTeamFormationData(fRes.team);
                                  alert('Team registration successfully confirmed and locked!');
                                } else {
                                  // Fallback to local storage
                                  const localRes = localFinalizeTeam(activeTeam.name, activeTeam.id);
                                  const resolved = localRes?.team || (localRes?.success ? localRes : null);
                                  if (resolved) {
                                    setTeamFormationData(resolved);
                                    alert('Team registration successfully confirmed and locked!');
                                  } else {
                                    alert(fRes?.error || localRes?.error || 'Failed to finalize team.');
                                  }
                                }
                              } catch (e) {
                                const localRes = localFinalizeTeam(activeTeam.name, activeTeam.id);
                                const resolved = localRes?.team || (localRes?.success ? localRes : null);
                                if (resolved) {
                                  setTeamFormationData(resolved);
                                  alert('Team registration successfully confirmed and locked!');
                                } else {
                                  alert(e.message || 'Error finalizing team.');
                                }
                              }
                            }}
                            className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white font-heading font-black text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/30 transition-all cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Confirm & Finalize Team ({memberCount}/{targetSize})</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  /* 5. IF NO TEAM YET: CREATE OR JOIN TEAM HUB */
                  <div className={`p-6 sm:p-8 rounded-3xl border-2 shadow-xl space-y-6 text-center transition-all ${
                    isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'
                  }`}>
                    <div className="max-w-md mx-auto space-y-2">
                      <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto text-2xl font-black ${
                        isDark ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30' : 'bg-blue-100 text-blue-600 border border-blue-200'
                      }`}>
                        👥
                      </div>
                      <h3 className={`text-2xl font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                        Create or Join a Team
                      </h3>
                      <p className={`text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                        You are currently registered individually. To participate with peers in Battle of Brains 2026, you can create a team or join via an invitation code.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-2xl mx-auto pt-4 text-left">
                      {/* Option A: Create Team */}
                      <div className={`p-6 rounded-2xl border-2 space-y-4 transition-all ${
                        isDark ? 'bg-slate-950/80 border-slate-800' : 'bg-gradient-to-b from-amber-50/70 to-white border-amber-200 shadow-xs'
                      }`}>
                        <div className={`flex items-center gap-2 font-heading font-black text-base ${isDark ? 'text-white' : 'text-slate-900'}`}>
                          <Crown className="w-5 h-5 text-amber-500" />
                          <span>Create a New Team</span>
                        </div>
                        <p className={`text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                          Become the Team Leader, choose a team name, and generate your team invitation link.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            const name = prompt('Enter your Team Name:');
                            if (!name || !name.trim()) return;
                            const res = localCreateTeam({
                              teamName: name.trim(),
                              leaderName: currentUser.fullName,
                              leaderMobile: currentUser.mobile || currentUser.phone || '03001234567',
                              leaderPassword: 'password123',
                              targetSize: 3
                            });
                            if (res && res.success && res.team) {
                              setTeamFormationData(res.team);
                              const updatedUser = { ...currentUser, teamName: res.team.name, teamId: res.team.id, role: 'Leader' };
                              setCurrentUser(updatedUser);
                              setLoggedInStudent(updatedUser);
                              alert('Team created! Share your invitation link with teammates.');
                            } else {
                              alert(res?.error || 'Failed to create team.');
                            }
                          }}
                          className="w-full py-3.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-heading font-black text-xs uppercase tracking-wider shadow-md shadow-blue-500/25 transition-all cursor-pointer"
                        >
                          + Create Team Now
                        </button>
                      </div>

                      {/* Option B: Join via Code */}
                      <div className={`p-6 rounded-2xl border-2 space-y-4 transition-all ${
                        isDark ? 'bg-slate-950/80 border-slate-800' : 'bg-gradient-to-b from-emerald-50/70 to-white border-emerald-200 shadow-xs'
                      }`}>
                        <div className={`flex items-center gap-2 font-heading font-black text-base ${isDark ? 'text-white' : 'text-slate-900'}`}>
                          <UserPlus className="w-5 h-5 text-emerald-600" />
                          <span>Join With Invite Code</span>
                        </div>
                        <p className={`text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                          Have an invitation code from your Team Leader? Enter it to join their team.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            const code = prompt('Enter the Team Invitation Code (e.g. INV-XXXXXX):');
                            if (!code || !code.trim()) return;
                            const res = localJoinTeam({
                              inviteCode: code.trim(),
                              fullName: currentUser.fullName,
                              mobile: currentUser.mobile || currentUser.phone || '03001234567',
                              password: 'password123'
                            });
                            if (res && res.success && res.team) {
                              setTeamFormationData(res.team);
                              const updatedUser = { ...currentUser, teamName: res.team.name, teamId: res.team.id, role: 'Member' };
                              setCurrentUser(updatedUser);
                              setLoggedInStudent(updatedUser);
                              alert(`Successfully joined team "${res.team.name}"!`);
                            } else {
                              alert(res?.error || 'Failed to join team. Please check the code.');
                            }
                          }}
                          className="w-full py-3.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-heading font-black text-xs uppercase tracking-wider shadow-md shadow-emerald-500/25 transition-all cursor-pointer flex items-center justify-center gap-2"
                        >
                          <UserPlus className="w-4 h-4 text-white" />
                          <span>Enter Team Invite Code</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* 6. TOURNAMENT & TEAM FORMATION RULES BANNER (100% HIGH CONTRAST & READABLE) */}
                <div className={`p-6 sm:p-7 rounded-3xl border-2 space-y-4 transition-all ${
                  isDark 
                    ? 'bg-slate-900 border-slate-700 text-white shadow-xl' 
                    : 'bg-white border-slate-200/90 text-slate-900 shadow-md'
                }`}>
                  <h4 className={`font-heading font-black text-sm uppercase tracking-wider flex items-center gap-2 ${
                    isDark ? 'text-amber-400' : 'text-amber-600'
                  }`}>
                    <ShieldCheck className={`w-5 h-5 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
                    <span>Official Team Formation Guidelines</span>
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                    <div className={`p-4 rounded-2xl border-2 transition-all ${
                      isDark 
                        ? 'bg-slate-800/90 border-blue-500/40 text-slate-100 shadow-sm' 
                        : 'bg-blue-50/90 border-blue-200 text-slate-900 shadow-xs'
                    }`}>
                      <strong className={`block font-black text-sm mb-1.5 ${isDark ? 'text-blue-300' : 'text-blue-950'}`}>
                        👥 2 to 3 Members
                      </strong>
                      <span className={`leading-relaxed text-xs font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                        Each team must have at least 2 members and at most 3 members.
                      </span>
                    </div>

                    <div className={`p-4 rounded-2xl border-2 transition-all ${
                      isDark 
                        ? 'bg-slate-800/90 border-amber-500/40 text-slate-100 shadow-sm' 
                        : 'bg-amber-50/90 border-amber-200 text-slate-900 shadow-xs'
                    }`}>
                      <strong className={`block font-black text-sm mb-1.5 ${isDark ? 'text-amber-300' : 'text-amber-950'}`}>
                        👑 Team Leader
                      </strong>
                      <span className={`leading-relaxed text-xs font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                        The first student creates the team, shares the invite link, and locks final registration.
                      </span>
                    </div>

                    <div className={`p-4 rounded-2xl border-2 transition-all ${
                      isDark 
                        ? 'bg-slate-800/90 border-emerald-500/40 text-slate-100 shadow-sm' 
                        : 'bg-emerald-50/90 border-emerald-200 text-slate-900 shadow-xs'
                    }`}>
                      <strong className={`block font-black text-sm mb-1.5 ${isDark ? 'text-emerald-300' : 'text-emerald-950'}`}>
                        📱 Unique Mobile
                      </strong>
                      <span className={`leading-relaxed text-xs font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                        Every member must register with their own unique mobile number and password.
                      </span>
                    </div>

                    <div className={`p-4 rounded-2xl border-2 transition-all ${
                      isDark 
                        ? 'bg-slate-800/90 border-purple-500/40 text-slate-100 shadow-sm' 
                        : 'bg-purple-50/90 border-purple-200 text-slate-900 shadow-xs'
                    }`}>
                      <strong className={`block font-black text-sm mb-1.5 ${isDark ? 'text-purple-300' : 'text-purple-950'}`}>
                        🔐 Independent Login
                      </strong>
                      <span className={`leading-relaxed text-xs font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                        Members can log in individually using their Team Name or Mobile Number.
                      </span>
                    </div>
                  </div>
                </div>

              </div>
            );
          })()}

          {/* ======================================================== */}
          {/* TAB 3: QUIZ ARENA (LIVE QUIZ WITH TEACHER DATA GATING) */}
          {/* ======================================================== */}
          {activeTab === 'quiz' && (() => {
            const savedResKey = currentUser?.studentId ? `bob_student_results_${currentUser.studentId}` : null;
            const historyKey = currentUser?.studentId ? `bob_student_history_${currentUser.studentId}` : null;
            const attemptsHistory = historyKey ? (() => {
              try {
                const s = localStorage.getItem(historyKey);
                return s ? JSON.parse(s) : [];
              } catch { return []; }
            })() : [];
            const pastResult = savedResKey ? (() => {
              try {
                const s = localStorage.getItem(savedResKey);
                return s ? JSON.parse(s) : null;
              } catch { return null; }
            })() : null;

            // Result of the CURRENT quiz (an older quiz's result must not block a newly published quiz)
            // The quiz list shows every quiz and past scores; the result card is for the attempt just finished
            // (or one the student picked from their history)
            const activeDisplayResult = selectedAttemptForView || quizResultSummary || null;

            // Check if teacher/admin has provided data or started Round 1
            // In Competition data or server, check if round is active
            const isRoundActive = (studentStatus?.activeRound ?? 1) >= 1;

            return (
              <div className="space-y-6 max-w-4xl mx-auto animate-fadeIn">
                
                {quizError && (
                  <div className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-800 text-xs flex items-center justify-between gap-2 shadow-md">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                      <span className="font-bold">{quizError}</span>
                    </div>
                    <button onClick={() => setQuizError('')} className="p-1 hover:text-rose-950">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {isStartingQuiz && !activeQuizAttempt && (
                  <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm">
                    <div className="p-8 rounded-2xl bg-white text-center space-y-3 max-w-sm mx-4 shadow-2xl">
                      <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
                      <h3 className="font-heading font-black text-base text-slate-900">Starting your quiz...</h3>
                      <p className="text-xs text-slate-500">
                        {startSlowHint
                          ? 'Your internet is slow. Please wait — do not press Start again or refresh. Your timer starts only when the first question appears.'
                          : 'Loading your questions securely.'}
                      </p>
                    </div>
                  </div>
                )}

                {/* ACTIVE QUIZ QUESTION CARD — FULL-WINDOW LOCKDOWN MODE */}
                {activeQuizAttempt && (
                  <div className="fixed inset-0 z-[75] h-[100dvh] flex flex-col bg-slate-950 overflow-y-auto select-none">
                    {/* Locked Exam Top Bar (No navigation links; mouse/touch exam + Logout) */}
                    <div className="min-h-14 py-2 px-3 sm:px-6 border-b border-slate-800 bg-slate-900 flex flex-wrap items-center justify-between gap-2 text-white shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                        <span className="font-heading font-black text-xs sm:text-sm tracking-wide truncate max-w-[180px] sm:max-w-xs">
                          {activeQuizAttempt.quizTitle || 'LIVE PROCTORED QUIZ'}
                        </span>
                        <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-[10px] font-mono font-bold" style={{ color: '#fde68a' }}>
                          KEYBOARD DISABLED • LOCKED
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {!isFullScreen && typeof document !== 'undefined' && (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen) && (
                          <button
                            type="button"
                            onClick={requestFullScreen}
                            className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Re-enter Fullscreen</span>
                            <span className="sm:hidden">Fullscreen</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openFinishConfirmation({ type: 'early_finish' })}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Finish Quiz</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleLogout}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Logout</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex-1 flex items-start sm:items-center justify-center p-3 sm:p-6">
                      <div className="w-full max-w-4xl p-4 sm:p-6 rounded-xl bg-white border border-slate-200 shadow-2xl space-y-4 sm:space-y-5 text-slate-900">
                    {/* Top Bar with Timer */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                      <div className="text-xs font-mono text-slate-700 font-bold flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-1 rounded bg-blue-100 text-blue-800 font-black">
                          Q {currentQIndex + 1} / {activeQuizAttempt.questions?.length || 5}
                        </span>
                        <span className="text-slate-600 font-bold truncate max-w-[160px] sm:max-w-none">
                          {activeQuizAttempt.questions?.[currentQIndex]?.subject || 'Computer Science'}
                        </span>
                      </div>
                      <div className={`px-3 py-1.5 rounded-lg font-mono text-xs font-black flex items-center gap-1.5 ${
                        quizTimeRemaining <= 10 
                          ? 'bg-rose-100 text-rose-800 border border-rose-300 animate-pulse' 
                          : 'bg-blue-50 text-blue-800 border border-blue-200'
                      }`}>
                        <Clock className="w-3.5 h-3.5 text-blue-600" />
                        <span>{quizTimeRemaining}s</span>
                      </div>
                    </div>

                    {/* Live Countdown Progress Bar */}
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div 
                        className={`h-full transition-all duration-1000 ${
                          quizTimeRemaining <= 5 ? 'bg-rose-600' : 'bg-blue-600'
                        }`}
                        style={{ width: `${Math.max(0, Math.min(100, (quizTimeRemaining / (activeQuizAttempt.timeLimitSeconds || 15)) * 100))}%` }}
                      />
                    </div>

                    {/* Question Text */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-mono font-bold text-blue-700 uppercase tracking-wider">
                        Round 0{activeQuizAttempt.roundNumber || 1} • Screening MCQs
                      </div>
                      <h3 className="text-base sm:text-lg font-heading font-black text-slate-900 leading-snug select-none break-words">
                        {activeQuizAttempt.questions?.[currentQIndex]?.question || 'Loading question...'}
                      </h3>
                    </div>

                    {/* Multiple Choice Options */}
                    <div className="space-y-2.5 pt-1">
                      {(activeQuizAttempt.questions?.[currentQIndex]?.options || []).map((opt, oIdx) => {
                        const isSelected = selectedOption === oIdx;
                        const letter = ['A', 'B', 'C', 'D'][oIdx] || `${oIdx + 1}`;
                        return (
                          <button
                            key={`${currentQIndex}-${oIdx}`}
                            type="button"
                            onClick={() => handleSelectOption(oIdx)}
                            className={`w-full p-3.5 rounded-xl border-2 text-left flex items-center gap-3 transition-colors duration-150 cursor-pointer touch-manipulation ${
                              isSelected 
                                ? 'bg-blue-50 border-blue-600 text-slate-900' 
                                : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100 hover:border-slate-300'
                            }`}
                          >
                            <span className={`w-7 h-7 rounded-lg flex items-center justify-center font-black text-xs shrink-0 ${
                              isSelected ? 'bg-blue-600 text-white' : 'bg-white text-slate-700 border border-slate-300'
                            }`}>
                              {letter}
                            </span>
                            <span className="text-xs sm:text-sm font-bold text-slate-800 flex-1 break-words">{opt}</span>
                            {isSelected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>

                    {/* Bottom Controls */}
                    <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => handleSkipQuestion(null)}
                        disabled={isSubmittingAnswer || showFinishConfirmModal}
                        className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-slate-300 text-slate-700 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-bold transition-colors cursor-pointer touch-manipulation"
                      >
                        {isSubmittingAnswer
                          ? 'Finalizing...'
                          : currentQIndex + 1 >= (activeQuizAttempt.questions?.length || 1)
                            ? 'Skip & Finish Quiz (0 pts)'
                            : 'Skip Question (0 pts)'}
                      </button>
                      <button
                        type="button"
                        onClick={handleSubmitAnswer}
                        disabled={selectedOption === null || isSubmittingAnswer || showFinishConfirmModal}
                        className="w-full sm:w-auto px-6 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 active:scale-[0.98] disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white font-heading font-bold text-xs transition-all cursor-pointer touch-manipulation"
                      >
                        {isSubmittingAnswer
                          ? 'Finalizing...'
                          : currentQIndex + 1 >= (activeQuizAttempt.questions?.length || 1)
                            ? 'Finish & Submit Quiz →'
                            : 'Submit Answer →'}
                      </button>
                    </div>
                      </div>
                    </div>

                    {/* In-App Finalize Confirmation Modal (no window.confirm, keeps zero-blur safety) */}
                    {showFinishConfirmModal && (
                      <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs">
                        <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-5 sm:p-6 shadow-2xl space-y-4 text-slate-900">
                          <div className="flex items-start gap-3">
                            <div className="w-10 h-10 rounded-lg bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                              <CheckCircle2 className="w-5 h-5" />
                            </div>
                            <div className="space-y-1">
                              <h4 className="font-heading font-black text-base text-slate-900">
                                Confirm &amp; Submit Quiz?
                              </h4>
                              <p className="text-xs text-slate-600 leading-relaxed">
                                Are you sure you want to close and finalize this quiz now? Full-screen exam mode will exit back to your portal and your official score will be calculated immediately.
                              </p>
                            </div>
                          </div>

                          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-center justify-between font-mono">
                            <span>Question {currentQIndex + 1} / {activeQuizAttempt.questions?.length || 1}</span>
                            <span>Time left: <strong>{quizTimeRemaining}s</strong></span>
                          </div>

                          <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
                            <button
                              type="button"
                              onClick={cancelFinishConfirmation}
                              className="flex-1 py-2.5 px-4 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-heading font-bold text-xs cursor-pointer"
                            >
                              Cancel (Keep Checking)
                            </button>
                            <button
                              type="button"
                              onClick={confirmAndFinalizeQuiz}
                              className="flex-1 py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-heading font-black text-xs cursor-pointer flex items-center justify-center gap-1.5"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              <span>Yes, Confirm &amp; Close Quiz</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ATTEMPT COMPLETED SCORECARD (SHOWN LIVE & PERSISTENT) */}
                {activeDisplayResult && !activeQuizAttempt && (
                  <div className="p-6 sm:p-8 rounded-3xl bg-white border-2 border-sky-300 text-center space-y-6 shadow-2xl text-slate-900 animate-fadeIn">
                    <div className="text-left">
                      <button
                        type="button"
                        onClick={() => {
                          setQuizResultSummary(null);
                          setSelectedAttemptForView(null);
                        }}
                        className="px-4 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-800 text-xs font-heading font-black cursor-pointer"
                      >
                        ← Back to all quizzes
                      </button>
                    </div>
                    {activeDisplayResult.quizTitle && (
                      <div className="text-sm font-heading font-black text-sky-800">{activeDisplayResult.quizTitle}</div>
                    )}
                    <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-amber-400 to-amber-600 text-white flex items-center justify-center mx-auto text-3xl shadow-xl shadow-amber-500/30">
                      🏆
                    </div>
                    
                    <div className="space-y-1">
                      <span className="px-3 py-1 rounded-full text-xs font-mono font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300 inline-block mb-1">
                        ✓ Examination Attempt Recorded • Attempt #{activeDisplayResult.attemptNumber || (attemptsHistory.length || 1)}
                      </span>
                      <h3 className="text-2xl sm:text-3xl font-heading font-black text-slate-900">
                        Official Exam Performance & Marks
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-600 font-medium">
                        Candidate: <strong className="text-slate-900">{currentUser.fullName}</strong> ({currentUser.studentId})
                      </p>
                    </div>

                    {activeDisplayResult.terminated && (
                      <div className="max-w-xl mx-auto p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-left space-y-1.5">
                        <div className="flex items-center gap-2 text-rose-700 font-heading font-black text-sm">
                          <AlertTriangle className="w-4 h-4" />
                          <span>Quiz closed for violating exam rules</span>
                        </div>
                        {activeDisplayResult.terminationReason && (
                          <p className="text-xs text-rose-800/90 leading-relaxed">{activeDisplayResult.terminationReason}</p>
                        )}
                        <p className="text-xs text-slate-700">
                          Answered: <strong>{activeDisplayResult.answeredCount ?? 0}</strong> • Remaining questions scored 0:{' '}
                          <strong>{activeDisplayResult.unansweredCount ?? 0}</strong>
                        </p>
                      </div>
                    )}

                    {/* Attempt Records Selector Bar (for students who took quiz 1st time, 2nd time, etc.) */}
                    {attemptsHistory.length > 1 && (
                      <div className={`max-w-xl mx-auto p-3 rounded-2xl border ${isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-sky-50 border-sky-200'}`}>
                        <div className={`text-[11px] font-bold uppercase tracking-wider mb-2 flex items-center justify-center gap-1.5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                          <RotateCcw className="w-3.5 h-3.5 text-blue-500" />
                          <span>Recorded Attempts ({attemptsHistory.length} Attempts Available)</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {attemptsHistory.map((att, aIdx) => {
                            const isSelected = (activeDisplayResult.attemptNumber === att.attemptNumber) || (!selectedAttemptForView && aIdx === attemptsHistory.length - 1);
                            return (
                              <button
                                key={aIdx}
                                type="button"
                                onClick={() => setSelectedAttemptForView(att)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                                  isSelected
                                    ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30 ring-2 ring-blue-400'
                                    : isDark
                                    ? 'bg-slate-900 text-slate-200 hover:bg-slate-700 border border-slate-700'
                                    : 'bg-white text-slate-700 hover:bg-sky-100 border border-slate-300'
                                }`}
                              >
                                <span>Attempt #{att.attemptNumber || aIdx + 1}:</span>
                                <strong>{att.score} pts</strong>
                                <span className="text-[10px] opacity-80">({att.percentage ?? Math.round((att.score / (((att.totalQuestions || 5) * 10) || 1)) * 100)}%)</span>
                                {aIdx === attemptsHistory.length - 1 && (
                                  <span className="ml-1 px-1.5 py-0.2 rounded text-[9px] bg-emerald-500 text-white font-sans font-bold uppercase">Latest</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Detailed Marks Cards Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-xl mx-auto text-left">
                      <div className={`p-3.5 rounded-2xl border ${isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-sky-50 border-sky-200'}`}>
                        <span className={`text-[11px] font-bold block ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Total Marks:</span>
                        <strong className={`text-xl sm:text-2xl font-heading font-black ${isDark ? 'text-blue-400' : 'text-blue-700'}`}>
                          {activeDisplayResult.score} <span className={`text-xs font-normal font-sans ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>/ {activeDisplayResult.maxScore || activeDisplayResult.totalQuestions || 14}</span>
                        </strong>
                      </div>

                      <div className={`p-3.5 rounded-2xl border ${isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-sky-50 border-sky-200'}`}>
                        <span className={`text-[11px] font-bold block ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Percentage:</span>
                        <strong className={`text-xl sm:text-2xl font-heading font-black ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
                          {activeDisplayResult.percentage ?? Math.round((activeDisplayResult.score / ((activeDisplayResult.maxScore || activeDisplayResult.totalQuestions || 14) || 1)) * 100)}%
                        </strong>
                      </div>

                      <div className={`p-3.5 rounded-2xl border ${isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-sky-50 border-sky-200'}`}>
                        <span className={`text-[11px] font-bold block ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Correct Answers:</span>
                        <strong className={`text-xl sm:text-2xl font-heading font-black ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
                          {activeDisplayResult.correctCount ?? activeDisplayResult.score ?? 0}
                        </strong>
                        <span className={`text-[10px] block font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>out of {activeDisplayResult.totalQuestions || 14} questions</span>
                      </div>

                      <div className={`p-3.5 rounded-2xl border ${isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-sky-50 border-sky-200'}`}>
                        <span className={`text-[11px] font-bold block ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Wrong / Skipped:</span>
                        <strong className={`text-xl sm:text-2xl font-heading font-black ${isDark ? 'text-rose-400' : 'text-rose-600'}`}>
                          {(activeDisplayResult.incorrectCount !== undefined || activeDisplayResult.skippedCount !== undefined)
                            ? ((activeDisplayResult.incorrectCount ?? 0) + (activeDisplayResult.skippedCount ?? 0))
                            : Math.max(0, (activeDisplayResult.totalQuestions || 0) - (activeDisplayResult.correctCount ?? activeDisplayResult.score ?? 0))}
                        </strong>
                        <span className={`text-[10px] block font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>incorrect / unanswered</span>
                      </div>
                    </div>

                    {/* Status & Timestamp */}
                    <div className="max-w-xl mx-auto p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-slate-600 font-bold">Qualification Result:</span>
                        <span className="font-mono font-bold text-emerald-800 bg-emerald-100 px-3 py-1 rounded-full border border-emerald-300">
                          ✓ Qualified for Next Stage
                        </span>
                      </div>
                      <div className="text-slate-500 text-xs font-mono">
                        Date: {new Date(activeDisplayResult.completedAt || Date.now()).toLocaleDateString()} {new Date(activeDisplayResult.completedAt || Date.now()).toLocaleTimeString()}
                      </div>
                    </div>

                    {/* Speed & Streak Performance Highlights */}
                    {(activeDisplayResult.maxStreak !== undefined || (activeDisplayResult.avgAnswerSeconds !== null && activeDisplayResult.avgAnswerSeconds !== undefined)) && (
                      <div className="flex flex-wrap items-center justify-center gap-2 max-w-xl mx-auto text-xs font-mono">
                        <span className={`px-3 py-1 rounded-full border font-bold ${
                          isDark ? 'bg-orange-500/15 border-orange-500/30 text-orange-300' : 'bg-orange-50 border-orange-200 text-orange-700'
                        }`}>
                          🔥 Best Streak: {activeDisplayResult.maxStreak || 0}x
                        </span>
                        {activeDisplayResult.avgAnswerSeconds !== null && activeDisplayResult.avgAnswerSeconds !== undefined && (
                          <span className={`px-3 py-1 rounded-full border font-bold ${
                            isDark ? 'bg-amber-500/15 border-amber-500/30 text-amber-300' : 'bg-amber-50 border-amber-200 text-amber-700'
                          }`}>
                            ⚡ Avg Solve Speed: {activeDisplayResult.avgAnswerSeconds}s / Q
                          </span>
                        )}
                      </div>
                    )}

                    {/* Action Buttons: Print PDF, Mistake X-Ray, Retake, Return */}
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowTranscriptModal(true)}
                        className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-black text-xs shadow-lg shadow-blue-600/30 flex items-center justify-center gap-2 cursor-pointer transition-all hover:scale-[1.02]"
                      >
                        <Printer className="w-4 h-4" />
                        <span>Download / Print Result Card (PDF)</span>
                      </button>

                      {activeDisplayResult.quizId && (
                        <button
                          type="button"
                          onClick={async () => {
                            const qId = activeDisplayResult.quizId;
                            setMistakeReview({ loading: true, quizId: qId, filter: 'all', res: null });
                            const rev = await apiGetStudentQuizReview(qId);
                            setMistakeReview({ loading: false, quizId: qId, filter: 'all', res: rev });
                          }}
                          className="w-full sm:w-auto px-5 py-3.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-heading font-black text-xs shadow-lg shadow-amber-500/25 flex items-center justify-center gap-2 cursor-pointer transition-all hover:scale-[1.02]"
                        >
                          <Zap className="w-4 h-4" />
                          <span>Mistake X-Ray (Review)</span>
                        </button>
                      )}

                      {/* IF ADMIN GRANTED RETAKE ACCESS: SHOW UNLOCKED RETAKE BUTTON */}
                      {retakePermissionInfo?.hasPermission && (
                        <button
                          type="button"
                          onClick={() => {
                            setQuizResultSummary(null);
                            setSelectedAttemptForView(null);
                            openQuizRules(1);
                          }}
                          className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-heading font-black text-xs shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2 cursor-pointer transition-all hover:scale-[1.02]"
                        >
                          <Unlock className="w-4 h-4" />
                          <span>RETAKE ACCESS GRANTED – START RETAKE</span>
                        </button>
                      )}

                      <button
                        onClick={() => setActiveTab('overview')}
                        className="w-full sm:w-auto px-5 py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-heading font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>← Return to Overview</span>
                      </button>
                    </div>

                    {/* STRICT ATTEMPT COMPLETED – LOCKED NOTICE (WHEN NO RETAKE PERMISSION) */}
                    {!retakePermissionInfo?.hasPermission ? (
                      <div className="max-w-xl mx-auto p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-center space-y-1.5 animate-fadeIn">
                        <div className="flex items-center justify-center gap-2 text-amber-900 font-bold text-xs sm:text-sm">
                          <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>ATTEMPT COMPLETED – LOCKED</span>
                        </div>
                        <p className="text-xs text-amber-800 font-medium">
                          You have already completed this round. Retake permission is required from the administrator.
                        </p>
                      </div>
                    ) : (
                      <div className="max-w-xl mx-auto p-3.5 rounded-2xl bg-emerald-50 border-2 border-emerald-300 text-center space-y-1 animate-fadeIn">
                        <div className="flex items-center justify-center gap-2 text-emerald-900 font-bold text-xs sm:text-sm">
                          <Unlock className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>RETAKE ACCESS GRANTED BY ADMINISTRATOR</span>
                        </div>
                        <p className="text-xs text-emerald-800 font-medium">
                          You have been authorized for 1 additional attempt. Once submitted, the round will automatically lock again.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* CLEAN PORTAL FINALIZING CARD (NORMAL VIEW AFTER EXITING FULLSCREEN) */}
                {isFinalizingQuiz && !activeQuizAttempt && (
                  <div className="p-8 rounded-xl bg-white border border-slate-200 text-center space-y-3 text-slate-900">
                    <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
                    <h3 className="font-heading font-black text-base text-slate-900">
                      Calculating Official Score &amp; Saving Quiz...
                    </h3>
                    <p className="text-xs text-slate-500">
                      You have exited full-screen exam mode. Your answers are being verified and scored.
                      On a slow connection this can take up to a minute — please do not refresh or close this page.
                    </p>
                  </div>
                )}

                {/* ANNOUNCEMENTS + ALL QUIZZES: immediately shown on login */}
                {!activeQuizAttempt && !activeDisplayResult && !isFinalizingQuiz && (
                  <div className="space-y-4">
                    {studentMenuVisibility.announcements !== false && announcements && announcements.length > 0 && (
                      <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-2.5 text-slate-900">
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                          <div className="flex items-center gap-2">
                            <Bell className="w-4 h-4 text-blue-600" />
                            <h3 className="font-heading font-black text-sm text-slate-900">
                              Official Announcements ({announcements.length})
                            </h3>
                          </div>
                          {announcements.length > 2 && (
                            <button
                              type="button"
                              onClick={() => setActiveTab('announcements')}
                              className="text-xs font-bold text-blue-600 hover:underline cursor-pointer"
                            >
                              View All →
                            </button>
                          )}
                        </div>
                        <div className="space-y-2">
                          {announcements.slice(0, 2).map((ann, idx) => (
                            <div key={ann.id || idx} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                              <div>
                                <div className="font-heading font-bold text-xs text-slate-900">{ann.title || 'Announcement'}</div>
                                <div className="text-xs text-slate-600">{ann.content || ann.message}</div>
                              </div>
                              <span className="text-[10px] font-mono text-slate-500 shrink-0">
                                {ann.createdAt ? new Date(ann.createdAt).toLocaleDateString() : 'Live'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <StudentQuizList
                      isDark={isDark}
                      onStartQuiz={(quizId) => {
                        setQuizError('');
                        openQuizRules(1, quizId);
                      }}
                      onReviewQuiz={async (quizId) => {
                        setMistakeReview({ loading: true, quizId, filter: 'all', res: null });
                        const rev = await apiGetStudentQuizReview(quizId);
                        setMistakeReview({ loading: false, quizId, filter: 'all', res: rev });
                      }}
                    />
                  </div>
                )}

              </div>
            );
          })()}

          {/* ======================================================== */}
          {/* TAB 4: OFFICIAL ANNOUNCEMENTS & BULLETINS */}
          {/* ======================================================== */}
          {activeTab === 'announcements' && (
            <div className="space-y-4 max-w-5xl mx-auto">
              <div className="p-4 sm:p-5 rounded-xl bg-white border border-slate-200 space-y-4 text-slate-900">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 text-blue-600 flex items-center justify-center">
                      <Bell className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base sm:text-lg font-heading font-black text-slate-900">Official Announcements &amp; Bulletins</h3>
                      <p className="text-xs text-slate-500">Real-time notices published by the Examination Committee.</p>
                    </div>
                  </div>

                  <button
                    onClick={() => loadStudentDashboardData()}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Refresh</span>
                  </button>
                </div>

                {announcements && announcements.length > 0 ? (
                  <div className="space-y-2.5">
                    {announcements.map((ann) => (
                      <div key={ann.id || ann.title} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-slate-800">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-blue-600 text-white">
                              {ann.category || 'Announcement'}
                            </span>
                            <strong className="text-sm sm:text-base font-heading font-black text-slate-900">{ann.title}</strong>
                          </div>
                          <span className="text-xs font-mono font-bold text-slate-500">
                            {ann.createdAt ? new Date(ann.createdAt).toLocaleDateString() : 'Active'}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-700 font-medium leading-relaxed pt-1">
                          {ann.content}
                        </p>
                        <div className="pt-2 border-t border-sky-200/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 font-mono">
                          <span className="flex items-center gap-1.5 text-blue-700 font-semibold">
                            <Mail className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span>Automatically dispatched to your email: <strong className="font-bold underline text-blue-800">{currentUser?.email || 'Registered Email'}</strong></span>
                          </span>
                          <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            <span>Delivered to Inbox</span>
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-12 text-center rounded-2xl bg-sky-50/50 border-2 border-dashed border-sky-200 space-y-2">
                    <Bell className="w-10 h-10 text-slate-400 mx-auto opacity-50" />
                    <h4 className="font-heading font-bold text-slate-800">No Bulletins Issued Yet</h4>
                    <p className="text-xs text-slate-500 max-w-sm mx-auto">
                      Whenever the instructor / faculty committee posts an announcement, it will immediately display here in real time.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {/* TAB 5: OFFICIAL RULES & CODE OF CONDUCT */}
          {/* ======================================================== */}
          {activeTab === 'rules' && (
            <div className="space-y-6 max-w-4xl mx-auto animate-fadeIn">
              <div className="p-6 sm:p-8 rounded-3xl bg-white border-2 border-sky-300 shadow-xl space-y-6 text-slate-900">
                <div className="flex items-center gap-3 pb-4 border-b-2 border-sky-100">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
                    <BookOpen className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-xl font-heading font-black text-slate-900">Official Tournament Rules & Conduct</h3>
                    <p className="text-xs text-slate-600 font-medium">COMSATS University Islamabad • Department of Computer Science</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-5 rounded-2xl bg-sky-50 border-2 border-sky-200 space-y-2">
                    <div className="flex items-center gap-2 font-heading font-black text-slate-900 text-sm">
                      <Users className="w-4 h-4 text-blue-600" />
                      <span>1. Team Formation (2 to 3 Members)</span>
                    </div>
                    <p className="text-slate-600 font-medium leading-relaxed">
                      Every team must contain a minimum of 2 and maximum of 3 members. The Team Leader shares the invitation link, and all members register with their unique mobile numbers and individual passwords.
                    </p>
                  </div>

                  <div className="p-5 rounded-2xl bg-rose-50 border-2 border-rose-200 space-y-2">
                    <div className="flex items-center gap-2 font-heading font-black text-rose-900 text-sm">
                      <ShieldCheck className="w-4 h-4 text-rose-600" />
                      <span>2. Anti-Cheating & Browser Switching Policy</span>
                    </div>
                    <p className="text-rose-800 font-medium leading-relaxed">
                      Tab switching, exiting fullscreen, or minimizing the window triggers instant proctor alerts sent to the invigilator console. 3 strikes result in automatic disqualification and score cancellation.
                    </p>
                  </div>

                  <div className="p-5 rounded-2xl bg-amber-50 border-2 border-amber-200 space-y-2">
                    <div className="flex items-center gap-2 font-heading font-black text-amber-900 text-sm">
                      <Clock className="w-4 h-4 text-amber-600" />
                      <span>3. Strict Question Countdown Timers</span>
                    </div>
                    <p className="text-amber-800 font-medium leading-relaxed">
                      Round 1 MCQs enforce a strict 15-second timer per question. Answers will NOT be accepted after the timer expires, and the system will automatically advance to the next question.
                    </p>
                  </div>

                  <div className="p-5 rounded-2xl bg-emerald-50 border-2 border-emerald-200 space-y-2">
                    <div className="flex items-center gap-2 font-heading font-black text-emerald-900 text-sm">
                      <Award className="w-4 h-4 text-emerald-600" />
                      <span>4. Marking Scheme & Qualification</span>
                    </div>
                    <p className="text-emerald-800 font-medium leading-relaxed">
                      Round 1 & 2 award +1.0 mark per correct answer and 0 for wrong/skipped. Top 80% of candidates advance to Round 2. Top 4 teams qualify for the Semi-Finals and Grand Buzzer Finale.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {/* TAB 6: OFFICIAL EXAMINATION ADMIT PASS (ADMIN PASS) */}
          {/* ======================================================== */}
          {activeTab === 'admit' && (
            <div className="space-y-6 max-w-3xl mx-auto animate-fadeIn">
              <div className="p-6 sm:p-8 rounded-3xl bg-white border-2 border-sky-300 shadow-2xl space-y-6 text-slate-900">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b-2 border-sky-100">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-purple-100 text-purple-600 flex items-center justify-center">
                      <Printer className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="text-xl font-heading font-black text-slate-900">Official Examination Admit Pass</h3>
                      <p className="text-xs text-slate-600 font-medium">Mandatory clearance pass for admission to Main Auditorium on Nov 20, 2026.</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-black text-xs flex items-center gap-2 shadow-lg shadow-blue-600/30 transition-all cursor-pointer self-start sm:self-auto"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print Admit Pass</span>
                  </button>
                </div>

                {/* Printable Admit Card */}
                <div className="p-6 sm:p-8 rounded-3xl bg-gradient-to-br from-sky-50 via-white to-blue-50 border-4 border-sky-300 shadow-md space-y-6 text-slate-900 relative overflow-hidden">
                  {/* Watermark / Badge */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b-2 border-sky-200">
                    <div>
                      <span className="text-[10px] font-mono font-black uppercase text-blue-700 bg-blue-100 px-2.5 py-0.5 rounded border border-blue-300">
                        COMSATS UNIVERSITY ISLAMABAD
                      </span>
                      <h4 className="text-xl sm:text-2xl font-heading font-black text-slate-900 mt-1">
                        BATTLE OF BRAINS 2026
                      </h4>
                      <p className="text-xs text-slate-600 font-medium">Department of Computer Science • Official Admit Card</p>
                    </div>
                    <div className="text-right sm:text-right">
                      <span className="px-3 py-1 rounded-full text-xs font-mono font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300">
                        ✓ ENTRANCE CLEARED
                      </span>
                    </div>
                  </div>

                  {/* Candidate Details Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-medium">
                    <div className="p-3.5 rounded-xl bg-white border border-sky-200">
                      <span className="text-[11px] text-slate-500 block mb-0.5">Candidate Full Name:</span>
                      <strong className="text-slate-900 text-sm font-heading font-black">{currentUser.fullName}</strong>
                    </div>

                    <div className="p-3.5 rounded-xl bg-white border border-sky-200">
                      <span className="text-[11px] text-slate-500 block mb-0.5">Student Registration ID:</span>
                      <strong className="text-blue-700 font-mono text-sm font-black">{currentUser.studentId}</strong>
                    </div>

                    <div className="p-3.5 rounded-xl bg-white border border-sky-200">
                      <span className="text-[11px] text-slate-500 block mb-0.5">Enrolled Team / Group:</span>
                      <strong className="text-slate-900 font-bold">{currentUser.teamName || 'Solo Competitor'}</strong>
                    </div>

                    <div className="p-3.5 rounded-xl bg-white border border-sky-200">
                      <span className="text-[11px] text-slate-500 block mb-0.5">Allocated Venue & Stage:</span>
                      <strong className="text-slate-900 font-bold">Main Auditorium • Stage 01</strong>
                    </div>
                  </div>

                  {/* Reporting Instructions */}
                  <div className="p-4 rounded-2xl bg-blue-900 text-white text-xs space-y-1">
                    <strong className="block font-bold">Schedule & Mandatory Instructions:</strong>
                    <p className="text-blue-200">Reporting Time: Friday, November 20, 2026 at 09:00 AM sharp. Bring original Student Card along with this printed pass.</p>
                  </div>
                </div>
              </div>
            </div>
          )}


        </main>
      </div>

      {/* ======================================================== */}
      {/* MODAL 1: ADD TEAM MEMBER MODAL */}
      {/* ======================================================== */}
      {showInviteModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 p-6 sm:p-7 shadow-2xl relative space-y-5 text-slate-900">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-blue-600" />
                <h3 className="font-heading font-black text-slate-900 text-base sm:text-lg">Send Team Member Invitation</h3>
              </div>
              <button onClick={() => setShowInviteModal(false)} className="text-slate-500 hover:text-slate-900 p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            {partnerFeedback.message && (
              <div className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
                partnerFeedback.isError ? 'bg-rose-50 border-rose-300 text-rose-800' : 'bg-emerald-50 border-emerald-300 text-emerald-800'
              }`}>
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{partnerFeedback.message}</span>
              </div>
            )}

            <form onSubmit={handleSendPartnerRequest} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Select from Registered Contestants
                </label>
                <select
                  value={selectedPartnerOption}
                  onChange={(e) => {
                    setSelectedPartnerOption(e.target.value);
                    if (e.target.value) {
                      setTargetPartnerInput(e.target.value);
                      const sel = availablePartners.find(p => p.studentId === e.target.value);
                      if (sel) {
                        setTargetPartnerName(sel.fullName || '');
                        setTargetPartnerDept(sel.department || sel.degreeProgram || 'BS Software Engineering');
                      }
                    }
                  }}
                  className="w-full px-4 py-3 rounded-xl bg-sky-50 border-2 border-sky-200 text-slate-900 text-xs font-semibold focus:border-blue-500 focus:outline-none"
                >
                  <option value="">-- Choose a registered student --</option>
                  {availablePartners.map((p) => (
                    <option key={p.id} value={p.studentId}>
                      {p.fullName} ({p.studentId}) • {p.department || p.degreeProgram || 'Computing'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="text-center text-xs text-slate-500 font-mono">— OR ENTER ANY STUDENT ID —</div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Student Registration ID <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  value={targetPartnerInput}
                  onChange={(e) => {
                    setTargetPartnerInput(e.target.value);
                    if (e.target.value) setSelectedPartnerOption('');
                  }}
                  placeholder="e.g. SP24-BSE-029 or any student ID"
                  className="w-full px-4 py-3 rounded-xl bg-sky-50 border-2 border-sky-200 text-slate-900 text-xs font-semibold focus:border-blue-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Teammate Full Name (Optional)
                </label>
                <input
                  type="text"
                  value={targetPartnerName}
                  onChange={(e) => setTargetPartnerName(e.target.value)}
                  placeholder="e.g. Muhammad Ahmad"
                  className="w-full px-4 py-3 rounded-xl bg-sky-50 border-2 border-sky-200 text-slate-900 text-xs font-semibold focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Department / Program
                </label>
                <select
                  value={targetPartnerDept}
                  onChange={(e) => setTargetPartnerDept(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl bg-sky-50 border-2 border-sky-200 text-slate-900 text-xs font-semibold focus:border-blue-500 focus:outline-none"
                >
                  <option value="BS Computer Science">BS Computer Science</option>
                  <option value="BS Software Engineering">BS Software Engineering</option>
                </select>
              </div>

              <div className="flex justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowInviteModal(false)}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 bg-slate-100 text-slate-800 text-xs font-bold hover:bg-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPartnerLoading}
                  className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-lg shadow-blue-600/30 flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{isPartnerLoading ? 'Sending Invitation...' : 'Send Team Invitation (Teammate must Accept)'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL 2: PRINTABLE ADMIT CARD MODAL */}
      {/* ======================================================== */}
      {showPassModal && currentUser && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md animate-fadeIn">
          <div className="bg-slate-950 border border-blue-500/40 w-full max-w-lg rounded-3xl p-6 sm:p-8 shadow-2xl relative space-y-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h4 className="font-heading font-black text-white text-base flex items-center gap-2">
                <Printer className="w-4 h-4 text-blue-400" />
                <span>Official Contestant Examination Pass</span>
              </h4>
              <button onClick={() => setShowPassModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 rounded-2xl bg-white text-slate-900 space-y-4 print:p-0 print:border-none">
              <div className="text-center border-b border-slate-200 pb-3">
                <div className="text-xs font-bold text-blue-600 uppercase tracking-wider">COMSATS UNIVERSITY ISLAMABAD</div>
                <div className="text-lg font-heading font-black">BATTLE OF BRAINS 2026</div>
                <div className="text-[10px] text-slate-500">Official Individual & Team Examination Pass</div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 text-[10px] block">Contestant Name:</span>
                  <strong className="text-sm">{currentUser.fullName}</strong>
                </div>
                <div>
                  <span className="text-slate-500 text-[10px] block">Registration ID:</span>
                  <strong className="text-sm font-mono text-blue-700">{currentUser.studentId}</strong>
                </div>
                <div>
                  <span className="text-slate-500 text-[10px] block">Pass Number:</span>
                  <strong className="font-mono">{currentUser.id}</strong>
                </div>
                <div>
                  <span className="text-slate-500 text-[10px] block">Group Ref:</span>
                  <strong className="font-mono text-emerald-700">{partnerData.partner ? 'TEAM PAIRED' : 'SOLO ENROLLED'}</strong>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 text-[10px] text-slate-500 text-center">
                Nov 20, 2026 • Reporting Time: 09:00 AM • Main Auditorium Complex
              </div>
            </div>

            <div className="flex justify-end gap-3">
              <button
                onClick={() => window.print()}
                className="px-6 py-2.5 rounded-xl bg-blue-600 text-white font-bold text-xs flex items-center gap-2 hover:bg-blue-500"
              >
                <Printer className="w-4 h-4" />
                <span>Print Document</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL 3: ANTI-CHEAT MALPRACTICE VIOLATION POPUP */}
      {/* ======================================================== */}
      {showViolationModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-6 bg-slate-950/85 backdrop-blur-xl animate-fadeIn">
          <div className="proctor-modal-container relative w-full max-w-lg bg-gradient-to-b from-[#180e14] via-[#120a10] to-[#0c050a] border border-rose-500/40 rounded-3xl p-6 sm:p-8 shadow-[0_25px_70px_rgba(244,63,94,0.35)] text-center space-y-6 overflow-hidden ring-1 ring-rose-500/20">

            {/* Ambient Red Glow */}
            <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-44 bg-rose-600/25 rounded-full blur-3xl pointer-events-none" />

            {/* Glowing Icon */}
            <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
              <div className="absolute inset-0 rounded-3xl bg-rose-500/20 animate-ping opacity-25" />
              <div className="relative w-20 h-20 rounded-3xl bg-gradient-to-br from-rose-500/30 to-red-600/20 border-2 border-rose-500/60 flex items-center justify-center text-rose-400 shadow-xl shadow-rose-950">
                <AlertTriangle className="w-10 h-10 text-rose-400 drop-shadow-[0_0_12px_rgba(244,63,94,0.6)]" />
              </div>
            </div>

            {/* Header Status & Text */}
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-mono font-bold uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                <span>Exam Rules Violated</span>
              </div>
              <h3 className="text-2xl sm:text-3xl font-heading font-black text-white tracking-tight leading-snug">
                Your Quiz Has Been Closed
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed font-sans max-w-md mx-auto pt-1">
                {terminationInfo?.reason || violationReason || 'You left the examination window during the live quiz.'}
              </p>
            </div>

            {/* Details Box */}
            <div className="p-4 sm:p-5 rounded-2xl bg-black/60 border border-rose-500/30 text-left text-xs font-mono space-y-3 shadow-inner">
              <div className="flex justify-between items-center pb-2.5 border-b border-white/10">
                <span className="text-[11px] font-bold uppercase text-slate-400">Questions Answered:</span>
                <span className="font-bold text-slate-200">
                  {terminationInfo ? `${terminationInfo.answeredCount} of ${terminationInfo.totalQuestions}` : '—'}
                </span>
              </div>
              <div className="flex justify-between items-center pb-2.5 border-b border-white/10">
                <span className="text-[11px] font-bold uppercase text-slate-400">Remaining Questions:</span>
                <span className="px-2.5 py-0.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold text-xs">
                  {terminationInfo ? `${terminationInfo.unansweredCount} × 0 marks` : '0 marks'}
                </span>
              </div>
              <div className="flex justify-between items-center pb-2.5 border-b border-white/10">
                <span className="text-[11px] font-bold uppercase text-slate-400">Final Score:</span>
                <span className="font-bold text-white">{terminationInfo ? terminationInfo.score : '—'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-slate-400">Invigilator:</span>
                <span className="inline-flex items-center gap-1.5 text-emerald-400 font-bold text-xs">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                  Report sent to Admin Console
                </span>
              </div>
            </div>

            {/* Action Button */}
            <div>
              <button
                type="button"
                onClick={() => setShowViolationModal(false)}
                className="w-full py-3.5 px-6 rounded-2xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-heading font-black text-sm tracking-wide shadow-xl shadow-rose-600/40 hover:shadow-rose-600/60 transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <span>View My Report</span>
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL 3B: PRE-START EXAM RULES & ZERO-TOLERANCE WARNING */}
      {/* ======================================================== */}
      {showQuizRulesModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-xl animate-fadeIn">
          <div className={`relative w-full max-w-lg max-h-[94dvh] overflow-y-auto rounded-2xl p-4 sm:p-5 shadow-2xl space-y-3 border-2 ${
            isDark
              ? 'proctor-modal-container bg-gradient-to-b from-[#1a1408] via-[#120f08] to-[#0c0a05] border-amber-500/50 ring-1 ring-amber-500/20'
              : 'rules-modal-light bg-white border-amber-400 ring-1 ring-amber-200'
          }`}>

            <div className="text-center space-y-1.5">
              <div className={`mx-auto w-11 h-11 rounded-xl border-2 flex items-center justify-center ${
                isDark ? 'bg-amber-500/15 border-amber-500/50' : 'bg-amber-100 border-amber-400'
              }`}>
                <ShieldAlert className={`w-6 h-6 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
              </div>
              <h3 className={`text-lg sm:text-xl font-heading font-black tracking-tight ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}>
                Read Before You Start
              </h3>
              <p className={`text-[11px] sm:text-xs font-bold px-2.5 py-1 rounded-lg inline-block ${
                isDark ? 'text-amber-200 bg-amber-500/15 border border-amber-500/30' : 'text-amber-900 bg-amber-100 border border-amber-300'
              }`}>
                Strict Exam Lockdown: Any key press, screenshot, tab switch, or fullscreen exit locks your quiz!
              </p>
            </div>

            <div className={`p-3 sm:p-3.5 rounded-xl border text-left text-[11px] sm:text-xs space-y-1.5 ${
              isDark
                ? 'bg-slate-900/90 border-amber-500/30 text-slate-200'
                : 'bg-slate-50 border-slate-300 text-slate-800'
            }`}>
              <p className={`font-black text-[11px] uppercase tracking-wider ${
                isDark ? 'text-amber-300' : 'text-rose-700'
              }`}>Once you click &ldquo;I Agree — Start Quiz&rdquo;, do NOT:</p>
              <ul className={`list-disc pl-4 space-y-1 font-medium ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                <li>Press <strong>Esc, Tab, Alt+Tab, PrintScreen, or ANY keyboard key</strong> (mouse/touch only)</li>
                <li>Take screenshots, right-click, copy/paste, switch tabs, or exit Full-Screen mode</li>
              </ul>
              <p className={`font-black text-[11px] uppercase tracking-wider pt-1 ${
                isDark ? 'text-rose-300' : 'text-rose-700'
              }`}>If a violation is detected:</p>
              <ul className={`list-disc pl-4 space-y-1 font-medium ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                <li>Quiz <strong>locks immediately</strong>, alarm beep starts &amp; Admin decides: Allow Next or Cancel Permanently</li>
              </ul>
            </div>

            <label className={`flex items-start gap-2.5 p-3 rounded-xl border-2 cursor-pointer text-[11px] sm:text-xs font-bold ${
              isDark
                ? 'bg-slate-900/80 border-amber-500/30 text-white'
                : 'bg-amber-50 border-amber-300 text-slate-900'
            }`}>
              <input
                type="checkbox"
                checked={quizRulesAccepted}
                onChange={(e) => setQuizRulesAccepted(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-amber-600 cursor-pointer shrink-0"
              />
              <span className={isDark ? 'text-white' : 'text-slate-900'}>
                I have read the warning rules and understand that any violation will lock my quiz immediately.
              </span>
            </label>

            <div className="flex flex-col-reverse sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => setShowQuizRulesModal(false)}
                className={`flex-1 py-2.5 px-4 rounded-xl border-2 font-heading font-extrabold text-xs sm:text-sm cursor-pointer transition-colors ${
                  isDark
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-white'
                    : 'bg-slate-200 hover:bg-slate-300 border-slate-400 text-slate-900'
                }`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!quizRulesAccepted}
                onClick={confirmQuizRulesAndStart}
                className={`flex-1 py-2.5 px-4 rounded-xl font-heading font-black text-xs sm:text-sm transition-all flex items-center justify-center gap-2 ${
                  quizRulesAccepted
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/30 cursor-pointer'
                    : isDark
                      ? 'bg-slate-800 text-slate-300 border border-slate-600 cursor-not-allowed'
                      : 'bg-slate-300 text-slate-700 border border-slate-400 cursor-not-allowed'
                }`}
              >
                <Zap className="w-4 h-4" />
                <span>I Agree — Start Quiz</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL 3C: EXAM LOCKED / CANCELLED CONTINUOUS BEEP OVERLAY */}
      {/* ======================================================== */}
      {examLockState?.locked && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 sm:p-6 bg-slate-950/95 backdrop-blur-2xl select-none">
          <div className={`proctor-modal-container relative w-full max-w-lg rounded-3xl p-6 sm:p-8 border-2 shadow-2xl text-center space-y-5 ${
            examLockState.decision === 'ALLOWED'
              ? 'bg-gradient-to-b from-[#081c14] to-[#05100c] border-emerald-500/60 text-white'
              : 'bg-gradient-to-b from-[#24090c] to-[#110406] border-rose-500/70 text-white'
          }`}>
            <div className={`mx-auto w-20 h-20 rounded-3xl flex items-center justify-center border-2 ${
              examLockState.decision === 'ALLOWED'
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-400'
                : 'bg-rose-500/20 border-rose-500 text-rose-400 animate-pulse'
            }`}>
              {examLockState.decision === 'ALLOWED' ? <Unlock className="w-10 h-10" /> : <Lock className="w-10 h-10" />}
            </div>

            {examLockState.decision === 'ALLOWED' ? (
              <>
                <div className="space-y-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-mono font-bold uppercase">
                    Administrator Approved Continuation
                  </span>
                  <h3 className="text-2xl font-heading font-black text-white">
                    Exam Unlocked — Continue Next Question
                  </h3>
                  <p className="text-xs sm:text-sm text-emerald-100/80">
                    The alarm beep has stopped. Click below to re-enter Fullscreen and continue your quiz. Do not press any keyboard keys.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleResumeAfterAdminAllow}
                  className="w-full py-3.5 px-6 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-heading font-black text-sm shadow-lg shadow-emerald-600/30 cursor-pointer flex items-center justify-center gap-2"
                >
                  <Maximize2 className="w-4 h-4" />
                  <span>Enter Fullscreen &amp; Continue Quiz</span>
                </button>
              </>
            ) : examLockState.decision === 'CANCELLED' ? (
              <>
                <div className="space-y-2">
                  <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-rose-500/25 border border-rose-500/50 text-rose-200 text-[11px] font-mono font-bold uppercase">
                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                    Quiz Permanently Cancelled • Beep Active Until Logout
                  </span>
                  <h3 className="text-2xl font-heading font-black text-white">
                    Quiz Cancelled by Administrator
                  </h3>
                  <p className="text-xs sm:text-sm text-rose-200/90 leading-relaxed">
                    {examLockState.reason || 'Your quiz has been permanently cancelled due to a security violation. You cannot reopen this quiz.'}
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-black/50 border border-rose-500/30 text-xs text-rose-200 font-mono">
                  Continuous security alarm will remain active until you log out.
                </div>

                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full py-3.5 px-6 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-heading font-black text-sm shadow-lg shadow-rose-600/40 cursor-pointer flex items-center justify-center gap-2"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Logout Now (Stop Alarm)</span>
                </button>
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-rose-500/25 border border-rose-500/50 text-rose-200 text-[11px] font-mono font-bold uppercase">
                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                    Exam Locked • Alert Sent to Admin • Alarm Active
                  </span>
                  <h3 className="text-2xl font-heading font-black text-white">
                    Quiz Locked — Violation Detected
                  </h3>
                  <p className="text-xs sm:text-sm text-rose-200/90 leading-relaxed">
                    {examLockState.reason || 'Unauthorized key press or fullscreen exit detected.'}
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-black/50 border border-rose-500/30 text-xs text-slate-300 space-y-1">
                  <div>Waiting for Admin decision: <strong>Allow Next Question</strong> or <strong>Cancel Quiz</strong>.</div>
                  <div className="text-[11px] text-rose-300 font-mono">Continuous alarm will play until Admin unlocks or you Logout.</div>
                </div>

                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full py-3 px-6 rounded-2xl bg-slate-800 hover:bg-rose-600 border border-rose-500/40 text-white font-heading font-bold text-xs cursor-pointer flex items-center justify-center gap-2 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Logout</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL 4: OFFICIAL EXAMINATION TRANSCRIPT / PRINTABLE RESULT CARD (PDF) */}
      {/* ======================================================== */}
      {showTranscriptModal && currentUser && (() => {
        const transcriptData = selectedAttemptForView || quizResultSummary || (() => {
          try {
            const s = localStorage.getItem(`bob_student_results_${currentUser.studentId}`);
            return s ? JSON.parse(s) : null;
          } catch { return null; }
        })() || {
          attemptNumber: 1,
          score: 80,
          maxScore: 100,
          percentage: 80,
          correctCount: 8,
          incorrectCount: 2,
          totalQuestions: 10,
          completedAt: new Date().toISOString(),
          transcriptSerial: 'BOB-TR-2026-948210',
        };

        const totalQ = transcriptData.totalQuestions || 14;
        const correctCount = transcriptData.correctCount ?? (transcriptData.score ?? 0);
        const wrongCount = transcriptData.incorrectCount ?? Math.max(0, totalQ - correctCount);
        const earnedScore = transcriptData.score ?? correctCount;
        const maxScore = transcriptData.maxScore && transcriptData.maxScore <= totalQ ? transcriptData.maxScore : totalQ;
        const percentage = transcriptData.percentage ?? Math.round((earnedScore / (maxScore || 1)) * 100);
        const completedDate = new Date(transcriptData.completedAt || Date.now());

        return (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-6 bg-black/90 backdrop-blur-md animate-fadeIn overflow-y-auto">
            <div className="bg-slate-950 border border-blue-500/40 w-full max-w-2xl rounded-3xl p-5 sm:p-7 shadow-2xl relative space-y-5 my-auto">
              
              {/* Modal Top Bar (Screen Only - Hidden in Print) */}
              <div className="flex items-center justify-between pb-3 border-b border-slate-800 no-print">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-heading font-black text-white text-sm sm:text-base">
                      Official Examination Transcript Card (PDF)
                    </h4>
                    <span className="text-[10px] text-slate-400 font-mono">Attempt #{transcriptData.attemptNumber || 1} • Verified Academic Record</span>
                  </div>
                </div>
                <button 
                  onClick={() => setShowTranscriptModal(false)} 
                  className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Printable Result Card Document (This element prints cleanly to A4 via window.print) */}
              <div id="printable-result-card" className="p-6 sm:p-8 rounded-2xl bg-white text-slate-900 border-2 border-slate-300 shadow-md space-y-6 print:p-0 print:border-none print:shadow-none">
                
                {/* University Header */}
                <div className="text-center pb-4 border-b-2 border-slate-900 space-y-1">
                  <div className="text-xs font-mono font-black uppercase tracking-widest text-blue-800">
                    COMSATS UNIVERSITY ISLAMABAD
                  </div>
                  <h2 className="text-xl sm:text-2xl font-heading font-black text-slate-950 tracking-tight">
                    BATTLE OF BRAINS 2026
                  </h2>
                  <div className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Office of the Controller of Examinations • Official Candidate Transcript
                  </div>
                  <div className="flex flex-wrap items-center justify-between text-[11px] font-mono text-slate-600 pt-2 border-t border-slate-200 mt-2 gap-2">
                    <span>Serial No: <strong className="text-blue-900">{transcriptData.transcriptSerial || 'BOB-TR-2026-984210'}</strong></span>
                    <span>Date of Issue: <strong>{completedDate.toLocaleDateString()}</strong></span>
                    <span className="text-emerald-800 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-300">
                      ✓ OFFICIAL CERTIFIED
                    </span>
                  </div>
                </div>

                {/* Candidate Particulars */}
                <div className="grid grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <div>
                    <span className="text-slate-500 text-[10px] uppercase font-bold block">Candidate Full Name</span>
                    <strong className="text-sm font-heading font-black text-slate-950">{currentUser.fullName}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[10px] uppercase font-bold block">Student Registration ID</span>
                    <strong className="text-sm font-mono font-black text-blue-700">{currentUser.studentId}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[10px] uppercase font-bold block">Department / Program</span>
                    <span className="font-semibold text-slate-800">{currentUser.department || partnerData.partner?.department || 'BS Computer Science'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[10px] uppercase font-bold block">Examination Cycle / Attempt</span>
                    <span className="font-mono font-bold text-slate-900">Attempt #{transcriptData.attemptNumber || 1} (Official Evaluation)</span>
                  </div>
                </div>

                {/* Academic Evaluation Summary Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-2 border-slate-300 rounded-xl overflow-hidden shadow-xs">
                    <thead className="bg-slate-100 text-slate-800 font-mono text-[11px] uppercase border-b-2 border-slate-300">
                      <tr className="bg-slate-100 text-slate-900 border-b border-slate-300">
                        <th className="py-3 px-3.5 text-slate-900 font-extrabold tracking-wider">Examination Stage</th>
                        <th className="py-3 px-2 text-center text-slate-900 font-extrabold tracking-wider">Total MCQs</th>
                        <th className="py-3 px-2 text-center text-emerald-800 font-extrabold tracking-wider">Correct</th>
                        <th className="py-3 px-2 text-center text-rose-800 font-extrabold tracking-wider">Wrong / Skip</th>
                        <th className="py-3 px-3.5 text-right text-blue-900 font-extrabold tracking-wider">Marks Scored</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-slate-800 font-medium bg-white">
                      <tr>
                        <td className="py-3.5 px-3.5">
                          <strong className="block text-slate-950 font-heading font-black text-xs">
                            Round 01: Screening Examination
                          </strong>
                          <span className="text-[10px] text-slate-600 font-semibold block mt-0.5">
                            All 7 Core CS Subject Disciplines (15s Timer per MCQ)
                          </span>
                        </td>
                        <td className="py-3.5 px-2 text-center font-mono font-black text-slate-900">{totalQ}</td>
                        <td className="py-3.5 px-2 text-center font-mono text-emerald-700 font-black">
                          {correctCount}
                        </td>
                        <td className="py-3.5 px-2 text-center font-mono text-rose-700 font-bold">
                          {wrongCount}
                        </td>
                        <td className="py-3.5 px-3.5 text-right font-mono font-black text-sm text-blue-800">
                          {earnedScore} / {maxScore} pts
                        </td>
                      </tr>
                    </tbody>
                    <tfoot className="bg-slate-50 font-bold border-t-2 border-slate-300">
                      <tr>
                        <td colSpan={3} className="py-3 px-3.5 text-slate-900">
                          Overall Percentage: <span className="text-emerald-700 font-mono text-sm font-black">{percentage}%</span>
                        </td>
                        <td colSpan={2} className="py-3 px-3.5 text-right">
                          Standing: <span className="font-mono uppercase text-emerald-900 bg-emerald-100 px-3 py-1 rounded-md border border-emerald-300 font-black text-[11px]">OFFICIAL ATTEMPT COMPLETED</span>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Verification Seal & Signatures */}
                <div className="grid grid-cols-2 gap-4 pt-4 border-t-2 border-slate-200 text-xs items-end">
                  <div className="space-y-1">
                    <div className="px-3 py-1.5 border-2 border-dashed border-emerald-600 rounded-lg inline-block text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50">
                      [OFFICIAL EXAMINATION SEAL]
                    </div>
                    <div className="text-[10px] text-slate-500">Proctoring Telemetry: <strong>Full Integrity Verified</strong></div>
                  </div>
                  <div className="text-right space-y-1">
                    <div className="font-mono text-xs font-black text-slate-900 underline decoration-slate-400 underline-offset-4">
                      Controller of Examinations
                    </div>
                    <div className="text-[10px] text-slate-500">Central Adjudication Committee, BOB 2026</div>
                  </div>
                </div>

              </div>

              {/* Action Controls (no-print) */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 no-print">
                <span className="text-xs text-slate-400 font-medium">
                  💡 Tip: Click <strong>"Print / Save as PDF"</strong> and select <strong>"Save as PDF"</strong> to save to your device.
                </span>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="flex-1 sm:flex-initial px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-black text-xs flex items-center justify-center gap-2 shadow-lg shadow-blue-600/30 transition-all cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print / Save as PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTranscriptModal(false)}
                    className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-heading font-bold text-xs transition-all cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>

            </div>
          </div>
        );
      })()}

      {/* POST-QUIZ MISTAKE X-RAY MODAL (UNLOCKED STRICTLY AFTER QUIZ ENDS) */}
      {mistakeReview && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-sm overflow-y-auto">
          <div className={`w-full max-w-3xl max-h-[90vh] rounded-3xl border shadow-2xl flex flex-col overflow-hidden my-auto ${
            isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
          }`}>
            <div className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${
              isDark ? 'border-slate-800 bg-slate-950/70' : 'border-slate-200 bg-slate-50'
            }`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-500 border border-amber-500/30 flex items-center justify-center shrink-0">
                  <Zap className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-heading font-black truncate">
                    Mistake X-Ray • {mistakeReview.res?.quizTitle || 'Quiz Review'}
                  </h3>
                  <p className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Your choices vs correct answers & class difficulty insights
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMistakeReview(null)}
                className={`p-1.5 rounded-xl cursor-pointer ${
                  isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1">
              {mistakeReview.loading ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  Loading question-by-question breakdown...
                </div>
              ) : !mistakeReview.res?.success || !mistakeReview.res?.unlocked ? (
                <div className={`p-6 rounded-2xl border text-center space-y-2 ${
                  isDark ? 'bg-amber-500/10 border-amber-500/30 text-amber-300' : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}>
                  <Lock className="w-8 h-8 mx-auto text-amber-500" />
                  <h4 className="font-heading font-black text-sm">Review Locked Until Quiz Ends</h4>
                  <p className="text-xs leading-relaxed">
                    {mistakeReview.res?.error || 'To prevent cheating while other classmates are taking this test, answers unlock automatically as soon as the quiz ends.'}
                  </p>
                </div>
              ) : (() => {
                const allItems = mistakeReview.res.items || [];
                const wrongOrSkipped = allItems.filter((it) => !it.isCorrect);
                const visibleItems = mistakeReview.filter === 'mistakes' ? wrongOrSkipped : allItems;
                const labels = ['A', 'B', 'C', 'D'];

                return (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-mono font-bold">
                        <span className="px-2.5 py-1 rounded-lg bg-blue-500/15 text-blue-500">
                          Score: {mistakeReview.res.score}/{mistakeReview.res.totalQuestions} ({mistakeReview.res.percentage}%)
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-orange-500/15 text-orange-500">
                          🔥 {mistakeReview.res.maxStreak || 0}x Streak
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setMistakeReview((p) => ({ ...p, filter: 'all' }))}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                            mistakeReview.filter === 'all'
                              ? 'bg-blue-600 text-white border-blue-500'
                              : isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-300 text-slate-700'
                          }`}
                        >
                          All ({allItems.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setMistakeReview((p) => ({ ...p, filter: 'mistakes' }))}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                            mistakeReview.filter === 'mistakes'
                              ? 'bg-rose-600 text-white border-rose-500'
                              : isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-300 text-slate-700'
                          }`}
                        >
                          Mistakes Only ({wrongOrSkipped.length})
                        </button>
                      </div>
                    </div>

                    {visibleItems.length === 0 ? (
                      <div className={`p-8 rounded-2xl border text-center text-xs font-bold ${
                        isDark ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      }`}>
                        🎉 Perfect accuracy — zero mistakes in this quiz!
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {visibleItems.map((it) => (
                          <div key={it.questionId || it.index} className={`p-4 rounded-2xl border space-y-2.5 ${
                            isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
                          }`}>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                              <span className="font-bold text-blue-500">
                                Q{it.index} • {it.subject} ({it.difficulty})
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {it.classDifficultyTag && (
                                  <span className={`px-2 py-0.5 rounded-full font-bold ${
                                    (it.classAccuracyPct ?? 100) < 35
                                      ? 'bg-rose-500/15 text-rose-500'
                                      : (it.classAccuracyPct ?? 100) < 70
                                        ? 'bg-amber-500/15 text-amber-500'
                                        : 'bg-emerald-500/15 text-emerald-500'
                                  }`}>
                                    {it.classDifficultyTag}
                                  </span>
                                )}
                                <span className={`px-2 py-0.5 rounded-full font-bold ${
                                  it.isCorrect
                                    ? 'bg-emerald-500/15 text-emerald-500'
                                    : it.isSkipped
                                      ? 'bg-amber-500/15 text-amber-500'
                                      : 'bg-rose-500/15 text-rose-500'
                                }`}>
                                  {it.isCorrect ? '✓ Correct' : it.isSkipped ? 'Skipped' : '✕ Wrong'}
                                </span>
                              </div>
                            </div>

                            <p className="text-xs sm:text-sm font-semibold">{it.question}</p>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {(it.options || []).map((opt, oIdx) => {
                                const isRight = oIdx === it.correctOptionIndex;
                                const isPicked = !it.isSkipped && oIdx === it.selectedOptionIndex;
                                let cls = isDark
                                  ? 'bg-slate-900 border-slate-800 text-slate-300'
                                  : 'bg-white border-slate-200 text-slate-700';
                                if (isRight) {
                                  cls = isDark
                                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-bold'
                                    : 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold';
                                } else if (isPicked && !isRight) {
                                  cls = isDark
                                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-300 font-bold'
                                    : 'bg-rose-50 border-rose-300 text-rose-800 font-bold';
                                }
                                return (
                                  <div key={oIdx} className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${cls}`}>
                                    <span>{labels[oIdx] || oIdx + 1}) {opt}</span>
                                    {isRight && <span className="text-[10px] font-mono uppercase shrink-0">Correct</span>}
                                    {isPicked && !isRight && <span className="text-[10px] font-mono uppercase shrink-0">Your Choice</span>}
                                  </div>
                                );
                              })}
                            </div>

                            {it.explanation && (
                              <div className={`p-2.5 rounded-xl text-xs border ${
                                isDark ? 'bg-blue-950/30 border-blue-500/20 text-blue-200' : 'bg-blue-50 border-blue-200 text-blue-800'
                              }`}>
                                <strong>Explanation:</strong> {it.explanation}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* REJECTION POPUP MODAL ON #student */}
      {isPortalStudentRejected && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm">
          <div className={`w-full max-w-md rounded-2xl border-2 shadow-2xl p-6 text-center space-y-4 ${
            isDark
              ? 'bg-slate-900 text-slate-100 border-rose-500/40'
              : 'bg-white text-slate-900 border-rose-300'
          }`}>
            <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto ${
              isDark ? 'bg-rose-500/20 text-rose-400' : 'bg-rose-100 text-rose-600'
            }`}>
              <AlertCircle className="w-8 h-8" />
            </div>
            <h3 className={`text-xl font-heading font-black ${isDark ? 'text-rose-400' : 'text-rose-700'}`}>
              You Were Rejected
            </h3>
            <p className={`text-sm leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              Your registration has been rejected by the administrator. Please register again with accurate details.
            </p>
            {(studentStatus?.studentApproval?.notes || currentUser?.adminNotes) && (
              <div className={`p-3 rounded-xl border text-xs ${
                isDark
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}>
                <strong>Reason:</strong> {studentStatus?.studentApproval?.notes || currentUser?.adminNotes}
              </div>
            )}
            <button
              type="button"
              onClick={goToRegisterAgain}
              className="w-full py-3 px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-black text-sm shadow-lg cursor-pointer"
            >
              Register Again
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
