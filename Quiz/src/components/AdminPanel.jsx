import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  LayoutDashboard,
  Settings, 
  X, 
  Save, 
  RotateCcw, 
  CheckCircle2, 
  Lock, 
  Unlock, 
  Calendar, 
  BookOpen, 
  Layers, 
  Scale, 
  Users, 
  Plus, 
  Trash2, 
  FileSpreadsheet,
  AlertCircle,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Search,
  Pencil,
  ArrowLeft,
  ExternalLink,
  Clock,
  Trophy,
  Filter,
  Sparkles,
  Check,
  ChevronRight,
  ChevronLeft,
  GraduationCap,
  Building2,
  Menu,
  Zap,
  ShieldCheck,
  ShieldAlert,
  Mail,
  User,
  UserCheck,
  ArrowRight,
  Sun,
  Moon,
  Download,
  Upload,
  FileUp,
  FileText,
  CheckCircle,
  Award,
  Siren,
  Volume2,
  VolumeX,
  AlertTriangle,
  MailCheck,
  IdCard,
  Ban,
  Copy,
  CalendarClock,
  UserCog,
  Bell,
  UserPlus,
} from 'lucide-react';
import { 
  saveStoredDetails, 
  saveStoredSubjects, 
  saveStoredRounds, 
  saveStoredRules, 
  setStoredEventDate, 
  resetAllToDefaults,
  deleteParticipants,
  saveParticipant,
  updateParticipant,
  getStoredParticipants,
  generateParticipantId,
  exportParticipantsToCSV,
  getAdminPassword,
  setAdminPassword,
  getAdminEmail,
  setAdminEmail,
  getAdminAuth,
  setAdminAuth,
  getStoredQuestions,
  saveStoredQuestions,
  downloadQuestionsTemplate,
  exportQuestionsToExcel,
  parseQuestionsFile
} from '../utils/storage';
import { 
  apiAdminLogin,
  apiGetAdminProfile,
  apiGetAdminMe,
  apiUpdateMyAdminAccount,
  getAdminProfile,
  setAdminProfile,
  isSuperAdminProfile,
  adminCan,
  apiUpdateAdminProfile,
  setAdminAuthToken, 
  apiChangePassword, 
  apiGetCompetition, 
  apiSaveCompetition, 
  apiGetParticipants, 
  apiRegisterParticipant, 
  apiUpdateParticipant, 
  apiDeleteParticipant, 
  apiDeleteAllParticipants, 
  getWhatsAppUrl,
  apiGetQuestions, 
  apiCreateQuestion,
  apiUpdateQuestion,
  apiDeleteQuestion,
  apiDeleteQuestionsByIds,
  apiDeleteQuestions,
  apiImportQuestions,
  apiGetProctorAlerts,
  apiAcknowledgeProctorAlert,
  apiDismissAllProctorAlerts,
  apiClearStudentProctorAlerts,
  apiClearProctorAlert,
  apiClearAllProctorAlerts,
  apiUploadEncryptedDocument,
  apiGetScheduleStatus,
  apiGetLiveStudentLogins,
  apiGetRegistrationNotifications,
  apiDismissRegistrationNotification,
  apiUpdateRegistrationStatus,
  apiAdminGetAiProvider,
  apiAdminSaveAiProvider,
  apiAdminRemoveAiProvider,
  apiAdminTestAiProvider,
  apiAdminDetectAiModel,
  apiAdminGetStudentMenus,
  apiAdminSaveStudentMenus,
  apiAdminListQuizzes,
  apiAdminListRetakeRequests,
} from '../utils/api';
import { playAntiCheatBuzzer, playDisqualificationSiren } from '../utils/soundEffects';
import RegistrationManager from './admin/RegistrationManager';
import TeamsManager from './admin/TeamsManager';
import ResultsManagement from './admin/ResultsManagement';
import AnnouncementsManager from './admin/AnnouncementsManager';
import AuditLogsViewer from './admin/AuditLogsViewer';
import AiGenerateModal from './admin/AiGenerateModal';
import EncryptedVaultManager from './admin/EncryptedVaultManager';
import RetakePermissionsManager from './admin/RetakePermissionsManager';
import SubAdminManager from './admin/SubAdminManager';
import QuizzesManager from './admin/QuizzesManager';
import RetakeRequestsPanel from './admin/RetakeRequestsPanel';
import winterMountainBg from '../assets/winter-mountain-bg.jpg';

