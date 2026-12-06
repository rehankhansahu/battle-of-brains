import React from 'react';
import {
  ShieldCheck,
  Zap,
  UserCheck,
  Clock,
  Award,
  Sparkles,
} from 'lucide-react';

export default function CountdownTimer({ details }) {
  const highlights = [
    {
      icon: UserCheck,
      title: 'Solo Competition',
      desc: 'Each student competes individually with verified roll number & 7-digit access key.',
      tone: 'bg-blue-500/15 border-blue-500/30 text-blue-600 dark:text-blue-400',
    },
    {
      icon: Clock,
      title: 'Server-Timed MCQs',
      desc: 'Synchronized per-question timer with automatic server scoring and tie-breaker.',
      tone: 'bg-amber-500/15 border-amber-500/30 text-amber-600 dark:text-amber-400',
    },
    {
      icon: ShieldCheck,
      title: 'Full Lockdown Mode',
      desc: 'Fullscreen proctored exam environment with instant violation detection.',
      tone: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400',
    },
    {
      icon: Zap,
      title: 'Instant X-Ray Review',
      desc: 'Immediate scorecard, streak & speed stats, plus answer breakdown once quiz ends.',
      tone: 'bg-purple-500/15 border-purple-500/30 text-purple-600 dark:text-purple-400',
    },
  ];

  const campusText =
    details?.campusBadge && String(details.campusBadge).trim() !== 'NOVEMBER 20, 2026 • COMSATS UNIVERSITY ISLAMABAD'
      ? details.campusBadge
      : 'COMSATS UNIVERSITY ISLAMABAD, VEHARI CAMPUS';

  return (
    <section className="relative py-10 px-4 sm:px-6 lg:px-8 -mt-8 z-20">
      <div className="max-w-5xl mx-auto">
        <div className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-[#0b1020]/95 border border-slate-200 dark:border-white/15 backdrop-blur-xl shadow-2xl relative overflow-hidden">
          {/* Header Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-5 border-b border-slate-200 dark:border-white/10">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-600/15 border border-blue-500/35 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                <Award className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg sm:text-xl font-heading font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>Championship Exam Format &amp; Protocol</span>
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Official Department of Computer Science Assessment Portal
                </p>
              </div>
            </div>

            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-mono font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30">
              <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>{campusText}</span>
            </div>
          </div>

          {/* 4-Column Highlights */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {highlights.map((item, idx) => {
              const Icon = item.icon;
              return (
                <div
                  key={idx}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-black/40 border border-slate-200 dark:border-white/10 space-y-2 hover:border-blue-500/40 transition-colors"
                >
                  <div className={`w-9 h-9 rounded-lg border flex items-center justify-center ${item.tone}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <h4 className="font-heading font-bold text-sm text-slate-900 dark:text-white">
                    {item.title}
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
