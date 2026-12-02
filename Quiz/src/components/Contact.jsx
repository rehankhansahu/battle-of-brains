import React from 'react';
import {
  Mail,
  Phone,
  MapPin,
} from 'lucide-react';
import { COMPETITION_DETAILS } from '../data/competitionData';

export default function Contact() {
  return (
    <section id="contact" className="py-20 lg:py-24 relative overflow-hidden bg-[#060a14]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">

        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-heading font-semibold uppercase tracking-wider text-blue-400 bg-blue-500/10 border border-blue-500/20 mb-4">
            <Mail className="w-3.5 h-3.5" />
            <span>Official Contact</span>
          </div>
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-heading font-black text-white mb-4">
            Contact <span className="text-[#3b82f6]">Us</span>
          </h2>
          <p className="text-slate-300 text-sm sm:text-base leading-relaxed">
            Have questions regarding the competition? Reach out directly using our official contact details below.
          </p>
        </div>

        {/* Full-Width Centered Contact Information Box */}
        <div className="p-6 sm:p-10 rounded-3xl bg-[#0b1020]/90 border border-white/10 shadow-xl space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-white/10">
            <div>
              <h3 className="text-xl sm:text-2xl font-heading font-bold text-white mb-1">
                Contact Information
              </h3>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Managed directly by the {COMPETITION_DETAILS.organizer} at {COMPETITION_DETAILS.university}.
              </p>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {[
                { label: 'LinkedIn', icon: 'LI' },
                { label: 'Twitter/X', icon: '𝕏' },
                { label: 'Instagram', icon: 'IG' },
                { label: 'YouTube', icon: 'YT' },
                { label: 'Discord', icon: 'DC' },
              ].map((s, idx) => (
                <a
                  key={idx}
                  href="#contact"
                  title={s.label}
                  className="w-9 h-9 rounded-xl bg-black/40 border border-white/10 hover:border-blue-500 hover:text-blue-400 text-slate-300 flex items-center justify-center font-mono font-bold text-xs transition-all"
                >
                  {s.icon}
                </a>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Email */}
            <div className="p-5 rounded-2xl bg-black/30 border border-white/10 flex items-start gap-3.5 text-xs">
              <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
                <Mail className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-heading font-semibold text-slate-400 uppercase tracking-wider block">
                  Email Address
                </span>
                <span className="text-white font-mono text-xs sm:text-sm break-words block mt-0.5">
                  quiz.secretariat@university.edu.pk
                </span>
                <span className="text-[11px] text-slate-500 block mt-1">
                  Response within 24 working hours
                </span>
              </div>
            </div>

            {/* Phone */}
            <div className="p-5 rounded-2xl bg-black/30 border border-white/10 flex items-start gap-3.5 text-xs">
              <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
                <Phone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-heading font-semibold text-slate-400 uppercase tracking-wider block">
                  Phone Number
                </span>
                <span className="text-white font-mono text-sm block mt-0.5">
                  +92 (00) 123-4567 • Ext: 840
                </span>
                <span className="text-[11px] text-slate-500 block mt-1">
                  Mon – Fri, 09:00 AM – 04:00 PM
                </span>
              </div>
            </div>

            {/* Address */}
            <div className="p-5 rounded-2xl bg-black/30 border border-white/10 flex items-start gap-3.5 text-xs">
              <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
                <MapPin className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-heading font-semibold text-slate-400 uppercase tracking-wider block">
                  Campus Venue Address
                </span>
                <span className="text-white text-sm font-medium block mt-0.5">
                  Main University Auditorium &amp; Academic Block B
                </span>
                <span className="text-[11px] text-slate-500 block mt-1">
                  Faculty of Computing, University Road, COMSATS Campus
                </span>
              </div>
            </div>
          </div>
        </div>

      </div>
    </section>
  );
}
