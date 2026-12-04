import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiLoginWithKey, apiUnifiedLogin } from '../utils/api';

export default function UnifiedLoginModal({
  isOpen,
  onClose,
  onLoginSuccess,
  loginContext = 'student',
  currentTheme = 'dark',
}) {
  const isAdminMode = loginContext === 'admin';
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [slowNetworkHint, setSlowNetworkHint] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!loading) {
      setSlowNetworkHint(false);
      return;
    }
    const timer = setTimeout(() => setSlowNetworkHint(true), 4000);
    return () => clearTimeout(timer);
  }, [loading]);

  // 7-Digit Key Login state (Student mode only)
  const [keyMode, setKeyMode] = useState(false);
  const [keyInput, setKeyInput] = useState('');

  if (!isOpen) return null;

  const isDark = currentTheme === 'dark';

  const handleClose = () => {
    setError('');
    setKeyMode(false);
    setKeyInput('');
    onClose && onClose();
  };

  const handleKeySubmit = async (e) => {
    e.preventDefault();
    setError('');
    const cleanKey = keyInput.trim();
    if (!/^\d{7}$/.test(cleanKey)) {
      setError('Please enter your exact 7-digit access key.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiLoginWithKey(cleanKey);
      if (res && res.success) {
        setKeyInput('');
        setKeyMode(false);
        setError('');
        onLoginSuccess && onLoginSuccess('student', res.user);
      } else {
        setError((res && res.error) || 'Invalid 7-digit key. Please check and try again.');
      }
    } catch (err) {
      setError(err?.message || 'Unable to sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const cleanIdent = identifier.trim();
    if (!cleanIdent) {
      setError(isAdminMode ? 'Please enter your Admin Username.' : 'Please enter your Mobile Number, Student ID or Email.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiUnifiedLogin(cleanIdent, password);
      if (res && res.success) {
        setIdentifier('');
        setPassword('');
        setError('');
        onLoginSuccess && onLoginSuccess(res.accountType, res.user);
      } else {
        setError((res && res.error) || 'Invalid email or password.');
      }
    } catch (err) {
      setError(err?.message || 'Unable to sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-fadeIn">
      <div
        className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden transition-colors ${
          isDark
            ? 'bg-[#0b1528] border-[#22365e] text-white'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Top Accent Header */}
        <div
          className={`px-6 py-5 border-b flex items-center justify-between ${
            isDark ? 'bg-[#0f1d36] border-[#22365e]' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="flex items-center gap-3">
            <img
              src="/images/comsats-logo.jpg"
              alt="COMSATS University Islamabad Logo"
              className="w-10 h-10 rounded-full object-cover bg-white p-0.5 border border-slate-200 shadow-sm shrink-0"
            />
            <div>
              <h2 className={`font-heading font-black text-lg leading-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {isAdminMode ? 'Admin Sign In' : 'Student Sign In'}
              </h2>
              <p className={`text-[11px] font-medium ${isDark ? 'text-slate-300' : 'text-slate-500'}`}>
                {isAdminMode ? 'Battle of Brains 2026 • Admin Portal' : 'Battle of Brains 2026 • Student Portal'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className={`p-2 rounded-lg transition-colors cursor-pointer ${
              isDark ? 'text-slate-400 hover:text-white hover:bg-white/10' : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
            }`}
            aria-label="Close Login"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 sm:p-7 space-y-5">
              <p className={`text-xs leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                {isAdminMode
                  ? 'Authorized administrator sign in. Enter your admin username and password.'
                  : keyMode
                  ? 'Enter your 7-digit access key from registration to log straight into your Student Portal.'
                  : 'Sign in with your registered Mobile Number, Student ID, or Email and password.'}
              </p>

              {error && (
                <div
                  className={`p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${
                    isDark
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {!isAdminMode && keyMode ? (
                <form onSubmit={handleKeySubmit} className="space-y-4">
                  <div>
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                      7-Digit Access Key
                    </label>
                    <div className="relative">
                      <KeyRound className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={7}
                        value={keyInput}
                        onChange={(e) => setKeyInput(e.target.value.replace(/\D/g, '').slice(0, 7))}
                        placeholder="Enter 7-digit key (e.g. 4829103)"
                        className={`w-full pl-10 pr-4 py-3 rounded-xl border text-base font-mono tracking-widest font-bold focus:outline-none focus:ring-2 transition-all ${
                          isDark
                            ? 'bg-[#091224] border-[#294473] text-white placeholder-slate-500 focus:border-amber-500 focus:ring-amber-500/20'
                            : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:bg-white focus:border-amber-500 focus:ring-amber-500/15'
                        }`}
                        required
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white font-heading font-bold text-sm shadow-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>{loading ? (slowNetworkHint ? 'Slow internet — Signing In, please wait...' : 'Signing In...') : 'Login with Key'}</span>
                    {!loading && <ArrowRight className="w-4 h-4" />}
                  </button>

                  <div className="text-center pt-1">
                    <button
                      type="button"
                      onClick={() => { setError(''); setKeyMode(false); }}
                      className={`text-xs font-bold cursor-pointer hover:underline ${isDark ? 'text-blue-400' : 'text-blue-600'}`}
                    >
                      Back to Password Login
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label className={`block text-xs font-bold mb-1.5 ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                      {isAdminMode ? 'Admin Username' : 'Mobile Number, Student ID or Email'}
                    </label>
                    <div className="relative">
                      <Mail className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${isDark ? 'text-slate-400' : 'text-slate-400'}`} />
                      <input
                        type="text"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={isAdminMode ? 'e.g. admincui' : 'e.g. 03001234567 or SP24-BSE-043'}
                        autoComplete="username"
                        className={`w-full pl-10 pr-4 py-3 rounded-xl border text-sm font-medium focus:outline-none focus:ring-2 transition-all ${
                          isDark
                            ? 'bg-[#091224] border-[#294473] text-white placeholder-slate-500 focus:border-blue-500 focus:ring-blue-500/20'
                            : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-600 focus:ring-blue-500/15'
                        }`}
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className={`block text-xs font-bold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                        Password
                      </label>
                      {!isAdminMode && (
                        <button
                          type="button"
                          onClick={() => { setError(''); setKeyMode(true); }}
                          className={`text-xs font-bold inline-flex items-center gap-1 cursor-pointer hover:underline ${
                            isDark ? 'text-amber-400' : 'text-amber-600'
                          }`}
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>Login with 7-Digit Key</span>
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${isDark ? 'text-slate-400' : 'text-slate-400'}`} />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        autoComplete="current-password"
                        className={`w-full pl-10 pr-11 py-3 rounded-xl border text-sm font-medium focus:outline-none focus:ring-2 transition-all ${
                          isDark
                            ? 'bg-[#091224] border-[#294473] text-white placeholder-slate-500 focus:border-blue-500 focus:ring-blue-500/20'
                            : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-600 focus:ring-blue-500/15'
                        }`}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className={`absolute right-3 top-1/2 -translate-y-1/2 p-1 cursor-pointer ${
                          isDark ? 'text-slate-400 hover:text-white' : 'text-slate-400 hover:text-slate-700'
                        }`}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white font-heading font-bold text-sm shadow-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{loading ? (slowNetworkHint ? 'Slow internet — Signing In, please wait...' : 'Signing In...') : 'Login'}</span>
                    {!loading && <ArrowRight className="w-4 h-4" />}
                  </button>
                </form>
              )}
        </div>
      </div>
    </div>
  );
}