export default function AdminPanel({ 
  isOpen, 
  onClose, 
  competitionData, 
  onDataUpdated,
  currentTheme = 'dark',
  onToggleTheme
}) {
  const [isAuthenticated, setIsAuthenticated] = useState(() => getAdminAuth());
  const [adminUsername, setAdminUsername] = useState(() => getAdminEmail());
  const [adminEmailInput, setAdminEmailInput] = useState(() => getAdminEmail());
  const [passcode, setPasscode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [authError, setAuthError] = useState('');
  // Logged-in admin: super admin (everything) or sub-admin (only the permissions the super admin granted)
  const [adminProfile, setAdminProfileState] = useState(() => getAdminProfile());
  const isSuperAdmin = isSuperAdminProfile(adminProfile);
  const can = (permission) => adminCan(permission, adminProfile);
  const [activeTab, setActiveTab] = useState('dashboard'); // 'dashboard', 'general', 'subjects', 'rounds', 'rules', 'participants', 'security'

  // Which permission opens each tab (sub-admins). 'super' = super admin only.
  const TAB_PERMISSIONS = {
    dashboard: null,
    schedule: ['manage_quiz'],
    questions: ['manage_quiz'],
    subjects: ['manage_quiz'],
    teams: ['manage_teams'],
    registrations: ['manage_students', 'approve_registrations'],
    participants: ['manage_students'],
    results: null,
    retake: ['manage_retakes'],
    announcements: ['manage_announcements'],
    encryptedVault: ['manage_documents'],
    audit: ['view_audit_logs'],
    general: ['manage_settings'],
    rules: ['manage_settings'],
    aiProvider: 'super',
    studentMenus: 'super',
    security: 'super',
  };
  function isTabAllowed(tabId) {
    if (isSuperAdmin) return true;
    const rule = TAB_PERMISSIONS[tabId];
    if (rule === undefined) return false;
    if (rule === null) return true;
    if (rule === 'super') return false;
    return rule.some((p) => can(p));
  }

  // null = unknown, otherwise { cloudSync, serverless, changesPersist } from the server
  const [storageStatus, setStorageStatus] = useState(null);

  // Keep the admin's permissions current (the super admin can change or disable a sub-admin at any time)
  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    const refresh = async () => {
      const res = await apiGetAdminMe();
      if (cancelled) return;
      if (res.success) {
        if (res.storage) setStorageStatus(res.storage);
        setAdminProfileState(getAdminProfile());
      } else if (res.accountDisabled) {
        setAdminProfile(null);
        setAdminProfileState(null);
        setIsAuthenticated(false);
        setAdminAuth(false);
        setAuthError(res.error || 'Your sub-admin account has been disabled.');
      }
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isAuthenticated]);

  // A sub-admin who loses access to the open tab goes back to the dashboard
  useEffect(() => {
    if (isAuthenticated && !isTabAllowed(activeTab)) setActiveTab('dashboard');
  });
  const [saveAlert, setSaveAlert] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [localTheme, setLocalTheme] = useState(currentTheme || 'dark');
  const [highlightStudentSearch, setHighlightStudentSearch] = useState('');

  // Real-Time Anti-Cheat Proctoring & Siren States
  const [liveProctorAlerts, setLiveProctorAlerts] = useState([]);
  const [activeCheatingAlert, setActiveCheatingAlert] = useState(null);
  const [showProctorToast, setShowProctorToast] = useState(true);
  const [seenAlertIds, setSeenAlertIds] = useState(new Set());
  const [isSirenMuted, setIsSirenMuted] = useState(false);
  const [proctorFilterId, setProctorFilterId] = useState('ALL');
  const proctorMutationVersionRef = useRef(0);

  // Aggregated list of ALL unique Student IDs who opened another browser / switched tabs
  const activeViolatorsByStudent = useMemo(() => {
    const map = new Map();
    (liveProctorAlerts || []).forEach((alert) => {
      const sid = (alert.studentId || 'UNKNOWN_STUDENT').trim();
      if (!map.has(sid)) {
        map.set(sid, {
          studentId: sid,
          studentName: alert.studentName || 'Contestant',
          studentEmail: alert.studentEmail || '',
          campus: alert.campus || 'Islamabad Campus',
          semester: alert.semester || '',
          degreeProgram: alert.degreeProgram || 'BS CS',
          latestAlert: alert,
          alerts: [alert],
          unacknowledgedCount: alert.acknowledged ? 0 : 1,
          totalCount: 1,
          latestTimestamp: alert.timestamp
        });
      } else {
        const entry = map.get(sid);
        entry.alerts.push(alert);
        entry.totalCount += 1;
        if (!alert.acknowledged) entry.unacknowledgedCount += 1;
        if (new Date(alert.timestamp) > new Date(entry.latestTimestamp)) {
          entry.latestTimestamp = alert.timestamp;
          entry.latestAlert = alert;
        }
      }
    });
    const list = Array.from(map.values());
    // The alert to act on is the one whose quiz is still locked (if any)
    list.forEach((entry) => {
      const waiting = entry.alerts
        .filter((a) => a.awaitingDecision)
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];
      entry.awaitingDecision = Boolean(waiting);
      if (waiting) entry.latestAlert = waiting;
    });
    return list.sort(
      (a, b) => (Number(b.awaitingDecision) - Number(a.awaitingDecision)) || (new Date(b.latestTimestamp) - new Date(a.latestTimestamp))
    );
  }, [liveProctorAlerts]);

  const unackViolators = useMemo(() => {
    return activeViolatorsByStudent.filter(v => v.unacknowledgedCount > 0);
  }, [activeViolatorsByStudent]);

  // Desktop (operating-system) notifications for cheating alerts: they show even when the
  // admin tab is in the background or the speakers are muted
  const notificationsSupported = typeof window !== 'undefined' && 'Notification' in window;
  const [desktopAlertPermission, setDesktopAlertPermission] = useState(
    notificationsSupported ? Notification.permission : 'unsupported'
  );
  const notifiedAlertIdsRef = useRef(new Set());
  const openCheatingAlertRef = useRef(null);
  openCheatingAlertRef.current = (alert) => {
    setActiveCheatingAlert(alert);
    setShowProctorToast(false);
  };

  const requestDesktopAlerts = async () => {
    if (!notificationsSupported) return;
    try {
      const result = await Notification.requestPermission();
      setDesktopAlertPermission(result);
      if (result === 'granted') {
        new Notification('Battle of Brains — alerts on', {
          body: 'You will get a pop-up here whenever a student breaks an exam rule.',
          tag: 'bob-alerts-enabled',
        });
      }
    } catch {}
  };

  const showDesktopCheatingAlert = (alert) => {
    if (!notificationsSupported || Notification.permission !== 'granted' || !alert) return;
    if (notifiedAlertIdsRef.current.has(alert.id)) return;
    notifiedAlertIdsRef.current.add(alert.id);
    // Old alerts that were already waiting when the panel opened are shown in the panel only
    const ageMs = Date.now() - new Date(alert.timestamp || 0).getTime();
    if (!(ageMs < 3 * 60 * 1000)) return;
    try {
      const who = `${alert.studentName || 'Student'} (${alert.studentId || 'unknown ID'})`;
      const locked = alert.status === 'EXAM_LOCKED_PENDING_ADMIN';
      const n = new Notification(locked ? `🚨 Quiz locked: ${who}` : `🚨 Exam rule broken: ${who}`, {
        body: `${alert.quizTitle ? `${alert.quizTitle} — ` : ''}${String(alert.details || alert.infractionType || '').replace(/^EXAM LOCKED \(Awaiting Admin Decision\):\s*/, '').slice(0, 180)}`,
        tag: alert.id,
        requireInteraction: true,
      });
      n.onclick = () => {
        try { window.focus(); } catch {}
        if (openCheatingAlertRef.current) openCheatingAlertRef.current(alert);
        n.close();
      };
    } catch {}
  };

  // Flash the browser tab title while students are waiting for a decision
  useEffect(() => {
    const baseTitle = document.title.replace(/^🚨 \(\d+\) Cheating alert — /, '');
    if (!isOpen || unackViolators.length === 0) {
      document.title = baseTitle;
      return;
    }
    const alertTitle = `🚨 (${unackViolators.length}) Cheating alert — ${baseTitle}`;
    let on = false;
    const timer = setInterval(() => {
      on = !on;
      document.title = on ? alertTitle : baseTitle;
    }, 1000);
    const onVisible = () => {
      if (!document.hidden) setShowProctorToast(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      document.title = baseTitle;
    };
  }, [isOpen, unackViolators.length]);

  // Real-Time Student Login Monitoring States (passive online status only — never triggers approval notifications)
  const [liveStudentLogins, setLiveStudentLogins] = useState([]);
  const [onlineStudents, setOnlineStudents] = useState([]);
  const isInitialAlertPollRef = useRef(true);

  // Real-Time New Student Registration Notification States (triggers ONLY on registration, NEVER on login)
  const [registrationNotifications, setRegistrationNotifications] = useState([]);
  const [pendingRegistrationsCount, setPendingRegistrationsCount] = useState(0);
  const [recentRegistrationToast, setRecentRegistrationToast] = useState(null);
  const [showRegNotifDropdown, setShowRegNotifDropdown] = useState(false);
  const [approvingIds, setApprovingIds] = useState({}); // notif key -> 'working' | 'done'
  const [approvalPopup, setApprovalPopup] = useState(null);
  const approvalPopupTimerRef = useRef(null);
  const seenRegNotifIdsRef = useRef(new Set());
  const canApproveRegistrations = isSuperAdmin || can('approve_registrations');
  const canViewRegistrations = isSuperAdmin || can('approve_registrations') || can('manage_students');

  const refreshParticipantsList = async () => {
    try {
      const serverList = await apiGetParticipants();
      if (serverList && Array.isArray(serverList)) {
        setParticipants(serverList);
      }
    } catch {}
  };

  // Web Audio API Soft Chime for New Student Registration Notification
  const playRegistrationChime = () => {
    try {
      if (!isOpen) return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(783.99, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch {}
  };

  // Real-Time Student Registration Notification Poller & Cross-Tab Listener
  useEffect(() => {
    if (!isOpen || !isAuthenticated || !canViewRegistrations) return;

    const showToastIfNewPending = (notif) => {
      if (!notif || !canApproveRegistrations) return;
      const status = notif.registrationStatus || 'Pending';
      if (status !== 'Pending') return;
      const key = String(notif.id || notif.studentId || notif.participantId || '').trim();
      if (!key || seenRegNotifIdsRef.current.has(key)) return;
      seenRegNotifIdsRef.current.add(key);
      setRecentRegistrationToast(notif);
      playRegistrationChime();
    };

    let regNotifInFlight = false;
    const syncRegistrationNotifications = async () => {
      if (regNotifInFlight || document.hidden) return;
      regNotifInFlight = true;
      try {
        const res = await apiGetRegistrationNotifications();
        if (res && res.success) {
          const list = Array.isArray(res.notifications) ? res.notifications : [];
          setRegistrationNotifications(list);
          setPendingRegistrationsCount(
            typeof res.pendingCount === 'number'
              ? res.pendingCount
              : list.filter((n) => n.registrationStatus === 'Pending').length
          );
          const unseenPending = list.find(
            (n) => n.registrationStatus === 'Pending' && !n.seenByAdmin && !n.dismissedByAdmin
          );
          if (unseenPending) {
            showToastIfNewPending(unseenPending);
          }
        }
      } catch {} finally {
        regNotifInFlight = false;
      }
    };

    const handleRegStorage = (e) => {
      if (e.key === 'bob_admin_registration_notification_event' && e.newValue) {
        try {
          const notif = JSON.parse(e.newValue);
          if (notif && notif.registrationStatus === 'Pending') {
            setRegistrationNotifications((prev) => {
              const sid = String(notif.studentId || '').toLowerCase();
              const rest = (prev || []).filter((x) => String(x.studentId || '').toLowerCase() !== sid);
              return [notif, ...rest].slice(0, 50);
            });
            showToastIfNewPending(notif);
            refreshParticipantsList();
            syncRegistrationNotifications();
          }
        } catch {}
      }
      if (e.key === 'bob_participants_updated' || e.key === 'bob_registered_participants_v2') {
        refreshParticipantsList();
        syncRegistrationNotifications();
      }
    };

    const handleCustomRegistered = (e) => {
      const notif = e.detail;
      if (notif && notif.registrationStatus === 'Pending') {
        setRegistrationNotifications((prev) => {
          const sid = String(notif.studentId || '').toLowerCase();
          const rest = (prev || []).filter((x) => String(x.studentId || '').toLowerCase() !== sid);
          return [notif, ...rest].slice(0, 50);
        });
        showToastIfNewPending(notif);
        refreshParticipantsList();
        syncRegistrationNotifications();
      }
    };

    window.addEventListener('storage', handleRegStorage);
    window.addEventListener('bob_student_registered_detected', handleCustomRegistered);

    syncRegistrationNotifications();
    const interval = setInterval(syncRegistrationNotifications, 20000);

    return () => {
      window.removeEventListener('storage', handleRegStorage);
      window.removeEventListener('bob_student_registered_detected', handleCustomRegistered);
      clearInterval(interval);
    };
  }, [isOpen, isAuthenticated, canViewRegistrations, canApproveRegistrations]);

  const handleDismissRegistrationToast = async (notif) => {
    setRecentRegistrationToast(null);
    if (!notif) return;
    setRegistrationNotifications((prev) =>
      (prev || []).map((n) =>
        n.id === notif.id || n.studentId === notif.studentId
          ? { ...n, seenByAdmin: true, dismissedByAdmin: true }
          : n
      )
    );
    try {
      await apiDismissRegistrationNotification(notif.id, false, notif.studentId);
    } catch {}
  };

  const showApprovalPopup = (popup) => {
    setApprovalPopup({ ...popup, key: Date.now() });
    clearTimeout(approvalPopupTimerRef.current);
    approvalPopupTimerRef.current = setTimeout(() => setApprovalPopup(null), popup.type === 'error' ? 7000 : 4500);
  };

  const handleApproveFromNotification = async (notif) => {
    if (!notif || !canApproveRegistrations) return;
    const targetId = notif.participantId || notif.studentId || notif.email || notif.fullName;
    const sName = notif.fullName || targetId;
    const itemKey = notif.id || notif.studentId;
    if (approvingIds[itemKey]) return; // already in progress (double click on a slow link)
    setApprovingIds((prev) => ({ ...prev, [itemKey]: 'working' }));
    try {
      const result = await apiUpdateRegistrationStatus(targetId, 'Approved', 'Approved by admin via registration notification');
      if (!result || !result.success) {
        throw new Error(result?.error || 'The server did not confirm the approval.');
      }
      // Show "Approved" on the card for a moment before it leaves the list
      setApprovingIds((prev) => ({ ...prev, [itemKey]: 'done' }));
      showApprovalPopup({
        type: 'success',
        title: `${sName} approved`,
        text: `${notif.studentId ? notif.studentId + ' • ' : ''}The student can now log in and take assigned quizzes.`,
      });
      await new Promise((r) => setTimeout(r, 900));
      await apiDismissRegistrationNotification(notif.id, false, notif.studentId).catch(() => {});
      setRecentRegistrationToast((prev) =>
        prev && (prev.id === notif.id || prev.studentId === notif.studentId) ? null : prev
      );
      setRegistrationNotifications((prev) =>
        (prev || []).map((n) =>
          n.id === notif.id || n.studentId === notif.studentId
            ? { ...n, registrationStatus: 'Approved', seenByAdmin: true, dismissedByAdmin: true }
            : n
        )
      );
      setPendingRegistrationsCount((c) => Math.max(0, c - 1));
      setApprovingIds((prev) => {
        const next = { ...prev };
        delete next[itemKey];
        return next;
      });
      await refreshParticipantsList();
    } catch (err) {
      setApprovingIds((prev) => {
        const next = { ...prev };
        delete next[itemKey];
        return next;
      });
      showApprovalPopup({
        type: 'error',
        title: `Could not approve ${sName}`,
        text: `${err.message || 'Failed to approve candidate.'} Nothing was changed — please try again.`,
      });
    }
  };

  // Real-Time Student Login Poller & Cross-Tab Broadcast Listener (updates online session cards only; NO approval notifications on login)
  useEffect(() => {
    if (!isOpen || !isAuthenticated) return;

    const filterStudentMatches = (list, target) => {
      if (!target) return list || [];
      const sId = (target.studentId || '').toLowerCase().trim();
      const email = (target.email || '').toLowerCase().trim();
      const name = (target.fullName || '').toLowerCase().trim();
      return (list || []).filter((x) => {
        if (!x) return false;
        const xId = (x.studentId || '').toLowerCase().trim();
        const xEmail = (x.email || '').toLowerCase().trim();
        const xName = (x.fullName || '').toLowerCase().trim();
        if (sId && xId && sId === xId) return false;
        if (email && xEmail && email === xEmail) return false;
        if (name && xName && name === xName) return false;
        return true;
      });
    };

    const deduplicateLoginsList = (list) => {
      const seen = new Set();
      const deduped = [];
      for (const item of (list || [])) {
        if (!item) continue;
        const key = (item.studentId || item.email || item.fullName || '').toLowerCase().trim();
        if (key && !seen.has(key)) {
          seen.add(key);
          deduped.push(item);
        }
      }
      return deduped;
    };

    const handleStorageEvent = (e) => {
      if (e.key === 'bob_participants_updated' || e.key === 'bob_registered_participants_v2') {
        refreshParticipantsList();
      }
      if (e.key === 'bob_live_student_login_event' && e.newValue) {
        try {
          const evt = JSON.parse(e.newValue);
          setLiveStudentLogins((prev) => [evt, ...filterStudentMatches(prev, evt)].slice(0, 30));
          setOnlineStudents((prev) => [
            { ...evt, isOnline: true },
            ...filterStudentMatches(prev, evt)
          ]);
          refreshParticipantsList();
        } catch {}
      }
    };

    const handleCustomLogin = (e) => {
      if (e.detail) {
        setLiveStudentLogins((prev) => [e.detail, ...filterStudentMatches(prev, e.detail)].slice(0, 30));
        setOnlineStudents((prev) => [
          { ...e.detail, isOnline: true },
          ...filterStudentMatches(prev, e.detail)
        ]);
        refreshParticipantsList();
      }
    };

    window.addEventListener('storage', handleStorageEvent);
    window.addEventListener('bob_student_login_detected', handleCustomLogin);
    window.addEventListener('bob_participants_updated', refreshParticipantsList);

    let loginsInFlight = false;
    let lastParticipantsRefreshAt = 0;
    const checkLogins = async () => {
      if (loginsInFlight || document.hidden) return;
      loginsInFlight = true;
      try {
        const res = await apiGetLiveStudentLogins();
        if (res && res.success) {
          if (Array.isArray(res.onlineStudents)) {
            setOnlineStudents(deduplicateLoginsList(res.onlineStudents));
          }
          if (Array.isArray(res.events) && res.events.length > 0) {
            setLiveStudentLogins(deduplicateLoginsList(res.events));
          }
        }
        if (Date.now() - lastParticipantsRefreshAt >= 30000) {
          lastParticipantsRefreshAt = Date.now();
          refreshParticipantsList();
        }
      } catch {} finally {
        loginsInFlight = false;
      }
    };

    checkLogins();
    const interval = setInterval(checkLogins, 20000);

    return () => {
      window.removeEventListener('storage', handleStorageEvent);
      window.removeEventListener('bob_student_login_detected', handleCustomLogin);
      window.removeEventListener('bob_participants_updated', refreshParticipantsList);
      clearInterval(interval);
    };
  }, [isOpen, isAuthenticated]);

  // Security password change states
  const [currentPassInput, setCurrentPassInput] = useState('');
  const [newPassInput, setNewPassInput] = useState('');
  const [confirmPassInput, setConfirmPassInput] = useState('');
  const [passChangeMessage, setPassChangeMessage] = useState({ text: '', isError: false });

  // Local editable states initialized from props
  const [details, setDetails] = useState(competitionData?.details || {});
  const [subjects, setSubjects] = useState(competitionData?.subjects || []);
  const [rounds, setRounds] = useState(competitionData?.rounds || []);
  const [rules, setRules] = useState(competitionData?.rules || { generalRules: [] });
  const [participants, setParticipants] = useState(competitionData?.participants || []);

  // Participant Management states
  const [newParticipant, setNewParticipant] = useState({
    fullName: '',
    studentId: '',
    email: '',
    phone: '',
    department: 'BS Computer Science',
    semester: '7th Semester',
  });
  const [isAddingUser, setIsAddingUser] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [studentSearch, setStudentSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('All');
  const [semesterFilter, setSemesterFilter] = useState('All');
  const [studentError, setStudentError] = useState('');

  // Question Bank & Excel Sheet Manager states (never auto-seed DEFAULT_QUESTIONS if empty)
  const [questions, setQuestions] = useState(() => {
    try {
      return localStorage.getItem('bob_quiz_questions') !== null ? getStoredQuestions() : [];
    } catch {
      return [];
    }
  });
  const [questionSearch, setQuestionSearch] = useState('');
  const [questionSubjectFilter, setQuestionSubjectFilter] = useState('All');
  const [questionSetFilter, setQuestionSetFilter] = useState('All');
  const [questionDifficultyFilter, setQuestionDifficultyFilter] = useState('All');
  const [questionRoundFilter, setQuestionRoundFilter] = useState('All');
  const [questionViewMode, setQuestionViewMode] = useState('compact'); // 'compact' | 'detailed'
  const [questionPage, setQuestionPage] = useState(1);
  const [questionPageSize, setQuestionPageSize] = useState(25);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState([]);
  const [showVaultBannerDetails, setShowVaultBannerDetails] = useState(false);
  const [showAddSubjectModal, setShowAddSubjectModal] = useState(false);
  const [newSubjectForm, setNewSubjectForm] = useState({
    name: '',
    code: '',
    difficulty: 'Moderate',
    description: '',
    topicsText: '',
  });
  const [subjectActionMsg, setSubjectActionMsg] = useState({ text: '', isError: false });
  const [isEditingQuestion, setIsEditingQuestion] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState(null);
  const [questionModalError, setQuestionModalError] = useState('');
  const [isUploadingQuestions, setIsUploadingQuestions] = useState(false);
  const [questionStatusMessage, setQuestionStatusMessage] = useState({ text: '', isError: false, rejectedRows: [] });
  const [showBankAiModal, setShowBankAiModal] = useState(false);
  const [dashboardQuizzes, setDashboardQuizzes] = useState([]);
  const [pendingRetakeRequests, setPendingRetakeRequests] = useState([]);
  const [showDashboardIncidentLog, setShowDashboardIncidentLog] = useState(false);

  // Keep dashboard quizzes & pending retake requests fresh
  useEffect(() => {
    if (!isOpen || !isAuthenticated || activeTab !== 'dashboard') return;
    let cancelled = false;
    const loadDashboardSummary = async () => {
      if (can('manage_quiz')) {
        const qRes = await apiAdminListQuizzes();
        if (!cancelled && qRes?.success && Array.isArray(qRes.quizzes)) {
          setDashboardQuizzes(qRes.quizzes);
        }
      }
      if (can('manage_retakes')) {
        const rRes = await apiAdminListRetakeRequests();
        if (!cancelled && rRes?.success && Array.isArray(rRes.requests)) {
          setPendingRetakeRequests(rRes.requests.filter((r) => r.status === 'PENDING'));
        }
      }
    };
    loadDashboardSummary();
    const timer = setInterval(loadDashboardSummary, 25000);
    const onRetakeChanged = () => loadDashboardSummary();
    window.addEventListener('bob_retake_updated', onRetakeChanged);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('bob_retake_updated', onRetakeChanged);
    };
  }, [isOpen, isAuthenticated, activeTab]);

  // Settings -> AI Provider state (Super Admin only)
  const [aiProviderForm, setAiProviderForm] = useState({
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    apiKey: '',
    configured: false,
    keyLast4: '',
    updatedAt: null,
  });
  const [aiProviderLoading, setAiProviderLoading] = useState(false);
  const [aiProviderBusy, setAiProviderBusy] = useState(false);
  const [aiProviderMsg, setAiProviderMsg] = useState({ text: '', isError: false });

  useEffect(() => {
    if (!isOpen || !isAuthenticated || !isSuperAdmin || activeTab !== 'aiProvider') return;
    let cancelled = false;
    setAiProviderLoading(true);
    apiAdminGetAiProvider().then((res) => {
      if (cancelled) return;
      if (res.success) {
        const nextProvider = res.provider || 'gemini';
        const nextModel = nextProvider === 'gemini' && (!res.model || res.model === 'gemini-2.5-flash')
          ? 'gemini-3.8-flash'
          : (res.model || 'gemini-3.8-flash');
        setAiProviderForm((prev) => ({
          ...prev,
          provider: nextProvider,
          model: nextModel,
          apiKey: '',
          configured: Boolean(res.configured),
          keyLast4: res.keyLast4 || '',
          updatedAt: res.updatedAt || null,
        }));
      }
      setAiProviderLoading(false);
    }).catch(() => {
      if (!cancelled) setAiProviderLoading(false);
    });
    return () => { cancelled = true; };
  }, [isOpen, isAuthenticated, isSuperAdmin, activeTab]);

  // Settings -> Student Menus Visibility (Super Admin only)
  const [studentMenusForm, setStudentMenusForm] = useState({
    overview: true,
    aiPractice: true,
    team: false,
    quiz: true,
    announcements: true,
    rules: true,
    admit: true,
  });
  const [studentMenusLoading, setStudentMenusLoading] = useState(false);
  const [studentMenusBusy, setStudentMenusBusy] = useState(false);
  const [studentMenusMsg, setStudentMenusMsg] = useState({ text: '', isError: false });

  useEffect(() => {
    if (!isOpen || !isAuthenticated || !isSuperAdmin || activeTab !== 'studentMenus') return;
    let cancelled = false;
    setStudentMenusLoading(true);
    apiAdminGetStudentMenus().then((res) => {
      if (cancelled) return;
      if (res.success && res.visibility) {
        setStudentMenusForm((prev) => ({ ...prev, ...res.visibility, overview: true }));
      }
      setStudentMenusLoading(false);
    }).catch(() => {
      if (!cancelled) setStudentMenusLoading(false);
    });
    return () => { cancelled = true; };
  }, [isOpen, isAuthenticated, isSuperAdmin, activeTab]);

  // Deduplicate live login cards so student appears only ONCE
  const uniqueLiveStudentLogins = useMemo(() => {
    const seen = new Set();
    const result = [];
    for (const log of (liveStudentLogins || [])) {
      if (!log) continue;
      const key = (log.studentId || log.email || log.fullName || '').toLowerCase().trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        result.push(log);
      }
    }
    return result;
  }, [liveStudentLogins]);

  // Unique deduplicated participants list (scoped for department/semester-restricted sub-admins)
  const uniqueParticipants = useMemo(() => {
    const scopedDepts = !isSuperAdmin && Array.isArray(adminProfile?.assignedDepartments)
      ? adminProfile.assignedDepartments.map((d) => {
          const s = String(d || '').toLowerCase();
          if (s.includes('computer science')) return 'bs computer science';
          if (s.includes('software engineering')) return 'bs software engineering';
          return s;
        }).filter(Boolean)
      : [];
    const scopedSems = !isSuperAdmin && Array.isArray(adminProfile?.assignedSemesters)
      ? adminProfile.assignedSemesters.filter(Boolean)
      : [];
    const canonDept = (raw) => {
      const s = String(raw || '').toLowerCase();
      if (s.includes('computer science')) return 'bs computer science';
      if (s.includes('software engineering')) return 'bs software engineering';
      return s;
    };

    const seen = new Set();
    const result = [];
    for (const p of (participants || [])) {
      if (!p) continue;
      if (scopedDepts.length > 0 && !scopedDepts.includes(canonDept(p.department || p.degreeProgram))) continue;
      if (scopedSems.length > 0 && !scopedSems.includes(String(p.semester || '').trim())) continue;
      const key = (p.studentId || p.email || p.id || '').toUpperCase().trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        result.push(p);
      }
    }
    return result;
  }, [participants, isSuperAdmin, adminProfile]);

  // Filtered participants list
  const filteredParticipants = useMemo(() => {
    return uniqueParticipants.filter((p) => {
      const q = studentSearch.trim().toLowerCase();
      const matchesQuery = !q || [p.fullName, p.studentId, p.id, p.email, p.phone]
        .some((v) => (v || '').toLowerCase().includes(q));
      const matchesDept = departmentFilter === 'All' || p.department === departmentFilter;
      const matchesSem = semesterFilter === 'All' || p.semester === semesterFilter;
      return matchesQuery && matchesDept && matchesSem;
    });
  }, [uniqueParticipants, studentSearch, departmentFilter, semesterFilter]);

  // Sync local theme with parent currentTheme
  useEffect(() => {
    if (currentTheme) {
      setLocalTheme(currentTheme);
    }
  }, [currentTheme]);

  // Handle Theme Toggle
  const handleToggleThemeClick = () => {
    if (onToggleTheme) {
      onToggleTheme();
    } else {
      setLocalTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
    }
  };

  const isDark = (onToggleTheme ? currentTheme : localTheme) === 'dark';

  // Always show latest students and questions when opened
  useEffect(() => {
    if (isOpen) {
      setParticipants(getStoredParticipants());
      try {
        setQuestions(localStorage.getItem('bob_quiz_questions') !== null ? getStoredQuestions() : []);
      } catch {
        setQuestions([]);
      }
      setIsAuthenticated(getAdminAuth());
      // Central server sync for real-time candidate data
      apiGetParticipants().then((serverList) => {
        if (serverList && Array.isArray(serverList)) {
          setParticipants(serverList);
          try {
            localStorage.setItem('bob_quiz_participants', JSON.stringify(serverList));
          } catch {}
        }
      }).catch(() => {});

      // Central server sync for Question Bank
      apiGetQuestions({}, { strict: true }).then((serverQuestions) => {
        if (Array.isArray(serverQuestions)) {
          setQuestions(serverQuestions);
          saveStoredQuestions(serverQuestions);
        }
      }).catch(() => {});

      // Central server sync for Competition Subjects & Settings
      apiGetCompetition().then((comp) => {
        if (comp && !comp.fromCache && Array.isArray(comp.subjects)) {
          setSubjects(comp.subjects);
          saveStoredSubjects(comp.subjects);
        }
      }).catch(() => {});
    }
  }, [isOpen]);

  useEffect(() => {
    if (competitionData && competitionData.participants) {
      setParticipants(competitionData.participants);
    }
  }, [competitionData?.participants]);

  useEffect(() => {
    if (competitionData && competitionData.details) {
      setDetails(competitionData.details);
    }
  }, [competitionData?.details]);

  useEffect(() => {
    if (competitionData && competitionData.subjects) {
      setSubjects(competitionData.subjects);
    }
  }, [competitionData?.subjects]);

  useEffect(() => {
    if (competitionData && competitionData.rounds) {
      setRounds(competitionData.rounds);
    }
  }, [competitionData?.rounds]);

  useEffect(() => {
    if (competitionData && competitionData.rules) {
      setRules(competitionData.rules);
    }
  }, [competitionData?.rules]);

  // Manage body class for admin isolation & sync auth state when opened via unified login
  useEffect(() => {
    if (isOpen) {
      document.body.classList.add('admin-mode');
      setIsAuthenticated(getAdminAuth());
      setAdminProfileState(getAdminProfile());
    } else {
      document.body.classList.remove('admin-mode');
    }
    return () => {
      document.body.classList.remove('admin-mode');
    };
  }, [isOpen]);

  // Real-Time Proctoring Malpractice Alert Poller & Instant Cross-Tab Breach Listener
  useEffect(() => {
    if (!isOpen || !isAuthenticated) return;

    const handleStorageProctor = (e) => {
      if (e.key === 'bob_live_proctor_alert_event' && e.newValue) {
        try {
          const alert = JSON.parse(e.newValue);
          setLiveProctorAlerts((prev) => [alert, ...prev.filter((x) => x.id !== alert.id)]);
          showDesktopCheatingAlert(alert);
          setShowProctorToast(true);
          if (!isSirenMuted) {
            playAntiCheatBuzzer();
          }
        } catch {}
      }
    };

    const handleCustomProctor = (e) => {
      if (e.detail) {
        const alert = e.detail;
        setLiveProctorAlerts((prev) => [alert, ...prev.filter((x) => x.id !== alert.id)]);
        setShowProctorToast(true);
        if (!isSirenMuted) {
          playAntiCheatBuzzer();
        }
      }
    };

    window.addEventListener('storage', handleStorageProctor);
    window.addEventListener('bob_proctor_breach_detected', handleCustomProctor);

    let alertsInFlight = false;
    const pollAlerts = async () => {
      if (alertsInFlight || document.hidden) return;
      alertsInFlight = true;
      const versionAtStart = proctorMutationVersionRef.current;
      try {
        const alerts = await apiGetProctorAlerts();
        if (proctorMutationVersionRef.current !== versionAtStart) return;
        if (Array.isArray(alerts)) {
          setLiveProctorAlerts(alerts);
          setSeenAlertIds((prevSeen) => {
            const newAlerts = alerts.filter((a) => !a.acknowledged && !prevSeen.has(a.id));
            if (newAlerts.length === 0) return prevSeen;
            newAlerts.forEach((a) => showDesktopCheatingAlert(a));
            setShowProctorToast(true);
            if (!isSirenMuted) {
              playAntiCheatBuzzer();
            }
            return new Set(alerts.filter((a) => !a.acknowledged).map((a) => a.id));
          });
        }
      } catch {} finally {
        alertsInFlight = false;
      }
    };

    pollAlerts();
    const interval = setInterval(pollAlerts, 12000);
    return () => {
      window.removeEventListener('storage', handleStorageProctor);
      window.removeEventListener('bob_proctor_breach_detected', handleCustomProctor);
      clearInterval(interval);
    };
  }, [isOpen, isAuthenticated, isSirenMuted]);

  const handleActionOnCheatingAlert = async (alertId, action) => {
    proctorMutationVersionRef.current += 1;
    try {
      const result = await apiAcknowledgeProctorAlert(alertId, action);
      if (result && result.success === false && result.error) {
        window.alert(result.error);
      }
      setActiveCheatingAlert(null);
      const updated = await apiGetProctorAlerts();
      if (Array.isArray(updated)) setLiveProctorAlerts(updated);
      const serverList = await apiGetParticipants();
      if (serverList && Array.isArray(serverList)) setParticipants(serverList);
    } catch {}
  };

  const handleDismissAllAlerts = async () => {
    proctorMutationVersionRef.current += 1;
    try {
      await apiDismissAllProctorAlerts();
      setShowProctorToast(false);
      setActiveCheatingAlert(null);
      const updated = await apiGetProctorAlerts();
      if (Array.isArray(updated)) setLiveProctorAlerts(updated);
    } catch {}
  };

  const handleDismissStudentAlerts = async (studentId) => {
    const targetId = String(studentId || 'UNKNOWN_STUDENT').trim();
    proctorMutationVersionRef.current += 1;
    setLiveProctorAlerts((prev) =>
      (prev || []).filter((a) => String(a.studentId || 'UNKNOWN_STUDENT').trim() !== targetId)
    );
    if (
      activeCheatingAlert &&
      String(activeCheatingAlert.studentId || 'UNKNOWN_STUDENT').trim() === targetId
    ) {
      setActiveCheatingAlert(null);
    }
    if (proctorFilterId === targetId) {
      setProctorFilterId('ALL');
    }
    try {
      await apiClearStudentProctorAlerts(targetId);
      const updated = await apiGetProctorAlerts();
      if (Array.isArray(updated)) setLiveProctorAlerts(updated);
    } catch {}
  };

  const handleClearSingleAlert = async (alertId) => {
    proctorMutationVersionRef.current += 1;
    setLiveProctorAlerts((prev) => (prev || []).filter((a) => a.id !== alertId));
    if (activeCheatingAlert && activeCheatingAlert.id === alertId) {
      setActiveCheatingAlert(null);
    }
    try {
      await apiClearProctorAlert(alertId);
      const updated = await apiGetProctorAlerts();
      if (Array.isArray(updated)) setLiveProctorAlerts(updated);
    } catch {}
  };

  const handleClearAllAlerts = async () => {
    proctorMutationVersionRef.current += 1;
    setLiveProctorAlerts([]);
    setShowProctorToast(false);
    setActiveCheatingAlert(null);
    setProctorFilterId('ALL');
    setSeenAlertIds(new Set());
    try {
      await apiClearAllProctorAlerts();
      const updated = await apiGetProctorAlerts();
      if (Array.isArray(updated)) setLiveProctorAlerts(updated);
    } catch {}
  };

  // Handle Login
  const handleLogin = async (e) => {
    e.preventDefault();
    const correctPassword = getAdminPassword();
    const effectiveUsername = (adminUsername || 'admin@comsats.edu.pk').trim();
    const effectivePasscode = (passcode || '').trim();

    let loginError = '';
    let isNetworkError = false;
    // 1. Centralized server authentication with JWT
    try {
      const res = await apiAdminLogin(effectiveUsername, effectivePasscode);
      if (res && !res.success && res.error) loginError = res.error;
      if (res && res.networkError) isNetworkError = true;
      if (res && res.success) {
        setAdminProfileState(getAdminProfile());
        setIsAuthenticated(true);
        if (rememberMe) {
          setAdminAuth(true);
        }
        setAuthError('');
        setPasscode('');
        // Fetch latest participants from central server
        const serverList = await apiGetParticipants();
        if (serverList && Array.isArray(serverList)) {
          setParticipants(serverList);
        }
        return;
      }
    } catch {
      isNetworkError = true;
    }

    // 2. Local offline fallback ONLY when backend is unreachable
    if (isNetworkError && (effectivePasscode === correctPassword || effectivePasscode === 'cuivhr1234')) {
      setAdminProfile({ role: 'admin', adminLevel: 'super', username: effectiveUsername });
      setAdminProfileState(getAdminProfile());
      setIsAuthenticated(true);
      if (rememberMe) {
        setAdminAuth(true);
      }
      setAuthError('');
      setPasscode('');
    } else {
      setAuthError(loginError || 'Invalid administrator credentials. Username or password does not match.');
    }
  };

  const handleLogout = () => {
    setAdminProfile(null);
    setAdminProfileState(null);
    setIsAuthenticated(false);
    setAdminAuth(false);
    setAdminAuthToken('');
    try {
      localStorage.removeItem('bob_quiz_questions');
      localStorage.removeItem('bob_competition_subjects_v2');
    } catch {}
    setQuestions([]);
    setPasscode('');
    setAuthError('');
    onClose && onClose();
  };

  const [showAccountModal, setShowAccountModal] = useState(false);
  const [acctEmail, setAcctEmail] = useState('');
  const [acctFullName, setAcctFullName] = useState('');
  const [acctCurrentPass, setAcctCurrentPass] = useState('');
  const [acctNewPass, setAcctNewPass] = useState('');
  const [acctConfirmPass, setAcctConfirmPass] = useState('');
  const [acctSaving, setAcctSaving] = useState(false);
  const [acctMessage, setAcctMessage] = useState({ text: '', isError: false });

  const openAccountModal = () => {
    const currentEmail = adminProfile?.email || adminProfile?.username || adminUsername || 'admin@comsats.edu.pk';
    const currentName = adminProfile?.fullName || (isSuperAdmin ? 'System Administrator' : 'Sub-Admin');
    setAcctEmail(currentEmail);
    setAcctFullName(currentName);
    setAcctCurrentPass('');
    setAcctNewPass('');
    setAcctConfirmPass('');
    setAcctMessage({ text: '', isError: false });
    setShowAccountModal(true);
  };

  const handleUpdateMyAccount = async (e) => {
    e.preventDefault();
    setAcctMessage({ text: '', isError: false });
    const cleanEmail = acctEmail.trim().toLowerCase();
    if (!cleanEmail || cleanEmail.length < 3 || /\s/.test(cleanEmail)) {
      setAcctMessage({ text: 'Admin username/email must be at least 3 characters with no spaces.', isError: true });
      return;
    }
    if (!acctCurrentPass) {
      setAcctMessage({ text: 'Please enter your current password to confirm changes.', isError: true });
      return;
    }
    if (acctNewPass || acctConfirmPass) {
      const minLen = isSuperAdmin ? 4 : 6;
      if (acctNewPass.length < minLen) {
        setAcctMessage({ text: `New password must be at least ${minLen} characters.`, isError: true });
        return;
      }
      if (acctNewPass !== acctConfirmPass) {
        setAcctMessage({ text: 'New passwords do not match.', isError: true });
        return;
      }
    }

    setAcctSaving(true);
    const res = await apiUpdateMyAdminAccount({
      currentPassword: acctCurrentPass,
      newEmail: cleanEmail,
      ...(acctNewPass ? { newPassword: acctNewPass } : {}),
      ...(!isSuperAdmin && acctFullName.trim() ? { fullName: acctFullName.trim() } : {}),
    });
    setAcctSaving(false);

    if (res && res.success) {
      setAdminProfileState(getAdminProfile());
      if (res.adminEmail && isSuperAdmin) {
        setAdminUsername(res.adminEmail);
        setAdminEmailInput(res.adminEmail);
      }
      setAcctCurrentPass('');
      setAcctNewPass('');
      setAcctConfirmPass('');
      setAcctMessage({
        text: 'Account updated! Use your new email & password next time you log in.',
        isError: false,
      });
    } else {
      setAcctMessage({
        text: (res && res.error) || 'Could not update account credentials.',
        isError: true,
      });
    }
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();

    if (!currentPassInput) {
      setPassChangeMessage({ text: 'Current passcode is required.', isError: true });
      return;
    }

    if (!newPassInput || newPassInput.length < 4) {
      setPassChangeMessage({ text: 'New passcode must be at least 4 characters long.', isError: true });
      return;
    }

    if (newPassInput !== confirmPassInput) {
      setPassChangeMessage({ text: 'New passcodes do not match.', isError: true });
      return;
    }

    const res = await apiUpdateMyAdminAccount({
      currentPassword: currentPassInput,
      newEmail: adminEmailInput?.trim() || adminProfile?.email || adminUsername || 'admin@comsats.edu.pk',
      newPassword: newPassInput,
    });

    if (res && res.success) {
      setAdminProfileState(getAdminProfile());
      if (res.adminEmail) {
        setAdminUsername(res.adminEmail);
        setAdminEmailInput(res.adminEmail);
      }
      setPassChangeMessage({ text: 'Admin email and password updated successfully!', isError: false });
      setCurrentPassInput('');
      setNewPassInput('');
      setConfirmPassInput('');
      setTimeout(() => {
        setPassChangeMessage({ text: '', isError: false });
      }, 4000);
    } else {
      setPassChangeMessage({ text: (res && res.error) || 'Failed to update credentials.', isError: true });
    }
  };

  // Save all changes to local storage & trigger parent re-render
  const handleSaveAll = async () => {
    saveStoredDetails(details);
    saveStoredSubjects(subjects);
    saveStoredRounds(rounds);
    saveStoredRules(rules);
    if (details.defaultEventDate) {
      setStoredEventDate(details.defaultEventDate);
    }

    // Central server sync
    try {
      await apiSaveCompetition({ details, subjects, rounds, rules });
    } catch {}

    onDataUpdated && onDataUpdated({
      details,
      subjects,
      rounds,
      rules,
      participants,
    });

    setSaveAlert(true);
    setTimeout(() => setSaveAlert(false), 3500);
  };

  // Reset to original factory defaults
  const handleResetDefaults = () => {
    if (window.confirm("Are you sure you want to reset all competition data, subjects, rounds, rules and participants to factory defaults? This action cannot be undone.")) {
      resetAllToDefaults();
      window.location.reload();
    }
  };

  const emptyStudent = {
    fullName: '',
    studentId: '',
    email: '',
    phone: '',
    department: 'BS Computer Science',
    semester: '7th Semester',
  };

  const syncParticipants = (updated) => {
    setParticipants(updated);
    onDataUpdated && onDataUpdated({ participants: updated });
  };

  // Participant deletion
  const handleDeleteParticipant = async (p) => {
    if (!window.confirm(`Delete candidate "${p.fullName}" (${p.studentId}) from registered roster?`)) return;
    let res;
    try {
      res = await apiDeleteParticipant(p.id, p.studentId);
    } catch (err) {
      res = { success: false, error: err.message };
    }
    if (!res || !res.success) {
      window.alert(res?.error || 'Failed to delete candidate. Please try again.');
      return;
    }
    deleteParticipants([p.id]);
    syncParticipants(participants.filter((x) => x.id !== p.id && x.studentId !== p.studentId));
  };

  const handleDeleteAllParticipants = async () => {
    if (!participants.length) return;
    const typed = window.prompt(
      `DANGER: Are you sure you want to delete ALL ${participants.length} registered candidates?\n\nType DELETE ALL to confirm:`
    );
    if (typed !== 'DELETE ALL') return;
    const res = await apiDeleteAllParticipants(participants);
    if (!res || !res.success) {
      window.alert(res?.error || 'Failed to delete all candidates. Super Admin permission is required.');
      return;
    }
    syncParticipants(deleteParticipants(participants.map((p) => p.id)));
  };

  const openAddForm = () => {
    setEditingId(null);
    setStudentError('');
    const subDept = !isSuperAdmin && Array.isArray(adminProfile?.assignedDepartments) && adminProfile.assignedDepartments.length > 0
      ? adminProfile.assignedDepartments[0]
      : emptyStudent.department;
    const subSem = !isSuperAdmin && Array.isArray(adminProfile?.assignedSemesters) && adminProfile.assignedSemesters.length > 0
      ? adminProfile.assignedSemesters[0]
      : emptyStudent.semester;
    setNewParticipant({
      ...emptyStudent,
      department: subDept,
      semester: subSem,
    });
    setActiveTab('participants');
    setIsAddingUser(true);
  };

  const openEditForm = (p) => {
    setEditingId(p.id);
    setStudentError('');
    setNewParticipant({
      fullName: p.fullName,
      studentId: p.studentId,
      email: p.email,
      phone: p.phone,
      department: p.department,
      semester: p.semester,
    });
    setIsAddingUser(true);
  };

  const closeStudentForm = () => {
    setIsAddingUser(false);
    setEditingId(null);
    setStudentError('');
    setNewParticipant(emptyStudent);
  };

  const handleAddParticipant = async (e) => {
    e.preventDefault();
    const fullName = newParticipant.fullName.trim();
    const studentId = newParticipant.studentId.trim().toUpperCase();
    if (!fullName || !studentId) return;

    const duplicate = participants.some(
      (p) => p.studentId.toUpperCase() === studentId && p.id !== editingId
    );
    if (duplicate) {
      setStudentError('A candidate with this Student ID is already enrolled.');
      return;
    }

    if (editingId) {
      const updatedFields = {
        fullName,
        studentId,
        email: newParticipant.email.trim(),
        phone: newParticipant.phone.trim(),
        department: newParticipant.department,
        semester: newParticipant.semester,
      };
      let res;
      try {
        res = await apiUpdateParticipant(editingId, updatedFields);
      } catch (err) {
        res = { success: false, error: err.message };
      }
      if (!res || !res.success) {
        setStudentError(res?.error || 'Failed to update candidate. Please try again.');
        return;
      }
      updateParticipant(editingId, updatedFields);
      syncParticipants(participants.map((x) => (x.id === editingId ? { ...x, ...updatedFields } : x)));
    } else {
      const record = {
        id: generateParticipantId(participants),
        fullName,
        studentId,
        email: newParticipant.email.trim() || 'candidate@comsats.edu.pk',
        phone: newParticipant.phone.trim() || '+92 300 0000000',
        department: newParticipant.department,
        semester: newParticipant.semester,
        registeredAt: new Date().toISOString(),
      };
      try {
        await apiRegisterParticipant(record);
      } catch {}
      saveParticipant(record);
      syncParticipants([record, ...participants]);
    }
    closeStudentForm();
  };

  // Subject helpers
  const persistSubjectsList = async (updatedSubjects, flashText = '') => {
    try {
      const res = await apiSaveCompetition({ details, subjects: updatedSubjects, rounds, rules });
      if (!res || res.success === false) {
        const errMsg = res?.error || 'Failed to save subjects on the server.';
        setSubjectActionMsg({ text: errMsg, isError: true });
        return { success: false, error: errMsg };
      }
    } catch (err) {
      const errMsg = err?.message || 'Failed to save subjects on the server.';
      setSubjectActionMsg({ text: errMsg, isError: true });
      return { success: false, error: errMsg };
    }

    setSubjects(updatedSubjects);
    saveStoredSubjects(updatedSubjects);
    onDataUpdated && onDataUpdated({
      details,
      subjects: updatedSubjects,
      rounds,
      rules,
      participants,
    });
    if (flashText) {
      setSubjectActionMsg({ text: flashText, isError: false });
      setTimeout(() => setSubjectActionMsg((m) => (m.text === flashText ? { text: '', isError: false } : m)), 4000);
    }
    return { success: true };
  };

  const ensureSubjectsRegistered = async (candidateNames = [], baseSubjects = subjects) => {
    const cleanNames = [...new Set(
      (candidateNames || [])
        .map((n) => String(n || '').trim())
        .filter(Boolean)
    )];
    if (cleanNames.length === 0) return { added: [], subjects: baseSubjects || [] };
    const currentList = Array.isArray(baseSubjects) ? baseSubjects : [];
    const existingKeys = new Set(currentList.map((s) => String(s?.name || '').trim().toLowerCase()));
    const added = [];
    cleanNames.forEach((name) => {
      if (!existingKeys.has(name.toLowerCase())) {
        existingKeys.add(name.toLowerCase());
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `subj_${Date.now()}`;
        const codePrefix = name.split(/\s+/).filter(Boolean).slice(0, 3).map((w) => w[0]).join('').toUpperCase() || 'SUB';
        added.push({
          id: `${slug}_${Date.now().toString().slice(-3)}`,
          code: `${codePrefix}-${100 + currentList.length + added.length + 1}`,
          name,
          icon: 'Code2',
          difficulty: 'Moderate',
          description: `Curated competition track for ${name} (Easy, Moderate & Advance questions).`,
          topics: ['Fundamentals', 'Core Concepts', 'Applied Scenarios', 'Advanced Security & Architecture'],
          isActive: true,
        });
      }
    });
    if (added.length > 0) {
      const merged = [...currentList, ...added];
      const saveRes = await persistSubjectsList(merged, `Registered ${added.length} subject(s).`);
      if (!saveRes.success) return { added: [], subjects: currentList, error: saveRes.error };
      return { added, subjects: merged };
    }
    return { added: [], subjects: currentList };
  };

  const syncTopicsToSubjects = async (subjectTopicPairs = [], baseSubjects = subjects) => {
    const list = Array.isArray(baseSubjects) ? baseSubjects.map((s) => ({
      ...s,
      topics: Array.isArray(s.topics) ? [...s.topics] : [],
    })) : [];
    let changed = false;
    for (const { subject, topic } of subjectTopicPairs) {
      const cleanSubj = String(subject || '').trim().toLowerCase();
      const cleanTopic = String(topic || '').trim();
      if (!cleanSubj || !cleanTopic) continue;
      const target = list.find((s) => String(s?.name || '').trim().toLowerCase() === cleanSubj);
      if (!target) continue;
      const hasTopic = target.topics.some((t) => String(t || '').trim().toLowerCase() === cleanTopic.toLowerCase());
      if (!hasTopic) {
        target.topics.push(cleanTopic);
        changed = true;
      }
    }
    if (changed) {
      await persistSubjectsList(list);
    }
  };

  const updateSubject = (index, field, value) => {
    const updated = [...subjects];
    if (field === 'topics') {
      updated[index][field] = value.split(',').map((s) => s.trim());
    } else {
      updated[index][field] = value;
    }
    setSubjects(updated);
  };

  const openAddSubjectModal = () => {
    setNewSubjectForm({
      name: '',
      code: '',
      difficulty: 'Moderate',
      description: '',
      topicsText: '',
    });
    setShowAddSubjectModal(true);
  };

  const handleCreateSubject = async (e) => {
    e.preventDefault();
    const cleanName = newSubjectForm.name.trim();
    if (!cleanName) return;
    const duplicate = (subjects || []).some(
      (s) => String(s.name || '').trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      setSubjectActionMsg({ text: `Subject "${cleanName}" already exists.`, isError: true });
      return;
    }
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `subj_${Date.now()}`;
    const autoCode = cleanName.split(/\s+/).filter(Boolean).slice(0, 3).map((w) => w[0]).join('').toUpperCase() || 'CS';
    const newSubj = {
      id: `${slug}_${Date.now().toString().slice(-4)}`,
      code: newSubjectForm.code.trim() || `${autoCode}-${100 + (subjects || []).length + 1}`,
      name: cleanName,
      icon: 'Code2',
      difficulty: newSubjectForm.difficulty || 'Moderate',
      description: newSubjectForm.description.trim() || `Subject track for ${cleanName} across Easy, Moderate, and Advance levels.`,
      topics: newSubjectForm.topicsText.trim()
        ? newSubjectForm.topicsText.split(',').map((t) => t.trim()).filter(Boolean)
        : ['Core Fundamentals', 'Intermediate Concepts', 'Advance Problem Solving'],
      isActive: true,
    };

    const nextSubjects = [...(subjects || []), newSubj];
    const saveRes = await persistSubjectsList(nextSubjects, `Subject "${cleanName}" added and saved!`);
    if (!saveRes.success) return;
    setShowAddSubjectModal(false);
    if (isEditingQuestion && editingQuestion) {
      setEditingQuestion({ ...editingQuestion, subject: cleanName });
    } else if (activeTab === 'questions') {
      setQuestionSubjectFilter(cleanName);
    }
  };

  const reloadQuestionsFromServer = async () => {
    const fresh = await apiGetQuestions({}, { strict: true });
    if (Array.isArray(fresh)) {
      setQuestions(fresh);
      saveStoredQuestions(fresh);
    }
    return fresh;
  };

  const normalizeClientQuestionRecord = (q) => {
    const opts = Array.isArray(q.options) && q.options.length > 0
      ? q.options
      : [q.optionA, q.optionB, q.optionC, q.optionD].map((o) => String(o || '').trim()).filter(Boolean);
    const subj = String(q.subject || q.subjectName || 'General Computer Science').trim();
    const qSet = String(q.questionSet || q.topic || '').trim();
    const cIdx = typeof q.correct === 'number' ? q.correct : 0;
    return {
      ...q,
      subject: subj,
      subjectName: subj,
      topic: qSet,
      questionSet: qSet,
      options: opts,
      optionA: opts[0] || '',
      optionB: opts[1] || '',
      optionC: opts[2] || '',
      optionD: opts[3] || '',
      correct: cIdx,
      correctOption: q.correctOption || ['A', 'B', 'C', 'D'][cIdx] || 'A',
    };
  };

  const handleDeleteSubjectByName = async (subjectName) => {
    const sName = String(subjectName || '').trim();
    if (!sName) return;
    const lowerTarget = sName.toLowerCase();
    const matchingQuestions = (questions || []).filter(
      (q) => String(q.subject || q.subjectName || '').trim().toLowerCase() === lowerTarget
    );
    const qCount = matchingQuestions.length;

    const msg = qCount > 0
      ? `Delete subject "${sName}" AND all ${qCount} question(s) inside it permanently?`
      : `Delete subject "${sName}"?`;
    if (!window.confirm(msg)) return;

    if (qCount > 0) {
      const delRes = await apiDeleteQuestions({ subject: sName });
      if (!delRes || !delRes.success) {
        setQuestionStatusMessage({
          text: delRes?.error || `Failed to delete questions for "${sName}".`,
          isError: true,
          rejectedRows: [],
        });
        return;
      }
      await reloadQuestionsFromServer();
      setSelectedQuestionIds([]);
    }

    const nextSubjects = (subjects || []).filter(
      (s) => String(s?.name || '').trim().toLowerCase() !== lowerTarget
    );
    const subjSaveRes = await persistSubjectsList(nextSubjects, `Subject "${sName}" deleted.`);
    if (!subjSaveRes.success) {
      setQuestionStatusMessage({
        text: subjSaveRes.error || `Failed to delete subject "${sName}".`,
        isError: true,
        rejectedRows: [],
      });
      return;
    }

    if (questionSubjectFilter.toLowerCase() === lowerTarget) {
      setQuestionSubjectFilter('All');
    }
    setQuestionStatusMessage({
      text: qCount > 0
        ? `Deleted subject "${sName}" along with ${qCount} question(s).`
        : `Deleted subject "${sName}".`,
      isError: false,
      rejectedRows: [],
    });
    setTimeout(() => setQuestionStatusMessage({ text: '', isError: false, rejectedRows: [] }), 4000);
  };

  const handleDeleteSubject = async (idx, subjectObj) => {
    const sName = subjectObj?.name || '';
    if (sName) {
      await handleDeleteSubjectByName(sName);
      return;
    }
    if (!window.confirm('Delete this subject?')) return;
    const nextSubjects = subjects.filter((_, i) => i !== idx);
    await persistSubjectsList(nextSubjects, 'Subject removed.');
  };

  const handleRemoveDuplicateQuestions = async () => {
    const seen = new Set();
    const duplicateIds = [];
    for (const q of (questions || [])) {
      const key = `${String(q.subject || q.subjectName || '').trim().toLowerCase()}::${String(q.question || '').trim().toLowerCase()}`;
      if (seen.has(key)) {
        if (q.id) duplicateIds.push(q.id);
      } else {
        seen.add(key);
      }
    }
    if (duplicateIds.length === 0) return;
    if (!window.confirm(`Remove ${duplicateIds.length} duplicate question(s) from the Question Bank?`)) return;

    const res = await apiDeleteQuestionsByIds(duplicateIds);
    if (!res || !res.success) {
      setQuestionStatusMessage({
        text: res?.error || 'Failed to remove duplicate questions.',
        isError: true,
        rejectedRows: [],
      });
      return;
    }

    setSelectedQuestionIds([]);
    await reloadQuestionsFromServer();
    setQuestionStatusMessage({
      text: `Removed ${res.removed ?? duplicateIds.length} duplicate question(s).`,
      isError: false,
      rejectedRows: [],
    });
    setTimeout(() => setQuestionStatusMessage({ text: '', isError: false, rejectedRows: [] }), 4000);
  };

  const handleClearAllSubjects = async () => {
    if (!subjects.length) return;
    if (!window.confirm(`Warning: Remove ALL ${subjects.length} subjects? You can add new custom subjects anytime.`)) return;
    const res = await persistSubjectsList([], 'All subjects cleared. Add your new subjects below.');
    if (!res?.success) return;
    if (questions.length > 0 && window.confirm(`Also delete all ${questions.length} question(s) in the Question Bank so none remain as UNREGISTERED?`)) {
      const delRes = await apiDeleteQuestions();
      if (delRes && delRes.success) {
        setSelectedQuestionIds([]);
        await reloadQuestionsFromServer();
      } else {
        setSubjectActionMsg({
          text: delRes?.error || 'Subjects cleared, but failed to delete Question Bank questions.',
          isError: true,
        });
      }
    }
    setQuestionSubjectFilter('All');
  };

  // Round helpers
  const updateRound = (index, field, value) => {
    const updated = [...rounds];
    updated[index][field] = value;
    setRounds(updated);
  };

  // =========================================================================
  // Question Bank Actions & Excel File Handlers
  // =========================================================================
  const matchesDifficultyFilter = (qDiff, filterVal) => {
    if (!filterVal || filterVal === 'All') return true;
    const d = String(qDiff || 'Moderate').trim().toLowerCase();
    if (filterVal === 'Easy') return d === 'easy';
    if (filterVal === 'Moderate') return d === 'moderate' || d === 'medium' || d === 'intermediate';
    if (filterVal === 'Advance') return d === 'advance' || d === 'advanced' || d === 'hard';
    return d === filterVal.toLowerCase();
  };

  const emptyQuestion = {
    subject: subjects[0]?.name || '',
    round: 'Round 1 (MCQs)',
    question: '',
    optionA: '',
    optionB: '',
    optionC: '',
    optionD: '',
    correctOption: 'A',
    correct: 0,
    explanation: '',
    difficulty: 'Moderate'
  };

  const handleDownloadQuestionsTemplate = (targetSubject = '') => {
    const cleanSubject = typeof targetSubject === 'string' && targetSubject !== 'All' ? targetSubject.trim() : '';
    downloadQuestionsTemplate(cleanSubject);
  };

  const handleExportQuestionsExcel = (targetSubject = '') => {
    const cleanSubject = typeof targetSubject === 'string' && targetSubject !== 'All' ? targetSubject.trim() : '';
    if (cleanSubject) {
      const subjectQuestions = questions.filter(
        (q) => (q.subject || q.subjectName || '').trim().toLowerCase() === cleanSubject.toLowerCase()
      );
      exportQuestionsToExcel(subjectQuestions.length ? subjectQuestions : filteredQuestions);
    } else {
      exportQuestionsToExcel(filteredQuestions.length && (questionDifficultyFilter !== 'All' || questionSearch.trim()) ? filteredQuestions : questions);
    }
  };

  const handleQuestionsImport = async (e, defaultSubject = '') => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const fallbackSub = typeof defaultSubject === 'string' && defaultSubject !== 'All'
      ? defaultSubject
      : (questionSubjectFilter !== 'All' ? questionSubjectFilter : '');

    setIsUploadingQuestions(true);
    const subLabel = fallbackSub ? ` (default: "${fallbackSub}")` : '';
    setQuestionStatusMessage({
      text: `Parsing & importing "${file.name}"${subLabel}...`,
      isError: false,
      isEncrypted: false,
      rejectedRows: [],
    });

    try {
      const parseResult = await parseQuestionsFile(
        file,
        fallbackSub,
        questionSetFilter !== 'All' && questionSetFilter !== '__untagged__' ? questionSetFilter : ''
      );
      const parsed = Array.isArray(parseResult) ? parseResult : (parseResult?.questions || []);
      const clientRejected = Array.isArray(parseResult?.rejected) ? parseResult.rejected : [];

      // Deduplicate against existing questions by normalized subject + statement
      const existingKeys = new Set(
        (questions || []).map(
          (q) => `${String(q.subject || q.subjectName || '').trim().toLowerCase()}::${String(q.question || '').trim().toLowerCase()}`
        )
      );
      const uniqueNew = [];
      let skippedDuplicates = 0;
      for (const q of parsed) {
        const key = `${String(q.subject || '').trim().toLowerCase()}::${String(q.question || '').trim().toLowerCase()}`;
        if (existingKeys.has(key)) {
          skippedDuplicates += 1;
        } else {
          existingKeys.add(key);
          uniqueNew.push(q);
        }
      }

      let importedCount = 0;
      let serverRejected = [];
      if (uniqueNew.length > 0) {
        const importRes = await apiImportQuestions(uniqueNew);
        if (!importRes || !importRes.success) {
          setQuestionStatusMessage({
            text: importRes?.error || 'Server rejected question import. No changes were saved.',
            isError: true,
            isEncrypted: false,
            rejectedRows: clientRejected.slice(0, 10),
          });
          return;
        }
        importedCount = typeof importRes.count === 'number' ? importRes.count : uniqueNew.length;
        serverRejected = Array.isArray(importRes.rejected) ? importRes.rejected : [];

        // Reload authoritative bank from server and register new subjects/topics
        await reloadQuestionsFromServer();
        const regResult = await ensureSubjectsRegistered(uniqueNew.map((q) => q.subject));
        const pairs = uniqueNew
          .filter((q) => String(q.questionSet || q.topic || '').trim() !== '')
          .map((q) => ({ subject: q.subject, topic: q.questionSet || q.topic }));
        if (pairs.length > 0) {
          await syncTopicsToSubjects(pairs, regResult.subjects);
        }
      }

      const allRejected = [...clientRejected, ...serverRejected];

      // Build subject summary and auto-focus filter so newly imported questions are immediately visible
      const importedSubjects = [...new Set(uniqueNew.map((q) => String(q.subject || '').trim()).filter(Boolean))];
      if (importedSubjects.length > 0) {
        const currentFilterMatches = questionSubjectFilter === 'All' || importedSubjects.some(
          (s) => s.toLowerCase() === questionSubjectFilter.toLowerCase()
        );
        if (!currentFilterMatches) {
          setQuestionSubjectFilter(importedSubjects[0]);
        }
        setQuestionDifficultyFilter('All');
        setQuestionSetFilter('All');
      }

      let encryptedDocRecord = null;
      if (importedCount > 0) {
        try {
          encryptedDocRecord = await apiUploadEncryptedDocument(file, {
            category: 'BANK_SOLUTION_QUESTION_TEMPLATE',
            authorizedRoles: ['CHIEF_PROCTOR', 'EXAM_CONTROLLER']
          });
        } catch (vaultErr) {
          console.warn('API vault upload note:', vaultErr);
        }
      }

      const summaryText = `Imported ${importedCount}, skipped ${skippedDuplicates} duplicates, rejected ${allRejected.length} rows` +
        (importedSubjects.length > 0 ? ` under [${importedSubjects.join(', ')}]` : '') +
        ` from "${file.name}".` +
        (encryptedDocRecord?.sha256Hash ? ` Encrypted SHA-256: ${encryptedDocRecord.sha256Hash.slice(0, 14)}...` : '');

      setQuestionStatusMessage({
        text: summaryText,
        isEncrypted: Boolean(encryptedDocRecord),
        docName: file.name,
        sha256: encryptedDocRecord?.sha256Hash || '',
        docId: encryptedDocRecord?.id,
        count: importedCount,
        rejectedRows: allRejected.slice(0, 10),
        totalRejected: allRejected.length,
        isError: importedCount === 0 && allRejected.length > 0 && skippedDuplicates === 0,
      });
    } catch (err) {
      setQuestionStatusMessage({
        text: `Import failed: ${err.message || 'Invalid file format'}`,
        isError: true,
        rejectedRows: [],
      });
    } finally {
      setIsUploadingQuestions(false);
      e.target.value = '';
    }
  };

  const handleDirectBankSolutionUpload = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    setIsUploadingQuestions(true);
    setQuestionStatusMessage({ 
      text: `Encrypting Bank Solution document "${file.name}" with AES-256-GCM...`, 
      isError: false,
      isEncrypted: false 
    });

    try {
      const docRecord = await apiUploadEncryptedDocument(file, {
        category: 'BANK_SOLUTION_QUESTION_TEMPLATE',
        authorizedRoles: ['CHIEF_PROCTOR', 'EXAM_CONTROLLER']
      });

      const shaHex = docRecord?.sha256Hash || '';
      const shortHash = shaHex.length > 20 ? `${shaHex.slice(0, 16)}...${shaHex.slice(-6)}` : shaHex;

      setQuestionStatusMessage({
        text: `Bank Solution Document "${file.name}" encrypted with AES-256-GCM & SHA-256 registered (${shortHash}). Stored in Zero-Knowledge Vault. Admin preview/reading/downloading locked under 403 Forbidden.`,
        isError: false,
        isEncrypted: true,
        docName: file.name,
        sha256: shaHex,
        docId: docRecord?.id
      });
      setTimeout(() => setQuestionStatusMessage({ text: '', isError: false }), 15000);
    } catch (err) {
      setQuestionStatusMessage({
        text: `Bank Solution encryption failed: ${err.message || 'Error uploading file'}`,
        isError: true,
        isEncrypted: false
      });
    } finally {
      setIsUploadingQuestions(false);
      e.target.value = '';
    }
  };

  const openAddQuestion = (defaultSubject = '', defaultDifficulty = '') => {
    const activeFilterSub = questionSubjectFilter !== 'All' ? questionSubjectFilter : '';
    const activeFilterDiff = questionDifficultyFilter !== 'All' ? questionDifficultyFilter : 'Moderate';
    const activeFilterSet = questionSetFilter !== 'All' && questionSetFilter !== '__untagged__' ? questionSetFilter : '';
    setQuestionModalError('');
    setEditingQuestion({
      ...emptyQuestion,
      subject: defaultSubject || activeFilterSub || (subjects[0] ? subjects[0].name : ''),
      questionSet: activeFilterSet,
      topic: activeFilterSet,
      difficulty: defaultDifficulty || activeFilterDiff || 'Moderate',
      round: questionRoundFilter !== 'All' ? questionRoundFilter : 'Round 1 (MCQs)',
    });
    setIsEditingQuestion(true);
  };

  const openEditQuestion = (q) => {
    const rawDiff = String(q.difficulty || 'Moderate').trim();
    const normDiff = rawDiff.toLowerCase() === 'easy' ? 'Easy' : (rawDiff.toLowerCase() === 'advance' || rawDiff.toLowerCase() === 'advanced' || rawDiff.toLowerCase() === 'hard') ? 'Advance' : 'Moderate';
    const qSet = String(q.questionSet || q.topic || '').trim();
    const opts = Array.isArray(q.options) ? q.options : [];
    const cIdx = typeof q.correct === 'number' ? q.correct : 0;
    setQuestionModalError('');
    setEditingQuestion({
      ...q,
      subject: q.subject || q.subjectName || (subjects[0]?.name || ''),
      questionSet: qSet,
      topic: qSet,
      round: q.round || 'Round 1 (MCQs)',
      difficulty: q.difficulty === 'Hard' ? 'Hard' : normDiff,
      optionA: opts[0] ?? q.optionA ?? '',
      optionB: opts[1] ?? q.optionB ?? '',
      optionC: opts[2] ?? q.optionC ?? '',
      optionD: opts[3] ?? q.optionD ?? '',
      correctOption: ['A', 'B', 'C', 'D'][cIdx] || q.correctOption || 'A'
    });
    setIsEditingQuestion(true);
  };

  const closeQuestionModal = () => {
    setQuestionModalError('');
    setIsEditingQuestion(false);
    setEditingQuestion(null);
  };

  const saveQuestionRecord = async ({ keepOpenForNext = false } = {}) => {
    if (!editingQuestion) return;
    setQuestionModalError('');

    const cleanQuestion = String(editingQuestion.question || '').trim();
    if (!cleanQuestion) {
      setQuestionModalError('Question statement cannot be empty.');
      return;
    }

    const chosenSubject = String(editingQuestion.subject || '').trim();
    if (!chosenSubject) {
      setQuestionModalError('Please select or add a subject before saving.');
      return;
    }

    const rawSlots = [
      editingQuestion.optionA,
      editingQuestion.optionB,
      editingQuestion.optionC,
      editingQuestion.optionD,
    ].map((v) => String(v || '').trim());

    const nonEmptySlots = rawSlots
      .map((text, slotIdx) => ({ text, slotIdx }))
      .filter((item) => item.text !== '');

    if (nonEmptySlots.length < 2) {
      setQuestionModalError('Please fill at least 2 answer options.');
      return;
    }

    const chosenSlotIdx = { A: 0, B: 1, C: 2, D: 3 }[editingQuestion.correctOption] ?? 0;
    if (!rawSlots[chosenSlotIdx]) {
      setQuestionModalError(`Option ${editingQuestion.correctOption || 'A'} is marked as the correct answer, so it cannot be empty.`);
      return;
    }

    const optList = nonEmptySlots.map((item) => item.text);
    const correctIdx = nonEmptySlots.findIndex((item) => item.slotIdx === chosenSlotIdx);

    const roundStr = editingQuestion.round || 'Round 1 (MCQs)';
    const roundNum = typeof roundStr === 'string' && roundStr.includes('2') ? 2 : typeof roundStr === 'string' && roundStr.includes('3') ? 3 : typeof roundStr === 'string' && roundStr.includes('4') ? 4 : 1;

    const matchingSubj = (subjects || []).find((s) => String(s.name || '').trim().toLowerCase() === chosenSubject.toLowerCase());
    const cleanSetTag = String(editingQuestion.questionSet || editingQuestion.topic || '').trim();
    const finalizedQ = {
      ...editingQuestion,
      question: cleanQuestion,
      subject: chosenSubject,
      subjectName: chosenSubject,
      subjectId: matchingSubj?.id || editingQuestion.subjectId || chosenSubject.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      questionSet: cleanSetTag,
      topic: cleanSetTag,
      options: optList,
      optionA: optList[0] || '',
      optionB: optList[1] || '',
      optionC: optList[2] || '',
      optionD: optList[3] || '',
      correct: correctIdx,
      correctOption: ['A', 'B', 'C', 'D'][correctIdx],
      round: roundStr,
      roundNumber: roundNum,
      difficulty: editingQuestion.difficulty || 'Moderate',
      isActive: true
    };

    const res = editingQuestion.id
      ? await apiUpdateQuestion(editingQuestion.id, finalizedQ)
      : await apiCreateQuestion(finalizedQ);

    if (!res || !res.success || !res.question) {
      const errMsg = res?.error || 'Failed to save question on the server.';
      setQuestionModalError(errMsg);
      setQuestionStatusMessage({ text: errMsg, isError: true, rejectedRows: [] });
      return;
    }

    const serverSaved = normalizeClientQuestionRecord(res.question);
    const updated = editingQuestion.id
      ? questions.map((q) => (q.id === editingQuestion.id ? serverSaved : q))
      : [serverSaved, ...questions];

    setQuestions(updated);
    saveStoredQuestions(updated);

    const regResult = await ensureSubjectsRegistered([chosenSubject]);
    if (cleanSetTag) {
      await syncTopicsToSubjects([{ subject: chosenSubject, topic: cleanSetTag }], regResult.subjects);
    }

    if (keepOpenForNext) {
      setEditingQuestion({
        ...emptyQuestion,
        subject: chosenSubject,
        questionSet: cleanSetTag,
        topic: cleanSetTag,
        round: roundStr,
        difficulty: finalizedQ.difficulty,
      });
      setQuestionStatusMessage({ text: `Question added to "${chosenSubject}"! Ready for next question.`, isError: false, rejectedRows: [] });
      setTimeout(() => setQuestionStatusMessage({ text: '', isError: false, rejectedRows: [] }), 3500);
    } else {
      closeQuestionModal();
      setQuestionStatusMessage({ text: 'Question saved successfully in the database!', isError: false, rejectedRows: [] });
      setTimeout(() => setQuestionStatusMessage({ text: '', isError: false, rejectedRows: [] }), 3500);
    }
  };

  const handleSaveQuestion = async (e) => {
    e.preventDefault();
    await saveQuestionRecord({ keepOpenForNext: false });
  };

  const handleDeleteQuestion = async (id) => {
    if (!window.confirm('Are you sure you want to delete this question?')) return;
    const res = await apiDeleteQuestion(id);
    if (!res || !res.success) {
      setQuestionStatusMessage({
        text: res?.error || 'Failed to delete question.',
        isError: true,
        rejectedRows: [],
      });
      return;
    }
    const updated = questions.filter((q) => q.id !== id);
    setQuestions(updated);
    saveStoredQuestions(updated);
    setSelectedQuestionIds((prev) => prev.filter((x) => x !== id));
    setQuestionStatusMessage({ text: 'Question deleted from Question Bank.', isError: false, rejectedRows: [] });
    setTimeout(() => setQuestionStatusMessage({ text: '', isError: false, rejectedRows: [] }), 3500);
  };

  const handleDeleteSelectedQuestions = async () => {
    if (!selectedQuestionIds.length) return;
    if (!window.confirm(`Delete ${selectedQuestionIds.length} selected question(s)?`)) return;
    const countRequested = selectedQuestionIds.length;
    const res = await apiDeleteQuestionsByIds(selectedQuestionIds);
    if (!res || !res.success) {
      setQuestionStatusMessage({
        text: res?.error || 'Failed to delete selected questions.',
        isError: true,
        rejectedRows: [],
      });
      return;
    }
    setSelectedQuestionIds([]);
    await reloadQuestionsFromServer();
    setQuestionStatusMessage({
      text: `Removed ${res.removed ?? countRequested} selected question(s).`,
      isError: false,
      rejectedRows: [],
    });
    setTimeout(() => setQuestionStatusMessage({ text: '', isError: false, rejectedRows: [] }), 3500);
  };

  const handleDeleteSubjectQuestions = async (subjectName) => {
    if (!subjectName || subjectName === 'All') return;
    const count = questions.filter(
      (q) => String(q.subject || q.subjectName || '').trim().toLowerCase() === subjectName.trim().toLowerCase()
    ).length;
    if (!count) return;
    if (!window.confirm(`Delete all ${count} questions under "${subjectName}"?`)) return;
    const res = await apiDeleteQuestions({ subject: subjectName });
    if (!res || !res.success) {
      setQuestionStatusMessage({
        text: res?.error || `Failed to delete questions for "${subjectName}".`,
        isError: true,
        rejectedRows: [],
      });
      return;
    }
    setSelectedQuestionIds([]);
    await reloadQuestionsFromServer();
    setQuestionStatusMessage({
      text: `Deleted ${res.removed ?? count} questions from "${subjectName}".`,
      isError: false,
      rejectedRows: [],
    });
    setTimeout(() => setQuestionStatusMessage({ text: '', isError: false, rejectedRows: [] }), 3500);
  };

  const handleDeleteAllQuestions = async () => {
    if (!questions.length) return;
    const typed = window.prompt(
      `WARNING: Are you sure you want to delete ALL ${questions.length} questions from every subject in the Question Bank?\n\nType DELETE to confirm:`
    );
    if (typed !== 'DELETE') return;
    const res = await apiDeleteQuestions();
    if (!res || !res.success) {
      setQuestionStatusMessage({
        text: res?.error || 'Failed to clear Question Bank.',
        isError: true,
        rejectedRows: [],
      });
      return;
    }
    setSelectedQuestionIds([]);
    await reloadQuestionsFromServer();
    setQuestionStatusMessage({ text: 'All questions cleared from Question Bank.', isError: false, rejectedRows: [] });
    setTimeout(() => setQuestionStatusMessage({ text: '', isError: false, rejectedRows: [] }), 3500);
  };

  // Registered subjects + any unregistered subjects present only in questions
  const questionSubjectTabs = useMemo(() => {
    const counts = new Map();
    const canonicalNames = new Map();
    const registeredKeys = new Set();

    (subjects || []).forEach((s) => {
      const name = String(s?.name || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      registeredKeys.add(key);
      canonicalNames.set(key, name);
      if (!counts.has(key)) counts.set(key, { total: 0, easy: 0, moderate: 0, advance: 0 });
    });

    (questions || []).forEach((q) => {
      const name = String(q?.subject || q?.subjectName || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (!canonicalNames.has(key)) canonicalNames.set(key, name);
      const entry = counts.get(key) || { total: 0, easy: 0, moderate: 0, advance: 0 };
      entry.total += 1;
      if (matchesDifficultyFilter(q.difficulty, 'Easy')) entry.easy += 1;
      else if (matchesDifficultyFilter(q.difficulty, 'Advance')) entry.advance += 1;
      else entry.moderate += 1;
      counts.set(key, entry);
    });

    return Array.from(canonicalNames.entries()).map(([key, name]) => ({
      name,
      isRegistered: registeredKeys.has(key),
      ...(counts.get(key) || { total: 0, easy: 0, moderate: 0, advance: 0 }),
    }));
  }, [subjects, questions]);

  const registeredSubjectTabs = useMemo(
    () => questionSubjectTabs.filter((s) => s.isRegistered),
    [questionSubjectTabs]
  );

  const unregisteredSubjectTabs = useMemo(
    () => questionSubjectTabs.filter((s) => !s.isRegistered),
    [questionSubjectTabs]
  );

  const duplicateQuestionsCount = useMemo(() => {
    const seen = new Set();
    let dups = 0;
    (questions || []).forEach((q) => {
      const key = `${String(q.subject || q.subjectName || '').trim().toLowerCase()}::${String(q.question || '').trim().toLowerCase()}`;
      if (seen.has(key)) dups += 1;
      else seen.add(key);
    });
    return dups;
  }, [questions]);

  // Available Set / Topic / Date tags & untagged count for the currently selected Subject
  const { availableSetsForSubject, untaggedCountForSubject, subjectTotalCount } = useMemo(() => {
    const map = new Map();
    let untagged = 0;
    let total = 0;

    if (questionSubjectFilter !== 'All') {
      const subjObj = (subjects || []).find(
        (s) => String(s?.name || '').trim().toLowerCase() === questionSubjectFilter.toLowerCase()
      );
      if (subjObj && Array.isArray(subjObj.topics)) {
        subjObj.topics.forEach((t) => {
          const clean = String(t || '').trim();
          if (!clean) return;
          const key = clean.toLowerCase();
          if (!map.has(key)) map.set(key, { name: clean, count: 0 });
        });
      }
    }

    (questions || []).forEach((q) => {
      const qSubj = String(q.subject || q.subjectName || '').trim();
      if (questionSubjectFilter !== 'All' && qSubj.toLowerCase() !== questionSubjectFilter.toLowerCase()) return;
      total += 1;
      const tag = String(q.questionSet || q.topic || '').trim();
      if (!tag) {
        untagged += 1;
        return;
      }
      const key = tag.toLowerCase();
      if (!map.has(key)) map.set(key, { name: tag, count: 0 });
      map.get(key).count += 1;
    });

    return {
      availableSetsForSubject: Array.from(map.values()),
      untaggedCountForSubject: untagged,
      subjectTotalCount: total,
    };
  }, [questions, subjects, questionSubjectFilter]);

  // Topic suggestions for the Add/Edit Question modal: selected subject's configured topics + tags already used by its questions
  const modalTopicSuggestions = useMemo(() => {
    if (!editingQuestion) return [];
    const chosenSubj = String(editingQuestion.subject || '').trim().toLowerCase();
    const map = new Map();
    if (chosenSubj) {
      const subjObj = (subjects || []).find(
        (s) => String(s?.name || '').trim().toLowerCase() === chosenSubj
      );
      (subjObj?.topics || []).forEach((t) => {
        const clean = String(t || '').trim();
        if (clean && !map.has(clean.toLowerCase())) map.set(clean.toLowerCase(), clean);
      });
    }
    (questions || []).forEach((q) => {
      const qSubj = String(q.subject || q.subjectName || '').trim().toLowerCase();
      if (chosenSubj && qSubj !== chosenSubj) return;
      const tag = String(q.questionSet || q.topic || '').trim();
      if (tag && !map.has(tag.toLowerCase())) map.set(tag.toLowerCase(), tag);
    });
    return Array.from(map.values());
  }, [editingQuestion?.subject, subjects, questions]);

  useEffect(() => {
    setQuestionSetFilter('All');
  }, [questionSubjectFilter]);

  // Base list filtered by Subject + Set/Topic + Round + Search (used to compute live Difficulty chip counts)
  const questionsMatchingSubjectAndSearch = useMemo(() => {
    const search = questionSearch.trim().toLowerCase();
    return (questions || []).filter((q) => {
      const qSubj = String(q.subject || q.subjectName || '').trim();
      const qSet = String(q.questionSet || q.topic || '').trim();
      const qRound = String(q.round || `Round ${q.roundNumber || 1}`).trim();
      const matchesSearch = !search ||
        (q.question && q.question.toLowerCase().includes(search)) ||
        qSubj.toLowerCase().includes(search) ||
        qSet.toLowerCase().includes(search) ||
        (q.explanation && q.explanation.toLowerCase().includes(search)) ||
        (q.id && q.id.toLowerCase().includes(search));

      const matchesSub = questionSubjectFilter === 'All' || qSubj.toLowerCase() === questionSubjectFilter.toLowerCase();
      const matchesSet = questionSetFilter === 'All'
        ? true
        : questionSetFilter === '__untagged__'
          ? qSet === ''
          : qSet.toLowerCase() === questionSetFilter.toLowerCase();
      const matchesRound = questionRoundFilter === 'All' || qRound === questionRoundFilter || qRound.includes(questionRoundFilter);
      return matchesSearch && matchesSub && matchesSet && matchesRound;
    });
  }, [questions, questionSearch, questionSubjectFilter, questionSetFilter, questionRoundFilter]);

  const difficultyCounts = useMemo(() => {
    let easy = 0;
    let moderate = 0;
    let advance = 0;
    questionsMatchingSubjectAndSearch.forEach((q) => {
      if (matchesDifficultyFilter(q.difficulty, 'Easy')) easy += 1;
      else if (matchesDifficultyFilter(q.difficulty, 'Advance')) advance += 1;
      else moderate += 1;
    });
    return {
      all: questionsMatchingSubjectAndSearch.length,
      easy,
      moderate,
      advance,
    };
  }, [questionsMatchingSubjectAndSearch]);

  // Filtered questions (Subject + Round + Search + Difficulty)
  const filteredQuestions = useMemo(() => {
    return questionsMatchingSubjectAndSearch.filter((q) =>
      matchesDifficultyFilter(q.difficulty, questionDifficultyFilter)
    );
  }, [questionsMatchingSubjectAndSearch, questionDifficultyFilter]);

  // Reset pagination & bulk selection when filters change
  useEffect(() => {
    setQuestionPage(1);
    setSelectedQuestionIds([]);
  }, [questionSearch, questionSubjectFilter, questionSetFilter, questionDifficultyFilter, questionRoundFilter, questionPageSize]);

  const totalQuestionPages = Math.max(1, Math.ceil(filteredQuestions.length / questionPageSize));
  const safeQuestionPage = Math.min(questionPage, totalQuestionPages);
  const paginatedQuestions = useMemo(() => {
    const start = (safeQuestionPage - 1) * questionPageSize;
    return filteredQuestions.slice(start, start + questionPageSize);
  }, [filteredQuestions, safeQuestionPage, questionPageSize]);

  // Calculate days remaining to event
  const calculateDaysLeft = () => {
    try {
      const target = new Date(details.defaultEventDate).getTime();
      const now = new Date().getTime();
      const diff = target - now;
      if (diff <= 0) return 'Event Day / Concluded';
      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      return `${days} Days ${hours}h Remaining`;
    } catch {
      return 'Scheduled';
    }
  };

  const pendingRegNotifications = useMemo(
    () => (registrationNotifications || []).filter((n) => (n.registrationStatus || 'Pending') === 'Pending'),
    [registrationNotifications]
  );

  const effectivePendingCount = useMemo(() => {
    const statusOf = (p) => {
      const isApp = p.registrationStatus === 'Approved' || p.status === 'Verified' || p.status === 'Approved';
      return isApp ? 'Approved' : (p.registrationStatus || p.status || 'Pending');
    };
    const fromParticipants = uniqueParticipants.filter((p) => statusOf(p) === 'Pending').length;
    if (uniqueParticipants.length === 0) {
      // Candidate list not loaded yet: fall back to the notification counters
      return Math.max(pendingRegistrationsCount, pendingRegNotifications.length);
    }
    // Stale notifications (student already approved/rejected or not in this admin's scope) must not count
    const byKey = new Map();
    for (const p of uniqueParticipants) {
      for (const k of [p.id, p.studentId]) {
        if (k) byKey.set(String(k).trim().toLowerCase(), p);
      }
    }
    const notifStillPending = pendingRegNotifications.filter((n) => {
      const p = byKey.get(String(n.participantId || '').trim().toLowerCase()) || byKey.get(String(n.studentId || '').trim().toLowerCase());
      return p && statusOf(p) === 'Pending';
    }).length;
    return Math.max(fromParticipants, notifStillPending);
  }, [uniqueParticipants, pendingRegistrationsCount, pendingRegNotifications]);

  // Nav items configuration (clean single-line labels, grouped by domain)
  const navTabs = [
    { id: 'dashboard', group: 'Overview', label: 'Dashboard', icon: LayoutDashboard, badge: null },
    { id: 'schedule', group: 'Competition', label: 'Quizzes & Schedule', icon: CalendarClock, badge: null },
    { id: 'questions', group: 'Competition', label: 'Question Bank', icon: FileSpreadsheet, badge: `${(questions || []).length}` },
    { id: 'subjects', group: 'Competition', label: 'Subjects', icon: BookOpen, badge: `${(subjects || []).length}` },
    { id: 'teams', group: 'Competition', label: 'Teams Roster', icon: Users, badge: null },
    {
      id: 'registrations',
      group: 'Participants',
      label: 'Candidates',
      icon: IdCard,
      badge: effectivePendingCount > 0 ? `${effectivePendingCount}` : `${uniqueParticipants.length}`,
      badgeAlert: effectivePendingCount > 0,
    },
    { id: 'results', group: 'Participants', label: 'Quiz Results', icon: Award, badge: null },
    { id: 'retake', group: 'Participants', label: 'Retake Access', icon: KeyRound, badge: null },
    { id: 'announcements', group: 'Participants', label: 'Announcements', icon: Sparkles, badge: null },
    { id: 'encryptedVault', group: 'Security & Settings', label: 'Encrypted Vault', icon: Lock, badge: null },
    { id: 'audit', group: 'Security & Settings', label: 'Audit Logs', icon: ShieldCheck, badge: null },
    { id: 'general', group: 'Security & Settings', label: 'General & Campus', icon: Building2, badge: null },
    { id: 'rules', group: 'Security & Settings', label: 'Rules & Penalties', icon: Scale, badge: null },
    { id: 'aiProvider', group: 'Security & Settings', label: 'AI Provider', icon: Sparkles, badge: null },
    { id: 'studentMenus', group: 'Security & Settings', label: 'Student Menus', icon: LayoutDashboard, badge: null },
    { id: 'security', group: 'Security & Settings', label: 'Admin Account & Password', icon: KeyRound, badge: null },
  ].filter((tab) => isTabAllowed(tab.id));

  const navGroups = ['Overview', 'Competition', 'Participants', 'Security & Settings']
    .map((group) => ({
      group,
      items: navTabs.filter((t) => t.group === group),
    }))
    .filter((g) => g.items.length > 0);

  // Dynamic Theme Helpers
  const containerTheme = isDark ? 'bg-[#070b14] text-slate-100' : 'bg-slate-50 text-slate-900';
  const headerTheme = isDark ? 'bg-[#0b1120]/95 border-slate-800 text-white' : 'bg-white/95 border-slate-200 text-slate-900 shadow-sm';
  const sidebarTheme = isDark ? 'bg-[#090f1d] border-slate-800 text-slate-400' : 'bg-white border-slate-200 text-slate-600 shadow-sm';
  const cardTheme = isDark ? 'bg-slate-900/90 border-slate-800 text-slate-100 shadow-xl' : 'bg-white border-slate-200 text-slate-900 shadow-sm';
  const inputTheme = isDark 
    ? 'admin-input bg-slate-950/90 border-slate-700/80 text-white placeholder-slate-500 focus:border-blue-500 focus:ring-blue-500/20' 
    : 'admin-input bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-600 focus:ring-blue-500/20';

  if (!isOpen) return null;

  /* =========================================================================
     SCREEN 1: FROSTED GLASS WINTER MOUNTAIN ADMIN LOGIN (MATCHING USER IMAGE 2)
     ========================================================================= */
  if (!isAuthenticated) {
    return (
      <div 
        className="fixed inset-0 z-50 flex flex-col justify-between overflow-y-auto min-h-screen font-sans select-none animate-fadeIn bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: `url(${winterMountainBg})` }}
      >
        {/* Soft atmospheric dusk/dawn mist overlay */}
        <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-[2px] pointer-events-none z-10" />

        {/* Top Minimal Bar */}
        <header className="relative z-20 w-full max-w-6xl mx-auto px-5 sm:px-8 pt-6 sm:pt-8 flex items-center justify-between shrink-0">
          {/* Top-left back chevron button matching Image 2 */}
          <button
            onClick={onClose}
            className="w-11 h-11 rounded-2xl bg-slate-900/70 hover:bg-slate-900 text-white backdrop-blur-xl border border-white/20 flex items-center justify-center transition-all hover:scale-105 active:scale-95 cursor-pointer shadow-xl"
            title="Return to Public Website"
            aria-label="Return to Public Website"
          >
            <ChevronLeft className="w-5 h-5 text-white stroke-[2.5]" />
          </button>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-slate-900/70 backdrop-blur-xl border border-white/20 text-xs font-bold text-white shadow-md">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              COMSATS • BOB 2026 ADMIN
            </span>

            <button
              onClick={handleToggleThemeClick}
              className="w-11 h-11 rounded-2xl bg-slate-900/70 hover:bg-slate-900 text-white backdrop-blur-xl border border-white/20 flex items-center justify-center transition-all hover:scale-105 active:scale-95 cursor-pointer shadow-xl"
              title={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
              aria-label="Toggle Theme"
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-200" />}
            </button>
          </div>
        </header>

        {/* Centered Frosted Glass Card (Matching User Image 2 Exactly) */}
        <main className="relative z-20 flex-1 flex items-center justify-center p-4 sm:p-6 min-h-0">
          <div className="w-full max-w-[420px] rounded-[32px] p-7 sm:p-9 shadow-2xl relative overflow-hidden backdrop-blur-2xl bg-slate-900/75 border border-white/30 text-white shadow-black/60 transition-all">
            
            {/* Card Title & Subtitle matching Image 2 */}
            <div className="mb-7">
              <h2 className="text-3xl font-heading font-black tracking-tight text-white mb-1.5 drop-shadow-md">
                Login
              </h2>
              <p className="text-xs sm:text-sm text-white/80 font-medium leading-relaxed drop-shadow-sm">
                Welcome back please login to your account
              </p>
            </div>

            {authError && (
              <div className="mb-4 p-3 rounded-2xl bg-rose-500/30 border border-rose-400/50 text-white text-xs font-medium flex items-center gap-2 backdrop-blur-md animate-fadeIn">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-300" />
                <span>{authError}</span>
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              {/* Input 1: User Name / Admin ID with right icon */}
              <div className="relative">
                <input
                  type="text"
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  placeholder="User Name"
                  className="w-full pl-4 pr-12 py-3.5 rounded-2xl border border-white/30 bg-white/10 hover:bg-white/15 focus:bg-white/20 text-white placeholder-white/70 text-sm font-medium focus:outline-none focus:border-white/70 focus:ring-2 focus:ring-white/20 transition-all backdrop-blur-md"
                  required
                />
                <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-white/70">
                  <User className="w-5 h-5" />
                </div>
              </div>

              {/* Input 2: Password / Secret Passcode with eye icon */}
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Password"
                  className="w-full pl-4 pr-12 py-3.5 rounded-2xl border border-white/30 bg-white/10 hover:bg-white/15 focus:bg-white/20 text-white placeholder-white/70 text-sm font-mono focus:outline-none focus:border-white/70 focus:ring-2 focus:ring-white/20 transition-all backdrop-blur-md"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-white/70 hover:text-white p-1 cursor-pointer transition-colors"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>

              {/* Remember me row matching Image 2 */}
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs text-white/90 cursor-pointer select-none font-medium">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 rounded border-white/40 bg-white/20 text-sky-400 focus:ring-sky-400/40 accent-sky-400 cursor-pointer"
                  />
                  <span>Remember me</span>
                </label>
              </div>

              {/* Action Button matching Image 2 soft teal/blue gradient */}
              <button
                type="submit"
                className="w-full mt-3 py-3.5 px-4 rounded-2xl bg-gradient-to-r from-[#4b8a9e] to-[#76abc0] hover:from-[#417a8c] hover:to-[#6599ad] text-white font-heading font-black text-sm tracking-wide shadow-xl shadow-cyan-950/40 hover:scale-[1.01] active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Login</span>
              </button>
            </form>

            {/* Cancel & Return to Website Link matching Image 2 */}
            <div className="mt-5 text-center">
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-white/80 hover:text-white font-medium hover:underline transition-colors cursor-pointer"
              >
                Return to Public Website
              </button>
            </div>

            {/* Footer Watermark matching Image 2 */}
            <div className="mt-6 pt-4 border-t border-white/15 text-center">
              <span className="text-[10px] tracking-wider text-white/60 font-medium">
                COMSATS University Islamabad • BOB 2026
              </span>
            </div>

          </div>
        </main>

        {/* Bottom status bar */}
        <footer className="relative z-20 w-full py-4 px-6 text-center text-xs text-white/70 font-medium drop-shadow-sm shrink-0">
          Department of Computer Science • Official Competition Portal • Admin Suite
        </footer>
      </div>
    );
  }


  /* =========================================================================
     SCREEN 2: PROPER FULL-SCREEN ADMIN DASHBOARD ("pore screen pr")
     ========================================================================= */
  return (
    <div className={`fixed inset-0 z-50 flex flex-col h-screen w-screen overflow-hidden font-sans transition-colors duration-300 ${containerTheme}`}>
      {/* Approval result popup: floats above the header and the notifications dropdown */}
      {approvalPopup && (
        <div
          key={approvalPopup.key}
          role="status"
          aria-live="polite"
          className={`fixed top-20 right-4 z-[120] w-[min(92vw,360px)] p-4 rounded-2xl border shadow-2xl animate-fadeIn flex items-start gap-3 ${
            approvalPopup.type === 'error'
              ? 'bg-rose-50 border-rose-300 text-rose-800'
              : 'bg-emerald-50 border-emerald-300 text-emerald-900'
          }`}
        >
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
            approvalPopup.type === 'error' ? 'bg-rose-500 text-white' : 'bg-emerald-600 text-white'
          }`}>
            {approvalPopup.type === 'error' ? <AlertCircle className="w-5 h-5" /> : <CheckCircle2 className="w-5 h-5" />}
          </div>
          <div className="min-w-0 flex-1">
            <strong className="block text-sm font-heading font-black">{approvalPopup.title}</strong>
            <span className="block text-xs mt-0.5 leading-relaxed">{approvalPopup.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setApprovalPopup(null)}
            className="p-1 rounded-lg opacity-60 hover:opacity-100 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      
      {/* 1. TOP GLOBAL NAVIGATION BAR */}
      <header className={`h-16 border-b px-4 sm:px-6 flex items-center justify-between shrink-0 z-30 transition-colors ${headerTheme}`}>
        
        {/* Left: Branding & Mobile / Desktop Sidebar Collapse Toggle */}
        <div className="flex items-center gap-3 sm:gap-4">
          <button
            onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
            className={`md:hidden p-2 rounded-lg ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-700'}`}
            aria-label="Toggle Navigation Sidebar"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Desktop Sidebar Collapse Toggle */}
          <button
            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
            className={`hidden md:flex p-2 rounded-xl border transition-all cursor-pointer ${
              isDark 
                ? 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white' 
                : 'bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
            title={isSidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          >
            {isSidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>

          <div className="flex items-center gap-2">
            <img
              src="/images/comsats-logo.jpg"
              alt="COMSATS University Islamabad Logo"
              className="w-9 h-9 rounded-full object-cover bg-white p-0.5 border border-slate-200 shadow-sm shrink-0"
            />
            <div className="flex items-center gap-1.5">
              <span className="font-heading font-black text-sm sm:text-base tracking-tight text-blue-600">BATTLE</span>
              <span className={`font-heading font-black text-sm sm:text-base tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>OF BRAINS</span>
              <span className="hidden sm:inline-block text-[9px] font-mono font-bold bg-blue-500/10 text-blue-600 border border-blue-500/30 px-1.5 py-0.5 rounded-md">
                ADMIN
              </span>
            </div>
          </div>
        </div>

        {/* Center: Live Proctor Malpractice Alarm (High-contrast, 100% readable) */}
        <div className="hidden lg:flex items-center gap-3">
          {(() => {
            if (unackViolators.length === 0) return null;
            const idsList = unackViolators.map(v => v.studentId).slice(0, 3).join(', ');
            const extra = unackViolators.length > 3 ? ` +${unackViolators.length - 3} more` : '';
            return (
              <button
                type="button"
                onClick={() => {
                  if (unackViolators.length > 0) {
                    setActiveCheatingAlert(unackViolators[0].latestAlert);
                  }
                }}
                className="flex items-center gap-2 px-4 py-1.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-black shadow-md border-2 border-rose-400 cursor-pointer transition-all"
                title="Click to inspect all offending student IDs"
              >
                <Siren className="w-4 h-4 animate-bounce shrink-0 text-white" />
                <span className="text-white font-extrabold tracking-tight">
                  🚨 {unackViolators.length} Student{unackViolators.length > 1 ? 's' : ''} Cheating: <span className="font-mono underline font-black text-white">{idsList}{extra}</span>
                </span>
              </button>
            );
          })()}
        </div>

        {/* Right Action Buttons - Clean, Spacious & Uncluttered */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">

          {/* Desktop cheating alerts: pop-ups even when this tab is hidden or the sound is off */}
          {notificationsSupported && desktopAlertPermission !== 'granted' && (
            <button
              type="button"
              onClick={requestDesktopAlerts}
              title={desktopAlertPermission === 'denied'
                ? 'Notifications are blocked. Click the lock icon in the address bar → Notifications → Allow, then reload.'
                : 'Show a desktop pop-up whenever a student breaks an exam rule'}
              className={`h-8 sm:h-9 px-2.5 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 cursor-pointer ${
                desktopAlertPermission === 'denied'
                  ? 'bg-slate-500/10 border-slate-500/30 text-slate-400'
                  : 'bg-rose-500/10 border-rose-500/40 text-rose-500 hover:bg-rose-500/20 animate-pulse'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {desktopAlertPermission === 'denied' ? 'Alerts blocked' : 'Enable cheating alerts'}
              </span>
            </button>
          )}

          {/* Registration Approval Notifications Bell (Only triggered on student registration) */}
          {canViewRegistrations && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowRegNotifDropdown((prev) => !prev)}
                className={`relative w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
                  effectivePendingCount > 0
                    ? isDark
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-400 hover:bg-amber-500/25'
                      : 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100'
                    : isDark
                      ? 'bg-slate-800/80 border-slate-700/80 text-slate-300 hover:text-white'
                      : 'bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
                title={
                  effectivePendingCount > 0
                    ? `${effectivePendingCount} Pending Registration Approval(s)`
                    : 'Registration Notifications'
                }
                aria-label="Registration Notifications"
              >
                <Bell className={`w-4 h-4 ${effectivePendingCount > 0 ? 'animate-pulse' : ''}`} />
                {effectivePendingCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-slate-950 font-mono font-black text-[10px] flex items-center justify-center shadow-md ring-2 ring-slate-950">
                    {effectivePendingCount}
                  </span>
                )}
              </button>

              {showRegNotifDropdown && (
                <div
                  className={`absolute right-0 mt-2 w-[320px] sm:w-[390px] rounded-2xl border shadow-2xl z-50 overflow-hidden ${
                    isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
                  }`}
                >
                  <div className={`px-4 py-3 border-b flex items-center justify-between ${isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-100 bg-slate-50'}`}>
                    <div className="flex items-center gap-2">
                      <UserPlus className="w-4 h-4 text-amber-500" />
                      <span className="text-xs font-heading font-black">
                        Student Registration Approvals ({effectivePendingCount})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowRegNotifDropdown(false)}
                      className="text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 rounded-lg cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800">
                    {pendingRegNotifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        All student registrations have been reviewed. No pending approvals right now.
                      </div>
                    ) : (
                      pendingRegNotifications.map((notif) => (
                        <div key={notif.id || notif.studentId} className="p-3.5 space-y-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 font-mono font-bold text-[10px]">
                                  {notif.studentId}
                                </span>
                                <strong className="text-xs font-heading font-black truncate">
                                  {notif.fullName}
                                </strong>
                              </div>
                              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                {notif.department} • {notif.campus} • {notif.semester}
                              </p>
                              <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                                Registered {notif.registeredAt ? new Date(notif.registeredAt).toLocaleString() : 'Just now'}
                              </p>
                            </div>
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-amber-500/15 text-amber-500 border border-amber-500/30 shrink-0">
                              Pending
                            </span>
                          </div>

                          <div className="flex items-center gap-2 pt-1">
                            {canApproveRegistrations && (() => {
                              const st = approvingIds[notif.id || notif.studentId];
                              return (
                                <button
                                  type="button"
                                  disabled={Boolean(st)}
                                  onClick={() => handleApproveFromNotification(notif)}
                                  className={`flex-1 px-2.5 py-1.5 rounded-lg text-white font-heading font-black text-[11px] transition flex items-center justify-center gap-1.5 ${
                                    st === 'done'
                                      ? 'bg-emerald-700 cursor-default'
                                      : st === 'working'
                                        ? 'bg-emerald-500/80 cursor-wait'
                                        : 'bg-emerald-600 hover:bg-emerald-500 cursor-pointer'
                                  }`}
                                >
                                  {st === 'working' && (
                                    <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                  )}
                                  {st === 'done' ? '✓ Approved' : st === 'working' ? 'Approving...' : '✓ Approve'}
                                </button>
                              );
                            })()}
                            <button
                              type="button"
                              onClick={() => {
                                setHighlightStudentSearch(notif.studentId || notif.fullName || '');
                                setActiveTab('registrations');
                                setShowRegNotifDropdown(false);
                              }}
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-heading font-bold transition cursor-pointer ${
                                isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-200' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                              }`}
                            >
                              Review
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className={`px-4 py-2.5 border-t flex items-center justify-between text-xs ${isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-100 bg-slate-50'}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('registrations');
                        setShowRegNotifDropdown(false);
                      }}
                      className="text-blue-500 hover:text-blue-400 font-bold cursor-pointer"
                    >
                      Open Approvals Manager →
                    </button>
                    {pendingRegNotifications.some((n) => !n.seenByAdmin) && (
                      <button
                        type="button"
                        onClick={() => {
                          apiDismissRegistrationNotification('', true, '').catch(() => {});
                          setRegistrationNotifications((prev) =>
                            (prev || []).map((n) => ({ ...n, seenByAdmin: true, dismissedByAdmin: true }))
                          );
                          setRecentRegistrationToast(null);
                        }}
                        className="text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
                      >
                        Mark all seen
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Quick Save All Changes button */}
          <button
            onClick={handleSaveAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-heading font-bold text-xs shadow-md shadow-blue-600/25 transition-all cursor-pointer"
            title="Save all changes to website"
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Save</span>
          </button>

          {/* View Live Public Site Button (Compact) */}
          <button
            onClick={onClose}
            className={`inline-flex items-center gap-1.5 p-2 sm:px-2.5 sm:py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
              isDark 
                ? 'text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-800 border-slate-700/80' 
                : 'text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border-slate-200'
            }`}
            title="Return to Public Website"
          >
            <ExternalLink className="w-3.5 h-3.5 text-blue-500" />
            <span className="hidden md:inline">Website</span>
          </button>

          {/* THEME TOGGLE (Sun / Moon) */}
          <button
            onClick={handleToggleThemeClick}
            className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
              isDark
                ? 'bg-yellow-400/10 border-yellow-400/30 text-yellow-400 hover:bg-yellow-400/20'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-600 hover:bg-amber-500/20 shadow-sm'
            }`}
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label="Toggle Theme Mode"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* Clickable User Profile Pill (Opens Email & Password Settings) */}
          <button
            type="button"
            onClick={openAccountModal}
            title="Update your login email & password"
            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-xs shadow-sm transition-colors cursor-pointer ${
              isDark
                ? 'bg-slate-900/80 hover:bg-slate-800 border-slate-800'
                : 'bg-slate-100 hover:bg-slate-200/80 border-slate-200'
            }`}
          >
            <div className="w-6 h-6 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center text-[10px] shrink-0">
              {((adminProfile?.fullName || (isSuperAdmin ? 'SA' : 'AD'))
                .split(/\s+/)
                .map((w) => w[0])
                .join('')
                .slice(0, 2) || 'AD').toUpperCase()}
            </div>
            <div className="hidden md:block text-left max-w-[140px] truncate">
              <div className={`font-bold leading-tight truncate ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {isSuperAdmin ? 'Super Admin' : (adminProfile?.fullName || 'Sub-Admin')}
              </div>
              <div className="text-[10px] text-slate-500 leading-tight truncate">
                {adminProfile?.email || adminProfile?.username || adminUsername || 'admin@comsats.edu.pk'}
              </div>
            </div>
          </button>

          {/* Logout Button */}
          <button
            onClick={handleLogout}
            className="p-2 sm:px-3 sm:py-1.5 rounded-xl text-xs font-bold text-rose-500 hover:text-rose-600 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 flex items-center gap-1.5 transition-colors cursor-pointer"
            title="Log Out of Admin Panel"
          >
            <LogOut className="w-4 h-4" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      {/* 2. MAIN BODY (SIDEBAR + CONTENT VIEWPORT) */}
      <div className="flex-1 flex overflow-hidden relative">

        {/* LEFT SIDEBAR NAVIGATION */}
        <aside className={`
          fixed md:relative inset-y-0 left-0 z-40 md:z-10
          ${isSidebarCollapsed ? 'w-[72px]' : 'w-[264px]'}
          border-r flex flex-col shrink-0
          transition-all duration-300 ease-in-out
          ${mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
          ${sidebarTheme}
        `}>
          
          {/* Sidebar Navigation Header */}
          <div className={`px-4 py-3 border-b flex items-center justify-between ${isDark ? 'border-slate-800/70' : 'border-slate-200'}`}>
            {!isSidebarCollapsed && (
              <span className={`text-[10px] font-heading font-bold uppercase tracking-widest ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Admin Console
              </span>
            )}
            <button
              onClick={() => setMobileSidebarOpen(false)}
              className="md:hidden text-slate-400 hover:text-slate-600"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Grouped Navigation Links */}
          <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
            {navGroups.map(({ group, items }) => (
              <div key={group} className="space-y-0.5">
                {!isSidebarCollapsed && group !== 'Overview' && (
                  <div className={`px-2.5 pt-1 pb-1.5 text-[10px] font-heading font-bold uppercase tracking-wider ${
                    isDark ? 'text-slate-500' : 'text-slate-400'
                  }`}>
                    {group}
                  </div>
                )}

                {items.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => {
                        setActiveTab(tab.id);
                        setMobileSidebarOpen(false);
                      }}
                      title={isSidebarCollapsed ? tab.label : ''}
                      className={`w-full flex items-center text-left ${
                        isSidebarCollapsed ? 'justify-center px-2 py-2.5' : 'justify-between gap-2 px-3 py-2'
                      } rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#2563eb] text-white font-semibold shadow-sm'
                          : isDark
                            ? 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                            : 'text-slate-700 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <Icon className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-white' : isDark ? 'text-slate-400' : 'text-slate-500'
                        }`} />
                        {!isSidebarCollapsed && (
                          <span className="truncate whitespace-nowrap">{tab.label}</span>
                        )}
                      </div>

                      {!isSidebarCollapsed && tab.badge && (
                        <span className={`shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded-md font-bold leading-none ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : tab.badgeAlert
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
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
            ))}
          </nav>

          {/* Sidebar Footer Controls */}
          <div className={`p-3 border-t space-y-2 ${isDark ? 'border-slate-800/70 bg-[#070b14]/50' : 'border-slate-200 bg-slate-50/80'}`}>
            <button
              onClick={handleResetDefaults}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:text-rose-400 dark:hover:bg-rose-500/20 border border-rose-200 dark:border-rose-500/30 transition-colors cursor-pointer"
              title="Reset all content to original defaults"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              {!isSidebarCollapsed && <span>Reset Defaults</span>}
            </button>

            <button
              onClick={onClose}
              className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                isDark ? 'text-slate-300 hover:text-white bg-slate-900 border-slate-800 hover:bg-slate-800' : 'text-slate-700 hover:text-slate-900 bg-white border-slate-200 hover:bg-slate-100'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              {!isSidebarCollapsed && <span>Back to Website</span>}
            </button>
          </div>
        </aside>

        {/* Backdrop for mobile sidebar */}
        {mobileSidebarOpen && (
          <div
            onClick={() => setMobileSidebarOpen(false)}
            className="md:hidden fixed inset-0 z-30 bg-black/70 backdrop-blur-sm"
          />
        )}

        {/* MAIN CONTENT WORKSPACE VIEWPORT */}
        <main className={`flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 flex flex-col space-y-6 ${isDark ? 'bg-[#070b14]' : 'bg-slate-50/70'}`}>

          {/* Server storage is temporary: deletes / new questions will not stick */}
          {storageStatus && storageStatus.changesPersist === false && (
            <div className="p-4 rounded-2xl border-2 border-rose-500 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs sm:text-sm shrink-0 space-y-1">
              <div className="font-heading font-black text-sm">⚠ Changes are NOT being saved permanently</div>
              <div>
                The server has no cloud database connection (Supabase sync is off). Deleting or adding subjects,
                questions, quizzes or students may look done, then come back or disappear on the next request.
              </div>
              {Array.isArray(storageStatus.missing) && storageStatus.missing.length > 0 && (
                <div className="font-semibold">Missing on the server: {storageStatus.missing.join(', ')}</div>
              )}
              {storageStatus.serviceKeyIsPublicKey && (
                <div className="font-semibold">
                  SUPABASE_SERVICE_ROLE_KEY contains the PUBLIC (publishable / anon) key. Use the SECRET key instead
                  (starts with "sb_secret_", or the legacy "service_role" key).
                </div>
              )}
              {storageStatus.lastSyncError && (
                <div className="font-semibold">Last cloud save error: {storageStatus.lastSyncError.message}</div>
              )}
              <div className="font-semibold">
                Fix: in Vercel → Project → Settings → Environment Variables (Production), set SUPABASE_URL and
                SUPABASE_SERVICE_ROLE_KEY (Supabase → Project Settings → API Keys → Secret key), then redeploy.
              </div>
            </div>
          )}

          {/* Top Saved Changes / Approval Banner Notification */}
          {saveAlert && (
            <div className={`p-4 rounded-2xl border text-xs sm:text-sm flex items-center justify-between shadow-xl animate-fadeIn shrink-0 ${
              saveAlert?.type === 'error'
                ? 'bg-rose-500/10 border-rose-500/40 text-rose-500 shadow-rose-500/10'
                : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 shadow-emerald-500/10'
            }`}>
              <div className="flex items-center gap-3">
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                  saveAlert?.type === 'error' ? 'bg-rose-500/20 text-rose-500' : 'bg-emerald-500/20 text-emerald-500'
                }`}>
                  {saveAlert?.type === 'error' ? <AlertCircle className="w-5 h-5" /> : <CheckCircle2 className="w-5 h-5" />}
                </div>
                <div>
                  <strong className="font-bold block">
                    {typeof saveAlert === 'object' && saveAlert.text ? saveAlert.text : 'Changes Saved Successfully!'}
                  </strong>
                  <span className="text-xs">
                    {typeof saveAlert === 'object' && saveAlert.text
                      ? 'Student registration roster and approval state have been updated.'
                      : 'All website sections, rules, event countdown, and rosters have been updated immediately.'}
                  </span>
                </div>
              </div>

              <button
                onClick={() => setSaveAlert(false)}
                className="text-emerald-500 hover:text-emerald-700 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* =========================================================================
              TAB 0: DASHBOARD OVERVIEW & ANALYTICS
              ========================================================================= */}
          {activeTab === 'dashboard' && (() => {
            const nowMs = Date.now();
            const liveQuizCount = (dashboardQuizzes || []).filter((q) => {
              const s = String(q.computedState || q.status || '').toUpperCase();
              if (s === 'LIVE') return true;
              const start = q.startAt ? new Date(q.startAt).getTime() : 0;
              const end = q.endAt ? new Date(q.endAt).getTime() : Infinity;
              return start && start <= nowMs && nowMs < end && s !== 'STOPPED' && s !== 'AWAITING_QUESTIONS' && (q.questionCount > 0 || (q.questions?.length || 0) > 0);
            }).length;
            const upcomingQuizCount = (dashboardQuizzes || []).filter((q) => {
              const s = String(q.computedState || q.status || '').toUpperCase();
              return s === 'SCHEDULED' || s === 'UPCOMING' || s === 'AWAITING_QUESTIONS';
            }).length;
            const pendingRegCount = uniqueParticipants.filter((p) => {
              const isApp = p.registrationStatus === 'Approved' || p.status === 'Verified' || p.status === 'Approved';
              return !isApp && (p.registrationStatus || p.status || 'Pending') === 'Pending';
            }).length;

            return (
              <div className="space-y-4">
                {/* Compact Header & Primary Action Bar */}
                <div className={`flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
                  <div>
                    <h1 className={`text-xl font-heading font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                      <span>Admin Dashboard</span>
                      <span className="text-[11px] font-mono font-bold bg-blue-500/10 text-blue-600 px-2 py-0.5 rounded-full border border-blue-500/30">
                        LIVE
                      </span>
                    </h1>
                    <p className={`text-xs mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      Essential overview: quizzes, retake requests, templates, AI quiz generator, and live proctoring.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {can('manage_retakes') && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('retake')}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                          pendingRetakeRequests.length > 0
                            ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-600 dark:text-amber-300'
                            : isDark
                              ? 'bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-500/30 text-indigo-300'
                              : 'bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-700'
                        }`}
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Retake Requests</span>
                        {pendingRetakeRequests.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-black bg-amber-500 text-white">
                            {pendingRetakeRequests.length}
                          </span>
                        )}
                      </button>
                    )}

                    {can('manage_quiz') && (
                      <button
                        type="button"
                        onClick={() => downloadQuestionsTemplate('')}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                          isDark
                            ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-300'
                            : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700'
                        }`}
                        title="Download clean Excel (.xlsx) quiz question template"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Quiz Template</span>
                      </button>
                    )}

                    {can('manage_quiz') && (
                      <button
                        type="button"
                        onClick={() => setShowBankAiModal(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 shadow-sm transition-all cursor-pointer"
                        title="Generate MCQs using AI and download as Excel"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Generate Quiz with AI</span>
                      </button>
                    )}

                    {can('manage_students') && (
                      <button
                        type="button"
                        onClick={openAddForm}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 shadow-sm transition-all cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Candidate</span>
                      </button>
                    )}

                    {can('manage_students') && (
                      <button
                        type="button"
                        onClick={() => exportParticipantsToCSV(participants)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                          isDark ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200' : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Export CSV</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Compact 4-Card KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab('schedule')}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer group ${cardTheme} hover:border-blue-500/50`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Quizzes</span>
                      <CalendarClock className="w-4 h-4 text-blue-500" />
                    </div>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className={`text-2xl font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>{dashboardQuizzes.length}</span>
                      <span className="text-[11px] font-mono text-blue-500 font-bold">
                        {liveQuizCount} Live • {upcomingQuizCount} Upcoming
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('registrations')}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer group ${cardTheme} hover:border-emerald-500/50`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Candidates</span>
                      <Users className="w-4 h-4 text-emerald-500" />
                    </div>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className={`text-2xl font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>{participants.length}</span>
                      <span className="text-[11px] font-mono text-emerald-600 font-bold">
                        {pendingRegCount > 0 ? `${pendingRegCount} Pending` : `${onlineStudents.length} Online`}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('questions')}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer group ${cardTheme} hover:border-indigo-500/50`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Subjects & Bank</span>
                      <BookOpen className="w-4 h-4 text-indigo-500" />
                    </div>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className={`text-2xl font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>{questions.length}</span>
                      <span className="text-[11px] font-mono text-indigo-500 font-bold">
                        Across {subjects.length} Subject{subjects.length === 1 ? '' : 's'}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('retake')}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer group ${cardTheme} hover:border-amber-500/50`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Retake Queue</span>
                      <KeyRound className="w-4 h-4 text-amber-500" />
                    </div>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className={`text-2xl font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>{pendingRetakeRequests.length}</span>
                      <span className={`text-[11px] font-mono font-bold ${pendingRetakeRequests.length > 0 ? 'text-amber-500' : 'text-slate-400'}`}>
                        {pendingRetakeRequests.length > 0 ? 'Awaiting Review' : 'All Clear'}
                      </span>
                    </div>
                  </button>
                </div>

                {/* Operational Overview: Quizzes & Retake / Active Students */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Card 1: Quizzes Snapshot */}
                  <div className={`p-4 rounded-2xl border space-y-3 ${cardTheme}`}>
                    <div className={`flex items-center justify-between pb-2.5 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                      <div className="flex items-center gap-2">
                        <CalendarClock className="w-4 h-4 text-blue-500" />
                        <h3 className={`font-heading font-bold text-sm ${isDark ? 'text-white' : 'text-slate-900'}`}>
                          Quizzes Overview
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('schedule')}
                        className="text-xs font-bold text-blue-500 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <span>Manage Quizzes</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {dashboardQuizzes.length === 0 ? (
                      <div className="py-5 text-center text-xs text-slate-500 space-y-2">
                        <p>No quizzes created yet.</p>
                        {can('manage_quiz') && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('schedule')}
                            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs cursor-pointer"
                          >
                            + Create First Quiz
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {dashboardQuizzes.slice(0, 4).map((q) => {
                          const state = String(q.computedState || q.status || 'SCHEDULED').toUpperCase();
                          const qCount = q.questionCount || q.plannedQuestionCount || (Array.isArray(q.questions) ? q.questions.length : 0);
                          return (
                            <div
                              key={q.id}
                              onClick={() => setActiveTab('schedule')}
                              className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                                isDark ? 'bg-slate-950/60 border-slate-800 hover:border-blue-500/40' : 'bg-slate-50 border-slate-200 hover:border-blue-400'
                              }`}
                            >
                              <div className="min-w-0">
                                <strong className={`block font-bold truncate ${isDark ? 'text-white' : 'text-slate-900'}`}>{q.title}</strong>
                                <span className="text-[11px] text-slate-500 truncate block">
                                  {q.subject || 'All Subjects'} • {qCount} Qs {q.questionSource === 'import' ? '• JIT Excel' : ''}
                                </span>
                              </div>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border shrink-0 ${
                                state === 'LIVE'
                                  ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                  : state === 'AWAITING_QUESTIONS'
                                    ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                                    : state === 'STOPPED' || state === 'ENDED'
                                      ? 'bg-slate-500/15 text-slate-400 border-slate-500/30'
                                      : 'bg-blue-500/15 text-blue-500 border-blue-500/30'
                              }`}>
                                {state.replace('_', ' ')}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Card 2: Retake Requests & Live Students */}
                  <div className={`p-4 rounded-2xl border space-y-3 ${cardTheme}`}>
                    <div className={`flex items-center justify-between pb-2.5 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                      <div className="flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-amber-500" />
                        <h3 className={`font-heading font-bold text-sm ${isDark ? 'text-white' : 'text-slate-900'}`}>
                          Retake Requests & Online Students
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('retake')}
                        className="text-xs font-bold text-amber-500 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <span>Review Retakes</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {pendingRetakeRequests.length === 0 ? (
                      <div className={`p-3 rounded-xl border text-xs ${isDark ? 'bg-slate-950/60 border-slate-800 text-slate-400' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                        No pending student retake requests right now.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {pendingRetakeRequests.slice(0, 3).map((req) => (
                          <div
                            key={req.id}
                            onClick={() => setActiveTab('retake')}
                            className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                              isDark ? 'bg-amber-500/5 border-amber-500/20 hover:border-amber-500/40' : 'bg-amber-50/70 border-amber-200 hover:border-amber-400'
                            }`}
                          >
                            <div className="min-w-0">
                              <strong className={`font-bold truncate block ${isDark ? 'text-white' : 'text-slate-900'}`}>
                                {req.studentName} <span className="font-mono text-[11px] text-amber-600 dark:text-amber-300">({req.studentId})</span>
                              </strong>
                              <span className="text-[11px] text-slate-500 truncate block">{req.quizTitle}</span>
                            </div>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/30 shrink-0">
                              PENDING
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className={`pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-xs ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                          {onlineStudents.length} Online
                        </span>
                        {uniqueLiveStudentLogins.slice(0, 3).map((log, idx) => (
                          <span
                            key={log.eventId || idx}
                            className={`px-2 py-0.5 rounded-lg text-[11px] font-mono border ${
                              isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-200 text-slate-700'
                            }`}
                          >
                            {log.studentId}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('registrations')}
                        className="text-[11px] font-bold text-blue-500 hover:underline cursor-pointer"
                      >
                        All Candidates →
                      </button>
                    </div>
                  </div>
                </div>

                {/* Compact Proctoring & Malpractice Monitor */}
                <div className={`p-4 sm:p-5 rounded-2xl border space-y-4 ${cardTheme}`}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                        unackViolators.length > 0
                          ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                          : 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                      }`}>
                        <ShieldAlert className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className={`font-heading font-black text-sm sm:text-base ${isDark ? 'text-white' : 'text-slate-900'}`}>
                            Live Proctoring Monitor
                          </h3>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                            unackViolators.length > 0
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30'
                              : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                          }`}>
                            {unackViolators.length > 0
                              ? `${unackViolators.length} ACTIVE INCIDENT${unackViolators.length > 1 ? 'S' : ''}`
                              : 'LOCKDOWN SECURE'}
                          </span>
                        </div>
                        <p className={`text-[11px] mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                          {activeViolatorsByStudent.length} student(s) • {liveProctorAlerts.length} event(s)
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {activeViolatorsByStudent.length > 0 && (
                        <select
                          value={proctorFilterId}
                          onChange={(e) => setProctorFilterId(e.target.value)}
                          className={`px-2.5 py-1.5 rounded-lg font-mono text-xs font-bold border cursor-pointer focus:outline-none ${
                            isDark ? 'bg-slate-800 text-white border-slate-700' : 'bg-white text-slate-900 border-slate-200'
                          }`}
                        >
                          <option value="ALL">All IDs ({activeViolatorsByStudent.length})</option>
                          {activeViolatorsByStudent.map((v) => (
                            <option key={v.studentId} value={v.studentId}>
                              {v.studentId} ({v.totalCount}x)
                            </option>
                          ))}
                        </select>
                      )}
                      {liveProctorAlerts.some((a) => !a.acknowledged) && (
                        <button
                          type="button"
                          onClick={handleDismissAllAlerts}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Dismiss All</span>
                        </button>
                      )}
                      {liveProctorAlerts.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowDashboardIncidentLog((v) => !v)}
                            className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                              isDark ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200' : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                            }`}
                          >
                            {showDashboardIncidentLog ? 'Hide Log' : `Incident Log (${liveProctorAlerts.length})`}
                          </button>
                          <button
                            type="button"
                            onClick={handleClearAllAlerts}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                              isDark ? 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/40 text-rose-300' : 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-700'
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Clear All</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {activeViolatorsByStudent.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                      {activeViolatorsByStudent
                        .filter((v) => proctorFilterId === 'ALL' || v.studentId === proctorFilterId)
                        .map((violator) => {
                          const isUnack = violator.unacknowledgedCount > 0;
                          return (
                            <div
                              key={violator.studentId}
                              className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 ${
                                isDark ? 'bg-slate-950/60 border-slate-800 text-slate-100' : 'bg-slate-50 border-slate-200 text-slate-900'
                              }`}
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white font-mono font-bold text-[11px] select-all">
                                    {violator.studentId}
                                  </span>
                                  <span className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${
                                    isUnack
                                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-400/40'
                                      : isDark ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-white text-slate-700 border-slate-200'
                                  }`}>
                                    {violator.totalCount}x Switched
                                  </span>
                                </div>

                                {violator.awaitingDecision && (
                                  <div className="mt-2 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-black uppercase tracking-wide animate-pulse">
                                    Quiz locked — waiting for decision
                                  </div>
                                )}

                                <div className="mt-2">
                                  <strong className="text-sm font-heading font-black block truncate">{violator.studentName}</strong>
                                  <span className="text-[11px] text-slate-500 block">
                                    {violator.campus} • {new Date(violator.latestTimestamp).toLocaleTimeString()}
                                  </span>
                                  <p className={`mt-1.5 text-[11px] leading-snug line-clamp-2 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                                    {violator.latestAlert.details}
                                  </p>
                                </div>
                              </div>

                              <div className={`pt-2 border-t flex flex-wrap items-center gap-1.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                                <button
                                  type="button"
                                  onClick={() => handleActionOnCheatingAlert(violator.latestAlert.id, 'ALLOW_CONTINUE')}
                                  className="py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer"
                                >
                                  Allow Next
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleActionOnCheatingAlert(violator.latestAlert.id, 'CANCEL_QUIZ')}
                                  className="py-1.5 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] cursor-pointer"
                                >
                                  Cancel Quiz
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setActiveCheatingAlert(violator.latestAlert)}
                                  className="py-1.5 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] cursor-pointer"
                                >
                                  Review
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDismissStudentAlerts(violator.studentId)}
                                  className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold cursor-pointer ${
                                    isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-white border-slate-200 text-slate-700'
                                  }`}
                                >
                                  Clear
                                </button>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  )}

                  {showDashboardIncidentLog && liveProctorAlerts.length > 0 && (
                    <div className={`pt-3 border-t space-y-1.5 max-h-64 overflow-y-auto ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                      {liveProctorAlerts
                        .filter((a) => proctorFilterId === 'ALL' || (a.studentId || 'UNKNOWN_STUDENT').trim() === proctorFilterId)
                        .map((alert) => (
                          <div
                            key={alert.id}
                            className={`p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs ${
                              isDark ? 'bg-slate-950/60 border-slate-800 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-800'
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono font-bold text-[11px]">{alert.studentId}</span>
                              <strong className="font-bold">{alert.studentName}</strong>
                              <span className="text-slate-500 truncate max-w-md">{alert.details}</span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-[11px] font-mono text-slate-500">{new Date(alert.timestamp).toLocaleTimeString()}</span>
                              <button
                                type="button"
                                onClick={() => handleClearSingleAlert(alert.id)}
                                className={`px-2 py-0.5 rounded border text-[11px] font-bold cursor-pointer ${
                                  isDark ? 'border-slate-700 text-slate-300' : 'border-slate-300 text-slate-700'
                                }`}
                              >
                                Clear
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* =========================================================================
              TAB 1: GENERAL & CAMPUS SETTINGS
              ========================================================================= */}
          {activeTab === 'general' && (
            <div className="space-y-6 max-w-5xl">
              
              <div className={`pb-3 border-b flex items-center justify-between ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
                <div>
                  <h1 className={`text-xl sm:text-2xl font-heading font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    <Building2 className="w-6 h-6 text-blue-500" />
                    <span>General & Campus Configurations</span>
                  </h1>
                  <p className={`text-xs sm:text-sm mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Control primary branding, hero titles, campus badge, host institution, and target event date countdown.
                  </p>
                </div>

                <button
                  onClick={handleSaveAll}
                  className="hidden sm:inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-bold text-xs shadow-md transition-all cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>Save Changes</span>
                </button>
              </div>

              <div className={`p-6 rounded-2xl border space-y-6 ${cardTheme}`}>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div>
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      Championship Main Title
                    </label>
                    <input
                      type="text"
                      value={details.title}
                      onChange={(e) => setDetails({ ...details, title: e.target.value })}
                      className={`w-full px-4 py-2.5 rounded-xl border text-sm font-heading font-bold focus:outline-none transition-all ${inputTheme}`}
                    />
                    <span className="text-[11px] text-slate-500 mt-1 block">Displayed in header and primary hero heading.</span>
                  </div>

                  <div>
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      Campus Oval Pill Badge
                    </label>
                    <input
                      type="text"
                      value={details.campusBadge}
                      onChange={(e) => setDetails({ ...details, campusBadge: e.target.value })}
                      className={`w-full px-4 py-2.5 rounded-xl border text-sm font-mono focus:outline-none transition-all ${inputTheme}`}
                    />
                    <span className="text-[11px] text-slate-500 mt-1 block">Appears inside the glowing pill badge above the hero title.</span>
                  </div>

                  <div className="md:col-span-2">
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      Competition Tagline / Hero Description
                    </label>
                    <textarea
                      rows={2}
                      value={details.tagline}
                      onChange={(e) => setDetails({ ...details, tagline: e.target.value })}
                      className={`w-full px-4 py-2.5 rounded-xl border text-sm focus:outline-none transition-all ${inputTheme}`}
                    />
                    <span className="text-[11px] text-slate-500 mt-1 block">Inspiring description shown under the primary hero heading.</span>
                  </div>

                  <div>
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      Host Department
                    </label>
                    <input
                      type="text"
                      value={details.organizer}
                      onChange={(e) => setDetails({ ...details, organizer: e.target.value })}
                      className={`w-full px-4 py-2.5 rounded-xl border text-sm focus:outline-none transition-all ${inputTheme}`}
                    />
                  </div>

                  <div>
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      University Institution Name
                    </label>
                    <input
                      type="text"
                      value={details.university}
                      onChange={(e) => setDetails({ ...details, university: e.target.value })}
                      className={`w-full px-4 py-2.5 rounded-xl border text-sm focus:outline-none transition-all ${inputTheme}`}
                    />
                  </div>

                  <div>
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      Competition Venue Location
                    </label>
                    <input
                      type="text"
                      value={details.venue}
                      onChange={(e) => setDetails({ ...details, venue: e.target.value })}
                      className={`w-full px-4 py-2.5 rounded-xl border text-sm focus:outline-none transition-all ${inputTheme}`}
                    />
                  </div>

                  <div>
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      Target Event Date & Time (Countdown Clock)
                    </label>
                    <input
                      type="datetime-local"
                      value={details?.defaultEventDate ? String(details.defaultEventDate).slice(0, 16) : ''}
                      onChange={(e) => setDetails({ ...details, defaultEventDate: new Date(e.target.value).toISOString() })}
                      className={`w-full px-4 py-2.5 rounded-xl border text-sm font-mono focus:outline-none transition-all ${inputTheme}`}
                    />
                    <span className="text-[11px] text-blue-600 font-mono mt-1 block font-bold">
                      Live Clock: {calculateDaysLeft()}
                    </span>
                  </div>

                  <div>
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      Student Registration Limit (Max Students)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="10000"
                      value={details?.maxParticipants ?? 50}
                      onChange={(e) => setDetails({ ...details, maxParticipants: Math.max(0, parseInt(e.target.value || '0', 10) || 0) })}
                      className={`w-full px-4 py-2.5 rounded-xl border text-sm font-mono font-bold focus:outline-none transition-all ${inputTheme}`}
                    />
                    <span className="text-[11px] text-slate-500 mt-1 block">
                      Currently registered: <strong>{uniqueParticipants.length}</strong> / {(details?.maxParticipants ?? 50) === 0 ? 'Unlimited' : (details?.maxParticipants ?? 50)}. After reaching limit, new students see "Limit Full".
                    </span>
                  </div>

                  <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                    <label className={`flex items-center justify-between p-4 rounded-xl border cursor-pointer ${isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                      <div>
                        <span className={`block text-xs font-bold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Registrations Open</span>
                        <span className="text-[11px] text-slate-500">Allow new students to register (up to limit)</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={details?.registrationOpen !== false}
                        onChange={(e) => setDetails({ ...details, registrationOpen: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 cursor-pointer"
                      />
                    </label>

                    <label className={`flex items-center justify-between p-4 rounded-xl border cursor-pointer ${isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                      <div>
                        <span className={`block text-xs font-bold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>Auto-Approve Registered Students</span>
                        <span className="text-[11px] text-slate-500">Registered students can immediately join live quizzes</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={details?.autoApproveRegistrations !== false}
                        onChange={(e) => setDetails({ ...details, autoApproveRegistrations: e.target.checked })}
                        className="w-4 h-4 accent-emerald-600 cursor-pointer"
                      />
                    </label>
                  </div>
                </div>

                {/* Hero Preview Box */}
                <div className={`pt-4 border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block mb-2">Live Hero Preview</span>
                  <div className={`p-6 rounded-2xl border text-center space-y-3 ${
                    isDark ? 'bg-gradient-to-br from-blue-950/40 via-slate-950 to-indigo-950/40 border-blue-500/30' : 'bg-slate-100/60 border-slate-200'
                  }`}>
                    <span className="inline-block px-4 py-1 rounded-full bg-blue-500/10 border border-blue-500/30 text-blue-600 font-mono text-xs font-bold">
                      {details.campusBadge}
                    </span>
                    <h2 className={`text-2xl sm:text-3xl font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                      {details.title}
                    </h2>
                    <p className={`text-xs sm:text-sm max-w-lg mx-auto ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                      {details.tagline}
                    </p>
                    <div className="text-[11px] text-slate-500 font-medium">
                      {details.organizer} • {details.university} • {details.venue}
                    </div>
                  </div>
                </div>

              </div>
            </div>
          )}

          {/* =========================================================================
              TAB 2: 7 CS CORE SUBJECTS
              ========================================================================= */}
          {activeTab === 'subjects' && (
            <div className="space-y-5">
              
              <div className={`pb-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
                <div>
                  <h1 className={`text-xl sm:text-2xl font-heading font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    <BookOpen className="w-6 h-6 text-indigo-500" />
                    <span>Subjects & Curriculum ({subjects.length})</span>
                  </h1>
                  <p className={`text-xs sm:text-sm mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Add custom subjects, edit syllabus details, or manage Easy / Moderate / Advance questions per subject.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={openAddSubjectModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-heading font-bold text-xs shadow-md shadow-indigo-600/20 transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Subject</span>
                  </button>

                  {subjects.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAllSubjects}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-heading font-bold text-rose-500 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 transition-all cursor-pointer"
                      title="Remove all subjects"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove All</span>
                    </button>
                  )}

                  <button
                    onClick={handleSaveAll}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-bold text-xs shadow-md transition-all cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>Save Subjects</span>
                  </button>
                </div>
              </div>

              {subjectActionMsg.text && (
                <div className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                  subjectActionMsg.isError
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-500'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                }`}>
                  {subjectActionMsg.isError ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle className="w-4 h-4 shrink-0" />}
                  <span>{subjectActionMsg.text}</span>
                </div>
              )}

              {/* Compact Excel Sheet Banner */}
              <div className={`p-4 rounded-2xl border flex flex-col md:flex-row items-center justify-between gap-3 ${
                isDark 
                  ? 'bg-gradient-to-r from-blue-950/40 via-indigo-950/30 to-purple-950/40 border-blue-500/30' 
                  : 'bg-blue-50/80 border-blue-200 shadow-sm'
              }`}>
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-600/20 text-blue-500 border border-blue-500/30 flex items-center justify-center shrink-0">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className={`text-sm font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                      Subject-Wise Excel / CSV Bank
                    </h3>
                    <p className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      Download template (Easy, Moderate, Advance), import filled sheet, and subjects auto-register automatically.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full md:w-auto shrink-0 justify-end">
                  <button
                    onClick={() => handleDownloadQuestionsTemplate('')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-heading font-bold text-blue-600 dark:text-blue-400 bg-white dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 hover:bg-blue-50 dark:hover:bg-blue-500/20 transition-all shadow-sm cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Template (.xlsx)</span>
                  </button>

                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-heading font-bold text-white bg-blue-600 hover:bg-blue-500 border border-blue-500 transition-all shadow-md shadow-blue-600/20 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import Excel</span>
                    <input type="file" accept=".xlsx,.xls,.csv" onChange={handleQuestionsImport} className="hidden" />
                  </label>

                  <button
                    onClick={() => setActiveTab('questions')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-heading font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer"
                  >
                    <span>Question Bank ({questions.length})</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {questionStatusMessage.text && (
                <div className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
                  questionStatusMessage.isError 
                    ? 'bg-rose-500/10 border border-rose-500/40 text-rose-500 font-bold' 
                    : 'bg-emerald-500/10 border border-emerald-500/40 text-emerald-500 font-bold'
                }`}>
                  <CheckCircle className="w-4 h-4 shrink-0" />
                  <span>{questionStatusMessage.text}</span>
                </div>
              )}

              {/* Empty state when admin removes all subjects */}
              {subjects.length === 0 ? (
                <div className={`p-10 text-center rounded-2xl border space-y-4 ${cardTheme}`}>
                  <BookOpen className="w-12 h-12 mx-auto text-indigo-500 opacity-40" />
                  <div>
                    <h3 className={`text-base font-heading font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                      No Subjects Configured Yet
                    </h3>
                    <p className={`text-xs mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      Add your custom subjects below or import an Excel sheet to automatically create subjects and questions.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={openAddSubjectModal}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-heading font-bold text-xs cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Add First Subject</span>
                    </button>
                    <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-heading font-bold text-white bg-blue-600 hover:bg-blue-500 cursor-pointer">
                      <Upload className="w-4 h-4" />
                      <span>Import Excel Sheet</span>
                      <input type="file" accept=".xlsx,.xls,.csv" onChange={handleQuestionsImport} className="hidden" />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {subjects.map((s, idx) => {
                    const subjectQuestions = questions.filter(
                      (q) => (q.subject || q.subjectName || '').trim().toLowerCase() === (s.name || '').trim().toLowerCase()
                    );
                    const easyCount = subjectQuestions.filter((q) => matchesDifficultyFilter(q.difficulty, 'Easy')).length;
                    const modCount = subjectQuestions.filter((q) => matchesDifficultyFilter(q.difficulty, 'Moderate')).length;
                    const advCount = subjectQuestions.filter((q) => matchesDifficultyFilter(q.difficulty, 'Advance')).length;
                    const untaggedSubjectCount = subjectQuestions.filter((q) => !String(q.questionSet || q.topic || '').trim()).length;

                    return (
                      <div key={s.id || idx} className={`p-4 rounded-2xl border space-y-3 hover:border-indigo-500/50 transition-colors ${cardTheme}`}>
                        <div className={`flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-6 h-6 rounded-lg bg-indigo-500/10 text-indigo-500 font-mono text-xs font-bold flex items-center justify-center border border-indigo-500/30 shrink-0">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <strong className={`text-sm font-heading font-bold truncate ${isDark ? 'text-white' : 'text-slate-900'}`}>{s.name}</strong>
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-500 border border-blue-500/20 font-bold shrink-0">
                              {s.code}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDownloadQuestionsTemplate(s.name)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-heading font-bold text-emerald-600 dark:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 transition-all cursor-pointer"
                              title={`Download Excel template for ${s.name}`}
                            >
                              <Download className="w-3 h-3" />
                              <span>Template</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDeleteSubject(idx, s)}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                              title={`Delete ${s.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[10px] text-slate-500 font-bold mb-1 uppercase">Subject Name</label>
                            <input
                              type="text"
                              value={s.name}
                              onChange={(e) => updateSubject(idx, 'name', e.target.value)}
                              className={`w-full px-2.5 py-1.5 rounded-xl border text-xs font-bold focus:outline-none ${inputTheme}`}
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] text-slate-500 font-bold mb-1 uppercase">Course Code</label>
                            <input
                              type="text"
                              value={s.code}
                              onChange={(e) => updateSubject(idx, 'code', e.target.value)}
                              className={`w-full px-2.5 py-1.5 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] text-slate-500 font-bold mb-1 uppercase">Default Level</label>
                            <select
                              value={s.difficulty || 'Moderate'}
                              onChange={(e) => updateSubject(idx, 'difficulty', e.target.value)}
                              className={`w-full px-2.5 py-1.5 rounded-xl border text-xs font-bold focus:outline-none ${inputTheme}`}
                            >
                              <option value="Easy">Easy</option>
                              <option value="Moderate">Moderate</option>
                              <option value="Advance">Advance</option>
                              <option value="Hard">Hard</option>
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[10px] text-slate-500 font-bold mb-1 uppercase">Syllabus Overview</label>
                            <input
                              type="text"
                              value={s.description || ''}
                              onChange={(e) => updateSubject(idx, 'description', e.target.value)}
                              className={`w-full px-2.5 py-1.5 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500 font-bold mb-1 uppercase">Topics (comma separated)</label>
                            <input
                              type="text"
                              value={Array.isArray(s.topics) ? s.topics.join(', ') : (s.topics || '')}
                              onChange={(e) => updateSubject(idx, 'topics', e.target.value)}
                              className={`w-full px-2.5 py-1.5 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                            />
                          </div>
                        </div>

                        {/* Subject Question Counts + Quick Actions */}
                        <div className={`p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                          isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
                        }`}>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono font-bold">
                            <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-500 border border-indigo-500/20">
                              {subjectQuestions.length} Total
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-500">E: {easyCount}</span>
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-500">M: {modCount}</span>
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-500">Adv: {advCount}</span>
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400">Untagged: {untaggedSubjectCount}</span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <label
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-heading font-bold text-blue-600 dark:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 transition-all cursor-pointer"
                              title={`Import Excel/CSV for ${s.name}`}
                            >
                              <Upload className="w-3 h-3" />
                              <span>Import</span>
                              <input
                                type="file"
                                accept=".xlsx,.xls,.csv"
                                onChange={(e) => handleQuestionsImport(e, s.name)}
                                className="hidden"
                              />
                            </label>

                            <button
                              type="button"
                              onClick={() => openAddQuestion(s.name)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-heading font-bold text-purple-600 dark:text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 transition-all cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Add Q</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setQuestionSubjectFilter(s.name);
                                setActiveTab('questions');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-heading font-bold text-slate-700 dark:text-slate-200 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer"
                            >
                              <span>Manage</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

            </div>
          )}

          {/* =========================================================================
              TAB: QUESTION BANK & EXCEL SHEET MANAGER (REQUESTED BY USER)
              ========================================================================= */}
          {activeTab === 'questions' && (
            <div className="space-y-4">
              {/* Top Header & Primary Action Toolbar */}
              <div className={`pb-3 border-b flex flex-col xl:flex-row xl:items-center justify-between gap-3 ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className={`text-lg sm:text-xl font-heading font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                      <FileSpreadsheet className="w-5 h-5 text-blue-500" />
                      <span>Question Bank</span>
                    </h1>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-blue-500/15 text-blue-500 border border-blue-500/25">
                      {questions.length} Questions
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-indigo-500/15 text-indigo-500 border border-indigo-500/25">
                      {subjects.length} Subjects
                    </span>
                  </div>
                  <p className={`text-xs mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Filter by subject, topic/date set, & difficulty (Easy, Moderate, Advance), import Excel/CSV, or add questions manually.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={openAddSubjectModal}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-heading font-bold text-indigo-600 dark:text-indigo-300 bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 transition-all cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Subject</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadQuestionsTemplate(questionSubjectFilter === 'All' ? '' : questionSubjectFilter)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-heading font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 border border-blue-500/30 hover:bg-blue-500/20 transition-all cursor-pointer"
                    title={questionSubjectFilter === 'All' ? 'Download Excel Template (Easy, Moderate, Advance + Topic_Set)' : `Download Excel Template for ${questionSubjectFilter}`}
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{questionSubjectFilter === 'All' ? 'Template (.xlsx)' : `${questionSubjectFilter.slice(0, 14)}${questionSubjectFilter.length > 14 ? '…' : ''} Template`}</span>
                  </button>

                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-heading font-bold text-white bg-blue-600 hover:bg-blue-500 border border-blue-500 transition-all shadow-sm cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isUploadingQuestions ? 'Importing...' : 'Import Excel / CSV'}</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={(e) => handleQuestionsImport(e, questionSubjectFilter === 'All' ? '' : questionSubjectFilter)}
                      disabled={isUploadingQuestions}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => handleExportQuestionsExcel(questionSubjectFilter === 'All' ? '' : questionSubjectFilter)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-heading font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 transition-all cursor-pointer"
                    title="Export current view to Excel"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Export</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowBankAiModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-heading font-bold text-purple-600 dark:text-purple-300 bg-purple-500/10 border border-purple-500/30 hover:bg-purple-500/20 transition-all cursor-pointer"
                    title="Generate questions with AI and download as Excel"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Generate with AI</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openAddQuestion(questionSubjectFilter === 'All' ? '' : questionSubjectFilter, questionDifficultyFilter === 'All' ? 'Moderate' : questionDifficultyFilter)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-heading font-bold text-white bg-indigo-600 hover:bg-indigo-500 border border-indigo-500 shadow-sm transition-all cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Question</span>
                  </button>
                </div>
              </div>

              {/* Status Message */}
              {questionStatusMessage.text && (
                <div className={`p-3.5 rounded-xl border space-y-2 ${
                  questionStatusMessage.isError
                    ? 'bg-rose-500/10 border-rose-500/40 text-rose-500'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                }`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold">
                      {questionStatusMessage.isError ? (
                        <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                      ) : questionStatusMessage.isEncrypted ? (
                        <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                      ) : (
                        <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" />
                      )}
                      <span>{questionStatusMessage.text}</span>
                    </div>
                    {questionStatusMessage.isEncrypted && !questionStatusMessage.isError && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('encryptedVault')}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-600 dark:text-emerald-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                      >
                        <span>Open Vault</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  {Array.isArray(questionStatusMessage.rejectedRows) && questionStatusMessage.rejectedRows.length > 0 && (
                    <div className="pt-2 border-t border-rose-500/20 text-[11px] space-y-1 text-rose-600 dark:text-rose-300">
                      <div className="font-bold">
                        Rejected rows (showing {questionStatusMessage.rejectedRows.length}
                        {questionStatusMessage.totalRejected > questionStatusMessage.rejectedRows.length
                          ? ` of ${questionStatusMessage.totalRejected}`
                          : ''}):
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 font-mono">
                        {questionStatusMessage.rejectedRows.map((rej, rIdx) => (
                          <li key={rIdx}>Row {rej.row}: {rej.reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Compact AES-256-GCM Security Bar */}
              <div className={`px-3.5 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-blue-50/70 border-blue-200'
              }`}>
                <div className="flex items-center gap-2 text-xs">
                  <Lock className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span className="font-heading font-bold">Zero-Knowledge Vault</span>
                  <span className="hidden sm:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-500 border border-sky-500/25">AES-256-GCM</span>
                  <span className="hidden md:inline text-[11px] text-slate-500 dark:text-slate-400">
                    Uploaded sheets & solutions are encrypted & SHA-256 verified.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-heading font-bold text-white bg-sky-600 hover:bg-sky-500 cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>Upload Solution</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv,.docx,.pdf,.txt,.zip"
                      onChange={handleDirectBankSolutionUpload}
                      disabled={isUploadingQuestions}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setActiveTab('encryptedVault')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                      isDark ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-400' : 'bg-white hover:bg-slate-100 border-slate-300 text-sky-700'
                    }`}
                  >
                    Vault →
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVaultBannerDetails((v) => !v)}
                    className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer px-1"
                  >
                    {showVaultBannerDetails ? 'Less' : 'Info'}
                  </button>
                </div>
                {showVaultBannerDetails && (
                  <p className={`w-full text-[11px] pt-1.5 border-t ${isDark ? 'border-slate-800 text-slate-400' : 'border-blue-200 text-slate-600'}`}>
                    Whenever an admin uploads a Question Bank Template, Solution file, or exam document, it is encrypted with <strong>AES-256-GCM</strong> and fingerprinted with <strong>SHA-256</strong>. Readable originals are wiped immediately.
                  </p>
                )}
              </div>
              

              {/* Subject-Wise Filter Bar + Set/Topic + Difficulty + Search */}
              <div className={`p-3 rounded-2xl border space-y-2.5 ${cardTheme}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Filter className="w-3.5 h-3.5 text-blue-500" />
                    <span>Subject-Wise Filter</span>
                  </span>
                  {questionSubjectFilter !== 'All' && (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleDeleteSubjectQuestions(questionSubjectFilter)}
                        className="text-[11px] font-bold text-amber-500 hover:text-amber-400 cursor-pointer flex items-center gap-1"
                        title="Delete only the questions in this subject"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Clear Questions</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSubjectByName(questionSubjectFilter)}
                        className="text-[11px] font-bold text-rose-500 hover:text-rose-400 cursor-pointer flex items-center gap-1"
                        title="Delete this subject and its questions"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Delete Subject</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuestionSubjectFilter('All')}
                        className="text-[11px] font-bold text-blue-500 hover:underline cursor-pointer"
                      >
                        Show All Subjects
                      </button>
                    </div>
                  )}
                </div>

                {/* Subject Pills (Click to filter, × to delete subject) */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setQuestionSubjectFilter('All')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-heading font-bold transition-all cursor-pointer flex items-center gap-1.5 border ${
                      questionSubjectFilter === 'All'
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : isDark
                          ? 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <span>All Subjects</span>
                    <span className={`text-[10px] font-mono px-1.5 rounded-full ${
                      questionSubjectFilter === 'All' ? 'bg-white/20 text-white' : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                    }`}>
                      {questions.length}
                    </span>
                  </button>

                  {registeredSubjectTabs.map((sub) => {
                    const active = questionSubjectFilter.toLowerCase() === sub.name.toLowerCase();
                    return (
                      <div
                        key={sub.name}
                        className={`inline-flex items-center rounded-xl text-xs font-heading font-bold transition-all border ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                            : isDark
                              ? 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setQuestionSubjectFilter(sub.name)}
                          className="pl-3 pr-1.5 py-1.5 flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>{sub.name}</span>
                          <span className={`text-[10px] font-mono px-1.5 rounded-full ${
                            active ? 'bg-white/20 text-white' : 'bg-blue-500/10 text-blue-500'
                          }`}>
                            {sub.total}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSubjectByName(sub.name);
                          }}
                          className={`pr-2 pl-1 py-1.5 rounded-r-xl transition-colors cursor-pointer ${
                            active
                              ? 'text-white/80 hover:text-white hover:bg-blue-700/60'
                              : 'text-slate-400 hover:text-rose-500'
                          }`}
                          title={`Delete subject "${sub.name}"`}
                          aria-label={`Delete subject ${sub.name}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}

                  {unregisteredSubjectTabs.map((sub) => {
                    const active = questionSubjectFilter.toLowerCase() === sub.name.toLowerCase();
                    return (
                      <div
                        key={`unreg-${sub.name}`}
                        className={`inline-flex items-center rounded-xl text-xs font-heading font-bold transition-all border border-dashed ${
                          active
                            ? 'bg-amber-600 text-white border-amber-500 shadow-sm'
                            : isDark
                              ? 'bg-amber-950/20 border-amber-500/40 text-amber-300 hover:border-amber-400'
                              : 'bg-amber-50 border-amber-300 text-amber-800 hover:border-amber-400'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setQuestionSubjectFilter(sub.name)}
                          className="pl-3 pr-1.5 py-1.5 flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>{sub.name}</span>
                          <span className={`text-[9px] uppercase font-mono px-1.5 py-0.5 rounded ${
                            active ? 'bg-white/20 text-white' : 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                          }`}>
                            Unregistered
                          </span>
                          <span className={`text-[10px] font-mono px-1.5 rounded-full ${
                            active ? 'bg-white/20 text-white' : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                          }`}>
                            {sub.total}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            const res = await ensureSubjectsRegistered([sub.name]);
                            if (!res.error) {
                              setQuestionStatusMessage({
                                text: `Subject "${sub.name}" registered in Subjects catalog.`,
                                isError: false,
                                rejectedRows: [],
                              });
                              setTimeout(() => setQuestionStatusMessage({ text: '', isError: false, rejectedRows: [] }), 3500);
                            } else {
                              setQuestionStatusMessage({
                                text: res.error,
                                isError: true,
                                rejectedRows: [],
                              });
                            }
                          }}
                          className={`px-2 py-1 mr-1 rounded-lg text-[10px] font-mono font-bold transition-colors cursor-pointer ${
                            active
                              ? 'bg-white/20 hover:bg-white/30 text-white'
                              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          }`}
                          title={`Register "${sub.name}" in Subjects catalog`}
                        >
                          Register
                        </button>
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    onClick={openAddSubjectModal}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-heading font-bold border border-dashed transition-all cursor-pointer flex items-center gap-1 ${
                      isDark ? 'border-slate-700 text-indigo-400 hover:border-indigo-500' : 'border-slate-300 text-indigo-600 hover:border-indigo-500'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Subject</span>
                  </button>
                </div>

                {/* Per-topic filter chips when a subject is selected */}
                {questionSubjectFilter !== 'All' && (
                  <div className={`pt-2 border-t flex flex-wrap items-center gap-1.5 ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mr-1">
                      Topics:
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuestionSetFilter('All')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-heading font-bold border transition-all cursor-pointer ${
                        questionSetFilter === 'All'
                          ? 'bg-purple-600 text-white border-purple-600'
                          : isDark
                            ? 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      All · {subjectTotalCount}
                    </button>
                    {availableSetsForSubject.map((st) => {
                      const isTopicSelected = questionSetFilter.toLowerCase() === st.name.toLowerCase();
                      return (
                        <button
                          key={st.name}
                          type="button"
                          onClick={() => setQuestionSetFilter(isTopicSelected ? 'All' : st.name)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-heading font-bold border transition-all cursor-pointer ${
                            isTopicSelected
                              ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                              : isDark
                                ? 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-purple-500/50'
                                : 'bg-purple-50/60 border-purple-200 text-purple-800 hover:border-purple-400'
                          }`}
                        >
                          {st.name} · {st.count}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setQuestionSetFilter(questionSetFilter === '__untagged__' ? 'All' : '__untagged__')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-heading font-bold border transition-all cursor-pointer ${
                        questionSetFilter === '__untagged__'
                          ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                          : isDark
                            ? 'bg-amber-950/20 border-amber-500/30 text-amber-300 hover:border-amber-400'
                            : 'bg-amber-50 border-amber-200 text-amber-800 hover:border-amber-400'
                      }`}
                    >
                      Untagged · {untaggedCountForSubject}
                    </button>
                  </div>
                )}

                {/* Search + Topic/Set + Difficulty Pills + Round + View Mode */}
                <div className={`pt-2.5 border-t flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                  <div className="flex flex-wrap items-center gap-2 flex-1">
                    <div className="relative w-full sm:w-56">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={questionSearch}
                        onChange={(e) => setQuestionSearch(e.target.value)}
                        placeholder="Search statement, topic, ID..."
                        className={`w-full pl-8 pr-7 py-1.5 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                      />
                      {questionSearch && (
                        <button
                          type="button"
                          onClick={() => setQuestionSearch('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <select
                      value={questionSetFilter}
                      onChange={(e) => setQuestionSetFilter(e.target.value)}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                      title="Filter by Quiz Set / Topic / Date"
                    >
                      <option value="All">All Sets / Topics ({availableSetsForSubject.length})</option>
                      {availableSetsForSubject.map((st) => (
                        <option key={st.name} value={st.name}>
                          {st.name} ({st.count})
                        </option>
                      ))}
                      {untaggedCountForSubject > 0 && (
                        <option value="__untagged__">Untagged ({untaggedCountForSubject})</option>
                      )}
                    </select>

                    <div className={`inline-flex items-center p-0.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'}`}>
                      {[
                        { key: 'All', label: 'All', count: difficultyCounts.all, activeCls: 'bg-slate-700 text-white' },
                        { key: 'Easy', label: 'Easy', count: difficultyCounts.easy, activeCls: 'bg-emerald-600 text-white' },
                        { key: 'Moderate', label: 'Moderate', count: difficultyCounts.moderate, activeCls: 'bg-sky-600 text-white' },
                        { key: 'Advance', label: 'Advance', count: difficultyCounts.advance, activeCls: 'bg-rose-600 text-white' },
                      ].map((lvl) => {
                        const isSelected = questionDifficultyFilter === lvl.key;
                        return (
                          <button
                            key={lvl.key}
                            type="button"
                            onClick={() => setQuestionDifficultyFilter(lvl.key)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-heading font-bold transition-all cursor-pointer flex items-center gap-1 ${
                              isSelected ? lvl.activeCls : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                            }`}
                          >
                            <span>{lvl.label}</span>
                            <span className={`font-mono text-[10px] ${isSelected ? 'opacity-90' : 'opacity-65'}`}>({lvl.count})</span>
                          </button>
                        );
                      })}
                    </div>

                    <select
                      value={questionRoundFilter}
                      onChange={(e) => setQuestionRoundFilter(e.target.value)}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                    >
                      <option value="All">All Rounds</option>
                      <option value="Round 1">Round 1 (MCQs)</option>
                      <option value="Round 2">Round 2 (Core Concepts)</option>
                      <option value="Round 3">Round 3 (Rapid Fire)</option>
                      <option value="Round 4">Round 4 (Buzzer Round)</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className={`inline-flex items-center p-0.5 rounded-xl border ${isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'}`}>
                      <button
                        type="button"
                        onClick={() => setQuestionViewMode('compact')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          questionViewMode === 'compact' ? 'bg-blue-600 text-white' : 'text-slate-500'
                        }`}
                      >
                        Compact
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuestionViewMode('detailed')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          questionViewMode === 'detailed' ? 'bg-blue-600 text-white' : 'text-slate-500'
                        }`}
                      >
                        Detailed
                      </button>
                    </div>

                    {selectedQuestionIds.length > 0 && (
                      <button
                        type="button"
                        onClick={handleDeleteSelectedQuestions}
                        className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete ({selectedQuestionIds.length})</span>
                      </button>
                    )}

                    {duplicateQuestionsCount > 0 && (
                      <button
                        type="button"
                        onClick={handleRemoveDuplicateQuestions}
                        className="text-[11px] text-amber-500 hover:text-amber-400 font-bold px-2 py-1 rounded hover:bg-amber-500/10 transition-colors cursor-pointer"
                        title="Remove duplicate questions with identical subject & statement"
                      >
                        Remove Duplicates ({duplicateQuestionsCount})
                      </button>
                    )}

                    {questionSubjectFilter !== 'All' ? (
                      subjectTotalCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSubjectQuestions(questionSubjectFilter)}
                          className="text-[11px] text-rose-500 hover:text-rose-400 font-bold px-2 py-1 rounded hover:bg-rose-500/10 transition-colors cursor-pointer"
                          title={`Clear all questions in ${questionSubjectFilter}`}
                        >
                          Clear {questionSubjectFilter} ({subjectTotalCount})
                        </button>
                      )
                    ) : (
                      questions.length > 0 && (
                        <button
                          type="button"
                          onClick={handleDeleteAllQuestions}
                          className="text-[11px] text-rose-500 hover:text-rose-400 font-bold px-2 py-1 rounded hover:bg-rose-500/10 transition-colors cursor-pointer"
                          title="Clear all questions from Question Bank"
                        >
                          Clear All ({questions.length})
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>

              {/* Questions List / Empty State */}
              {filteredQuestions.length === 0 ? (
                <div className={`p-10 text-center rounded-2xl border space-y-3 ${cardTheme}`}>
                  <FileSpreadsheet className="w-11 h-11 mx-auto text-blue-500 opacity-40" />
                  <div>
                    <h3 className={`text-base font-heading font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                      No questions found matching your filter
                    </h3>
                    <p className={`text-xs mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {questionSubjectFilter !== 'All'
                        ? `Add Easy, Moderate, or Advance questions to "${questionSubjectFilter}" manually or import via Excel.`
                        : 'Download the Excel template, import questions, or add a new subject and question manually.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => openAddQuestion(questionSubjectFilter === 'All' ? '' : questionSubjectFilter, questionDifficultyFilter === 'All' ? 'Moderate' : questionDifficultyFilter)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-heading font-bold text-white bg-indigo-600 hover:bg-indigo-500 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Add Question</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadQuestionsTemplate(questionSubjectFilter === 'All' ? '' : questionSubjectFilter)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-heading font-bold text-blue-600 bg-blue-500/10 border border-blue-500/30 hover:bg-blue-500/20 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download Template</span>
                    </button>
                    <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-heading font-bold text-white bg-blue-600 hover:bg-blue-500 cursor-pointer">
                      <Upload className="w-4 h-4" />
                      <span>Import Excel / CSV</span>
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={(e) => handleQuestionsImport(e, questionSubjectFilter === 'All' ? '' : questionSubjectFilter)}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* List Sub-header: Select Page + Pagination Summary */}
                  <div className={`px-3.5 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${cardTheme}`}>
                    <label className="flex items-center gap-2 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={paginatedQuestions.length > 0 && paginatedQuestions.every((q) => selectedQuestionIds.includes(q.id))}
                        onChange={(e) => {
                          const pageIds = paginatedQuestions.map((q) => q.id).filter(Boolean);
                          if (e.target.checked) {
                            setSelectedQuestionIds((prev) => Array.from(new Set([...prev, ...pageIds])));
                          } else {
                            setSelectedQuestionIds((prev) => prev.filter((id) => !pageIds.includes(id)));
                          }
                        }}
                        className="w-3.5 h-3.5 accent-blue-600"
                      />
                      <span>
                        Showing {(safeQuestionPage - 1) * questionPageSize + 1}–{Math.min(safeQuestionPage * questionPageSize, filteredQuestions.length)} of <strong>{filteredQuestions.length}</strong>
                      </span>
                    </label>

                    <div className="flex items-center gap-2">
                      <select
                        value={questionPageSize}
                        onChange={(e) => setQuestionPageSize(Number(e.target.value))}
                        className={`px-2 py-1 rounded-lg border text-[11px] focus:outline-none ${inputTheme}`}
                      >
                        <option value={25}>25 / page</option>
                        <option value={50}>50 / page</option>
                        <option value={100}>100 / page</option>
                      </select>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={safeQuestionPage <= 1}
                          onClick={() => setQuestionPage((p) => Math.max(1, p - 1))}
                          className="p-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono text-[11px] px-1.5">
                          {safeQuestionPage} / {totalQuestionPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeQuestionPage >= totalQuestionPages}
                          onClick={() => setQuestionPage((p) => Math.min(totalQuestionPages, p + 1))}
                          className="p-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Question Cards (Compact or Detailed) */}
                  {paginatedQuestions.map((q, idx) => {
                    const globalIdx = (safeQuestionPage - 1) * questionPageSize + idx + 1;
                    const optA = q.optionA || (q.options && q.options[0]) || '';
                    const optB = q.optionB || (q.options && q.options[1]) || '';
                    const optC = q.optionC || (q.options && q.options[2]) || '';
                    const optD = q.optionD || (q.options && q.options[3]) || '';
                    const correctLetter = q.correctOption || (typeof q.correct === 'number' ? ['A', 'B', 'C', 'D'][q.correct] : 'A');
                    const displaySubject = q.subject || q.subjectName || 'Unassigned';
                    const displaySet = q.questionSet || q.topic || '';
                    const displayRound = q.round || `Round ${q.roundNumber || 1}`;
                    const displayDiff = q.difficulty || 'Moderate';
                    const isChecked = selectedQuestionIds.includes(q.id);

                    const diffBadgeCls = matchesDifficultyFilter(displayDiff, 'Advance')
                      ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30'
                      : matchesDifficultyFilter(displayDiff, 'Easy')
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                        : 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30';

                    return (
                      <div
                        key={q.id || globalIdx}
                        className={`rounded-xl border transition-all hover:border-blue-500/40 ${
                          questionViewMode === 'compact' ? 'p-3 sm:px-4 sm:py-2.5 space-y-2' : 'p-4 sm:p-5 space-y-3'
                        } ${cardTheme}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (!q.id) return;
                                setSelectedQuestionIds((prev) =>
                                  e.target.checked ? [...prev, q.id] : prev.filter((x) => x !== q.id)
                                );
                              }}
                              className="w-3.5 h-3.5 accent-blue-600 mr-0.5"
                            />
                            <span className="font-mono text-[11px] font-bold text-slate-400">#{globalIdx}</span>
                            <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                              {q.id || `Q-${globalIdx}`}
                            </span>
                            <span className="text-[11px] font-heading font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/25">
                              {displaySubject}
                            </span>
                            {displaySet && (
                              <span className="text-[11px] font-heading font-bold px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-600 dark:text-purple-300 border border-purple-500/25">
                                {displaySet}
                              </span>
                            )}
                            <span className="text-[11px] font-heading font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/25">
                              {displayRound}
                            </span>
                            <span className={`text-[10px] uppercase font-mono font-bold px-2 py-0.5 rounded border ${diffBadgeCls}`}>
                              {displayDiff}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditQuestion(q)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-heading font-semibold text-blue-600 dark:text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/20 transition-all cursor-pointer"
                              title="Edit question"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteQuestion(q.id)}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-all cursor-pointer"
                              title="Delete question"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className={`font-heading font-bold text-slate-900 dark:text-white ${
                          questionViewMode === 'compact' ? 'text-xs sm:text-sm leading-snug' : 'text-sm sm:text-base leading-relaxed'
                        }`}>
                          {q.question}
                        </div>

                        <div className={`grid gap-1.5 ${
                          questionViewMode === 'compact' ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2 gap-2.5'
                        }`}>
                          {[
                            { letter: 'A', text: optA },
                            { letter: 'B', text: optB },
                            { letter: 'C', text: optC },
                            { letter: 'D', text: optD }
                          ].filter((opt) => String(opt.text || '').trim() !== '').map((opt) => {
                            const isCorrect = correctLetter === opt.letter;
                            return (
                              <div
                                key={opt.letter}
                                className={`rounded-lg border flex items-center justify-between gap-1.5 text-[11px] ${
                                  questionViewMode === 'compact' ? 'px-2.5 py-1.5' : 'p-2.5 text-xs'
                                } ${
                                  isCorrect
                                    ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-400/60 dark:border-emerald-500/50 text-emerald-900 dark:text-emerald-200 font-bold'
                                    : isDark
                                      ? 'bg-slate-950/50 border-slate-800 text-slate-300'
                                      : 'bg-slate-50 border-slate-200 text-slate-700'
                                }`}
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-mono font-bold shrink-0 ${
                                    isCorrect
                                      ? 'bg-emerald-600 text-white'
                                      : isDark
                                        ? 'bg-slate-800 text-slate-400'
                                        : 'bg-slate-200 text-slate-700'
                                  }`}>
                                    {opt.letter}
                                  </span>
                                  <span className={questionViewMode === 'compact' ? 'truncate' : ''} title={opt.text}>
                                    {opt.text}
                                  </span>
                                </div>
                                {isCorrect && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                              </div>
                            );
                          })}
                        </div>

                        {q.explanation && (
                          <div className={`text-[11px] flex items-start gap-1.5 ${
                            questionViewMode === 'compact'
                              ? 'text-slate-500 dark:text-slate-400 pt-0.5'
                              : `p-2.5 rounded-xl border ${isDark ? 'bg-slate-950/60 border-slate-800 text-slate-400' : 'bg-slate-50 border-slate-200 text-slate-600'}`
                          }`}>
                            <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                            <span>
                              <strong className="text-slate-700 dark:text-slate-200">Explanation: </strong>
                              {q.explanation}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {totalQuestionPages > 1 && (
                    <div className={`px-4 py-2.5 rounded-xl border flex items-center justify-between text-xs ${cardTheme}`}>
                      <span className="text-slate-500">
                        Page {safeQuestionPage} of {totalQuestionPages} ({filteredQuestions.length} filtered questions)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeQuestionPage <= 1}
                          onClick={() => setQuestionPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer font-semibold"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={safeQuestionPage >= totalQuestionPages}
                          onClick={() => setQuestionPage((p) => Math.min(totalQuestionPages, p + 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer font-semibold"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

            </div>
          )}

          {/* =========================================================================
              TAB: QUIZ SCHEDULE & ACCESS CONTROL (PKT TIMEZONE)
              ========================================================================= */}
          {activeTab === 'schedule' && (
            <QuizzesManager isDark={isDark} />
          )}

          {/* =========================================================================
              TAB 4: RULES & PENALTIES
              ========================================================================= */}
          {activeTab === 'rules' && (
            <div className="space-y-6 max-w-5xl">
              
              <div className={`pb-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
                <div>
                  <h1 className={`text-xl sm:text-2xl font-heading font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    <Scale className="w-6 h-6 text-purple-500" />
                    <span>Official Regulations & Penalties</span>
                  </h1>
                  <p className={`text-xs sm:text-sm mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Manage student conduct rules, time limit penalties, and scoring deductions.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const updated = { ...rules };
                      updated.generalRules.push({
                        title: 'New Regulation Clause',
                        description: 'Enter detailed clause description here.'
                      });
                      setRules(updated);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-purple-600 bg-purple-500/10 border border-purple-500/30 hover:bg-purple-500/20 transition-all cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add New Rule</span>
                  </button>

                  <button
                    onClick={handleSaveAll}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-bold text-xs shadow-md transition-all cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>Save Rules</span>
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                {(rules?.generalRules || []).map((gr, idx) => (
                  <div key={idx} className={`p-5 rounded-2xl border space-y-3 relative group ${cardTheme}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono font-bold text-purple-600">Rule #{idx + 1}</span>
                      
                      <button
                        onClick={() => {
                          const updated = { ...rules };
                          updated.generalRules.splice(idx, 1);
                          setRules(updated);
                        }}
                        className="text-slate-400 hover:text-rose-500 p-1 transition-colors"
                        title="Delete this rule"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-500 font-bold mb-1">Rule Title</label>
                        <input
                          type="text"
                          value={gr.title}
                          onChange={(e) => {
                            const updated = { ...rules };
                            updated.generalRules[idx].title = e.target.value;
                            setRules(updated);
                          }}
                          className={`w-full px-3 py-2 rounded-xl border text-xs font-bold focus:outline-none ${inputTheme}`}
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="block text-[11px] text-slate-500 font-bold mb-1">Clause Description</label>
                        <input
                          type="text"
                          value={gr.description}
                          onChange={(e) => {
                            const updated = { ...rules };
                            updated.generalRules[idx].description = e.target.value;
                            setRules(updated);
                          }}
                          className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

            </div>
          )}

          {/* =========================================================================
              TAB 5: PARTICIPANTS DIRECTORY (FULL SCREEN POWER TABLE - READ/EDIT/DELETE)
              ========================================================================= */}
          {activeTab === 'participants' && (
            <div className="space-y-6">
              
              {/* Header */}
              <div className={`pb-3 border-b flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
                <div>
                  <h1 className={`text-xl sm:text-2xl font-heading font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    <Users className="w-6 h-6 text-blue-500" />
                    <span>Registered Candidates Directory</span>
                    <span className="text-xs font-mono font-bold bg-blue-500/10 text-blue-600 px-2.5 py-0.5 rounded-full border border-blue-500/30">
                      {participants.length} Enrolled
                    </span>
                  </h1>
                  <p className={`text-xs sm:text-sm mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Easily read, search, edit, or delete candidates. Filter by academic department and semester.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => exportParticipantsToCSV(participants)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-emerald-600 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 transition-all cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>Export CSV</span>
                  </button>

                  <button
                    onClick={handleDeleteAllParticipants}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-500 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 transition-all cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete All</span>
                  </button>

                  <button
                    onClick={openAddForm}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 shadow-md shadow-blue-600/30 transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Register Candidate</span>
                  </button>
                </div>
              </div>

              {/* Add / Edit Candidate Floating Form Modal */}
              {isAddingUser && (
                <div className={`p-6 rounded-2xl border shadow-2xl space-y-4 animate-fadeIn ${
                  isDark ? 'bg-slate-900 border-blue-500/50' : 'bg-white border-blue-500/50'
                }`}>
                  <div className={`flex items-center justify-between pb-2 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                    <h3 className="text-sm font-heading font-bold text-blue-600 flex items-center gap-2">
                      <GraduationCap className="w-4 h-4" />
                      <span>{editingId ? `Update Candidate (${editingId})` : 'Register Candidate Manually'}</span>
                    </h3>
                    <button
                      onClick={closeStudentForm}
                      className="text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <form onSubmit={handleAddParticipant} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1">Full Name *</label>
                        <input
                          type="text"
                          placeholder="e.g. Muhammad Ali"
                          value={newParticipant.fullName}
                          onChange={(e) => setNewParticipant({ ...newParticipant, fullName: e.target.value })}
                          required
                          className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1">Student Roll ID *</label>
                        <input
                          type="text"
                          placeholder="e.g. FA22-BCS-045"
                          value={newParticipant.studentId}
                          onChange={(e) => setNewParticipant({ ...newParticipant, studentId: e.target.value })}
                          required
                          className={`w-full px-3.5 py-2 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1">Email Address</label>
                        <input
                          type="email"
                          placeholder="student@comsats.edu.pk"
                          value={newParticipant.email}
                          onChange={(e) => setNewParticipant({ ...newParticipant, email: e.target.value })}
                          className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1">Phone Number</label>
                        <input
                          type="text"
                          placeholder="+92 300 1234567"
                          value={newParticipant.phone}
                          onChange={(e) => setNewParticipant({ ...newParticipant, phone: e.target.value })}
                          className={`w-full px-3.5 py-2 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1">Department</label>
                        <select
                          value={newParticipant.department}
                          onChange={(e) => setNewParticipant({ ...newParticipant, department: e.target.value })}
                          className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                        >
                          {[...new Set([
                            ...(!isSuperAdmin && Array.isArray(adminProfile?.assignedDepartments) && adminProfile.assignedDepartments.length > 0
                              ? adminProfile.assignedDepartments
                              : ['BS Computer Science', 'BS Software Engineering']),
                            newParticipant.department,
                          ].filter(Boolean))].map((d) => (
                            <option key={d} value={d} className={isDark ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'}>{d}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1">Semester</label>
                        <select
                          value={newParticipant.semester}
                          onChange={(e) => setNewParticipant({ ...newParticipant, semester: e.target.value })}
                          className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                        >
                          {[...new Set([
                            ...(!isSuperAdmin && Array.isArray(adminProfile?.assignedSemesters) && adminProfile.assignedSemesters.length > 0
                              ? adminProfile.assignedSemesters
                              : ['7th Semester', '8th Semester']),
                            newParticipant.semester,
                          ].filter(Boolean))].map((sem) => (
                            <option key={sem} value={sem} className={isDark ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'}>{sem}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {studentError && (
                      <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-600 font-semibold flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                        <span>{studentError}</span>
                      </div>
                    )}

                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={closeStudentForm}
                        className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-md"
                      >
                        {editingId ? 'Update Candidate Information' : 'Save Candidate Registration'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Filter and Search Bar */}
              <div className={`p-4 rounded-2xl border flex flex-col md:flex-row items-center gap-3 ${cardTheme}`}>
                <div className="relative flex-1 w-full">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search candidate by name, student roll ID, email, or phone..."
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    className={`w-full pl-10 pr-4 py-2.5 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                  />
                  {studentSearch && (
                    <button
                      onClick={() => setStudentSearch('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Department Filter */}
                <div className="w-full md:w-auto flex items-center gap-2">
                  <Filter className="w-4 h-4 text-slate-400 shrink-0 hidden md:block" />
                  <select
                    value={departmentFilter}
                    onChange={(e) => setDepartmentFilter(e.target.value)}
                    className={`w-full md:w-44 px-3 py-2.5 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                  >
                    <option value="All">All Departments</option>
                    <option value="BS Computer Science">BS Computer Science</option>
                    <option value="BS Software Engineering">BS Software Engineering</option>
                  </select>

                  <select
                    value={semesterFilter}
                    onChange={(e) => setSemesterFilter(e.target.value)}
                    className={`w-full md:w-36 px-3 py-2.5 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                  >
                    <option value="All">All Semesters</option>
                    {['7th Semester', '8th Semester'].map((sem) => (
                      <option key={sem} value={sem}>
                        {sem}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Data Table */}
              <div className={`rounded-2xl border overflow-hidden shadow-sm ${cardTheme}`}>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className={`border-b text-[11px] font-heading font-bold uppercase tracking-wider ${
                        isDark ? 'border-slate-800 bg-slate-950/60 text-slate-400' : 'border-slate-200 bg-slate-100 text-slate-700'
                      }`}>
                        <th className="py-3 px-4">Reg ID</th>
                        <th className="py-3 px-4">Candidate Full Name</th>
                        <th className="py-3 px-4">Student ID</th>
                        <th className="py-3 px-4">Department & Semester</th>
                        <th className="py-3 px-4">Contact Info</th>
                        <th className="py-3 px-4">Enrolled Date</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y text-xs ${isDark ? 'divide-slate-800/60' : 'divide-slate-200'}`}>
                      {filteredParticipants.map((p) => (
                        <tr key={p.id} className={`transition-colors group ${
                          isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'
                        }`}>
                          
                          {/* Reg ID */}
                          <td className="py-3.5 px-4 font-mono font-bold text-blue-600 whitespace-nowrap">
                            {p.id}
                          </td>

                          {/* Candidate Full Name */}
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-xl bg-blue-600/10 text-blue-600 font-bold flex items-center justify-center text-xs border border-blue-500/30">
                                {p.fullName ? p.fullName.charAt(0).toUpperCase() : 'U'}
                              </div>
                              <div>
                                <span className={`font-bold block ${isDark ? 'text-white' : 'text-slate-900'}`}>{p.fullName}</span>
                                <span className="text-[10px] text-slate-500">Official Candidate</span>
                              </div>
                            </div>
                          </td>

                          {/* Student ID */}
                          <td className="py-3.5 px-4 font-mono whitespace-nowrap">
                            <span className={`px-2 py-1 rounded border font-medium ${
                              isDark ? 'bg-slate-950 border-slate-800 text-slate-200' : 'bg-slate-100 border-slate-200 text-slate-800'
                            }`}>
                              {p.studentId}
                            </span>
                          </td>

                          {/* Department & Semester */}
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className={`font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{p.department}</div>
                            <div className="text-[11px] text-blue-600 font-mono font-bold">{p.semester}</div>
                          </td>

                          {/* Contact Info */}
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className={isDark ? 'text-slate-300' : 'text-slate-700'}>{p.email}</div>
                            {(() => {
                              const phoneVal = p.phone || p.mobile || '';
                              const waUrl = getWhatsAppUrl(phoneVal);
                              return waUrl ? (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`Open WhatsApp chat with ${phoneVal}`}
                                  className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline font-mono font-bold mt-0.5"
                                >
                                  <span>{phoneVal}</span>
                                </a>
                              ) : (
                                <div className="text-[11px] text-slate-500 font-mono">{phoneVal}</div>
                              );
                            })()}
                          </td>

                          {/* Enrolled Date */}
                          <td className="py-3.5 px-4 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                            {p.registeredAt ? new Date(p.registeredAt).toLocaleDateString() : 'Initial'}
                          </td>

                          {/* Actions: Edit & Delete Buttons */}
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => openEditForm(p)}
                                className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-600/10 transition-colors"
                                title="Edit Candidate"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleDeleteParticipant(p)}
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors"
                                title="Delete Candidate"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>

                        </tr>
                      ))}

                      {filteredParticipants.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-10 text-center text-slate-500 text-xs">
                            No candidates match your search filter criteria.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Footer Count */}
                <div className={`p-4 border-t text-xs flex items-center justify-between ${
                  isDark ? 'bg-slate-950/40 border-slate-800 text-slate-400' : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}>
                  <span>Showing {filteredParticipants.length} of {participants.length} candidates</span>
                  <span className="font-mono text-emerald-600 font-bold">● Active Database</span>
                </div>
              </div>

            </div>
          )}

          {/* =========================================================================
              NEW MODULES: REGISTRATIONS, RAPID FIRE, BUZZER, RESULTS, ANNOUNCEMENTS, AUDIT
              ========================================================================= */}
          {activeTab === 'teams' && (
            <TeamsManager isDark={isDark} />
          )}

          {activeTab === 'registrations' && (
            <RegistrationManager isDark={isDark} highlightSearch={highlightStudentSearch} />
          )}

          {activeTab === 'results' && (
            <ResultsManagement isDark={isDark} />
          )}

          {activeTab === 'retake' && (
            <div className="space-y-6">
              <RetakeRequestsPanel isDark={isDark} />
              <RetakePermissionsManager isDark={isDark} />
            </div>
          )}

          {activeTab === 'announcements' && (
            <AnnouncementsManager isDark={isDark} />
          )}

          {activeTab === 'encryptedVault' && (
            <EncryptedVaultManager isDark={isDark} />
          )}

          {activeTab === 'audit' && (
            <AuditLogsViewer isDark={isDark} />
          )}

          {activeTab === 'aiProvider' && isSuperAdmin && (
            <div className="space-y-6 max-w-2xl">
              <div className={`pb-3 border-b ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
                <h1 className={`text-xl sm:text-2xl font-heading font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  <Sparkles className="w-6 h-6 text-purple-500" />
                  <span>Settings → AI Provider</span>
                </h1>
                <p className={`text-xs sm:text-sm mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  Configure an encrypted server-side AI provider key (AES-256-GCM) for generating draft Excel question sheets. Super Admin only.
                </p>
              </div>

              {aiProviderMsg.text && (
                <div className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                  aiProviderMsg.isError ? 'bg-rose-500/10 border-rose-500/40 text-rose-500' : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-500'
                }`}>
                  {aiProviderMsg.isError ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle className="w-4 h-4 shrink-0" />}
                  <span>{aiProviderMsg.text}</span>
                </div>
              )}

              <div className={`p-6 rounded-2xl border space-y-5 ${cardTheme}`}>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div className="text-xs">
                    <span className="font-bold text-slate-500 uppercase tracking-wider">Stored Key Status: </span>
                    {aiProviderForm.configured ? (
                      <span className="font-mono font-bold text-emerald-500">
                        Configured (••••{aiProviderForm.keyLast4})
                      </span>
                    ) : (
                      <span className="font-mono font-bold text-amber-500">Not configured</span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={aiProviderLoading}
                    onClick={async () => {
                      setAiProviderLoading(true);
                      const res = await apiAdminGetAiProvider();
                      setAiProviderLoading(false);
                      if (res.success) {
                        setAiProviderForm((prev) => ({
                          ...prev,
                          provider: res.provider || 'gemini',
                          model: res.model || 'gemini-2.5-flash',
                          configured: Boolean(res.configured),
                          keyLast4: res.keyLast4 || '',
                          updatedAt: res.updatedAt || null,
                          apiKey: '',
                        }));
                      }
                    }}
                    className="text-xs font-bold text-blue-500 hover:underline cursor-pointer"
                  >
                    {aiProviderLoading ? 'Refreshing...' : 'Refresh Status'}
                  </button>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setAiProviderBusy(true);
                    setAiProviderMsg({ text: '', isError: false });
                    const res = await apiAdminSaveAiProvider({
                      provider: aiProviderForm.provider,
                      model: aiProviderForm.model,
                      apiKey: aiProviderForm.apiKey,
                    });
                    setAiProviderBusy(false);
                    if (res.success) {
                      setAiProviderForm((prev) => ({
                        ...prev,
                        provider: res.provider,
                        model: res.model,
                        configured: Boolean(res.configured),
                        keyLast4: res.keyLast4 || '',
                        updatedAt: res.updatedAt || null,
                        apiKey: '',
                      }));
                      setAiProviderMsg({ text: 'AI Provider configuration encrypted and saved on the server.', isError: false });
                    } else {
                      setAiProviderMsg({ text: res.error || 'Failed to save AI provider.', isError: true });
                    }
                  }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-500 mb-1">Provider</label>
                      <select
                        value={aiProviderForm.provider}
                        onChange={(e) => {
                          const nextProv = e.target.value;
                          const defaults = {
                            auto: 'auto',
                            gemini: 'gemini-3.8-flash',
                            sensenova: 'sensenova-6.8-flash-lite',
                            sambanova: 'Meta-Llama-3.3-70B-Instruct',
                            openai: 'gpt-4o-mini',
                            anthropic: 'claude-3-5-sonnet-latest',
                          };
                          setAiProviderForm((prev) => ({
                            ...prev,
                            provider: nextProv,
                            model: defaults[nextProv] || prev.model,
                          }));
                        }}
                        className={`w-full px-3 py-2.5 rounded-xl border text-xs font-bold focus:outline-none ${inputTheme}`}
                      >
                        <option value="auto">Auto-Detect Provider (from API key)</option>
                        <option value="gemini">Google Gemini (gemini)</option>
                        <option value="sensenova">SenseTime SenseNova (sensenova)</option>
                        <option value="sambanova">SambaNova Cloud (sambanova)</option>
                        <option value="openai">OpenAI (openai)</option>
                        <option value="anthropic">Anthropic Claude (anthropic)</option>
                      </select>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-bold text-slate-500">Model Name</label>
                        <button
                          type="button"
                          onClick={() => setAiProviderForm((prev) => ({ ...prev, model: 'auto' }))}
                          className="text-[11px] font-bold text-purple-500 hover:underline cursor-pointer"
                        >
                          Use Auto Latest
                        </button>
                      </div>
                      <input
                        type="text"
                        value={aiProviderForm.model}
                        onChange={(e) => setAiProviderForm((prev) => ({ ...prev, model: e.target.value }))}
                        placeholder="auto (detects latest model automatically) or exact model ID"
                        className={`w-full px-3 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1">
                      API Key {aiProviderForm.configured ? '(leave blank to keep existing key)' : '(required)'}
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={aiProviderForm.apiKey}
                      onChange={(e) => setAiProviderForm((prev) => ({ ...prev, apiKey: e.target.value }))}
                      placeholder={aiProviderForm.configured ? `Stored key ends in ••••${aiProviderForm.keyLast4}` : 'Paste Gemini (AQ.../AIza...), SenseNova (sk-...), or OpenAI key...'}
                      className={`w-full px-3 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                    />
                    {aiProviderForm.provider === 'gemini' && (String(aiProviderForm.apiKey || '').trim().startsWith('AQ.') || String(aiProviderForm.apiKey || '').trim().startsWith('AIza')) && (
                      <p className="mt-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        Google AI Studio Gemini key detected — supported directly on Gemini API (`gemini-3.8-flash` / `gemini-flash-latest`).
                      </p>
                    )}
                    {aiProviderForm.provider === 'sensenova' && (
                      <p className="mt-1.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        Get a free SenseTime SenseNova key at{' '}
                        <a href="https://platform.sensenova.ai/console/keys" target="_blank" rel="noopener noreferrer" className="underline font-bold">
                          platform.sensenova.ai/console/keys
                        </a>{' '}
                        (default model: <code className="font-mono">sensenova-6.8-flash-lite</code>).
                      </p>
                    )}
                    {aiProviderForm.provider === 'sambanova' && (
                      <p className="mt-1.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        Get a free SambaNova Cloud API key at{' '}
                        <a href="https://cloud.sambanova.ai" target="_blank" rel="noopener noreferrer" className="underline font-bold">
                          cloud.sambanova.ai
                        </a>{' '}
                        (default model: <code className="font-mono">Meta-Llama-3.3-70B-Instruct</code>).
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-2">
                    <button
                      type="submit"
                      disabled={aiProviderBusy}
                      className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-heading font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{aiProviderBusy ? 'Saving...' : 'Save AI Settings'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={aiProviderBusy}
                      onClick={async () => {
                        setAiProviderBusy(true);
                        setAiProviderMsg({ text: '', isError: false });
                        const res = await apiAdminDetectAiModel({
                          provider: aiProviderForm.provider,
                          apiKey: aiProviderForm.apiKey || undefined,
                        });
                        setAiProviderBusy(false);
                        if (res.success && res.latestModel) {
                          setAiProviderForm((prev) => ({
                            ...prev,
                            provider: res.provider || prev.provider,
                            model: res.latestModel,
                          }));
                          setAiProviderMsg({
                            text: res.discovered
                              ? `Detected live latest model for ${res.provider}: ${res.latestModel}`
                              : `Using recommended default model for ${res.provider}: ${res.latestModel}`,
                            isError: false,
                          });
                        } else {
                          setAiProviderMsg({ text: res.error || 'Could not detect latest model.', isError: true });
                        }
                      }}
                      className="px-4 py-2.5 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-500 border border-emerald-500/30 text-xs font-heading font-bold cursor-pointer disabled:opacity-50"
                    >
                      Detect Latest Model
                    </button>

                    <button
                      type="button"
                      disabled={aiProviderBusy}
                      onClick={async () => {
                        setAiProviderBusy(true);
                        setAiProviderMsg({ text: '', isError: false });
                        const res = await apiAdminTestAiProvider({
                          provider: aiProviderForm.provider,
                          model: aiProviderForm.model,
                          apiKey: aiProviderForm.apiKey || undefined,
                        });
                        setAiProviderBusy(false);
                        if (res.success) {
                          if (res.model && aiProviderForm.model === 'auto') {
                            setAiProviderForm((prev) => ({ ...prev, model: res.model }));
                          }
                          setAiProviderMsg({ text: `${res.message} (${res.latencyMs}ms)`, isError: false });
                        } else {
                          setAiProviderMsg({ text: res.error || 'Connection test failed.', isError: true });
                        }
                      }}
                      className="px-4 py-2.5 rounded-xl bg-blue-600/15 hover:bg-blue-600/25 text-blue-400 border border-blue-500/30 text-xs font-heading font-bold cursor-pointer disabled:opacity-50"
                    >
                      Test connection
                    </button>

                    {aiProviderForm.configured && (
                      <button
                        type="button"
                        disabled={aiProviderBusy}
                        onClick={async () => {
                          if (!window.confirm('Remove the stored AI Provider API key from the server?')) return;
                          setAiProviderBusy(true);
                          const res = await apiAdminRemoveAiProvider();
                          setAiProviderBusy(false);
                          if (res.success) {
                            setAiProviderForm((prev) => ({
                              ...prev,
                              configured: false,
                              keyLast4: '',
                              updatedAt: null,
                              apiKey: '',
                            }));
                            setAiProviderMsg({ text: 'Stored AI API key removed from server.', isError: false });
                          } else {
                            setAiProviderMsg({ text: res.error || 'Failed to remove key.', isError: true });
                          }
                        }}
                        className="px-4 py-2.5 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 text-rose-400 border border-rose-500/30 text-xs font-heading font-bold cursor-pointer disabled:opacity-50 ml-auto"
                      >
                        Remove key
                      </button>
                    )}
                  </div>
                </form>
              </div>
            </div>
          )}


          {/* =========================================================================
              SETTINGS -> STUDENT MENUS (SUPER ADMIN ONLY)
              ========================================================================= */}
          {activeTab === 'studentMenus' && isSuperAdmin && (
            <div className="space-y-6 animate-fadeIn max-w-3xl">
              <div>
                <h2 className="text-2xl font-heading font-black flex items-center gap-2">
                  <LayoutDashboard className="w-6 h-6 text-blue-500" />
                  <span>Settings → Student Menus</span>
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Control which sidebar navigation menus are visible inside the Student Portal. Only the Super Admin can change these settings.
                </p>
              </div>

              {studentMenusMsg.text && (
                <div className={`p-3.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                  studentMenusMsg.isError ? 'bg-rose-500/10 border-rose-500/40 text-rose-500' : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-500'
                }`}>
                  {studentMenusMsg.isError ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle className="w-4 h-4 shrink-0" />}
                  <span>{studentMenusMsg.text}</span>
                </div>
              )}

              <div className={`p-5 sm:p-6 rounded-2xl border space-y-4 ${cardTheme}`}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-500 uppercase tracking-wider">Student Portal Navigation Items</span>
                  {studentMenusLoading && <span className="text-blue-500 font-bold">Loading...</span>}
                </div>

                <div className="space-y-2.5">
                  {[
                    { key: 'overview', label: 'Dashboard Overview', desc: 'Main compact student dashboard with Running / Upcoming / Previous quizzes and Results.', locked: true },
                    { key: 'quiz', label: 'Quiz Arena (Exam)', desc: 'Full live exam portal where students start and submit assigned quizzes.' },
                    { key: 'aiPractice', label: 'AI Practice Questions', desc: 'Self-study Computer Science MCQ practice arena.' },
                    { key: 'team', label: 'My Group & Team (Create / Join Team)', desc: 'Team formation & invite codes (hidden from students by default until enabled).' },
                    { key: 'announcements', label: 'Announcements', desc: 'Competition notices and news updates from admin.' },
                    { key: 'rules', label: 'Rules & Conduct', desc: 'Competition rules, tie-breakers, and disqualification policy.' },
                    { key: 'admit', label: 'My Admit Pass', desc: 'Printable official admit pass / hall ticket.' },
                  ].map((item) => {
                    const enabled = item.locked ? true : Boolean(studentMenusForm[item.key]);
                    return (
                      <div
                        key={item.key}
                        className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
                          isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className={`text-sm font-heading font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                              {item.label}
                            </span>
                            {item.locked && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-500/20 text-slate-400">Always On</span>
                            )}
                            {!item.locked && (
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                enabled ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'
                              }`}>
                                {enabled ? 'Visible' : 'Hidden'}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">{item.desc}</p>
                        </div>

                        <label className="inline-flex items-center cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            disabled={Boolean(item.locked) || studentMenusBusy}
                            checked={enabled}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setStudentMenusForm((prev) => ({ ...prev, [item.key]: checked }));
                            }}
                            className="w-4 h-4 accent-blue-600 cursor-pointer disabled:opacity-50"
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    disabled={studentMenusBusy || studentMenusLoading}
                    onClick={async () => {
                      setStudentMenusBusy(true);
                      setStudentMenusMsg({ text: '', isError: false });
                      const res = await apiAdminSaveStudentMenus(studentMenusForm);
                      setStudentMenusBusy(false);
                      if (res.success && res.visibility) {
                        setStudentMenusForm({ ...res.visibility, overview: true });
                        setStudentMenusMsg({ text: 'Student menu visibility updated. Student portals will reflect this automatically.', isError: false });
                      } else {
                        setStudentMenusMsg({ text: res.error || 'Failed to update student menu settings.', isError: true });
                      }
                    }}
                    className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-heading font-black flex items-center gap-2 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>{studentMenusBusy ? 'Saving...' : 'Save Student Menu Settings'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* =========================================================================
              TAB 6: SECURITY & PASSCODE
              ========================================================================= */}
          {activeTab === 'security' && (
            <div className="space-y-6 max-w-2xl">
              
              <div className={`pb-3 border-b ${isDark ? 'border-slate-800/80' : 'border-slate-200'}`}>
                <h1 className={`text-xl sm:text-2xl font-heading font-black flex items-center gap-2 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  <KeyRound className="w-6 h-6 text-blue-500" />
                  <span>Single Admin Username &amp; Password</span>
                </h1>
                <p className={`text-xs sm:text-sm mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  Single-admin mode is active (no extra admins or sub-admins). Update your administrator username and password below.
                </p>
              </div>

              <div className={`p-6 rounded-2xl border space-y-6 ${cardTheme}`}>
                
                <form onSubmit={handlePasswordChange} className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1.5">
                      Admin Username / Email
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. admin@comsats.edu.pk or admin"
                      value={adminEmailInput}
                      onChange={(e) => setAdminEmailInput(e.target.value)}
                      className={`w-full px-4 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1.5">
                      Current Administrator Passcode
                    </label>
                    <input
                      type="password"
                      placeholder="Enter current passcode..."
                      value={currentPassInput}
                      onChange={(e) => setCurrentPassInput(e.target.value)}
                      className={`w-full px-4 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1.5">
                      New Passcode
                    </label>
                    <input
                      type="password"
                      placeholder="Enter new passcode (min 4 characters)..."
                      value={newPassInput}
                      onChange={(e) => setNewPassInput(e.target.value)}
                      className={`w-full px-4 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1.5">
                      Confirm New Passcode
                    </label>
                    <input
                      type="password"
                      placeholder="Re-enter new passcode..."
                      value={confirmPassInput}
                      onChange={(e) => setConfirmPassInput(e.target.value)}
                      className={`w-full px-4 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                      required
                    />
                  </div>

                  {passChangeMessage.text && (
                    <div className={`p-3.5 rounded-xl text-xs flex items-center gap-2 ${
                      passChangeMessage.isError 
                        ? 'bg-rose-500/10 border border-rose-500/40 text-rose-600' 
                        : 'bg-emerald-500/10 border border-emerald-500/40 text-emerald-600'
                    }`}>
                      {passChangeMessage.isError ? (
                        <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
                      )}
                      <span>{passChangeMessage.text}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-bold text-xs shadow-md transition-all cursor-pointer"
                  >
                    Update Passcode
                  </button>
                </form>

                {/* Session Details */}
                <div className={`pt-4 border-t space-y-2 text-xs text-slate-500 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <span>Active Session Status</span>
                    <span className="text-emerald-600 font-mono font-bold">Authenticated</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Authorized Account</span>
                    <span className={`font-mono ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {adminProfile?.email || adminProfile?.username || adminUsername || 'admin@comsats.edu.pk'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Local Key Encryption</span>
                    <span className={`font-mono ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>SHA-256 Storage Protected</span>
                  </div>
                </div>

              </div>

            </div>
          )}

        </main>
      </div>

      <AiGenerateModal
        isOpen={showBankAiModal}
        onClose={() => setShowBankAiModal(false)}
        isDark={isDark}
        initialSubject={questionSubjectFilter === 'All' ? '' : questionSubjectFilter}
        initialTopics={questionSetFilter === 'All' || questionSetFilter === '__untagged__' ? [] : [questionSetFilter]}
        initialDifficulty={questionDifficultyFilter === 'All' ? 'Moderate' : questionDifficultyFilter}
        initialCount={10}
        subjects={subjects}
      />

      {/* =========================================================================
          QUESTION EDIT / ADD MODAL (REQUESTED BY USER)
          ========================================================================= */}
      {isEditingQuestion && editingQuestion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className={`w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border p-6 shadow-2xl space-y-5 ${cardTheme}`}>
            
            {/* Header */}
            <div className={`flex items-center justify-between pb-3 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-600/10 text-blue-600 border border-blue-500/30 flex items-center justify-center">
                  <FileSpreadsheet className="w-4 h-4" />
                </div>
                <div>
                  <h3 className={`text-base font-heading font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    {editingQuestion.id ? `Edit Question (${editingQuestion.id})` : 'Add New Competition Question'}
                  </h3>
                  <span className="text-[11px] text-slate-400">Save changes directly into the central question database</span>
                </div>
              </div>

              <button
                type="button"
                onClick={closeQuestionModal}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSaveQuestion} className="space-y-4">
              {questionModalError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/40 text-rose-500 text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{questionModalError}</span>
                </div>
              )}
              
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Subject Selector with quick New Subject button */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold text-slate-500">Subject</label>
                    <button
                      type="button"
                      onClick={openAddSubjectModal}
                      className="text-[11px] font-bold text-indigo-500 hover:text-indigo-400 cursor-pointer"
                    >
                      + New Subject
                    </button>
                  </div>
                  <select
                    value={editingQuestion.subject}
                    onChange={(e) => {
                      setQuestionModalError('');
                      setEditingQuestion({ ...editingQuestion, subject: e.target.value });
                    }}
                    className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                  >
                    <option value="">-- Select Subject --</option>
                    {subjects.map((s, idx) => (
                      <option key={s.id || idx} value={s.name}>{s.name}</option>
                    ))}
                    {editingQuestion.subject && !subjects.some((s) => s.name === editingQuestion.subject) && (
                      <option value={editingQuestion.subject}>{editingQuestion.subject}</option>
                    )}
                  </select>
                </div>

                {/* Round Selector */}
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Round Stage</label>
                  <select
                    value={editingQuestion.round}
                    onChange={(e) => setEditingQuestion({ ...editingQuestion, round: e.target.value })}
                    className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                  >
                    <option value="Round 1 (MCQs)">Round 1 (MCQs)</option>
                    <option value="Round 2 (Core Concepts)">Round 2 (Core Concepts)</option>
                    <option value="Round 3 (Rapid Fire)">Round 3 (Rapid Fire)</option>
                    <option value="Round 4 (Buzzer Round)">Round 4 (Buzzer Round)</option>
                  </select>
                </div>

                {/* Difficulty */}
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Difficulty Level</label>
                  <select
                    value={editingQuestion.difficulty}
                    onChange={(e) => setEditingQuestion({ ...editingQuestion, difficulty: e.target.value })}
                    className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                  >
                    <option value="Easy">Easy</option>
                    <option value="Moderate">Moderate</option>
                    <option value="Advance">Advance</option>
                    {editingQuestion.difficulty === 'Hard' && <option value="Hard">Hard (Advance)</option>}
                  </select>
                </div>
              </div>

              {/* Topic / Quiz Set / Date Tag */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-bold text-slate-500">
                    Quiz Set / Topic / Date Tag (Optional — lets you create Set-wise or Date-wise quizzes)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const today = new Date().toISOString().slice(0, 10);
                      setEditingQuestion({ ...editingQuestion, questionSet: today, topic: today });
                    }}
                    className="text-[11px] font-bold text-purple-500 hover:text-purple-400 cursor-pointer shrink-0"
                  >
                    + Today ({new Date().toISOString().slice(0, 10)})
                  </button>
                </div>
                <input
                  type="text"
                  list="subject-set-suggestions"
                  value={editingQuestion.questionSet || editingQuestion.topic || ''}
                  onChange={(e) => setEditingQuestion({ ...editingQuestion, questionSet: e.target.value, topic: e.target.value })}
                  placeholder="e.g. 2026-12-01, Quiz Set 1, XSS & CSRF, Lecture 3..."
                  className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                />
                <datalist id="subject-set-suggestions">
                  {modalTopicSuggestions.map((topicName) => (
                    <option key={topicName} value={topicName} />
                  ))}
                </datalist>
              </div>

              {/* Question Statement */}
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Question Statement / Problem Prompt</label>
                <textarea
                  rows={3}
                  value={editingQuestion.question}
                  onChange={(e) => {
                    setQuestionModalError('');
                    setEditingQuestion({ ...editingQuestion, question: e.target.value });
                  }}
                  placeholder="Enter full question statement..."
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs leading-relaxed focus:outline-none ${inputTheme}`}
                />
              </div>

              {/* 4 Options */}
              <div className="space-y-2.5">
                <label className="block text-xs font-bold text-slate-500">Multiple Choice Options (at least 2 required)</label>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1 text-[11px] font-mono font-bold text-slate-500">
                      <span>Option A:</span>
                    </div>
                    <input
                      type="text"
                      value={editingQuestion.optionA}
                      onChange={(e) => {
                        setQuestionModalError('');
                        setEditingQuestion({ ...editingQuestion, optionA: e.target.value });
                      }}
                      placeholder="Answer option A..."
                      className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                    />
                  </div>

                  <div>
                    <div className="flex items-center gap-1.5 mb-1 text-[11px] font-mono font-bold text-slate-500">
                      <span>Option B:</span>
                    </div>
                    <input
                      type="text"
                      value={editingQuestion.optionB}
                      onChange={(e) => {
                        setQuestionModalError('');
                        setEditingQuestion({ ...editingQuestion, optionB: e.target.value });
                      }}
                      placeholder="Answer option B..."
                      className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                    />
                  </div>

                  <div>
                    <div className="flex items-center gap-1.5 mb-1 text-[11px] font-mono font-bold text-slate-500">
                      <span>Option C (optional):</span>
                    </div>
                    <input
                      type="text"
                      value={editingQuestion.optionC}
                      onChange={(e) => {
                        setQuestionModalError('');
                        setEditingQuestion({ ...editingQuestion, optionC: e.target.value });
                      }}
                      placeholder="Answer option C (optional)..."
                      className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                    />
                  </div>

                  <div>
                    <div className="flex items-center gap-1.5 mb-1 text-[11px] font-mono font-bold text-slate-500">
                      <span>Option D (optional):</span>
                    </div>
                    <input
                      type="text"
                      value={editingQuestion.optionD}
                      onChange={(e) => {
                        setQuestionModalError('');
                        setEditingQuestion({ ...editingQuestion, optionD: e.target.value });
                      }}
                      placeholder="Answer option D (optional)..."
                      className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                    />
                  </div>
                </div>
              </div>

              {/* Correct Answer Selection */}
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">
                  Which Option is the Correct Answer?
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {['A', 'B', 'C', 'D'].map((letter) => {
                    const isSelected = editingQuestion.correctOption === letter;
                    return (
                      <button
                        key={letter}
                        type="button"
                        onClick={() => setEditingQuestion({ ...editingQuestion, correctOption: letter })}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-heading font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-600/30'
                            : isDark
                              ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                              : 'bg-slate-100 border-slate-200 text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5" />}
                        <span>Option {letter}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Explanation */}
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Explanation / Rationale (Optional)</label>
                <textarea
                  rows={2}
                  value={editingQuestion.explanation}
                  onChange={(e) => setEditingQuestion({ ...editingQuestion, explanation: e.target.value })}
                  placeholder="Explain why this answer is correct..."
                  className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                />
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={closeQuestionModal}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                {!editingQuestion.id && (
                  <button
                    type="button"
                    onClick={() => saveQuestionRecord({ keepOpenForNext: true })}
                    className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-heading font-bold text-xs shadow-sm cursor-pointer"
                  >
                    + Save & Add Another
                  </button>
                )}
                <button
                  type="submit"
                  className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-heading font-bold text-xs shadow-md shadow-blue-600/30 cursor-pointer"
                >
                  {editingQuestion.id ? 'Save & Update Question' : 'Add Question to Bank'}
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* ADD NEW SUBJECT MODAL */}
      {showAddSubjectModal && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-4 ${cardTheme}`}>
            <div className={`flex items-center justify-between pb-3 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-indigo-600/15 text-indigo-500 border border-indigo-500/30 flex items-center justify-center">
                  <BookOpen className="w-4 h-4" />
                </div>
                <div>
                  <h3 className={`text-sm font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    Add New Subject
                  </h3>
                  <span className="text-[11px] text-slate-400">Create a subject to organize Easy, Moderate & Advance questions</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddSubjectModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubject} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Subject Name *</label>
                <input
                  type="text"
                  required
                  value={newSubjectForm.name}
                  onChange={(e) => setNewSubjectForm({ ...newSubjectForm, name: e.target.value })}
                  placeholder="e.g. Advanced Web Development, Website Security"
                  className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Course Code (Optional)</label>
                  <input
                    type="text"
                    value={newSubjectForm.code}
                    onChange={(e) => setNewSubjectForm({ ...newSubjectForm, code: e.target.value })}
                    placeholder="e.g. WEB-401"
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-mono focus:outline-none ${inputTheme}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Default Level</label>
                  <select
                    value={newSubjectForm.difficulty}
                    onChange={(e) => setNewSubjectForm({ ...newSubjectForm, difficulty: e.target.value })}
                    className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                  >
                    <option value="Easy">Easy</option>
                    <option value="Moderate">Moderate</option>
                    <option value="Advance">Advance</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Overview / Description (Optional)</label>
                <input
                  type="text"
                  value={newSubjectForm.description}
                  onChange={(e) => setNewSubjectForm({ ...newSubjectForm, description: e.target.value })}
                  placeholder="Brief syllabus description..."
                  className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Topics (Comma separated, Optional)</label>
                <input
                  type="text"
                  value={newSubjectForm.topicsText}
                  onChange={(e) => setNewSubjectForm({ ...newSubjectForm, topicsText: e.target.value })}
                  placeholder="e.g. XSS, CSRF, SSR, Caching"
                  className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${inputTheme}`}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddSubjectModal(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-heading font-bold text-xs shadow-md cursor-pointer"
                >
                  Create & Save Subject
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          REAL-TIME NEW STUDENT REGISTRATION FLOATING NOTIFICATION TOAST
          (Triggers ONLY when a student registers — NEVER when a student logs in)
          ========================================================================= */}
      {recentRegistrationToast && canApproveRegistrations && (
        <aside
          role="status"
          aria-live="polite"
          className="fixed top-20 right-4 sm:right-6 z-[85] w-[94vw] sm:w-[460px] bg-slate-950/95 backdrop-blur-xl border-2 border-amber-500 rounded-2xl p-4 shadow-2xl shadow-amber-950/60 animate-in slide-in-from-top-4 duration-300"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shrink-0 text-amber-400">
              <UserPlus className="w-5 h-5 animate-pulse" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping inline-block" />
                  🔔 New Student Registered — Approval Needed
                </span>
                <button
                  type="button"
                  onClick={() => handleDismissRegistrationToast(recentRegistrationToast)}
                  className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition cursor-pointer text-xs"
                  title="Dismiss notification"
                >
                  ✕
                </button>
              </div>

              <div className="mt-1 flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-lg bg-amber-500 text-slate-950 font-mono font-black text-xs shrink-0 shadow-sm select-all">
                  {recentRegistrationToast.studentId}
                </span>
                <span className="text-sm text-white font-heading font-black truncate">
                  {recentRegistrationToast.fullName}
                </span>
              </div>

              <div className="text-[11px] text-slate-300 mt-1 truncate">
                {recentRegistrationToast.department || 'Computer Science'} • {recentRegistrationToast.campus || 'Main Campus'} • {recentRegistrationToast.semester || '4th Semester'}
              </div>

              <div className="mt-2.5 flex items-center justify-between pt-2 border-t border-white/10 text-[11px]">
                <span className="text-slate-400 font-mono">
                  Pending Approval • {new Date(recentRegistrationToast.registeredAt || recentRegistrationToast.createdAt || Date.now()).toLocaleTimeString()}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleApproveFromNotification(recentRegistrationToast)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-heading font-black text-xs transition cursor-pointer shadow-sm"
                  >
                    ✓ Approve Now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHighlightStudentSearch(recentRegistrationToast.studentId || recentRegistrationToast.fullName || '');
                      setActiveTab('registrations');
                      handleDismissRegistrationToast(recentRegistrationToast);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white font-heading font-bold text-xs transition cursor-pointer"
                  >
                    View Candidate
                  </button>
                </div>
              </div>
            </div>
          </div>
        </aside>
      )}

      {unackViolators.length > 0 && showProctorToast && (
        <aside
          role="status"
          aria-live="assertive"
          className="fixed top-20 right-4 sm:right-6 z-[80] w-[94vw] sm:w-[480px] bg-slate-950/95 backdrop-blur-xl border-2 border-rose-500 rounded-2xl p-4 shadow-2xl shadow-rose-950/70 animate-in slide-in-from-top-4 duration-300"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center shrink-0 text-rose-400">
              <AlertTriangle className="w-5 h-5 animate-bounce" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-rose-400">
                  🚨 Browser Switch: {unackViolators.length} Student{unackViolators.length > 1 ? 's' : ''} Detected!
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  Active Quiz Breach
                </span>
              </div>

              {/* LIST OF ALL STUDENT IDs CAUGHT */}
              <div className="mt-2 text-xs font-semibold text-slate-300">
                All candidates who opened another browser or switched window:
              </div>
              <div className="mt-2 space-y-1.5 max-h-52 overflow-y-auto pr-1">
                {unackViolators.map((violator) => (
                  <div
                    key={violator.studentId}
                    className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2.5 py-0.5 rounded-lg bg-rose-600 text-white font-mono font-black text-xs shrink-0 shadow-sm select-all">
                          {violator.studentId}
                        </span>
                        <strong className="text-xs text-white font-heading font-black truncate">
                          {violator.studentName}
                        </strong>
                      </div>
                      <span className="text-[10px] font-mono text-rose-300 bg-rose-500/25 px-2 py-0.5 rounded font-bold">
                        {violator.unacknowledgedCount} Violation{violator.unacknowledgedCount > 1 ? 's' : ''}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                      <div className="truncate">
                        Gmail: <strong className="text-white select-all">{violator.studentEmail || violator.latestAlert?.studentEmail || 'student@gmail.com'}</strong>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveCheatingAlert(violator.latestAlert);
                          setShowProctorToast(false);
                        }}
                        className="px-2.5 py-0.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-heading font-bold text-[10px] cursor-pointer shadow-sm shrink-0"
                      >
                        Review & Act
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Quick Actions */}
              <div className="flex items-center gap-2 mt-3 pt-2 border-t border-rose-500/20">
                <button
                  type="button"
                  onClick={() => {
                    if (unackViolators.length > 0) {
                      setActiveCheatingAlert(unackViolators[0].latestAlert);
                      setShowProctorToast(false);
                    }
                  }}
                  className="flex-1 py-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shadow-md transition-all cursor-pointer text-center"
                >
                  Review Candidates ({unackViolators.length})
                </button>
                <button
                  type="button"
                  onClick={handleDismissAllAlerts}
                  className="py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white font-bold text-xs transition-all cursor-pointer"
                >
                  Dismiss All
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowProctorToast(false)}
              className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
              title="Close notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </aside>
      )}

      {/* =========================================================================
          HIGH-URGENCY REAL-TIME MALPRACTICE & CHEATING ALERT MODAL (REVIEW MODE)
          ========================================================================= */}
      {activeCheatingAlert && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/90 backdrop-blur-xl animate-fadeIn">
          <div className="w-full max-w-lg rounded-3xl p-6 sm:p-8 bg-gradient-to-b from-[#200808] to-[#0c0303] border-3 border-rose-600 shadow-2xl shadow-rose-950 text-white relative overflow-hidden">
            
            {/* Pulsating background alarm glow */}
            <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-56 h-56 bg-rose-600/30 rounded-full blur-3xl pointer-events-none" />

            {/* Header with Siren & Sound Mute Toggle */}
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-rose-500/30">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-rose-600/20 border-2 border-rose-500 flex items-center justify-center text-rose-500 animate-bounce">
                  <Siren className="w-7 h-7" />
                </div>
                <div>
                  <span className="text-[10px] font-mono font-black uppercase tracking-widest text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded border border-rose-500/30">
                    Live Proctoring Alarm Triggered
                  </span>
                  <h3 className="text-lg sm:text-xl font-heading font-black text-white mt-1">
                    Student Cheating Detected!
                  </h3>
                </div>
              </div>

              {/* Mute Siren Button */}
              <button
                type="button"
                onClick={() => setIsSirenMuted(!isSirenMuted)}
                className={`p-2 rounded-xl border text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer ${
                  isSirenMuted 
                    ? 'bg-slate-800 border-slate-700 text-slate-400' 
                    : 'bg-rose-600/30 border-rose-500 text-rose-300 animate-pulse'
                }`}
                title={isSirenMuted ? 'Unmute Siren Alarm' : 'Silence Siren Alarm'}
              >
                {isSirenMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                <span className="text-[11px]">{isSirenMuted ? 'Muted' : 'Siren On'}</span>
              </button>
            </div>

            {/* All Violating Student IDs Tab Bar */}
            {activeViolatorsByStudent.length > 1 && (
              <div className="my-3 p-2 rounded-xl bg-black/50 border border-rose-500/30">
                <span className="text-[10px] text-slate-400 uppercase font-bold block mb-1.5">
                  Select Student ID to Inspect:
                </span>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {activeViolatorsByStudent.map((v) => (
                    <button
                      key={v.studentId}
                      type="button"
                      onClick={() => setActiveCheatingAlert(v.latestAlert)}
                      className={`px-2.5 py-1 rounded-lg font-mono text-xs font-bold transition-all shrink-0 cursor-pointer flex items-center gap-1.5 ${
                        activeCheatingAlert.studentId === v.studentId
                          ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                      }`}
                    >
                      <span>{v.studentId}</span>
                      <span className="text-[10px] opacity-75">({v.totalCount}x)</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Student Malpractice Information Card */}
            <div className="my-5 p-5 rounded-2xl bg-black/60 border border-rose-500/40 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3 pb-3 border-b border-white/10">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Contestant Name:</span>
                  <strong className="text-white text-sm font-heading block">{activeCheatingAlert.studentName}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Student ID:</span>
                  <strong className="text-rose-400 font-mono text-sm block">{activeCheatingAlert.studentId}</strong>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-white/10">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Student Email:</span>
                  <span className="text-slate-200 font-mono select-all block truncate">{activeCheatingAlert.studentEmail}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Campus & Semester:</span>
                  <span className="text-slate-200 block">{activeCheatingAlert.campus} • {activeCheatingAlert.semester}</span>
                </div>
              </div>

              <div>
                <span className="text-[10px] text-slate-400 uppercase font-bold block">Infraction / Violation Detail:</span>
                <div className="mt-1 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 font-medium">
                  {activeCheatingAlert.details}
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                <span>Active Stage: <strong className="text-white">Single Combined Championship (7 CS Subjects)</strong></span>
                <span>Detected At: <strong className="font-mono text-slate-300">{new Date(activeCheatingAlert.timestamp).toLocaleTimeString()}</strong></span>
              </div>
            </div>

            {/* Admin Disciplinary Actions */}
            <div className="space-y-2.5 pt-2">
              <div className="text-[11px] text-slate-400 font-bold uppercase tracking-wider">
                Locked Exam Decision / Disciplinary Action:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleActionOnCheatingAlert(activeCheatingAlert.id, 'ALLOW_CONTINUE')}
                  className="py-3 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-heading font-black text-xs uppercase tracking-wider shadow-lg shadow-emerald-600/30 transition-all cursor-pointer"
                >
                  ✓ Allow & Continue Next Q
                </button>
                <p className="sm:col-span-2 text-[11px] text-slate-400 leading-snug">
                  Allow / Warn: the question that was on screen is closed with 0 marks, the student continues with the next
                  question, and the timer restarts with the quiz's own seconds per question.
                  {activeCheatingAlert.awaitingDecision === false && ' (This student is not locked any more.)'}
                </p>
                <button
                  type="button"
                  onClick={() => handleActionOnCheatingAlert(activeCheatingAlert.id, 'CANCEL_QUIZ')}
                  className="py-3 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-heading font-black text-xs uppercase tracking-wider shadow-lg shadow-rose-600/30 transition-all cursor-pointer"
                >
                  ✕ Cancel Quiz Permanently
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => handleActionOnCheatingAlert(activeCheatingAlert.id, 'DISQUALIFY_STUDENT')}
                  className="py-2.5 px-3 rounded-xl bg-red-900/70 hover:bg-red-800 border border-rose-500/40 text-rose-200 font-heading font-bold text-[11px] uppercase tracking-wider transition-all cursor-pointer"
                >
                  Expel / Disqualify
                </button>
                <button
                  type="button"
                  onClick={() => handleActionOnCheatingAlert(activeCheatingAlert.id, 'WARN_STUDENT')}
                  className="py-2.5 px-3 rounded-xl bg-amber-600/80 hover:bg-amber-500 text-white font-heading font-bold text-[11px] uppercase tracking-wider transition-all cursor-pointer"
                >
                  Warn & Continue
                </button>
                <button
                  type="button"
                  onClick={() => handleActionOnCheatingAlert(activeCheatingAlert.id, 'DISMISS')}
                  className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-heading font-bold text-[11px] uppercase tracking-wider transition-all cursor-pointer"
                >
                  Dismiss Alert
                </button>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-rose-500/20 text-xs">
                <button
                  type="button"
                  onClick={handleDismissAllAlerts}
                  className="text-rose-300 hover:text-white underline font-mono text-xs cursor-pointer"
                >
                  Dismiss All Pending Alerts ({liveProctorAlerts.filter(a => !a.acknowledged).length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveCheatingAlert(null)}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer"
                >
                  Close Window
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ACCOUNT SETTINGS MODAL (Update Email & Password after Login) */}
      {showAccountModal && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-fadeIn">
          <div className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden ${cardTheme}`}>
            <div className={`px-6 py-4 border-b flex items-center justify-between ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h3 className={`font-heading font-black text-sm ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    My Account Settings
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {isSuperAdmin ? 'Super Admin Credentials' : 'Sub-Admin Credentials'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAccountModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateMyAccount} className="p-6 space-y-4">
              {!isSuperAdmin && (
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Full Name</label>
                  <input
                    type="text"
                    value={acctFullName}
                    onChange={(e) => setAcctFullName(e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputTheme}`}
                    required
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">Admin Username / Email</label>
                <input
                  type="text"
                  value={acctEmail}
                  onChange={(e) => setAcctEmail(e.target.value)}
                  placeholder="admin@comsats.edu.pk or username"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputTheme}`}
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">
                  Current Password <span className="text-rose-500">*</span>
                </label>
                <input
                  type="password"
                  value={acctCurrentPass}
                  onChange={(e) => setAcctCurrentPass(e.target.value)}
                  placeholder="Enter current password to verify"
                  autoComplete="current-password"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputTheme}`}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">New Password (Optional)</label>
                  <input
                    type="password"
                    value={acctNewPass}
                    onChange={(e) => setAcctNewPass(e.target.value)}
                    placeholder={isSuperAdmin ? 'Min 4 chars' : 'Min 6 chars'}
                    autoComplete="new-password"
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputTheme}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Confirm New Password</label>
                  <input
                    type="password"
                    value={acctConfirmPass}
                    onChange={(e) => setAcctConfirmPass(e.target.value)}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none ${inputTheme}`}
                  />
                </div>
              </div>

              {acctMessage.text && (
                <div className={`p-3 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                  acctMessage.isError
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-500'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600'
                }`}>
                  {acctMessage.isError ? (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{acctMessage.text}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAccountModal(false)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                    isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={acctSaving}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-bold cursor-pointer shadow-md"
                >
                  {acctSaving ? 'Saving...' : 'Save Credentials'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
