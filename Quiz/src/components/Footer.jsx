import React from 'react';
import { 
  Zap, 
  ArrowUp, 
  Mail, 
  Phone, 
  MapPin, 
  Trophy, 
  UserCheck,
  ShieldCheck,
  IdCard,
  Code2,
  ExternalLink
} from 'lucide-react';
import { COMPETITION_DETAILS, COMPETITION_SUBJECTS } from '../data/competitionData';
import abdullahImg from '../assets/team/abdullah.jpg';
import sheezaImg from '../assets/team/sheeza.jpg';
import yameenaImg from '../assets/team/yameena.jpg';

export default function Footer({ onOpenAdmin, onOpenStudentPortal, subjects = [] }) {
  const activeSubjects = Array.isArray(subjects) && subjects.length > 0
    ? subjects.filter((s) => s && s.isActive !== false)
    : COMPETITION_SUBJECTS;
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Authoritative LinkedIn URLs for Team
  const abdullahLinkedIn = (typeof import.meta !== 'undefined' && import.meta.env?.NEXT_PUBLIC_DEVELOPER_ABDULLAH_LINKEDIN_URL) || 
    (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_DEVELOPER_ABDULLAH_LINKEDIN_URL) || 
    'https://www.linkedin.com/in/abdullahwale/';

  const sheezaLinkedIn = (typeof import.meta !== 'undefined' && import.meta.env?.NEXT_PUBLIC_DEVELOPER_SHEEZA_LINKEDIN_URL) || 
    (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_DEVELOPER_SHEEZA_LINKEDIN_URL) || 
    'https://www.linkedin.com/in/sheeza-rasheed-94490b405';

  const yameenaLinkedIn = (typeof import.meta !== 'undefined' && import.meta.env?.NEXT_PUBLIC_DEVELOPER_YAMEENA_LINKEDIN_URL) || 
    (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_DEVELOPER_YAMEENA_LINKEDIN_URL) || 
    'https://www.linkedin.com/in/yameena-murtaza-185a96413/';

  return (
    <footer className="bg-gradient-to-b from-sky-100 via-sky-50 to-white border-t-2 border-sky-300 pt-16 pb-12 relative overflow-hidden text-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        
        {/* Main Footer Columns */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 pb-12 border-b border-sky-200">
          
          {/* Column 1: Brand & University Identity */}
          <div className="lg:col-span-4 space-y-4">
            <div className="flex items-center gap-2.5">
              <img
                src="/images/comsats-logo.jpg"
                alt="COMSATS University Islamabad Logo"
                className="w-11 h-11 rounded-full object-cover bg-white p-0.5 border border-sky-200 shadow-sm shrink-0"
              />
              <div className="flex items-center">
                <span className="font-heading font-black text-xl tracking-tight text-blue-700">
                  BATTLE
                </span>
                <span className="font-heading font-black text-xl tracking-tight text-slate-900 ml-1.5">
                  OF BRAINS
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed max-w-sm font-medium">
              The flagship individual university computing quiz championship celebrating student knowledge, analytical speed, and algorithmic mastery. Every student competes solo.
            </p>

            <div className="pt-2 text-xs text-slate-800 space-y-1.5 bg-white/90 p-3.5 rounded-xl border border-sky-200 shadow-sm">
              <div><strong className="text-blue-900 font-bold">Host:</strong> <span className="text-slate-700 font-medium">{COMPETITION_DETAILS.organizer}</span></div>
              <div><strong className="text-blue-900 font-bold">University:</strong> <span className="text-slate-700 font-medium">{COMPETITION_DETAILS.university}</span></div>
            </div>
          </div>

          {/* Column 2: Quick Links */}
          <div className="lg:col-span-2 space-y-3">
            <h4 className="font-heading font-black text-xs text-blue-900 uppercase tracking-wider">
              Quick Links
            </h4>
            <ul className="space-y-2 text-xs text-slate-700 font-medium">
              <li><a href="#hero" className="hover:text-blue-600 hover:translate-x-1 inline-block transition-all">Home Page</a></li>
              <li><a href="#about" className="hover:text-blue-600 hover:translate-x-1 inline-block transition-all">About Championship</a></li>
              <li><a href="#subjects" className="hover:text-blue-600 hover:translate-x-1 inline-block transition-all">Active Subjects</a></li>
              <li><a href="#register" className="hover:text-blue-600 hover:translate-x-1 inline-block transition-all">Individual Registration</a></li>
              <li><a href="#contact" className="hover:text-blue-600 hover:translate-x-1 inline-block transition-all">Contact</a></li>
            </ul>
          </div>

          {/* Column 3: Competition Subjects */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="font-heading font-black text-xs text-blue-900 uppercase tracking-wider">
              Competition Subjects
            </h4>
            <ul className="space-y-1.5 text-xs text-slate-700 font-medium">
              {activeSubjects.map((s) => (
                <li key={s.id || s.name} className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0"></span>
                  <a href="#subjects" className="hover:text-blue-600 transition-colors truncate">
                    {s.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Column 4: Contact & Portals */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="font-heading font-black text-xs text-blue-900 uppercase tracking-wider">
              Contact &amp; Portal
            </h4>
            <div className="space-y-2 text-xs text-slate-700 font-medium">
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed">Main Auditorium, Faculty of Computing, COMSATS University Islamabad</span>
              </div>
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-blue-600 shrink-0" />
                <a href="mailto:quiz.secretariat@comsats.edu.pk" className="truncate hover:text-blue-800 text-blue-700 font-bold underline underline-offset-2">
                  quiz.secretariat@comsats.edu.pk
                </a>
              </div>
            </div>

            <div className="pt-2 flex flex-wrap gap-2.5">
              {onOpenAdmin && (
                <button
                  onClick={onOpenAdmin}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-heading font-bold text-white bg-blue-600 hover:bg-blue-700 transition-all cursor-pointer shadow-md shadow-blue-600/20"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Admin Portal</span>
                </button>
              )}
            </div>
          </div>

        </div>

        {/* DEVELOPER CREDITS ROW (Official Attribution Cards) */}
        <div className="py-10 border-b border-sky-200">
          <div className="flex items-center gap-2 mb-6">
            <Code2 className="w-5 h-5 text-blue-600" />
            <h4 className="text-xs font-heading font-black text-blue-950 uppercase tracking-wider">
              Engineered & Developed By
            </h4>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto items-stretch">
            
            {/* Card 1: Sheeza Rasheed (Developer) */}
            <div className="relative bg-white rounded-2xl border border-slate-200 shadow-md hover:shadow-xl transition-all duration-300 p-6 pt-7 flex flex-col items-center justify-between text-center overflow-hidden">
              {/* Corner Accents */}
              <span className="absolute top-2 left-2 w-3.5 h-3.5 border-t-2 border-l-2 border-amber-400 pointer-events-none" />
              <span className="absolute bottom-2 right-2 w-3.5 h-3.5 border-b-2 border-r-2 border-amber-400 pointer-events-none" />
              {/* Top Navy Accent Bar */}
              <div className="absolute top-0 left-6 right-6 h-1.5 bg-[#0b1b3d] rounded-b-md" />

              <div className="flex flex-col items-center w-full">
                {/* Avatar with Blue Ring */}
                <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-full p-1 bg-gradient-to-b from-blue-600 via-indigo-700 to-blue-950 shadow-md mt-2">
                  <img
                    src={sheezaImg}
                    alt="Sheeza Rasheed"
                    className="w-full h-full rounded-full object-cover"
                    onError={(e) => { e.currentTarget.src = '/images/team/sheeza.jpg'; }}
                  />
                </div>

                {/* Name & Role */}
                <h5 className="font-heading font-black text-lg sm:text-xl text-slate-900 tracking-tight mt-5">
                  Sheeza Rasheed
                </h5>
                <p className="text-xs font-mono font-black tracking-widest uppercase text-[#9e1b32] mt-1">
                  Developer
                </p>
              </div>

              {/* LinkedIn Button */}
              <div className="mt-6 w-full flex justify-center">
                <a
                  href={sheezaLinkedIn}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 hover:text-[#0077b5] text-xs font-heading font-bold shadow-sm transition-all group cursor-pointer"
                >
                  <svg className="w-3.5 h-3.5 fill-[#0077b5] shrink-0" viewBox="0 0 24 24">
                    <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 10.9v8.37H9.25V10.9H6.46M7.86 6.64a1.65 1.65 0 0 0-1.66 1.66 1.66 1.66 0 0 0 1.66 1.66 1.66 1.66 0 0 0 1.66-1.66 1.66 1.66 0 0 0-1.66-1.66Z" />
                  </svg>
                  <span className="font-heading font-bold">LinkedIn</span>
                </a>
              </div>
            </div>

            {/* Card 2: Muhammad Abdullah (Team Lead - Center Highlighted) */}
            <div className="relative bg-white rounded-2xl border-2 border-amber-400/60 shadow-lg hover:shadow-2xl transition-all duration-300 p-6 pt-7 flex flex-col items-center justify-between text-center overflow-hidden md:-translate-y-1">
              {/* Corner Accents */}
              <span className="absolute top-2 left-2 w-3.5 h-3.5 border-t-2 border-l-2 border-amber-400 pointer-events-none" />
              <span className="absolute bottom-2 right-2 w-3.5 h-3.5 border-b-2 border-r-2 border-amber-400 pointer-events-none" />
              {/* Gradient Top Accent Bar */}
              <div className="absolute top-0 left-6 right-6 h-1.5 bg-gradient-to-r from-amber-500 via-rose-500 to-red-600 rounded-b-md" />

              {/* Lead Badge */}
              <div className="absolute top-3 right-3 px-2 py-0.5 rounded-md bg-[#0b1329] text-white flex items-center gap-1 shadow-sm">
                <span className="text-rose-500 text-[9px]">♦</span>
                <span className="text-[10px] font-mono font-black tracking-wider uppercase">LEAD</span>
              </div>

              <div className="flex flex-col items-center w-full">
                {/* Avatar with Gold/Red Gradient Ring */}
                <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-full p-1 bg-gradient-to-tr from-amber-400 via-orange-500 to-rose-600 shadow-lg mt-2">
                  <img
                    src={abdullahImg}
                    alt="Muhammad Abdullah"
                    className="w-full h-full rounded-full object-cover"
                    onError={(e) => { e.currentTarget.src = '/images/team/abdullah.jpg'; }}
                  />
                </div>

                {/* Name & Role */}
                <h5 className="font-heading font-black text-lg sm:text-xl text-slate-900 tracking-tight mt-5">
                  Muhammad Abdullah
                </h5>
                <p className="text-xs font-mono font-black tracking-widest uppercase text-[#9e1b32] mt-1">
                  Team Lead
                </p>
              </div>

              {/* LinkedIn Button */}
              <div className="mt-6 w-full flex justify-center">
                <a
                  href={abdullahLinkedIn}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 hover:text-[#0077b5] text-xs font-heading font-bold shadow-sm transition-all group cursor-pointer"
                >
                  <svg className="w-3.5 h-3.5 fill-[#0077b5] shrink-0" viewBox="0 0 24 24">
                    <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 10.9v8.37H9.25V10.9H6.46M7.86 6.64a1.65 1.65 0 0 0-1.66 1.66 1.66 1.66 0 0 0 1.66 1.66 1.66 1.66 0 0 0 1.66-1.66 1.66 1.66 0 0 0-1.66-1.66Z" />
                  </svg>
                  <span className="font-heading font-bold">LinkedIn</span>
                </a>
              </div>
            </div>

            {/* Card 3: Yameena Murtaza (Developer) */}
            <div className="relative bg-white rounded-2xl border border-slate-200 shadow-md hover:shadow-xl transition-all duration-300 p-6 pt-7 flex flex-col items-center justify-between text-center overflow-hidden">
              {/* Corner Accents */}
              <span className="absolute top-2 left-2 w-3.5 h-3.5 border-t-2 border-l-2 border-amber-400 pointer-events-none" />
              <span className="absolute bottom-2 right-2 w-3.5 h-3.5 border-b-2 border-r-2 border-amber-400 pointer-events-none" />
              {/* Top Navy Accent Bar */}
              <div className="absolute top-0 left-6 right-6 h-1.5 bg-[#0b1b3d] rounded-b-md" />

              <div className="flex flex-col items-center w-full">
                {/* Avatar with Blue Ring */}
                <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-full p-1 bg-gradient-to-b from-blue-600 via-indigo-700 to-blue-950 shadow-md mt-2">
                  <img
                    src={yameenaImg}
                    alt="Yameena Murtaza"
                    className="w-full h-full rounded-full object-cover"
                    onError={(e) => { e.currentTarget.src = '/images/team/yameena.jpg'; }}
                  />
                </div>

                {/* Name & Role */}
                <h5 className="font-heading font-black text-lg sm:text-xl text-slate-900 tracking-tight mt-5">
                  Yameena Murtaza
                </h5>
                <p className="text-xs font-mono font-black tracking-widest uppercase text-[#9e1b32] mt-1">
                  Developer
                </p>
              </div>

              {/* LinkedIn Button */}
              <div className="mt-6 w-full flex justify-center">
                <a
                  href={yameenaLinkedIn}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 hover:text-[#0077b5] text-xs font-heading font-bold shadow-sm transition-all group cursor-pointer"
                >
                  <svg className="w-3.5 h-3.5 fill-[#0077b5] shrink-0" viewBox="0 0 24 24">
                    <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 10.9v8.37H9.25V10.9H6.46M7.86 6.64a1.65 1.65 0 0 0-1.66 1.66 1.66 1.66 0 0 0 1.66 1.66 1.66 1.66 0 0 0 1.66-1.66 1.66 1.66 0 0 0-1.66-1.66Z" />
                  </svg>
                  <span className="font-heading font-bold">LinkedIn</span>
                </a>
              </div>
            </div>

          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-8 relative flex flex-col sm:flex-row items-center justify-center gap-4 text-xs text-slate-600 font-medium text-center">
          <div className="flex items-center justify-center gap-1.5 flex-wrap text-center sm:px-12">
            <span>© 2026 Battle of Brains – Individual Computing Quiz Championship. {COMPETITION_DETAILS.university}. All Rights Reserved.</span>
            {onOpenAdmin && (
              <button
                onClick={onOpenAdmin}
                className="opacity-15 hover:opacity-100 transition-opacity p-0.5 text-slate-400 hover:text-blue-600 cursor-pointer inline-flex items-center"
                title="Admin Control"
                aria-label="Staff Area"
              >
                <ShieldCheck className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="sm:absolute sm:right-0 flex items-center gap-4">
            <button
              onClick={scrollToTop}
              className="w-9 h-9 rounded-xl bg-white border-2 border-sky-300 hover:border-blue-500 text-slate-700 hover:text-blue-600 flex items-center justify-center transition-all cursor-pointer shadow-sm hover:shadow"
              aria-label="Scroll back to top"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </div>

      </div>
    </footer>
  );
}
