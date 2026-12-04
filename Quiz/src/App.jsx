import React, { useState, useEffect } from 'react';
import Navbar from './components/Navbar';
import NetworkStatusBanner from './components/NetworkStatusBanner';
import Hero from './components/Hero';
import CountdownTimer from './components/CountdownTimer';
import About from './components/About';
import Subjects from './components/Subjects';
import Registration from './components/Registration';
import StudentPortal from './components/StudentPortal';
import AdminPanel from './components/AdminPanel';
import UnifiedLoginModal from './components/UnifiedLoginModal';
import Contact from './components/Contact';
import Footer from './components/Footer';
import { 
  getStoredDetails, 
  getStoredSubjects, 
  getStoredRounds, 
  getStoredRules, 
  getStoredParticipants,
  getStoredTheme,
  setStoredTheme,
  getAdminAuth,
  getLoggedInStudent
} from './utils/storage';
import { apiGetCompetition, apiGetMe, apiGetParticipants } from './utils/api';
import { LogIn } from 'lucide-react';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('Portal ErrorBoundary caught error:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-slate-950/95 backdrop-blur-md text-white font-sans animate-fadeIn">
          <div className="max-w-md w-full p-8 rounded-3xl bg-slate-900 border-2 border-rose-500/40 text-center space-y-4 shadow-2xl">
            <div className="w-14 h-14 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto text-2xl font-bold">
              ⚠️
            </div>
            <h2 className="text-xl font-heading font-black text-white">Portal Reload Required</h2>
            <p className="text-xs text-slate-300 font-medium leading-relaxed">
              {this.state.error?.message || 'An unexpected rendering error occurred while loading this section.'}
            </p>
            <div className="flex gap-3 justify-center pt-3">
              <button
                type="button"
                onClick={() => { this.setState({ hasError: false }); window.location.reload(); }}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer transition shadow-lg"
              >
                Reload Page
              </button>
              <button
                type="button"
                onClick={() => { this.setState({ hasError: false }); window.location.hash = ''; }}
                className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer transition border border-slate-700"
              >
                Return to Website
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [isAdminOpen, setIsAdminOpen] = useState(() => window.location.hash === '#admin' && getAdminAuth());
  const [isStudentPortalOpen, setIsStudentPortalOpen] = useState(() => window.location.hash === '#student' && Boolean(getLoggedInStudent()));
  const [isLoginOpen, setIsLoginOpen] = useState(() => {
    const h = window.location.hash;
    if (h === '#login') return true;
    if (h === '#admin' && !getAdminAuth()) return true;
    if (h === '#student' && !getLoggedInStudent()) return true;
    return false;
  });
  const [loginContext, setLoginContext] = useState(() => (window.location.hash === '#admin' ? 'admin' : 'student'));
  const [theme, setTheme] = useState(() => getStoredTheme());

  // Dynamic application state managed by Admin Panel
  const [details, setDetails] = useState(() => getStoredDetails());
  const [subjects, setSubjects] = useState(() => getStoredSubjects());
  const [rounds, setRounds] = useState(() => getStoredRounds());
  const [rules, setRules] = useState(() => getStoredRules());
  const [participants, setParticipants] = useState(() => getStoredParticipants());
  const [liveQuizLock, setLiveQuizLock] = useState({ active: false, manual: false, title: '' });

  // Synchronize with Central Server Database (Multi-user real-time support, paused when inside portals or hidden)
  useEffect(() => {
    let isMounted = true;
    let fetchInFlight = false;
    const fetchCentralData = async () => {
      if (fetchInFlight || document.hidden || isAdminOpen || isStudentPortalOpen) return;
      fetchInFlight = true;
      try {
        const [compData, candidates] = await Promise.all([
          apiGetCompetition(),
          apiGetParticipants(),
        ]);
        if (!isMounted) return;
        if (compData) {
          if (compData.details) setDetails(compData.details);
          if (compData.subjects) setSubjects(compData.subjects);
          if (compData.rounds) setRounds(compData.rounds);
          if (compData.rules) setRules(compData.rules);
          const isManual = Boolean(compData.studentReadOnlyMode || compData.details?.studentReadOnlyMode);
          const hasLive = Boolean(compData.hasLiveQuiz);
          setLiveQuizLock({
            active: Boolean(compData.isReadOnly || isManual || hasLive),
            manual: isManual,
            title: compData.liveQuizTitle || '',
          });
        }
        if (candidates && Array.isArray(candidates)) {
          setParticipants(candidates);
        }
      } catch {} finally {
        fetchInFlight = false;
      }
    };

    fetchCentralData();
    const interval = setInterval(fetchCentralData, 30000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [isAdminOpen, isStudentPortalOpen]);

  // Smooth-scroll directly to Registration section when redirected to #register
  useEffect(() => {
    if (window.location.hash === '#register') {
      const t = setTimeout(() => {
        document.getElementById('register')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 250);
      return () => clearTimeout(t);
    }
    return undefined;
  }, []);

  useEffect(() => {
    const handleHashChange = () => {
      if (window.location.hash === '#login') {
        setLoginContext('student');
        setIsLoginOpen(true);
      } else if (window.location.hash === '#admin') {
        setLoginContext('admin');
        if (getAdminAuth()) setIsAdminOpen(true);
        else setIsLoginOpen(true);
      } else if (window.location.hash === '#student') {
        setLoginContext('student');
        if (getLoggedInStudent()) setIsStudentPortalOpen(true);
        else setIsLoginOpen(true);
      }
    };

    const handleAdminKey = (e) => {
      // Shortcut: Ctrl+Shift+A or Alt+A opens Portal / Unified Login
      if ((e.ctrlKey && e.shiftKey && (e.key === 'A' || e.key === 'a')) || (e.altKey && (e.key === 'A' || e.key === 'a'))) {
        e.preventDefault();
        if (getAdminAuth()) {
          setIsAdminOpen((prev) => !prev);
        } else {
          setIsLoginOpen((prev) => !prev);
        }
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('keydown', handleAdminKey);
    const onAdminSessionExpired = () => {
      // Keep AdminPanel open on its login screen so the user sees why they were logged out
      setIsAdminOpen(true);
    };
    const onStudentSessionExpired = () => {
      // Keep StudentPortal open on its login screen so the user sees the forced-logout message
      if (window.location.hash === '#student') setIsStudentPortalOpen(true);
    };
    window.addEventListener('bob_admin_session_expired', onAdminSessionExpired);
    window.addEventListener('bob_student_session_expired', onStudentSessionExpired);

    // Validate persisted session on mount so invalidated tokens from another device don't linger
    if (getAdminAuth() || getLoggedInStudent()) {
      apiGetMe().catch(() => {});
    }

    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('keydown', handleAdminKey);
      window.removeEventListener('bob_admin_session_expired', onAdminSessionExpired);
      window.removeEventListener('bob_student_session_expired', onStudentSessionExpired);
    };
  }, []);

  useEffect(() => {
    if (isAdminOpen || isStudentPortalOpen || isLoginOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
  }, [isAdminOpen, isStudentPortalOpen, isLoginOpen]);

  useEffect(() => {
    if (theme === 'light') {
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
      document.body.classList.add('light-theme');
      document.body.classList.remove('dark-theme');
    } else {
      document.documentElement.classList.remove('light');
      document.documentElement.classList.add('dark');
      document.body.classList.add('dark-theme');
      document.body.classList.remove('light-theme');
    }
  }, [theme]);

  const handleToggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    setStoredTheme(nextTheme);
  };

  const handleOpenAdmin = () => {
    if (getAdminAuth()) {
      setIsAdminOpen(true);
      window.location.hash = '#admin';
    } else {
      setLoginContext('admin');
      setIsLoginOpen(true);
    }
  };

  const handleCloseAdmin = () => {
    setIsAdminOpen(false);
    if (window.location.hash === '#admin') {
      history.pushState('', document.title, window.location.pathname + window.location.search);
    }
  };

  const handleDataUpdated = (newData) => {
    if (newData.details) setDetails(newData.details);
    if (newData.subjects) setSubjects(newData.subjects);
    if (newData.rounds) setRounds(newData.rounds);
    if (newData.rules) setRules(newData.rules);
    if (newData.participants) setParticipants(newData.participants);
  };

  const handleOpenStudentPortal = () => {
    if (getLoggedInStudent()) {
      setIsStudentPortalOpen(true);
      window.location.hash = '#student';
    } else {
      setLoginContext('student');
      setIsLoginOpen(true);
    }
  };

  const handleCloseStudentPortal = () => {
    setIsStudentPortalOpen(false);
    if (window.location.hash === '#student') {
      history.pushState('', document.title, window.location.pathname + window.location.search);
    }
  };

  const handleOpenLogin = () => {
    if (getAdminAuth()) {
      setIsAdminOpen(true);
      window.location.hash = '#admin';
      return;
    }
    if (getLoggedInStudent()) {
      setIsStudentPortalOpen(true);
      window.location.hash = '#student';
      return;
    }
    setLoginContext('student');
    setIsLoginOpen(true);
  };

  const handleCloseLogin = () => {
    setIsLoginOpen(false);
    if (window.location.hash === '#login' || window.location.hash === '#admin' || window.location.hash === '#student') {
      history.pushState('', document.title, window.location.pathname + window.location.search);
    }
  };

  const handleUnifiedLoginSuccess = (accountType) => {
    setIsLoginOpen(false);
    if (accountType === 'admin') {
      setIsStudentPortalOpen(false);
      setIsAdminOpen(true);
      window.location.hash = '#admin';
    } else if (accountType === 'student') {
      setIsAdminOpen(false);
      setIsStudentPortalOpen(true);
      window.location.hash = '#student';
    }
  };

  const handleOpenRegister = () => {
    const el = document.getElementById('register');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleParticipantRegistered = (newParticipant) => {
    setParticipants((prev) => [newParticipant, ...prev]);
  };

  return (
    <div className={`min-h-screen flex flex-col font-sans transition-colors duration-300 relative overflow-x-hidden ${
      theme === 'light' ? 'bg-[#f8fafc] text-slate-900' : 'bg-[#080d1a] text-slate-100'
    }`}>
      
      <NetworkStatusBanner />

      {/* Navigation Bar with Single Unified Login Button */}
      <Navbar 
        onOpenRegister={handleOpenRegister} 
        onOpenAdmin={handleOpenAdmin}
        onOpenStudentPortal={handleOpenLogin}
        onOpenLogin={handleOpenLogin}
        currentTheme={theme}
        onToggleTheme={handleToggleTheme}
      />

      {/* Main Content Sections */}
      <main className="flex-1">
        {liveQuizLock.active && !isStudentPortalOpen && !isAdminOpen && (
          <div className="bg-amber-500/15 border-b border-amber-500/40 px-4 py-2.5 text-center text-xs sm:text-sm font-heading font-bold text-amber-400">
            <span>
              {liveQuizLock.manual && !liveQuizLock.title
                ? 'Student Read-Only Mode is ON — New registrations are currently paused by the administrator. Registered students can still open Student Portal.'
                : `Live Quiz in Progress${liveQuizLock.title ? ` (${liveQuizLock.title})` : ''} — Website is in Read-Only Mode until the quiz ends. Students can open Student Portal to take the quiz.`}
            </span>
          </div>
        )}
        
        {/* Hero Section */}
        <Hero 
          onOpenRegister={handleOpenRegister} 
          onOpenStudentPortal={handleOpenLogin}
          onOpenLogin={handleOpenLogin}
          details={details}
          subjects={subjects}
          currentTheme={theme}
        />

        {/* Live Countdown Timer with Editable Event Date */}
        <CountdownTimer 
          eventDateProp={details.defaultEventDate}
          details={details}
        />

        {/* About The Competition Section */}
        <About details={details} subjects={subjects} />

        {/* Active Competition Subjects */}
        <Subjects subjects={subjects} />

        {/* Individual Participant Registration Form Section */}
        <Registration 
          onParticipantRegistered={handleParticipantRegistered}
          onOpenStudentPortal={handleOpenStudentPortal}
          isReadOnly={liveQuizLock.active}
          isManualReadOnly={liveQuizLock.manual}
          liveQuizTitle={liveQuizLock.title}
        />

        {/* Official Contact & FAQ Section */}
        <Contact />

      </main>

      {/* University Footer */}
      <Footer 
        onOpenAdmin={handleOpenAdmin} 
        onOpenStudentPortal={handleOpenLogin}
        subjects={subjects}
      />

      {/* Sign In Modal (Admin Portal / Student Portal) */}
      <UnifiedLoginModal
        isOpen={isLoginOpen}
        onClose={handleCloseLogin}
        onLoginSuccess={handleUnifiedLoginSuccess}
        loginContext={loginContext}
        currentTheme={theme}
      />

      {/* Student Contestant Dashboard Modal */}
      <ErrorBoundary>
        <StudentPortal 
          isOpen={isStudentPortalOpen} 
          onClose={handleCloseStudentPortal} 
          onOpenRegister={handleOpenRegister} 
          currentTheme={theme}
          onToggleTheme={handleToggleTheme}
        />
      </ErrorBoundary>

      {/* Full Admin Control Center Modal */}
      <ErrorBoundary>
        <AdminPanel 
          isOpen={isAdminOpen} 
          onClose={handleCloseAdmin}
          competitionData={{
            details,
            subjects,
            rounds,
            rules,
            participants,
          }}
          onDataUpdated={handleDataUpdated}
          currentTheme={theme}
          onToggleTheme={handleToggleTheme}
        />
      </ErrorBoundary>

    </div>
  );
}
