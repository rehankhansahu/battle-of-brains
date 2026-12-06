import React from 'react';
import {
  ArrowRight,
  Calendar,
  Clock,
  LogIn,
  MapPin,
  ShieldCheck,
  Trophy,
  UserCheck,
} from 'lucide-react';
import { COMPETITION_DETAILS } from '../data/competitionData';

export default function Hero({
  onOpenRegister,
  onOpenStudentPortal,
  onOpenLogin,
  details,
  subjects = [],
  currentTheme = 'dark',
}) {
  const activeSubjects = (Array.isArray(subjects) ? subjects : []).filter((s) => s && s.isActive !== false);
  const briefingMetrics = [
    {
      value: String(activeSubjects.length).padStart(2, '0'),
      label: 'Active Subjects',
      detail: activeSubjects.length > 0 ? 'Configured by tournament admin' : 'Scheduled per announced quiz',
    },
    {
      value: 'Live',
      label: 'Timed Quizzes',
      detail: 'Proctored online assessments in PKT',
    },
    {
      value: 'Solo',
      label: 'Individual Competitor',
      detail: 'Server-verified grading & live scores',
    },
    {
      value: '7-Digit',
      label: 'Access Key',
      detail: 'Instant 7-digit key portal login',
    },
  ];
  const handleLoginClick = onOpenLogin || onOpenStudentPortal;
  const title = details?.title || COMPETITION_DETAILS.title;
  const rawBadge = details?.campusBadge || COMPETITION_DETAILS.campusBadge;
  const campusBadge =
    String(rawBadge).trim() === 'NOVEMBER 20, 2026 • COMSATS UNIVERSITY ISLAMABAD'
      ? 'COMSATS UNIVERSITY ISLAMABAD, VEHARI CAMPUS'
      : rawBadge;
  const tagline = details?.tagline || COMPETITION_DETAILS.tagline;
  const organizer = details?.organizer || COMPETITION_DETAILS.organizer;
  const venue = details?.venue || COMPETITION_DETAILS.venue;
  const reportingTime = details?.reportingTime || COMPETITION_DETAILS.reportingTime;

  const titleWords = title.trim().split(/\s+/);
  const firstTwoWords =
    titleWords.length >= 2 ? titleWords.slice(0, 2).join(' ') : titleWords[0] || 'BATTLE OF';
  const lastWord =
    titleWords.length >= 3
      ? titleWords.slice(2).join(' ')
      : titleWords.length === 2
        ? titleWords[1]
        : 'BRAINS';

  const isLight = currentTheme === 'light';

  return (
    <section
      id="hero"
      className="relative min-h-[88vh] flex items-center pt-24 pb-20 lg:pt-28 lg:pb-24 overflow-hidden bg-[#091428]"
    >
      {/* Preserved Campus Background Image (crisp, unblurred) */}
      <div
        className="absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: `url('/images/vspark-hero.jpg')` }}
        aria-hidden="true"
      />

      {/* Directional Solid-Toned Navy Scrim: crisp contrast on left, clear campus building on right */}
      <div
        className="absolute inset-0 hidden lg:block"
        style={{
          background:
            'linear-gradient(95deg, rgba(9, 20, 40, 0.95) 0%, rgba(9, 20, 40, 0.88) 48%, rgba(9, 20, 40, 0.45) 100%)',
        }}
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 lg:hidden bg-[#091428]/85"
        aria-hidden="true"
      />

      {/* Top Solid Accent Rule */}
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Left Column: Authoritative Championship Editorial Layout */}
          <div className="lg:col-span-7 hero-dark-surface space-y-6 text-left">
            {/* Institutional Campus Bar */}
            <div className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-lg bg-[#112240] border border-[#243b66] shadow-sm">
              <span className="w-2 h-2 rounded-sm bg-[#f59e0b] shrink-0" />
              <MapPin className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" />
              <span className="text-[11px] sm:text-xs font-mono font-bold tracking-wider text-white uppercase">
                {campusBadge}
              </span>
            </div>

            {/* Department Kicker + Main Title */}
            <div className="space-y-3">
              <p className="text-xs sm:text-sm font-heading font-bold uppercase tracking-[0.16em] text-[#fbbf24]">
                {organizer}
              </p>

              <h1 className="text-4xl sm:text-5xl lg:text-6xl xl:text-[64px] font-heading font-black tracking-tight text-white leading-[1.06]">
                {firstTwoWords}{' '}
                <span className="text-[#fbbf24] inline-block border-b-4 border-[#2563eb] pb-1">
                  {lastWord}
                </span>
                <span className="ml-3 align-middle inline-flex items-center px-3 py-1 rounded-md bg-[#2563eb] text-white text-sm sm:text-base font-mono font-bold tracking-wider">
                  2026
                </span>
              </h1>
            </div>

            {/* Championship Lead & Tagline */}
            <div className="space-y-2 max-w-2xl">
              <p className="text-lg sm:text-xl font-heading font-bold text-white leading-snug">
                National-level individual computing quiz championship.
              </p>
              <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
                {tagline}
              </p>
            </div>

            {/* Solid Action Buttons */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <a
                href="#register"
                onClick={onOpenRegister}
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] active:bg-[#1e40af] text-white font-heading font-bold text-sm sm:text-base shadow-lg transition-colors cursor-pointer"
              >
                <span>Register Now</span>
                <ArrowRight className="w-4 h-4" />
              </a>

              <a
                href="#about"
                className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-lg bg-[#112240] hover:bg-[#183059] border border-[#2a4575] text-white font-heading font-semibold text-sm sm:text-base transition-colors cursor-pointer"
              >
                <span>Explore Competition</span>
              </a>
            </div>

            {/* Trust / Format Strip */}
            <div className="pt-2 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-[#fbbf24]" />
                Solo Competitor Format
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#34d399]" />
                Server-Verified Grading
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Trophy className="w-4 h-4 text-[#60a5fa]" />
                Free Entry • Merit Shields
              </span>
            </div>
          </div>

          {/* Right Column: Structured Solid Championship Briefing Card */}
          <div className="lg:col-span-5">
            <div
              className={`hero-card rounded-xl border-t-4 border-t-[#2563eb] shadow-2xl overflow-hidden ${
                isLight
                  ? 'bg-white border border-slate-200 text-slate-900'
                  : 'bg-[#0e1b33] border border-[#22365e] text-white'
              }`}
            >
              {/* Card Top Header */}
              <div
                className={`px-5 py-4 flex items-center justify-between border-b ${
                  isLight
                    ? 'bg-slate-50 border-slate-200'
                    : 'bg-[#132342] border-[#22365e]'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <img
                    src="/images/comsats-logo.jpg"
                    alt="COMSATS University Islamabad Logo"
                    className="w-9 h-9 rounded-full object-cover bg-white p-0.5 border border-slate-200 shadow-sm shrink-0"
                  />
                  <div>
                    <div
                      className={`text-xs font-heading font-extrabold uppercase tracking-wider ${
                        isLight ? 'text-slate-900' : 'text-white'
                      }`}
                    >
                      Championship Briefing
                    </div>
                    <div
                      className={`text-[11px] font-mono ${
                        isLight ? 'text-slate-500' : 'text-slate-300'
                      }`}
                    >
                      Official Event Spec
                    </div>
                  </div>
                </div>

                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#059669] text-white text-[10px] font-mono font-bold uppercase tracking-wider">
                  <span className="w-1.5 h-1.5 rounded-full bg-white" />
                  Open 2026
                </span>
              </div>

              {/* 2x2 Solid Metrics Grid */}
              <div
                className={`grid grid-cols-2 divide-x divide-y ${
                  isLight
                    ? 'divide-slate-200 border-b border-slate-200'
                    : 'divide-[#22365e] border-b border-[#22365e]'
                }`}
              >
                {briefingMetrics.map((stat, idx) => (
                  <div key={idx} className="p-4 sm:p-5">
                    <div
                      className={`font-heading font-black text-2xl sm:text-3xl leading-none mb-1.5 ${
                        isLight ? 'text-[#1d4ed8]' : 'text-[#fbbf24]'
                      }`}
                    >
                      {stat.value}
                    </div>
                    <div
                      className={`font-heading font-bold text-xs sm:text-sm ${
                        isLight ? 'text-slate-900' : 'text-white'
                      }`}
                    >
                      {stat.label}
                    </div>
                    <div
                      className={`text-[11px] leading-snug mt-1 ${
                        isLight ? 'text-slate-600' : 'text-slate-300'
                      }`}
                    >
                      {stat.detail}
                    </div>
                  </div>
                ))}
              </div>

              {/* Active Competition Subjects Strip */}
              <div
                className={`px-5 py-4 border-b ${
                  isLight ? 'border-slate-200 bg-white' : 'border-[#22365e] bg-[#0e1b33]'
                }`}
              >
                <div
                  className={`text-[10px] font-mono font-bold uppercase tracking-wider mb-2.5 ${
                    isLight ? 'text-slate-500' : 'text-slate-400'
                  }`}
                >
                  {activeSubjects.length > 0 ? `${activeSubjects.length} Active Competition Subjects` : 'Competition Subjects'}
                </div>
                {activeSubjects.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {activeSubjects.slice(0, 8).map((track, idx) => (
                      <span
                        key={track.id || idx}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono font-bold border ${
                          isLight
                            ? 'bg-slate-100 border-slate-200 text-slate-800'
                            : 'bg-[#15284a] border-[#294473] text-slate-100'
                        }`}
                      >
                        {track.code && (
                          <span className={isLight ? 'text-[#1d4ed8]' : 'text-[#60a5fa]'}>
                            {track.code}
                          </span>
                        )}
                        <span>{track.name}</span>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
                    Subjects are announced per scheduled quiz inside the Student Portal.
                  </p>
                )}
              </div>

              {/* Venue, Reporting Time & Student Portal CTA */}
              <div
                className={`px-5 py-4 space-y-3 ${
                  isLight ? 'bg-slate-50' : 'bg-[#0b1528]'
                }`}
              >
                <div className="space-y-1.5 text-xs">
                  <div
                    className={`flex items-center gap-2 ${
                      isLight ? 'text-slate-700' : 'text-slate-200'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5 text-[#2563eb] shrink-0" />
                    <span className="truncate font-medium">{venue}</span>
                  </div>
                  <div
                    className={`flex items-center gap-2 ${
                      isLight ? 'text-slate-700' : 'text-slate-200'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" />
                    <span className="font-medium">Reporting: {reportingTime}</span>
                  </div>
                </div>

                {handleLoginClick && (
                  <button
                    type="button"
                    onClick={handleLoginClick}
                    className={`w-full inline-flex items-center justify-between px-4 py-2.5 rounded-lg text-xs font-heading font-bold border transition-colors cursor-pointer ${
                      isLight
                        ? 'bg-white hover:bg-slate-100 border-slate-300 text-[#1d4ed8]'
                        : 'bg-[#15284a] hover:bg-[#1b3461] border-[#2c4a7c] text-white'
                    }`}
                  >
                    <span>Open Student Portal</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Crisp Bottom Solid Accent Divider */}
      <div className="absolute bottom-0 left-0 right-0 h-1 bg-[#2563eb]" aria-hidden="true" />
    </section>
  );
}
