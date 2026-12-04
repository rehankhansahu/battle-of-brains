import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyRound,
  Search,
  RefreshCw,
  Eye,
  EyeOff,
  Copy,
  Check,
  Download,
  FileText,
  Users,
  AlertCircle,
} from 'lucide-react';
import { apiAdminGetParticipantsCredentials, apiAdminResetStudentPassword, apiGetCompetition } from '../../utils/api';

function extractRollPrefix(studentId) {
  const s = String(studentId || '').trim().toUpperCase();
  if (!s) return '';
  const match = s.match(/^([A-Z0-9]+-[A-Z0-9]+)/);
  if (match) return match[1];
  const parts = s.split('-');
  if (parts.length >= 2) return `${parts[0]}-${parts[1]}`;
  return s;
}

export default function ParticipantsCredentialsManager({ isDark = true, maxParticipants = 50 }) {
  const [rows, setRows] = useState([]);
  const [liveMaxParticipants, setLiveMaxParticipants] = useState(maxParticipants);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [prefixFilter, setPrefixFilter] = useState('ALL');
  const [showAllPasswords, setShowAllPasswords] = useState(false);
  const [revealedIds, setRevealedIds] = useState({});
  const [copiedId, setCopiedId] = useState('');
  const [editingRowId, setEditingRowId] = useState('');
  const [newPassInput, setNewPassInput] = useState('');
  const [savingPass, setSavingPass] = useState(false);

  const handleSaveRowPassword = async (row) => {
    const clean = newPassInput.trim();
    if (clean.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setSavingPass(true);
    setError('');
    const res = await apiAdminResetStudentPassword(row.id, clean);
    setSavingPass(false);
    if (res && res.success) {
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, password: clean } : r)));
      setEditingRowId('');
      setNewPassInput('');
    } else {
      setError((res && res.error) || 'Could not update password.');
    }
  };

  useEffect(() => {
    setLiveMaxParticipants(maxParticipants);
  }, [maxParticipants]);

  const loadCredentials = async () => {
    setLoading(true);
    setError('');
    const [res, comp] = await Promise.all([
      apiAdminGetParticipantsCredentials(),
      apiGetCompetition().catch(() => null),
    ]);
    if (comp?.registrationCapacity && comp.registrationCapacity.maxParticipants !== undefined) {
      setLiveMaxParticipants(comp.registrationCapacity.maxParticipants);
    } else if (comp?.details && comp.details.maxParticipants !== undefined) {
      setLiveMaxParticipants(comp.details.maxParticipants);
    }
    if (res && res.success && Array.isArray(res.credentials)) {
      setRows(res.credentials);
    } else {
      setError((res && res.error) || 'Could not load participants credentials.');
    }
    setLoading(false);
  };

  useEffect(() => {
    loadCredentials();
  }, []);

  const prefixOptions = useMemo(() => {
    const counts = new Map();
    rows.forEach((r) => {
      const pfx = extractRollPrefix(r.studentId);
      if (pfx) counts.set(pfx, (counts.get(pfx) || 0) + 1);
    });
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (prefixFilter !== 'ALL' && extractRollPrefix(r.studentId) !== prefixFilter) {
        return false;
      }
      if (!q) return true;
      return (
        String(r.studentId || '').toLowerCase().includes(q) ||
        String(r.fullName || '').toLowerCase().includes(q) ||
        String(r.email || '').toLowerCase().includes(q) ||
        String(r.phone || '').toLowerCase().includes(q) ||
        String(r.resetKey || '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, prefixFilter]);

  const toggleRowPassword = (id) => {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopy = (key, text) => {
    if (!text) return;
    try {
      navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId((curr) => (curr === key ? '' : curr)), 1500);
    } catch {}
  };

  const exportTxt = () => {
    const lines = [
      'BATTLE OF BRAINS — PARTICIPANTS CREDENTIALS LIST',
      `Generated: ${new Date().toLocaleString()}`,
      `Total Shown: ${filteredRows.length} / ${rows.length}`,
      '='.repeat(90),
      '',
    ];
    filteredRows.forEach((r, idx) => {
      lines.push(
        `${String(idx + 1).padStart(2, '0')}. Roll No: ${r.studentId || 'N/A'} | Name: ${r.fullName || 'N/A'} | Email: ${r.email || 'N/A'} | Mobile: ${r.phone || 'N/A'} | Password: ${r.password || '[Not Available]'} | Key: ${r.resetKey || '[Not Available]'}`
      );
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `participants-credentials-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['#', 'Roll No / Student ID', 'Name / Username', 'Email', 'Mobile (Login ID)', 'Password', 'Student Key (7-Digit)', 'Department', 'Semester', 'Status'];
    const csvRows = [
      header.map(esc).join(','),
      ...filteredRows.map((r, idx) =>
        [
          idx + 1,
          r.studentId || '',
          r.fullName || '',
          r.email || '',
          r.phone || '',
          r.password || '',
          r.resetKey || '',
          r.department || '',
          r.semester || '',
          r.registrationStatus === 'Approved' || r.registrationStatus === 'Verified'
            ? 'Approved'
            : r.registrationStatus === 'Rejected'
              ? 'Rejected'
              : 'Not Approved',
        ]
          .map(esc)
          .join(',')
      ),
    ];
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `participants-credentials-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const card = isDark
    ? 'bg-slate-900/90 border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const inputCls = isDark
    ? 'bg-slate-950 border-slate-700 text-white placeholder-slate-500'
    : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400';

  return (
    <div className="space-y-6">
      <div className={`rounded-2xl border p-6 shadow-sm ${card}`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5 text-blue-500" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-heading font-black">Participants Credentials</h2>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-blue-500/15 text-blue-400 border border-blue-500/30">
                  {Number(liveMaxParticipants) === 0 ? `${rows.length} Enrolled` : `${rows.length} / ${liveMaxParticipants} Enrolled`}
                </span>
              </div>
              <p className={`text-xs mt-1 ${muted}`}>
                Sorted list of registered students with Roll No (e.g. SP24-BSE-01, SP24-BCS-01), Name, Email, Mobile Login ID, Password, and 7-Digit Student Key.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAllPasswords((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                showAllPasswords
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-400'
                  : isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {showAllPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showAllPasswords ? 'Hide All Keys & Passwords' : 'Show All Keys & Passwords'}</span>
            </button>

            <button
              type="button"
              onClick={exportTxt}
              disabled={filteredRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-all cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Export TXT</span>
            </button>

            <button
              type="button"
              onClick={exportCsv}
              disabled={filteredRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-all cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              onClick={loadCredentials}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                  : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${muted}`} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by Roll No (SP24-BSE-01), Name, Email, Mobile, Key..."
              className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-blue-500 ${inputCls}`}
            />
          </div>

          {prefixOptions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPrefixFilter('ALL')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold border cursor-pointer transition-all ${
                  prefixFilter === 'ALL'
                    ? 'bg-blue-600 text-white border-blue-500'
                    : isDark
                      ? 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-700'
                      : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                }`}
              >
                ALL ({rows.length})
              </button>
              {prefixOptions.map(([pfx, count]) => (
                <button
                  key={pfx}
                  type="button"
                  onClick={() => setPrefixFilter(pfx)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold border cursor-pointer transition-all ${
                    prefixFilter === pfx
                      ? 'bg-blue-600 text-white border-blue-500'
                      : isDark
                        ? 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {pfx} ({count})
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className={`rounded-2xl border overflow-hidden shadow-sm ${card}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className={`border-b text-[11px] font-mono uppercase tracking-wider ${
                isDark ? 'bg-slate-950/70 border-slate-800 text-slate-400' : 'bg-slate-50 border-slate-200 text-slate-500'
              }`}>
                <th className="py-3 px-4">#</th>
                <th className="py-3 px-4">Roll No</th>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4">Email</th>
                <th className="py-3 px-4">Mobile (Login ID)</th>
                <th className="py-3 px-4">Password</th>
                <th className="py-3 px-4">Student Key</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className={`divide-y text-xs ${isDark ? 'divide-slate-800/80' : 'divide-slate-200'}`}>
              {loading ? (
                <tr>
                  <td colSpan={8} className={`py-10 text-center ${muted}`}>
                    Loading participants credentials...
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <Users className={`w-8 h-8 ${muted}`} />
                      <p className={`text-sm font-semibold ${muted}`}>
                        {rows.length === 0 ? 'No participants registered yet.' : 'No matching participants found.'}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRows.map((r, idx) => {
                  const isShown = showAllPasswords || Boolean(revealedIds[r.id]);
                  const passValue = r.password || '';
                  const keyValue = r.resetKey || '';
                  const normStatus = String(r.registrationStatus || '').toLowerCase();
                  const statusLabel =
                    normStatus === 'approved' || normStatus === 'verified'
                      ? 'Approved'
                      : normStatus === 'rejected'
                        ? 'Rejected'
                        : 'Not Approved';
                  return (
                    <tr
                      key={r.id || `${r.studentId}-${idx}`}
                      className={isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}
                    >
                      <td className={`py-3 px-4 font-mono ${muted}`}>{idx + 1}</td>
                      <td className={`py-3 px-4 font-mono font-bold whitespace-nowrap ${isDark ? 'text-blue-400' : 'text-blue-600'}`}>
                        {r.studentId || '—'}
                      </td>
                      <td className="py-3 px-4 font-semibold whitespace-nowrap">
                        <div>{r.fullName || '—'}</div>
                        {(r.department || r.semester) && (
                          <div className={`text-[11px] font-normal ${muted}`}>
                            {[r.department, r.semester].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span>{r.email || '—'}</span>
                          {r.email && (
                            <button
                              type="button"
                              onClick={() => handleCopy(`email-${r.id}`, r.email)}
                              className={`p-1 rounded hover:bg-slate-700/40 cursor-pointer ${muted}`}
                              title="Copy email"
                            >
                              {copiedId === `email-${r.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono whitespace-nowrap">
                        {r.phone || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono whitespace-nowrap">
                        {editingRowId === r.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="text"
                              value={newPassInput}
                              onChange={(e) => setNewPassInput(e.target.value)}
                              placeholder="Min 6 chars"
                              className={`w-28 px-2 py-1 rounded border text-xs outline-none ${inputCls}`}
                            />
                            <button
                              type="button"
                              disabled={savingPass}
                              onClick={() => handleSaveRowPassword(r)}
                              className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              {savingPass ? '...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => { setEditingRowId(''); setNewPassInput(''); }}
                              className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer ${muted}`}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : passValue ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded border ${
                              isDark
                                ? 'bg-slate-800/70 text-emerald-300 border-slate-700'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}>
                              {isShown ? passValue : '••••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleRowPassword(r.id)}
                              className={`p-1 rounded hover:bg-slate-700/40 cursor-pointer ${muted}`}
                              title={isShown ? 'Hide password' : 'Show password'}
                            >
                              {isShown ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopy(`pass-${r.id}`, passValue)}
                              className={`p-1 rounded hover:bg-slate-700/40 cursor-pointer ${muted}`}
                              title="Copy password"
                            >
                              {copiedId === `pass-${r.id}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-2">
                            <span className={`text-[11px] italic ${muted}`}>Not recorded</span>
                            <button
                              type="button"
                              onClick={() => { setEditingRowId(r.id); setNewPassInput(''); }}
                              className="px-2 py-0.5 rounded bg-blue-500/15 hover:bg-blue-500/25 text-blue-500 border border-blue-500/30 text-[11px] font-bold cursor-pointer"
                            >
                              Set Password
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono whitespace-nowrap">
                        {keyValue ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded border ${
                              isDark
                                ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}>
                              {isShown ? keyValue : '•••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleRowPassword(r.id)}
                              className={`p-1 rounded hover:bg-slate-700/40 cursor-pointer ${muted}`}
                              title={isShown ? 'Hide student key' : 'Show student key'}
                            >
                              {isShown ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopy(`key-${r.id}`, keyValue)}
                              className={`p-1 rounded hover:bg-slate-700/40 cursor-pointer ${muted}`}
                              title="Copy student key"
                            >
                              {copiedId === `key-${r.id}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        ) : (
                          <span className={`text-[11px] italic ${muted}`}>Not recorded</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                            statusLabel === 'Approved'
                              ? (isDark ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-200')
                              : statusLabel === 'Rejected'
                                ? (isDark ? 'bg-rose-500/15 text-rose-400 border-rose-500/30' : 'bg-rose-50 text-rose-700 border-rose-200')
                                : (isDark ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-amber-50 text-amber-700 border-amber-200')
                          }`}
                        >
                          {statusLabel}
                        </span>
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
  );
}
