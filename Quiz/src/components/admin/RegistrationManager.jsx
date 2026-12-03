import React, { useState, useEffect } from 'react';
import { 
  Users, 
  Search, 
  Filter, 
  CheckCircle2, 
  XCircle, 
  AlertCircle, 
  Clock, 
  Eye, 
  Pencil, 
  Trash2, 
  Download, 
  Save, 
  X, 
  RefreshCw,
  Building2,
  Mail,
  Phone,
  IdCard,
  UserCheck,
  GraduationCap,
  ArrowRight,
  Send,
  Calendar,
  MapPin,
  Clock4,
  CheckSquare,
  Square,
  History,
  Sparkles,
  Inbox,
  KeyRound,
  EyeOff,
  Copy,
  Check,
  MessageCircle
} from 'lucide-react';
import { 
  apiGetRegistrations, 
  apiUpdateRegistrationStatus, 
  apiBulkUpdateRegistrationStatus,
  apiUpdateParticipant, 
  apiDeleteParticipant,
  apiBulkDeleteParticipants,
  apiDeleteAllParticipants,
  apiAdminResetStudentPassword,
  adminCan,
  getAdminProfile,
  getWhatsAppUrl,
  apiGetSemesterCohorts,
  apiPromoteStudentSemester,
  apiGetOutboxEmails,
  apiGetCompetition,
  apiSaveCompetition,
} from '../../utils/api';

const canonicalProgramLabel = (raw) => {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('computer science') || s === 'bscs' || s === 'bs cs' || s === 'bs-cs') return 'BS Computer Science';
  if (s.includes('software engineering') || s === 'bsse' || s === 'bs se' || s === 'bs-se') return 'BS Software Engineering';
  return String(raw || '').trim();
};

export default function RegistrationManager({ isDark, highlightSearch = '' }) {
  const [adminProfile, setAdminProfileState] = useState(() => getAdminProfile());
  useEffect(() => {
    const syncProfile = () => setAdminProfileState(getAdminProfile());
    window.addEventListener('bob_admin_profile_updated', syncProfile);
    return () => window.removeEventListener('bob_admin_profile_updated', syncProfile);
  }, []);

  const scopedDepartments = React.useMemo(() => {
    if (!adminProfile || adminProfile.adminLevel !== 'sub') return [];
    const list = Array.isArray(adminProfile.assignedDepartments) ? adminProfile.assignedDepartments : [];
    return [...new Set(list.map(canonicalProgramLabel).filter(Boolean))];
  }, [adminProfile]);

  const scopedSemesters = React.useMemo(() => {
    if (!adminProfile || adminProfile.adminLevel !== 'sub') return [];
    const list = Array.isArray(adminProfile.assignedSemesters) ? adminProfile.assignedSemesters : [];
    return [...new Set(list.filter(Boolean))];
  }, [adminProfile]);

  const allowedDepartmentOptions = scopedDepartments.length > 0
    ? scopedDepartments
    : ['BS Computer Science', 'BS Software Engineering'];
  const allowedSemesterOptions = scopedSemesters.length > 0
    ? scopedSemesters
    : ['7th Semester', '8th Semester'];

  const [activeTab, setActiveTab] = useState('registrations'); // 'registrations' | 'cohorts' | 'outbox'
  const [allRegistrations, setAllRegistrations] = useState([]);
  const [registrations, setRegistrations] = useState([]);
  // Sub-admins only see the actions the super admin allowed
  const canManageStudents = adminCan('manage_students');
  const canApprove = adminCan('approve_registrations');
  const [loading, setLoading] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadWarning, setLoadWarning] = useState('');
  const [search, setSearch] = useState(highlightSearch || '');
  const [statusFilter, setStatusFilter] = useState('All');
  const [deptFilter, setDeptFilter] = useState(() =>
    allowedDepartmentOptions.length === 1 ? allowedDepartmentOptions[0] : 'All'
  );
  const [semFilter, setSemFilter] = useState(() =>
    allowedSemesterOptions.length === 1 ? allowedSemesterOptions[0] : 'All'
  );

  useEffect(() => {
    if (scopedDepartments.length === 1) {
      setDeptFilter(scopedDepartments[0]);
    } else if (scopedDepartments.length > 1 && deptFilter !== 'All' && !scopedDepartments.includes(deptFilter)) {
      setDeptFilter('All');
    }
    if (scopedSemesters.length === 1) {
      setSemFilter(scopedSemesters[0]);
    } else if (scopedSemesters.length > 1 && semFilter !== 'All' && !scopedSemesters.includes(semFilter)) {
      setSemFilter('All');
    }
  }, [scopedDepartments, scopedSemesters]);

  const canonicalDept = (raw) => canonicalProgramLabel(raw).toLowerCase();

  useEffect(() => {
    if (highlightSearch) {
      setSearch(highlightSearch);
      setStatusFilter('All');
    }
  }, [highlightSearch]);

  // Semester Progression state
  const [cohortsData, setCohortsData] = useState([]);
  const [selectedSemester, setSelectedSemester] = useState('All');
  const [selectedStudentsForPromotion, setSelectedStudentsForPromotion] = useState([]);
  const [targetSemester, setTargetSemester] = useState('8th Semester');
  const [promotionLoading, setPromotionLoading] = useState(false);

  // Email Outbox state
  const [outboxEmails, setOutboxEmails] = useState([]);
  const [viewEmail, setViewEmail] = useState(null);

  // Modal states
  const [viewStudent, setViewStudent] = useState(null);
  const [editStudent, setEditStudent] = useState(null);
  const [actionPrompt, setActionPrompt] = useState(null); // { id, action: 'Reject' | 'Correction_Requested', note: '' }
  const [deleteTarget, setDeleteTarget] = useState(null); // { student, confirmText, deleting, error }
  const [resetPassModal, setResetPassModal] = useState(null); // { student, newPassword, showPass, saving, error, success, copied }
  const [statusMessage, setStatusMessage] = useState({ text: '', isError: false });
  const [selectedForBulkDelete, setSelectedForBulkDelete] = useState([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [maxLimitInput, setMaxLimitInput] = useState(50);
  const [regOpenFlag, setRegOpenFlag] = useState(true);
  const [savingLimit, setSavingLimit] = useState(false);

  useEffect(() => {
    apiGetCompetition().then((comp) => {
      if (comp?.registrationCapacity) {
        setMaxLimitInput(comp.registrationCapacity.maxParticipants ?? 50);
        setRegOpenFlag(comp.registrationCapacity.registrationOpen !== false);
      }
    }).catch(() => {});
  }, []);

  const handleSaveCapacityLimit = async (nextOpen = regOpenFlag) => {
    setSavingLimit(true);
    const parsed = Math.max(0, parseInt(maxLimitInput || '0', 10) || 0);
    const res = await apiSaveCompetition({
      details: {
        maxParticipants: parsed,
        registrationOpen: Boolean(nextOpen),
      },
    });
    setSavingLimit(false);
    if (res && res.success) {
      setMaxLimitInput(parsed);
      setRegOpenFlag(Boolean(nextOpen));
      setStatusMessage({
        text: parsed === 0
          ? 'Registration limit set to Unlimited.'
          : `Registration limit updated to ${parsed} students (${nextOpen ? 'Open' : 'Closed'}).`,
        isError: false,
      });
    } else {
      setStatusMessage({ text: res?.error || 'Could not save registration limit.', isError: true });
    }
  };

  const openResetPasswordModal = (student) => {
    setResetPassModal({
      student,
      newPassword: '',
      showPass: true,
      saving: false,
      error: '',
      success: '',
      copied: false,
    });
  };

  const generateTempStudentPassword = () => {
    const rand = Math.floor(100000 + Math.random() * 900000);
    setResetPassModal((prev) => prev ? { ...prev, newPassword: `BOB-${rand}`, showPass: true, error: '', success: '', copied: false } : prev);
  };

  const handleConfirmResetStudentPassword = async (e) => {
    e.preventDefault();
    if (!resetPassModal?.student) return;
    const pass = String(resetPassModal.newPassword || '');
    if (pass.length < 6) {
      setResetPassModal((prev) => ({ ...prev, error: 'New password must be at least 6 characters.' }));
      return;
    }
    setResetPassModal((prev) => ({ ...prev, saving: true, error: '', success: '' }));
    const res = await apiAdminResetStudentPassword(
      resetPassModal.student.id || resetPassModal.student.studentId,
      pass
    );
    if (res && res.success) {
      setResetPassModal((prev) => ({
        ...prev,
        saving: false,
        error: '',
        success: `New password set for ${prev.student.fullName}. Copy and share it with the student.`,
      }));
      setStatusMessage({
        text: `Password reset for ${resetPassModal.student.fullName} (${resetPassModal.student.studentId}).`,
        isError: false,
      });
    } else {
      setResetPassModal((prev) => ({
        ...prev,
        saving: false,
        error: (res && res.error) || 'Failed to reset password.',
      }));
    }
  };

  const fetchRegistrations = async (isBackground = false) => {
    if (!isBackground) setLoading(true);
    try {
      // Always fetch full candidate list to calculate authoritative global stats
      const allData = await apiGetRegistrations({ status: 'All' });
      if (!Array.isArray(allData)) {
        // Slow/failed network: keep what is on screen instead of showing a false 0
        setLoadWarning(hasLoadedOnce
          ? 'Could not refresh (slow internet). Showing the last loaded list — it will retry automatically.'
          : 'Still loading registrations — the internet or server is slow. Retrying...');
        if (!hasLoadedOnce) setTimeout(() => fetchRegistrations(true), 4000);
        return;
      }
      setLoadWarning('');
      setHasLoadedOnce(true);
      let allUnique = [];
      if (Array.isArray(allData)) {
        const seenAll = new Set();
        for (const item of allData) {
          if (!item) continue;
          const deptMatch =
            scopedDepartments.length === 0 ||
            scopedDepartments.some((d) => canonicalDept(d) === canonicalDept(item.department || item.degreeProgram));
          const semMatch =
            scopedSemesters.length === 0 ||
            scopedSemesters.includes(String(item.semester || '').trim());
          if (!deptMatch || !semMatch) continue;
          const key = (item.studentId || item.email || item.id || '').toUpperCase().trim();
          if (key && !seenAll.has(key)) {
            seenAll.add(key);
            allUnique.push(item);
          }
        }
        setAllRegistrations(allUnique);
      }

      // Filter and sort for the active view
      const activeSearch = (search || '').toLowerCase().trim();
      let filtered = allUnique.length > 0 ? [...allUnique] : [];

      if (statusFilter && statusFilter !== 'All') {
        const sLower = statusFilter.toLowerCase();
        filtered = filtered.filter((r) => {
          const isApproved = r.registrationStatus === 'Approved' || r.status === 'Verified' || r.status === 'Approved';
          if (sLower === 'approved') return isApproved;
          const isPending = !isApproved && ((!r.registrationStatus && !r.status) || r.registrationStatus === 'Pending' || r.status === 'Pending');
          if (sLower === 'pending') return isPending;
          const cur = (r.registrationStatus || r.status || 'Pending').toLowerCase();
          return cur === sLower;
        });
      }

      if (deptFilter && deptFilter !== 'All') {
        const targetCanon = canonicalDept(deptFilter);
        filtered = filtered.filter((r) => canonicalDept(r.department || r.degreeProgram) === targetCanon);
      }

      if (semFilter && semFilter !== 'All') {
        filtered = filtered.filter((r) => String(r.semester || '').trim().toLowerCase() === semFilter.toLowerCase());
      }

      if (activeSearch) {
        filtered = filtered.filter((r) =>
          (r.fullName && r.fullName.toLowerCase().includes(activeSearch)) ||
          (r.studentId && r.studentId.toLowerCase().includes(activeSearch)) ||
          (r.id && r.id.toLowerCase().includes(activeSearch)) ||
          (r.email && r.email.toLowerCase().includes(activeSearch)) ||
          (r.phone && r.phone.includes(activeSearch)) ||
          (r.mobile && r.mobile.includes(activeSearch))
        );
      }

      // Sorting: if search is active, exact matches at top; otherwise pending first, then newest first
      filtered.sort((a, b) => {
        if (activeSearch) {
          const aMatch = (a.studentId && a.studentId.toLowerCase() === activeSearch) || (a.fullName && a.fullName.toLowerCase() === activeSearch) ? 1 : 0;
          const bMatch = (b.studentId && b.studentId.toLowerCase() === activeSearch) || (b.fullName && b.fullName.toLowerCase() === activeSearch) ? 1 : 0;
          if (aMatch !== bMatch) return bMatch - aMatch;
        }
        const aStatus = a.registrationStatus === 'Approved' || a.status === 'Verified' ? 'Approved' : (a.registrationStatus || a.status || 'Pending');
        const bStatus = b.registrationStatus === 'Approved' || b.status === 'Verified' ? 'Approved' : (b.registrationStatus || b.status || 'Pending');
        const aPending = aStatus === 'Pending' ? 1 : 0;
        const bPending = bStatus === 'Pending' ? 1 : 0;
        if (aPending !== bPending) return bPending - aPending;
        const timeA = new Date(a.registeredAt || a.lastLoginAt || 0).getTime();
        const timeB = new Date(b.registeredAt || b.lastLoginAt || 0).getTime();
        return timeB - timeA;
      });

      setRegistrations(filtered);
    } catch (err) {
      console.error('Error fetching registrations:', err);
    } finally {
      if (!isBackground) setLoading(false);
    }
  };

  const fetchCohorts = async () => {
    setLoading(true);
    try {
      const data = await apiGetSemesterCohorts();
      if (data && data.cohorts) {
        setCohortsData(data.cohorts);
      }
    } catch (err) {
      console.error('Error fetching cohorts:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchOutbox = async () => {
    setLoading(true);
    try {
      const data = await apiGetOutboxEmails();
      if (Array.isArray(data)) {
        setOutboxEmails(data);
      }
    } catch (err) {
      console.error('Error fetching email outbox:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'registrations') {
      fetchRegistrations();

      const handleStorageUpdate = (e) => {
        if (
          e.key === 'bob_admin_registration_notification_event' ||
          e.key === 'bob_registered_participants_v2' ||
          e.key === 'bob_participants_updated'
        ) {
          fetchRegistrations(true);
        }
      };

      const handleCustomEvent = () => {
        fetchRegistrations(true);
      };

      window.addEventListener('storage', handleStorageUpdate);
      window.addEventListener('bob_student_registered_detected', handleCustomEvent);
      window.addEventListener('bob_participants_updated', handleCustomEvent);

      const poller = setInterval(() => {
        fetchRegistrations(true);
      }, 3000);

      return () => {
        window.removeEventListener('storage', handleStorageUpdate);
        window.removeEventListener('bob_student_registered_detected', handleCustomEvent);
        window.removeEventListener('bob_participants_updated', handleCustomEvent);
        clearInterval(poller);
      };
    } else if (activeTab === 'cohorts') {
      fetchCohorts();
    } else if (activeTab === 'outbox') {
      fetchOutbox();
    }
  }, [activeTab, statusFilter, deptFilter, semFilter, search]);

  const handlePromoteCohort = async () => {
    if (selectedStudentsForPromotion.length === 0) {
      setStatusMessage({ text: 'Please select at least one student to promote.', isError: true });
      return;
    }
    setPromotionLoading(true);
    try {
      const res = await apiPromoteStudentSemester(selectedStudentsForPromotion, targetSemester);
      if (res.success) {
        setStatusMessage({ text: res.message || `Promoted to ${targetSemester}!`, isError: false });
        setSelectedStudentsForPromotion([]);
        fetchCohorts();
        fetchRegistrations();
      } else {
        setStatusMessage({ text: res.error || 'Promotion failed.', isError: true });
      }
    } catch (err) {
      setStatusMessage({ text: err.message, isError: true });
    } finally {
      setPromotionLoading(false);
    }
  };

  const handleToggleSelectStudent = (id) => {
    if (selectedStudentsForPromotion.includes(id)) {
      setSelectedStudentsForPromotion(selectedStudentsForPromotion.filter(sId => sId !== id));
    } else {
      setSelectedStudentsForPromotion([...selectedStudentsForPromotion, id]);
    }
  };

  const handleSelectAllInSemester = (students) => {
    const ids = students.map(s => s.id);
    const allSelected = ids.every(id => selectedStudentsForPromotion.includes(id));
    if (allSelected) {
      setSelectedStudentsForPromotion(selectedStudentsForPromotion.filter(id => !ids.includes(id)));
    } else {
      const newSet = new Set([...selectedStudentsForPromotion, ...ids]);
      setSelectedStudentsForPromotion(Array.from(newSet));
    }
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    fetchRegistrations();
  };

  const handleStatusChange = async (id, status, notes = '') => {
    try {
      const res = await apiUpdateRegistrationStatus(id, status, notes);
      if (res.success) {
        setStatusMessage({ text: `Registration status updated to ${status}!`, isError: false });
        if (status === 'Approved' && statusFilter === 'Pending') {
          // Switch to 'All' so newly approved candidate remains visible in table
          setStatusFilter('All');
        }
        await fetchRegistrations();
        setActionPrompt(null);
        try {
          localStorage.setItem('bob_participants_updated', Date.now().toString());
          window.dispatchEvent(new CustomEvent('bob_participants_updated'));
          window.dispatchEvent(new CustomEvent('bob_student_status_changed', { detail: { id, status } }));
        } catch {}
      } else {
        setStatusMessage({ text: res.error || 'Status update failed.', isError: true });
      }
    } catch (err) {
      setStatusMessage({ text: err.message, isError: true });
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editStudent) return;
    try {
      const res = await apiUpdateParticipant(editStudent.id, editStudent);
      if (res.success) {
        setStatusMessage({ text: 'Participant details updated successfully!', isError: false });
        setEditStudent(null);
        fetchRegistrations();
      } else {
        setStatusMessage({ text: res.error || 'Failed to update participant.', isError: true });
      }
    } catch (err) {
      setStatusMessage({ text: err.message, isError: true });
    }
  };

  // Step 1: open the confirmation modal (instead of a browser confirm dialog)
  const handleDeleteStudent = (student) => {
    setDeleteTarget({ student, confirmText: '', deleting: false, error: '' });
  };

  // Step 2: the admin typed DELETE -> remove locally, on Supabase and from every list
  const confirmDeleteStudent = async () => {
    if (!deleteTarget) return;
    const student = deleteTarget.student;
    if (String(deleteTarget.confirmText || '').trim().toUpperCase() !== 'DELETE') {
      setDeleteTarget((prev) => (prev ? { ...prev, error: 'Type DELETE (in capital letters) to confirm.' } : prev));
      return;
    }
    setDeleteTarget((prev) => (prev ? { ...prev, deleting: true, error: '' } : prev));
    try {
      const res = await apiDeleteParticipant(student.id, student.studentId);
      if (res.success) {
        const key = getBulkStudentKey(student);
        setSelectedForBulkDelete((prev) => prev.filter((k) => k !== key));
        setRegistrations((prev) => prev.filter((r) => r.id !== student.id && r.studentId !== student.studentId));
        setAllRegistrations((prev) => prev.filter((r) => r.id !== student.id && r.studentId !== student.studentId));
        setDeleteTarget(null);
        setStatusMessage({
          text: res.supabaseWarning
            ? `Student deleted locally. Cloud warning: ${res.supabaseWarning}`
            : `Student "${student.fullName}" deleted permanently.`,
          isError: Boolean(res.supabaseWarning),
        });
        await fetchRegistrations();
      } else {
        setDeleteTarget((prev) => (prev ? { ...prev, deleting: false, error: res.error || 'Failed to delete student.' } : prev));
      }
    } catch (err) {
      setDeleteTarget((prev) => (prev ? { ...prev, deleting: false, error: err.message || 'Failed to delete student.' } : prev));
    }
  };

  const getBulkStudentKey = (s) => String(s?.id || s?.studentId || '').trim();

  const handleToggleBulkSelect = (student) => {
    const key = getBulkStudentKey(student);
    if (!key) return;
    setSelectedForBulkDelete((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleToggleSelectAllVisible = () => {
    const visibleKeys = registrations.map(getBulkStudentKey).filter(Boolean);
    if (visibleKeys.length === 0) return;
    const allSelected = visibleKeys.every((k) => selectedForBulkDelete.includes(k));
    if (allSelected) {
      const visibleSet = new Set(visibleKeys);
      setSelectedForBulkDelete((prev) => prev.filter((k) => !visibleSet.has(k)));
    } else {
      setSelectedForBulkDelete((prev) => Array.from(new Set([...prev, ...visibleKeys])));
    }
  };

  const handleBulkApproveSelected = async () => {
    const selectedSet = new Set(selectedForBulkDelete);
    const targets = (allRegistrations.length > 0 ? allRegistrations : registrations).filter(
      (s) => selectedSet.has(getBulkStudentKey(s))
    );
    if (targets.length === 0) return;

    setBulkApproving(true);
    try {
      const res = await apiBulkUpdateRegistrationStatus(targets, 'Approved');
      if (res.success) {
        setStatusMessage({ text: res.message || `${res.updatedCount} student(s) approved successfully.`, isError: false });
        setSelectedForBulkDelete([]);
        fetchRegistrations();
      } else {
        setStatusMessage({ text: res.error || 'Bulk approve failed.', isError: true });
      }
    } catch (err) {
      setStatusMessage({ text: err.message || 'Bulk approve failed.', isError: true });
    } finally {
      setBulkApproving(false);
    }
  };

  const handleApproveAllPending = async () => {
    const source = allRegistrations.length > 0 ? allRegistrations : registrations;
    const pendingList = source.filter((s) => {
      const isApp = s.registrationStatus === 'Approved' || s.status === 'Verified' || s.status === 'Approved';
      return !isApp && (!s.registrationStatus || s.registrationStatus === 'Pending' || s.status === 'Pending');
    });
    if (pendingList.length === 0) return;
    if (!window.confirm(`Approve all ${pendingList.length} pending student(s)?`)) return;

    setBulkApproving(true);
    try {
      const res = await apiBulkUpdateRegistrationStatus(pendingList, 'Approved');
      if (res.success) {
        setStatusMessage({ text: res.message || `${res.updatedCount} pending student(s) approved.`, isError: false });
        setSelectedForBulkDelete([]);
        fetchRegistrations();
      } else {
        setStatusMessage({ text: res.error || 'Bulk approve failed.', isError: true });
      }
    } catch (err) {
      setStatusMessage({ text: err.message || 'Bulk approve failed.', isError: true });
    } finally {
      setBulkApproving(false);
    }
  };

  const handleBulkDeleteSelected = async () => {
    const selectedSet = new Set(selectedForBulkDelete);
    const targets = (allRegistrations.length > 0 ? allRegistrations : registrations).filter(
      (s) => selectedSet.has(getBulkStudentKey(s))
    );
    if (targets.length === 0) return;
    if (!window.confirm(`Delete ${targets.length} selected student(s)? This cannot be undone.`)) return;

    setBulkDeleting(true);
    try {
      const res = await apiBulkDeleteParticipants(targets);
      if (res.success) {
        setStatusMessage({ text: res.message || `${targets.length} student(s) deleted successfully.`, isError: false });
        setSelectedForBulkDelete([]);
        setRegistrations((prev) => prev.filter((r) => !selectedSet.has(getBulkStudentKey(r))));
        setAllRegistrations((prev) => prev.filter((r) => !selectedSet.has(getBulkStudentKey(r))));
        fetchRegistrations();
      } else {
        setStatusMessage({ text: res.error || 'Bulk delete failed.', isError: true });
      }
    } catch (err) {
      setStatusMessage({ text: err.message || 'Bulk delete failed.', isError: true });
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleDeleteAllStudents = async () => {
    const source = allRegistrations.length > 0 ? allRegistrations : registrations;
    if (source.length === 0) return;
    const typed = window.prompt(
      `DANGER: This will permanently delete ALL ${source.length} student registrations (a backup of the deleted list is kept on the server).\n\nType DELETE ALL to confirm:`
    );
    if (typed !== 'DELETE ALL') {
      if (typed !== null) setStatusMessage({ text: 'Confirmation did not match "DELETE ALL". Cancelled.', isError: true });
      return;
    }

    setBulkDeleting(true);
    try {
      const res = await apiDeleteAllParticipants(source);
      if (res.success) {
        setStatusMessage({ text: res.message || 'All students deleted successfully.', isError: false });
        setSelectedForBulkDelete([]);
        setRegistrations([]);
        setAllRegistrations([]);
        fetchRegistrations();
      } else {
        setStatusMessage({ text: res.error || 'Failed to delete all students.', isError: true });
      }
    } catch (err) {
      setStatusMessage({ text: err.message || 'Failed to delete all students.', isError: true });
    } finally {
      setBulkDeleting(false);
    }
  };

  const exportCSV = () => {
    if (registrations.length === 0) return;
    const headers = ["Pass Ref", "Student ID", "Full Name", "University", "Campus", "Region", "Email", "Phone", "Degree", "Semester", "Status", "Registered At"];
    const rows = registrations.map((r) => [
      `"${r.id}"`,
      `"${r.studentId}"`,
      `"${r.fullName}"`,
      `"${r.universityName || 'COMSATS'}"`,
      `"${r.campus || ''}"`,
      `"${r.region || ''}"`,
      `"${r.email}"`,
      `"${r.phone}"`,
      `"${r.department || r.degreeProgram || ''}"`,
      `"${r.semester}"`,
      `"${r.registrationStatus || 'Approved'}"`,
      `"${r.registeredAt || ''}"`,
    ]);

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `BOB_Registrations_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const statsSource = allRegistrations.length > 0 ? allRegistrations : registrations;
  const stats = {
    total: statsSource.length,
    approved: statsSource.filter((r) => r.registrationStatus === 'Approved' || r.status === 'Verified' || r.status === 'Approved').length,
    pending: statsSource.filter((r) => (!r.registrationStatus && !r.status) || r.registrationStatus === 'Pending' || r.status === 'Pending').length,
    rejected: statsSource.filter((r) => r.registrationStatus === 'Rejected' || r.status === 'Rejected').length,
    corrections: statsSource.filter((r) => r.registrationStatus === 'Correction_Requested').length,
  };

  return (
    <div className="space-y-6 animate-fadeIn">

      {statusMessage.text && (
        <div className={`p-3.5 rounded-xl text-xs flex items-center justify-between ${
          statusMessage.isError ? 'bg-rose-500/15 border border-rose-500/30 text-rose-300' : 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
        }`}>
          <span>{statusMessage.text}</span>
          <button onClick={() => setStatusMessage({ text: '', isError: false })}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Capacity & Limit Bar */}
      <div className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        isDark ? 'bg-slate-900/90 border-slate-800' : 'bg-white border-slate-200 shadow-sm'
      }`}>
        <div className="flex items-center gap-3">
          <div className={`px-3 py-1.5 rounded-xl text-xs font-mono font-black border ${
            maxLimitInput > 0 && stats.total >= maxLimitInput
              ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
              : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
          }`}>
            {stats.total} / {maxLimitInput === 0 ? '∞' : maxLimitInput} Registered
          </div>
          <span className={`text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {maxLimitInput > 0 && stats.total >= maxLimitInput
              ? 'Limit Full — new students cannot register unless limit is increased or old entries cleared.'
              : maxLimitInput === 0
                ? 'Unlimited registrations allowed.'
                : `${Math.max(0, maxLimitInput - stats.total)} spots remaining.`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className={`text-[11px] font-bold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>Max Limit:</label>
          <input
            type="number"
            min="0"
            max="10000"
            value={maxLimitInput}
            onChange={(e) => setMaxLimitInput(Math.max(0, parseInt(e.target.value || '0', 10) || 0))}
            className={`w-20 px-2.5 py-1.5 rounded-lg border text-xs font-mono font-bold ${
              isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
            }`}
          />
          <button
            type="button"
            disabled={savingLimit}
            onClick={() => handleSaveCapacityLimit(true)}
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {savingLimit ? 'Saving...' : 'Save Limit'}
          </button>
        </div>
      </div>

      {/* ======================================================== */}
      {/* TAB 1: ACTIVE REGISTRATIONS VIEW                        */}
      {/* ======================================================== */}
      {activeTab === 'registrations' && (
        <div className="space-y-6">
          {/* Header and Summary Cards */}
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div>
                <h3 className={`text-xl font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  Individual Registration Management
                </h3>
                <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-600'} mt-0.5`}>
                  Review, approve, reject, or request corrections for student individual competition enrollments.
                </p>
                {loadWarning && (
                  <p className="mt-1.5 text-xs font-semibold text-amber-600">{loadWarning}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canApprove && stats.pending > 0 && (
                  <button
                    type="button"
                    onClick={handleApproveAllPending}
                    disabled={bulkApproving || bulkDeleting}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-500 border border-emerald-500/30 text-xs font-heading font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    title="Approve all pending students"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{bulkApproving ? 'Approving...' : `Approve All Pending (${stats.pending})`}</span>
                  </button>
                )}
                {canManageStudents && statsSource.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDeleteAllStudents}
                    disabled={bulkDeleting}
                    className="px-3.5 py-2 rounded-xl bg-rose-600/10 hover:bg-rose-600/20 text-rose-500 border border-rose-500/30 text-xs font-heading font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    title="Delete all registered students"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{bulkDeleting ? 'Deleting...' : `Delete All (${statsSource.length})`}</span>
                  </button>
                )}
                <button
                  onClick={exportCSV}
                  className="px-3.5 py-2 rounded-xl bg-blue-600/10 hover:bg-blue-600/20 text-blue-400 border border-blue-500/30 text-xs font-heading font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
                <button
                  onClick={fetchRegistrations}
                  className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                    isDark ? 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white' : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                  title="Refresh Registry"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-blue-500' : ''}`} />
                </button>
              </div>
            </div>

            {/* Stats Row with Quick Filter Clicks */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <button
                type="button"
                onClick={() => setStatusFilter('All')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  statusFilter === 'All'
                    ? 'ring-2 ring-blue-500 bg-blue-500/10 border-blue-500/40'
                    : isDark ? 'bg-slate-900/60 border-slate-800 hover:bg-slate-800/80' : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span className="text-[10px] font-heading font-semibold text-slate-400 uppercase tracking-wider">Total</span>
                <div className="text-xl font-heading font-black text-blue-400 mt-0.5">{hasLoadedOnce ? stats.total : '…'}</div>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('Approved')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  statusFilter === 'Approved'
                    ? 'ring-2 ring-emerald-500 bg-emerald-500/10 border-emerald-500/40'
                    : isDark ? 'bg-slate-900/60 border-slate-800 hover:bg-slate-800/80' : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span className="text-[10px] font-heading font-semibold text-emerald-400 uppercase tracking-wider">Approved</span>
                <div className="text-xl font-heading font-black text-emerald-400 mt-0.5">{hasLoadedOnce ? stats.approved : '…'}</div>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('Pending')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  statusFilter === 'Pending'
                    ? 'ring-2 ring-amber-500 bg-amber-500/10 border-amber-500/40'
                    : isDark ? 'bg-slate-900/60 border-slate-800 hover:bg-slate-800/80' : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span className="text-[10px] font-heading font-semibold text-amber-400 uppercase tracking-wider">Pending (Action)</span>
                <div className="text-xl font-heading font-black text-amber-400 mt-0.5">{hasLoadedOnce ? stats.pending : '…'}</div>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('Rejected')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  statusFilter === 'Rejected'
                    ? 'ring-2 ring-rose-500 bg-rose-500/10 border-rose-500/40'
                    : isDark ? 'bg-slate-900/60 border-slate-800 hover:bg-slate-800/80' : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span className="text-[10px] font-heading font-semibold text-rose-400 uppercase tracking-wider">Rejected</span>
                <div className="text-xl font-heading font-black text-rose-400 mt-0.5">{hasLoadedOnce ? stats.rejected : '…'}</div>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('Correction_Requested')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  statusFilter === 'Correction_Requested'
                    ? 'ring-2 ring-purple-500 bg-purple-500/10 border-purple-500/40'
                    : isDark ? 'bg-slate-900/60 border-slate-800 hover:bg-slate-800/80' : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span className="text-[10px] font-heading font-semibold text-purple-400 uppercase tracking-wider">Corrections</span>
                <div className="text-xl font-heading font-black text-purple-400 mt-0.5">{hasLoadedOnce ? stats.corrections : '…'}</div>
              </button>
            </div>
          </div>

          {/* Filter and Search Bar */}
          <div className={`p-4 rounded-xl border flex flex-col sm:flex-row gap-3 items-center justify-between ${
            isDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'
          }`}>
            <form onSubmit={handleSearchSubmit} className="relative flex-1 w-full sm:w-auto">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search by student name, Student ID, Pass Ref, or Email..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`w-full pl-9 pr-4 py-2 rounded-xl text-xs border focus:outline-none ${
                  isDark ? 'bg-black/50 border-white/10 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-300 text-slate-900 focus:border-blue-500'
                }`}
              />
            </form>

            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className={`px-3 py-2 rounded-xl text-xs border focus:outline-none ${
                  isDark ? 'bg-black/50 border-white/10 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                }`}
              >
                <option value="All">All Statuses</option>
                <option value="Approved">Approved</option>
                <option value="Pending">Pending</option>
                <option value="Correction_Requested">Correction Requested</option>
                <option value="Rejected">Rejected</option>
              </select>

              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                disabled={allowedDepartmentOptions.length === 1}
                className={`px-3 py-2 rounded-xl text-xs border focus:outline-none ${
                  isDark ? 'bg-black/50 border-white/10 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                } ${allowedDepartmentOptions.length === 1 ? 'opacity-90 cursor-not-allowed' : ''}`}
              >
                {allowedDepartmentOptions.length > 1 && <option value="All">All Departments</option>}
                {allowedDepartmentOptions.map((dept) => (
                  <option key={dept} value={dept}>{dept}</option>
                ))}
              </select>

              <select
                value={semFilter}
                onChange={(e) => setSemFilter(e.target.value)}
                disabled={allowedSemesterOptions.length === 1}
                className={`px-3 py-2 rounded-xl text-xs border focus:outline-none ${
                  isDark ? 'bg-black/50 border-white/10 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                } ${allowedSemesterOptions.length === 1 ? 'opacity-90 cursor-not-allowed' : ''}`}
              >
                {allowedSemesterOptions.length > 1 && <option value="All">All Semesters</option>}
                {allowedSemesterOptions.map((sem) => (
                  <option key={sem} value={sem}>{sem}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Bulk Selection Toolbar */}
          {(canManageStudents || canApprove) && selectedForBulkDelete.length > 0 && (
            <div className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
              isDark ? 'bg-blue-950/30 border-blue-500/40 text-blue-200' : 'bg-blue-50 border-blue-300 text-blue-900'
            }`}>
              <div className="flex items-center gap-2 text-xs font-heading font-bold">
                <CheckSquare className="w-4 h-4 text-blue-500" />
                <span>{selectedForBulkDelete.length} student(s) selected</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedForBulkDelete([])}
                  disabled={bulkDeleting || bulkApproving}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  Clear Selection
                </button>
                {canApprove && (
                  <button
                    type="button"
                    onClick={handleBulkApproveSelected}
                    disabled={bulkApproving || bulkDeleting}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-heading font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{bulkApproving ? 'Approving...' : `Approve Selected (${selectedForBulkDelete.length})`}</span>
                  </button>
                )}
                {canManageStudents && (
                  <button
                    type="button"
                    onClick={handleBulkDeleteSelected}
                    disabled={bulkDeleting || bulkApproving}
                    className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-heading font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{bulkDeleting ? 'Deleting...' : `Delete Selected (${selectedForBulkDelete.length})`}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Registrations Data Table */}
          <div className={`rounded-2xl border-2 overflow-hidden shadow-lg ${isDark ? 'border-slate-800 bg-[#090f1d]' : 'border-slate-300 bg-white'}`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className={`border-b ${isDark ? 'border-slate-800 bg-black/40 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                    {(canManageStudents || canApprove) && (
                      <th className="p-3.5 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={registrations.length > 0 && registrations.every((s) => selectedForBulkDelete.includes(getBulkStudentKey(s)))}
                          onChange={handleToggleSelectAllVisible}
                          aria-label="Select all visible students"
                          className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                          title="Select / Deselect All"
                        />
                      </th>
                    )}
                    <th className="p-3.5 font-heading font-bold">Pass Reference</th>
                    <th className="p-3.5 font-heading font-bold">Student Name & ID</th>
                    <th className="p-3.5 font-heading font-bold">Institution / Campus</th>
                    <th className="p-3.5 font-heading font-bold">Program & Semester</th>
                    <th className="p-3.5 font-heading font-bold">Status</th>
                    <th className="p-3.5 font-heading font-bold text-right">Adjudication Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {registrations.length === 0 ? (
                    <tr>
                      <td colSpan={(canManageStudents || canApprove) ? 7 : 6} className="p-8 text-center text-slate-500">
                        {!hasLoadedOnce
                          ? (loadWarning || 'Loading registrations...')
                          : 'No student registrations match current filter criteria.'}
                      </td>
                    </tr>
                  ) : (
                    registrations.map((student) => {
                      const isStudentApproved = student.registrationStatus === 'Approved' || student.status === 'Verified' || student.status === 'Approved';
                      const status = isStudentApproved ? 'Approved' : (student.registrationStatus || student.status || 'Pending');
                      const hTerm = (highlightSearch || search || '').toLowerCase().trim();
                      const isHighlighted = hTerm && (
                        (student.studentId && student.studentId.toLowerCase() === hTerm) ||
                        (student.fullName && student.fullName.toLowerCase() === hTerm) ||
                        (student.id && student.id.toLowerCase() === hTerm) ||
                        (student.email && student.email.toLowerCase() === hTerm)
                      );
                      const studentKey = getBulkStudentKey(student);
                      const isBulkChecked = selectedForBulkDelete.includes(studentKey);
                      const phoneDisplay = student.phone || student.mobile || '';
                      const waUrl = getWhatsAppUrl(phoneDisplay);
                      return (
                        <tr
                          key={student.id || student.studentId}
                          className={`border-b transition-colors ${
                            isBulkChecked
                              ? isDark ? 'border-rose-500/50 bg-rose-950/25 text-white' : 'border-rose-300 bg-rose-50/70 text-slate-900'
                              : isHighlighted
                                ? isDark ? 'border-emerald-500/60 bg-emerald-500/15 text-white ring-1 ring-emerald-500/40' : 'border-emerald-500 bg-emerald-50 text-slate-900 ring-1 ring-emerald-500/50'
                                : isDark ? 'border-slate-800/80 hover:bg-white/[0.02] text-slate-200' : 'border-slate-200 hover:bg-slate-50 text-slate-900'
                          }`}
                        >
                          {(canManageStudents || canApprove) && (
                            <td className="p-3.5 text-center">
                              <input
                                type="checkbox"
                                checked={isBulkChecked}
                                onChange={() => handleToggleBulkSelect(student)}
                                aria-label={`Select ${student.fullName}`}
                                className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                              />
                            </td>
                          )}
                          <td className="p-3.5 font-mono font-black text-blue-600 dark:text-blue-400">
                            <div className="flex items-center gap-1.5">
                              <span>{student.id}</span>
                              {isHighlighted && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-heading font-black bg-emerald-600 text-white uppercase tracking-wider">
                                  Selected
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-3.5">
                            <div className={`font-heading font-black text-sm ${isDark ? 'text-white' : 'text-slate-950'}`}>{student.fullName}</div>
                            <div className={`text-xs font-mono font-bold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{student.studentId}</div>
                            {phoneDisplay && (
                              waUrl ? (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`Open WhatsApp chat with ${phoneDisplay}`}
                                  className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-bold transition-colors ${
                                    isDark
                                      ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-500/30'
                                      : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200'
                                  }`}
                                >
                                  <MessageCircle className="w-3 h-3 shrink-0" />
                                  <span>{phoneDisplay}</span>
                                </a>
                              ) : (
                                <div className={`mt-0.5 text-[11px] font-mono ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{phoneDisplay}</div>
                              )
                            )}
                          </td>
                          <td className="p-3.5">
                            <div className={`truncate max-w-[160px] font-bold ${isDark ? 'text-slate-200' : 'text-slate-900'}`}>{student.universityName || 'COMSATS Islamabad'}</div>
                            <div className={`text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{student.campus || 'Islamabad'} • {student.region || 'Federal'}</div>
                          </td>
                          <td className="p-3.5">
                            <div className={`font-bold ${isDark ? 'text-slate-200' : 'text-slate-900'}`}>{student.department || student.degreeProgram}</div>
                            <div className={`text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{student.semester}</div>
                          </td>
                          <td className="p-3.5">
                            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                              status === 'Approved'
                                ? (isDark ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-200')
                                : status === 'Pending'
                                  ? (isDark ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-amber-50 text-amber-700 border-amber-200')
                                  : status === 'Correction_Requested'
                                    ? (isDark ? 'bg-purple-500/15 text-purple-400 border-purple-500/30' : 'bg-purple-50 text-purple-700 border-purple-200')
                                    : (isDark ? 'bg-rose-500/15 text-rose-400 border-rose-500/30' : 'bg-rose-50 text-rose-700 border-rose-200')
                            }`}>
                              {status === 'Approved' && <CheckCircle2 className="w-3 h-3" />}
                              {status === 'Pending' && <Clock className="w-3 h-3" />}
                              {status === 'Rejected' && <XCircle className="w-3 h-3" />}
                              <span>{status}</span>
                            </span>
                            {student.adminNotes && (
                              <div className={`text-[10px] italic mt-0.5 truncate max-w-[120px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                                {student.adminNotes}
                              </div>
                            )}
                          </td>
                          <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              onClick={() => setViewStudent(student)}
                              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                isDark
                                  ? 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white'
                                  : 'bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900'
                              }`}
                              title="View Full Profile"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>

                            {canManageStudents && (<button
                              onClick={() => setEditStudent(student)}
                              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                isDark
                                  ? 'bg-blue-500/10 hover:bg-blue-500/20 text-blue-400'
                                  : 'bg-blue-50 hover:bg-blue-100 text-blue-600'
                              }`}
                              title="Edit Student Info"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>)}

                            {canManageStudents && (<button
                              onClick={() => handleDeleteStudent(student)}
                              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                isDark
                                  ? 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-400'
                                  : 'bg-rose-50 hover:bg-rose-100 text-rose-600'
                              }`}
                              title="Delete Student"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>)}

                            {canApprove && status !== 'Approved' && (
                              <button
                                onClick={() => handleStatusChange(student.id, 'Approved')}
                                className={`px-3 py-1 rounded-lg text-xs font-heading font-black transition-all cursor-pointer ${
                                  status === 'Pending'
                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/30 ring-2 ring-emerald-400/50 hover:scale-105'
                                    : isDark
                                      ? 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30'
                                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300'
                                }`}
                                title="Approve Student for Tournament Rounds"
                              >
                                ✓ Approve
                              </button>
                            )}

                            {canApprove && status !== 'Rejected' && (
                              <button
                                onClick={() => setActionPrompt({ id: student.id, studentName: student.fullName, action: 'Rejected', note: '' })}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-heading font-semibold border transition-colors cursor-pointer ${
                                  isDark
                                    ? 'bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border-rose-500/30'
                                    : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-300'
                                }`}
                              >
                                Reject
                              </button>
                            )}

                            {canApprove && status !== 'Correction_Requested' && (
                              <button
                                onClick={() => setActionPrompt({ id: student.id, studentName: student.fullName, action: 'Correction_Requested', note: '' })}
                                className={`px-2 py-1 rounded-lg text-[10px] font-heading font-semibold border transition-colors cursor-pointer ${
                                  isDark
                                    ? 'bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border-purple-500/30'
                                    : 'bg-purple-50 hover:bg-purple-100 text-purple-700 border-purple-300'
                                }`}
                              >
                                Correction
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 2: SEMESTER COHORTS & PROGRESSION VIEW               */}
      {/* ======================================================== */}
      {activeTab === 'cohorts' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold text-indigo-400 bg-indigo-500/10 border border-indigo-500/20 mb-2">
                <GraduationCap className="w-3.5 h-3.5 text-indigo-400" />
                <span>Academic Semester Progression Engine</span>
              </div>
              <h3 className={`text-xl font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                Semester Cohorts & Student Transition History
              </h3>
              <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-600'} mt-0.5`}>
                Track students passing from one semester to the next, inspect previous vs next cohort details, and promote cohorts.
              </p>
            </div>

            <button
              onClick={fetchCohorts}
              className={`p-2 rounded-xl border transition-colors cursor-pointer self-start sm:self-auto ${
                isDark ? 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white' : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
              }`}
              title="Refresh Cohorts"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-indigo-500' : ''}`} />
            </button>
          </div>

          {/* Semester Cohort Badges Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <button
              onClick={() => setSelectedSemester('All')}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                selectedSemester === 'All'
                  ? 'border-indigo-500 bg-indigo-500/15 shadow-md shadow-indigo-500/20'
                  : isDark ? 'border-slate-800 bg-slate-900/60 hover:border-slate-700' : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <span className="text-[10px] font-heading font-bold uppercase tracking-wider text-slate-400">All Students</span>
              <div className="text-xl font-heading font-black text-indigo-400 mt-0.5">{registrations.length}</div>
              <span className="text-[10px] text-slate-500">Master Roster</span>
            </button>

            {cohortsData.map((cohort) => {
              const isSelected = selectedSemester === cohort.semester;
              return (
                <button
                  key={cohort.semester}
                  onClick={() => setSelectedSemester(cohort.semester)}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'border-indigo-500 bg-indigo-500/15 shadow-md shadow-indigo-500/20'
                      : isDark ? 'border-slate-800 bg-slate-900/60 hover:border-slate-700' : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <span className={`text-[10px] font-heading font-bold uppercase tracking-wider truncate block ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    {cohort.semester}
                  </span>
                  <div className={`text-xl font-heading font-black mt-0.5 ${isDark ? 'text-white' : 'text-slate-950'}`}>{cohort.count}</div>
                  <span className={`text-[10px] font-medium ${isDark ? 'text-slate-500' : 'text-slate-600'}`}>Active Students</span>
                </button>
              );
            })}
          </div>

          {/* Promotion Control Toolbar */}
          <div className={`p-4 rounded-xl border flex flex-col md:flex-row gap-4 items-center justify-between ${
            isDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'
          }`}>
            <div className="flex items-center gap-3 w-full md:w-auto">
              <span className={`text-xs font-heading font-black ${isDark ? 'text-slate-200' : 'text-slate-900'}`}>
                Selected for Promotion:
              </span>
              <span className={`px-3 py-1 rounded-full text-xs font-mono font-black border shadow-sm ${
                isDark ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40' : 'bg-indigo-100 text-indigo-900 border-indigo-300'
              }`}>
                {selectedStudentsForPromotion.length} students
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
              <div className="flex items-center gap-2">
                <span className={`text-xs font-bold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>Promote to:</span>
                <select
                  value={targetSemester}
                  onChange={(e) => setTargetSemester(e.target.value)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border focus:outline-none ${
                    isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900 shadow-sm'
                  }`}
                >
                  <option value="7th Semester">7th Semester</option>
                  <option value="8th Semester">8th Semester</option>
                </select>
              </div>

              <button
                onClick={handlePromoteCohort}
                disabled={promotionLoading || selectedStudentsForPromotion.length === 0}
                className={`px-4 py-2 rounded-xl text-xs font-heading font-black flex items-center gap-2 transition-all cursor-pointer ${
                  selectedStudentsForPromotion.length > 0 && !promotionLoading
                    ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/30'
                    : isDark ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700' : 'bg-slate-200 text-slate-500 cursor-not-allowed border border-slate-300'
                }`}
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>{promotionLoading ? 'Promoting...' : `Advance to ${targetSemester}`}</span>
              </button>
            </div>
          </div>

          {/* Student Roster & Semester Progression Details */}
          {(() => {
            const displayedStudents = selectedSemester === 'All'
              ? registrations
              : (cohortsData.find(c => c.semester === selectedSemester)?.students || []);

            return (
              <div className={`rounded-2xl border-2 overflow-hidden shadow-lg transition-all ${
                isDark ? 'border-slate-800 bg-[#090f1d]' : 'border-slate-300 bg-white'
              }`}>
                <div className={`p-4 border-b flex items-center justify-between ${
                  isDark ? 'border-slate-800 bg-slate-900/90 text-white' : 'border-slate-200 bg-slate-100 text-slate-900'
                }`}>
                  <div className="flex items-center gap-2.5">
                    <button
                      onClick={() => handleSelectAllInSemester(displayedStudents)}
                      className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                        isDark ? 'text-slate-300 hover:text-white hover:bg-slate-800' : 'text-slate-700 hover:text-slate-950 hover:bg-slate-200'
                      }`}
                      title="Select / Unselect All in this View"
                    >
                      {displayedStudents.length > 0 && displayedStudents.every(s => selectedStudentsForPromotion.includes(s.id)) ? (
                        <CheckSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                    <span className={`font-heading font-black text-sm ${isDark ? 'text-white' : 'text-slate-950'}`}>
                      {selectedSemester === 'All' ? 'All Registered Students' : `${selectedSemester} Cohort`} ({displayedStudents.length})
                    </span>
                  </div>
                  <span className={`text-xs font-mono font-bold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    Check students to advance them to the next academic cycle
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead>
                      <tr className={`border-b-2 ${
                        isDark ? 'border-slate-800 bg-slate-950 text-slate-200' : 'border-slate-300 bg-slate-200/90 text-slate-950'
                      }`}>
                        <th className="p-4 w-12 text-center font-heading font-black text-sm">Select</th>
                        <th className="p-4 font-heading font-black text-sm">Student Name & ID</th>
                        <th className="p-4 font-heading font-black text-sm">Department / Program</th>
                        <th className="p-4 font-heading font-black text-sm">Current Semester</th>
                        <th className="p-4 font-heading font-black text-sm">Semester Progression History</th>
                        <th className="p-4 font-heading font-black text-sm text-right">Quick Action</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y-2 ${isDark ? 'divide-slate-800' : 'divide-slate-200'}`}>
                      {displayedStudents.length === 0 ? (
                        <tr>
                          <td colSpan={6} className={`p-10 text-center font-black text-base ${isDark ? 'text-slate-300' : 'text-slate-800'}`}>
                            No students currently recorded in {selectedSemester}.
                          </td>
                        </tr>
                      ) : (
                        displayedStudents.map((s) => {
                          const isChecked = selectedStudentsForPromotion.includes(s.id);
                          const history = s.semesterHistory || [];
                          return (
                            <tr
                              key={s.id}
                              className={`border-b transition-colors ${
                                isChecked
                                  ? isDark ? 'bg-indigo-950/60 border-indigo-500/40' : 'bg-indigo-100/90 border-indigo-300'
                                  : isDark ? 'border-slate-800/80 hover:bg-slate-900/60' : 'border-slate-200 hover:bg-slate-100/80'
                              }`}
                            >
                              <td className="p-4 text-center">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => handleToggleSelectStudent(s.id)}
                                  className="w-5 h-5 rounded accent-indigo-600 cursor-pointer"
                                />
                              </td>
                              <td className="p-4">
                                <div className={`font-heading font-black text-base tracking-tight ${isDark ? 'text-white' : 'text-slate-950'}`}>
                                  {s.fullName}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                  <span className={`px-2 py-0.5 rounded font-mono font-black text-xs border ${
                                    isDark ? 'bg-indigo-950/80 text-indigo-300 border-indigo-700' : 'bg-indigo-50 text-indigo-900 border-indigo-300 font-black'
                                  }`}>
                                    {s.studentId}
                                  </span>
                                  <span className={`text-xs font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                                    • {s.email}
                                  </span>
                                  {Boolean(s.isOnline || (s.lastLoginAt && (new Date() - new Date(s.lastLoginAt)) < 5 * 60 * 1000)) ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 animate-pulse">
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
                                      Online Now
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400">
                                      {s.lastLoginAt ? `Last active: ${new Date(s.lastLoginAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Offline'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-4">
                                <div className={`font-black text-sm ${isDark ? 'text-slate-100' : 'text-slate-950'}`}>
                                  {s.department || s.degreeProgram || 'Computer Science'}
                                </div>
                                <div className={`text-xs font-bold mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                  {s.campus || 'Islamabad Campus'}
                                </div>
                              </td>
                              <td className="p-4">
                                <span className={`inline-block px-3.5 py-1.5 rounded-xl text-xs font-mono font-black border shadow-sm ${
                                  isDark
                                    ? 'bg-indigo-600/30 text-indigo-200 border-indigo-500'
                                    : 'bg-indigo-600 text-white border-indigo-700 font-black'
                                }`}>
                                  {s.semester || 'Unassigned'}
                                </span>
                              </td>
                              <td className="p-4">
                                {history.length === 0 ? (
                                  <span className={`text-sm font-bold ${isDark ? 'text-slate-300' : 'text-slate-800'}`}>
                                    Initial enrollment in <strong className={`font-black underline ${isDark ? 'text-white' : 'text-slate-950'}`}>{s.semester || '1st Semester'}</strong>
                                  </span>
                                ) : (
                                  <div className="space-y-1.5">
                                    {history.map((h, hIdx) => (
                                      <div key={hIdx} className={`flex items-center gap-2 text-xs font-mono font-black ${isDark ? 'text-slate-200' : 'text-slate-950'}`}>
                                        <History className={`w-4 h-4 shrink-0 ${isDark ? 'text-indigo-400' : 'text-indigo-700'}`} />
                                        <span>{h.fromSemester}</span>
                                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                        <span className={`font-black px-1.5 py-0.5 rounded ${isDark ? 'bg-indigo-950 text-indigo-300' : 'bg-indigo-100 text-indigo-950'}`}>
                                          {h.toSemester}
                                        </span>
                                        <span className={`text-[11px] font-bold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                          ({new Date(h.promotedAt).toLocaleDateString()})
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="p-4 text-right">
                                <button
                                  onClick={async () => {
                                    const next = targetSemester;
                                    const res = await apiPromoteStudentSemester([s.id], next);
                                    if (res.success) {
                                      setStatusMessage({ text: `${s.fullName} promoted to ${next}!`, isError: false });
                                      fetchCohorts();
                                      fetchRegistrations();
                                    }
                                  }}
                                  className={`px-4 py-2 rounded-xl text-xs font-heading font-black transition-all cursor-pointer shadow-md ${
                                    isDark
                                      ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/30'
                                      : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-600/40'
                                  }`}
                                >
                                  Advance to {targetSemester}
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 3: AUTOMATED EMAIL NOTIFICATION OUTBOX              */}
      {/* ======================================================== */}
      {activeTab === 'outbox' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 mb-2">
                <Send className="w-3.5 h-3.5 text-emerald-400" />
                <span>Automated Email Notification System</span>
              </div>
              <h3 className={`text-xl font-heading font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                Dispatched Student Notification Outbox
              </h3>
              <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-600'} mt-0.5`}>
                Official test dates, reporting times, pass references, and venue instructions auto-delivered to each student's email upon registration.
              </p>
            </div>

            <button
              onClick={fetchOutbox}
              className={`p-2 rounded-xl border transition-colors cursor-pointer self-start sm:self-auto ${
                isDark ? 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white' : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
              }`}
              title="Refresh Outbox"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-500' : ''}`} />
            </button>
          </div>

          {/* Outbox Metrics Banner */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className={`p-4 rounded-xl border ${isDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
              <div className="flex items-center gap-2 text-slate-400 text-xs font-heading font-semibold">
                <Send className="w-4 h-4 text-emerald-400" />
                <span>Total Dispatched Letters</span>
              </div>
              <div className="text-2xl font-heading font-black text-white mt-1">
                {outboxEmails.length}
              </div>
              <span className="text-[10px] text-emerald-400 font-mono">100% Automated Instant Dispatch</span>
            </div>

            <div className={`p-4 rounded-xl border ${isDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
              <div className="flex items-center gap-2 text-slate-400 text-xs font-heading font-semibold">
                <Calendar className="w-4 h-4 text-blue-400" />
                <span>Official Test Date</span>
              </div>
              <div className="text-base font-heading font-bold text-white mt-1">
                November 12, 2026
              </div>
              <span className="text-[10px] text-slate-400 font-mono">Reporting: 08:50 AM PST</span>
            </div>

            <div className={`p-4 rounded-xl border ${isDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
              <div className="flex items-center gap-2 text-slate-400 text-xs font-heading font-semibold">
                <MapPin className="w-4 h-4 text-amber-400" />
                <span>Designated Examination Venue</span>
              </div>
              <div className="text-base font-heading font-bold text-white mt-1 truncate">
                COMSATS Main Auditorium & Lab Complex
              </div>
              <span className="text-[10px] text-amber-300 font-mono">Full Physical & Network Proctoring</span>
            </div>
          </div>

          {/* Outbox Table */}
          <div className={`rounded-xl border overflow-hidden ${isDark ? 'border-slate-800 bg-[#090f1d]' : 'border-slate-200 bg-white'}`}>
            <div className="p-4 border-b flex items-center justify-between border-white/5 bg-black/40">
              <div className="flex items-center gap-2">
                <Inbox className="w-4 h-4 text-emerald-400" />
                <span className="font-heading font-bold text-white text-xs">
                  Automated Outbox Log ({outboxEmails.length} notifications)
                </span>
              </div>
              <span className="text-[11px] text-slate-400 font-mono">
                Auto-triggered upon student portal registration
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className={`border-b ${isDark ? 'border-slate-800 bg-black/20 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                    <th className="p-3.5 font-heading font-bold">Recipient Student</th>
                    <th className="p-3.5 font-heading font-bold">Email Subject</th>
                    <th className="p-3.5 font-heading font-bold">Scheduled Test Details</th>
                    <th className="p-3.5 font-heading font-bold">Status</th>
                    <th className="p-3.5 font-heading font-bold">Dispatch Timestamp</th>
                    <th className="p-3.5 font-heading font-bold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {outboxEmails.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-500">
                        No automated outbox emails recorded yet. New student registrations will automatically log notifications here.
                      </td>
                    </tr>
                  ) : (
                    outboxEmails.map((email) => (
                      <tr key={email.id} className={`border-b transition-colors ${isDark ? 'border-slate-800 hover:bg-white/[0.02]' : 'border-slate-200 hover:bg-slate-50'}`}>
                        <td className="p-3.5">
                          <div className={`font-heading font-black text-sm ${isDark ? 'text-white' : 'text-slate-950'}`}>{email.recipientName || 'Student Participant'}</div>
                          <div className={`text-xs font-mono font-bold ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>{email.to}</div>
                        </td>
                        <td className={`p-3.5 font-bold text-xs ${isDark ? 'text-slate-200' : 'text-slate-900'}`}>
                          {email.subject}
                        </td>
                        <td className="p-3.5">
                          <div className={`font-mono font-bold text-xs ${isDark ? 'text-blue-300' : 'text-blue-700'}`}>{email.testDate || 'Nov 12, 2026'} • {email.reportingTime || '08:50 AM PST'}</div>
                          <div className={`text-[11px] font-medium truncate max-w-[200px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{email.venue || 'COMSATS Main Auditorium'}</div>
                        </td>
                        <td className="p-3.5">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{email.status || 'Delivered'}</span>
                          </span>
                        </td>
                        <td className="p-3.5 font-mono text-[11px] text-slate-400">
                          {email.sentAt ? new Date(email.sentAt).toLocaleString() : 'Just now'}
                        </td>
                        <td className="p-3.5 text-right">
                          <button
                            onClick={() => setViewEmail(email)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-heading font-bold flex items-center gap-1.5 ml-auto transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View Letter</span>
                          </button>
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

      {/* VIEW EMAIL PREVIEW MODAL */}
      {viewEmail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0b1020] border border-emerald-500/40 p-6 sm:p-7 max-w-xl w-full rounded-2xl shadow-2xl relative space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-2">
                <Mail className="w-5 h-5 text-emerald-400" />
                <h4 className="font-heading font-bold text-white text-base">Official Automated Notification Letter</h4>
              </div>
              <button onClick={() => setViewEmail(null)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>

            <div className="p-4 rounded-xl bg-black/60 border border-white/10 space-y-3 text-xs">
              <div className="flex justify-between border-b border-white/10 pb-2">
                <span className="text-slate-400">To:</span>
                <span className="font-mono text-emerald-300 font-bold">{viewEmail.to}</span>
              </div>
              <div className="flex justify-between border-b border-white/10 pb-2">
                <span className="text-slate-400">Subject:</span>
                <span className="text-white font-bold">{viewEmail.subject}</span>
              </div>
              <div className="flex justify-between border-b border-white/10 pb-2">
                <span className="text-slate-400">Test Schedule:</span>
                <span className="text-blue-300 font-mono font-bold">{viewEmail.testDate || 'Nov 12, 2026'} at {viewEmail.reportingTime || '08:50 AM PST'}</span>
              </div>
              <div className="flex justify-between border-b border-white/10 pb-2">
                <span className="text-slate-400">Venue:</span>
                <span className="text-white">{viewEmail.venue || 'COMSATS Main Auditorium & Lab Complex'}</span>
              </div>

              <div className="p-4 rounded-lg bg-slate-900 border border-emerald-500/20 text-slate-200 text-xs leading-relaxed whitespace-pre-line font-sans">
                {viewEmail.body || (
                  `Dear Candidate,

Your official registration for Battle of Brains 2026 is confirmed.
Admit Pass Reference: ${viewEmail.admitReference || 'CONFIRMED'}
Examination Date: ${viewEmail.testDate || 'November 12, 2026'}
Reporting Time: ${viewEmail.reportingTime || '08:50 AM PST Sharp'}
Venue: ${viewEmail.venue || 'COMSATS Main Auditorium & Lab Complex'}

Please ensure you bring your original university student ID card. 
Any unauthorized screen opening, background application, or tab switching during the test will trigger an automated high-decibel proctor siren on the admin console and result in instant disqualification.

Best regards,
Battle of Brains 2026 Examination Committee
COMSATS University Islamabad`
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => setViewEmail(null)}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-heading font-bold"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VIEW FULL PROFILE MODAL */}
      {viewStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0b1020] border border-blue-500/40 p-6 sm:p-7 max-w-lg w-full rounded-2xl shadow-2xl relative space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-2">
                <IdCard className="w-5 h-5 text-blue-400" />
                <h4 className="font-heading font-bold text-white text-base">Complete Contestant Profile</h4>
              </div>
              <button onClick={() => setViewStudent(null)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>

            <div className="bg-black/50 border border-white/10 rounded-xl p-4 text-xs space-y-2.5 text-slate-300">
              <div className="flex justify-between border-b border-white/5 pb-1.5">
                <span className="text-slate-400">Pass Reference:</span>
                <span className="font-mono font-bold text-blue-400">{viewStudent.id}</span>
              </div>
              <div className="flex justify-between border-b border-white/5 pb-1.5">
                <span className="text-slate-400">Full Name:</span>
                <strong className="text-white">{viewStudent.fullName}</strong>
              </div>
              <div className="flex justify-between border-b border-white/5 pb-1.5">
                <span className="text-slate-400">Student ID:</span>
                <strong className="font-mono text-white">{viewStudent.studentId}</strong>
              </div>
              <div className="flex justify-between border-b border-white/5 pb-1.5">
                <span className="text-slate-400">University / Institution:</span>
                <span>{viewStudent.universityName || 'COMSATS University'}</span>
              </div>
              <div className="flex justify-between border-b border-white/5 pb-1.5">
                <span className="text-slate-400">Campus & Region:</span>
                <span>{viewStudent.campus} • {viewStudent.region}</span>
              </div>
              <div className="flex justify-between border-b border-white/5 pb-1.5">
                <span className="text-slate-400">Official Email:</span>
                <span className="font-mono text-[11px]">{viewStudent.email}</span>
              </div>
              <div className="flex justify-between items-center border-b border-white/5 pb-1.5">
                <span className="text-slate-400">Contact Number:</span>
                {(() => {
                  const phoneVal = viewStudent.phone || viewStudent.mobile || '';
                  const waUrl = getWhatsAppUrl(phoneVal);
                  return waUrl ? (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Chat on WhatsApp (${phoneVal})`}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-mono text-[11px] font-bold transition-colors"
                    >
                      <MessageCircle className="w-3 h-3" />
                      <span>{phoneVal}</span>
                    </a>
                  ) : (
                    <span className="font-mono text-[11px]">{phoneVal || 'N/A'}</span>
                  );
                })()}
              </div>
              <div className="flex justify-between border-b border-white/5 pb-1.5">
                <span className="text-slate-400">Degree & Semester:</span>
                <span>{viewStudent.department || viewStudent.degreeProgram} ({viewStudent.semester})</span>
              </div>
              <div className="flex justify-between border-b border-white/5 pb-1.5">
                <span className="text-slate-400">Registration Status:</span>
                <strong className={
                  (viewStudent.registrationStatus || viewStudent.status || 'Pending') === 'Approved' ? 'text-emerald-400' :
                  (viewStudent.registrationStatus || viewStudent.status) === 'Rejected' ? 'text-rose-400' : 'text-amber-400'
                }>{viewStudent.registrationStatus || viewStudent.status || 'Pending'}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Enrolled Timestamp:</span>
                <span>{viewStudent.registeredAt ? new Date(viewStudent.registeredAt).toLocaleString() : 'N/A'}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/10 flex-wrap">
              {canManageStudents && (
                <button
                  type="button"
                  onClick={() => {
                    const st = viewStudent;
                    setViewStudent(null);
                    openResetPasswordModal(st);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs font-bold border border-amber-500/30 flex items-center gap-1.5 cursor-pointer mr-auto"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Reset Password</span>
                </button>
              )}
              {canApprove && (viewStudent.registrationStatus || viewStudent.status || 'Pending') !== 'Approved' && (
                <button
                  type="button"
                  onClick={() => {
                    handleStatusChange(viewStudent.id, 'Approved');
                    setViewStudent(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-md shadow-emerald-600/30 cursor-pointer"
                >
                  ✓ Approve Candidate
                </button>
              )}
              {canApprove && (viewStudent.registrationStatus || viewStudent.status) !== 'Rejected' && (
                <button
                  type="button"
                  onClick={() => {
                    setActionPrompt({ id: viewStudent.id, studentName: viewStudent.fullName, action: 'Rejected', note: '' });
                    setViewStudent(null);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 text-xs font-bold border border-rose-500/30 cursor-pointer"
                >
                  Reject
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewStudent(null)}
                className="px-4 py-2 rounded-xl bg-white/10 text-slate-300 text-xs font-semibold hover:bg-white/20 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT STUDENT INFO MODAL */}
      {editStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0b1020] border border-blue-500/40 p-6 sm:p-7 max-w-md w-full rounded-2xl shadow-2xl relative space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <h4 className="font-heading font-bold text-white text-base">Edit Permitted Student Info</h4>
              <button onClick={() => setEditStudent(null)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-300 mb-1">Full Name</label>
                <input
                  type="text"
                  value={editStudent.fullName}
                  onChange={(e) => setEditStudent({ ...editStudent, fullName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Contact Phone</label>
                <input
                  type="text"
                  value={editStudent.phone}
                  onChange={(e) => setEditStudent({ ...editStudent, phone: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Academic Department / Program</label>
                <select
                  value={editStudent.department}
                  onChange={(e) => setEditStudent({ ...editStudent, department: e.target.value, degreeProgram: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white"
                >
                  {[...new Set([...allowedDepartmentOptions, editStudent.department].filter(Boolean))].map((d) => (
                    <option key={d} value={d} className="bg-slate-900 text-white">{d}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-300 mb-1">Semester</label>
                <select
                  value={editStudent.semester}
                  onChange={(e) => setEditStudent({ ...editStudent, semester: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white"
                >
                  {[...new Set([...allowedSemesterOptions, editStudent.semester].filter(Boolean))].map((sem) => (
                    <option key={sem} value={sem} className="bg-slate-900 text-white">{sem}</option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2.5 pt-3">
                <button
                  type="button"
                  onClick={() => setEditStudent(null)}
                  className="px-4 py-2 rounded-xl bg-white/10 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#2563eb] text-white text-xs font-heading font-bold hover:bg-blue-600 flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* DELETE STUDENT MODAL (step 2 of the delete flow)                 */}
      {/* ================================================================ */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0b1020] border-2 border-rose-500/50 p-6 sm:p-7 max-w-md w-full rounded-2xl shadow-2xl relative space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <h4 className="font-heading font-bold text-white text-base flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-rose-400" />
                Delete Student Permanently
              </h4>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleteTarget.deleting}
                className="text-slate-400 hover:text-white disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-1">
              <p className="text-sm font-bold text-white">{deleteTarget.student.fullName}</p>
              <p className="text-[11px] font-mono text-slate-300">
                {deleteTarget.student.studentId || '—'} • {deleteTarget.student.id || '—'}
              </p>
              <p className="text-[11px] font-mono text-slate-400">
                {deleteTarget.student.degreeProgram || deleteTarget.student.department || '—'} • {deleteTarget.student.semester || '—'}
              </p>
              <p className="text-[11px] font-mono text-slate-400">{deleteTarget.student.email || '—'}</p>
            </div>

            <ul className="text-[11px] text-rose-200/90 space-y-1 list-disc pl-4">
              <li>Removed from the admin registry, Supabase and the public site.</li>
              <li>Their login, notifications and pending approval stop working.</li>
              <li>This cannot be undone (only a single-slot "Delete All" backup is kept).</li>
            </ul>

            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1.5">
                Type <span className="font-mono text-rose-300">DELETE</span> to confirm:
              </label>
              <input
                type="text"
                autoFocus
                value={deleteTarget.confirmText}
                onChange={(e) => setDeleteTarget({ ...deleteTarget, confirmText: e.target.value, error: '' })}
                onKeyDown={(e) => { if (e.key === 'Enter') confirmDeleteStudent(); }}
                placeholder="DELETE"
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/50 border border-white/15 text-white text-sm font-mono tracking-widest focus:outline-none focus:border-rose-500"
              />
            </div>

            {deleteTarget.error && (
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[11px] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{deleteTarget.error}</span>
              </div>
            )}

            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleteTarget.deleting}
                className="px-4 py-2 rounded-xl bg-white/10 text-slate-300 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteStudent}
                disabled={deleteTarget.deleting || String(deleteTarget.confirmText || '').trim().toUpperCase() !== 'DELETE'}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-heading font-bold flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deleteTarget.deleting ? 'Deleting...' : 'Delete Permanently'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ACTION REASON / NOTE PROMPT MODAL (Reject or Request Correction) */}
      {actionPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0b1020] border border-blue-500/40 p-6 sm:p-7 max-w-md w-full rounded-2xl shadow-2xl relative space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <h4 className="font-heading font-bold text-white text-base">
                {actionPrompt.action === 'Rejected' ? 'Reject Registration' : 'Request Correction'}
              </h4>
              <button onClick={() => setActionPrompt(null)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>

            <p className="text-xs text-slate-300">
              Please enter the official reason or instruction for student <strong className="text-white">{actionPrompt.studentName}</strong>.
              This text is shown to the student in a popup:
            </p>

            <textarea
              rows={3}
              placeholder="e.g. Invalid Student ID provided or duplicate email address..."
              value={actionPrompt.note}
              onChange={(e) => setActionPrompt({ ...actionPrompt, note: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/50 border border-white/15 text-white text-xs focus:outline-none focus:border-blue-500"
            />

            <div className={`p-3 rounded-xl border text-[11px] leading-relaxed ${
              actionPrompt.action === 'Rejected'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                : 'bg-purple-500/10 border-purple-500/30 text-purple-200'
            }`}>
              <strong className="block mb-0.5">
                {actionPrompt.action === 'Rejected' ? 'What happens on rejection:' : 'What happens on correction request:'}
              </strong>
              The student is removed from the Student Portal. On the registration page (and on refresh) they get a
              popup "{actionPrompt.action === 'Rejected' ? 'Your registration was rejected' : 'Please correct your details'}"
              with this reason, plus a <strong>Register Again</strong> button. Re-registering replaces the old record
              with a fresh Pending one (same Registration ID is allowed) and appears again in your pending list.
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setActionPrompt(null)}
                className="px-4 py-2 rounded-xl bg-white/10 text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleStatusChange(actionPrompt.id, actionPrompt.action, actionPrompt.note)}
                className={`px-5 py-2 rounded-xl text-white text-xs font-heading font-bold transition-colors ${
                  actionPrompt.action === 'Rejected' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-purple-600 hover:bg-purple-500'
                }`}
              >
                Confirm {actionPrompt.action === 'Rejected' ? 'Rejection' : 'Correction'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADMIN RESET STUDENT PASSWORD MODAL (No old password required) */}
      {resetPassModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className={`p-6 sm:p-7 max-w-md w-full rounded-2xl border shadow-2xl relative space-y-4 ${
            isDark ? 'bg-[#0b1020] border-amber-500/40 text-white' : 'bg-white border-slate-200 text-slate-900'
          }`}>
            <div className={`flex items-center justify-between pb-3 border-b ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-500 flex items-center justify-center">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-heading font-bold text-sm">Reset Student Password</h4>
                  <p className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Create a new password directly (no old password needed)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResetPassModal(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className={`p-3 rounded-xl border text-xs space-y-0.5 ${
              isDark ? 'bg-slate-900/80 border-slate-800' : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="font-bold">{resetPassModal.student.fullName}</div>
              <div className={`font-mono text-[11px] ${isDark ? 'text-blue-400' : 'text-blue-600'}`}>
                {resetPassModal.student.studentId} • {resetPassModal.student.email}
              </div>
            </div>

            <form onSubmit={handleConfirmResetStudentPassword} className="space-y-3.5 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-bold">New Password (min 6 chars)</label>
                  <button
                    type="button"
                    onClick={generateTempStudentPassword}
                    className="text-[11px] font-bold text-blue-500 hover:underline cursor-pointer"
                  >
                    Generate Password
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={resetPassModal.showPass ? 'text' : 'password'}
                    value={resetPassModal.newPassword}
                    onChange={(e) => setResetPassModal((p) => ({ ...p, newPassword: e.target.value, error: '', success: '', copied: false }))}
                    placeholder="e.g. BOB-123456"
                    minLength={6}
                    required
                    className={`w-full pl-3.5 pr-20 py-2.5 rounded-xl border text-sm font-mono focus:outline-none ${
                      isDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    {resetPassModal.newPassword && (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(resetPassModal.newPassword);
                          setResetPassModal((p) => ({ ...p, copied: true }));
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-blue-500 cursor-pointer"
                        title="Copy password"
                      >
                        {resetPassModal.copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setResetPassModal((p) => ({ ...p, showPass: !p.showPass }))}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-blue-500 cursor-pointer"
                      title={resetPassModal.showPass ? 'Hide' : 'Show'}
                    >
                      {resetPassModal.showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              {resetPassModal.error && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 font-semibold">
                  {resetPassModal.error}
                </div>
              )}

              {resetPassModal.success && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 font-semibold space-y-1">
                  <div>{resetPassModal.success}</div>
                  <div className="font-mono text-xs select-all">Password: {resetPassModal.newPassword}</div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetPassModal(null)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                    isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={resetPassModal.saving}
                  className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-xs font-heading font-bold cursor-pointer shadow-md"
                >
                  {resetPassModal.saving ? 'Saving...' : 'Set New Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
