import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Mail,
  MessageSquare,
  Paperclip,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { apiDownloadFile, apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import {
  DISCREPANCY_CATEGORY_LABELS,
  formatCurrencyINR,
  formatIndianDate,
  humanizeCategory,
} from '../lib/format';
import type { DiscrepancyItem } from '../types/ledgerflow';

interface MemberOption {
  userId: number | null;
  invitedEmail: string;
  fullName: string | null;
  role: string;
}

interface DiscrepancyDetail {
  discrepancy: DiscrepancyItem;
  comments: { id: number; body: string; createdAt: string; authorEmail: string; authorName: string }[];
  attachments: { id: number; fileName: string; mimeType: string; fileSizeBytes: number; createdAt: string }[];
}

export const DiscrepanciesView: React.FC = () => {
  const { activeOrg, notify } = useAuth();
  const [items, setItems] = useState<DiscrepancyItem[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const [detail, setDetail] = useState<DiscrepancyDetail | null>(null);
  const [commentBody, setCommentBody] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const loadDiscrepancies = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (categoryFilter !== 'ALL') qs.set('category', categoryFilter);

      const [discRes, memRes] = await Promise.all([
        apiRequest<{ discrepancies: DiscrepancyItem[] }>(
          `/api/organizations/${activeOrg.organizationId}/discrepancies?${qs.toString()}`
        ),
        apiRequest<{ members: MemberOption[] }>(`/api/organizations/${activeOrg.organizationId}/members`),
      ]);
      setItems(discRes.discrepancies);
      setMembers(memRes.members.filter((m) => m.userId !== null));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load discrepancies', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg, statusFilter, categoryFilter, notify]);

  useEffect(() => {
    void loadDiscrepancies();
  }, [loadDiscrepancies]);

  const openDetail = async (id: number) => {
    if (!activeOrg) return;
    try {
      const res = await apiRequest<DiscrepancyDetail>(
        `/api/organizations/${activeOrg.organizationId}/discrepancies/${id}`
      );
      setDetail(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load discrepancy details', 'error');
    }
  };

  const updateDiscrepancy = async (
    id: number,
    patch: { resolutionStatus?: string; assignedToUserId?: number | null; followUpDate?: string | null }
  ) => {
    if (!activeOrg) return;
    setActionBusy(true);
    try {
      await apiRequest(`/api/organizations/${activeOrg.organizationId}/discrepancies/${id}`, {
        method: 'PATCH',
        body: patch,
      });
      await openDetail(id);
      await loadDiscrepancies();
      notify('Discrepancy updated', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg || !detail || !commentBody.trim()) return;
    setActionBusy(true);
    try {
      await apiRequest(`/api/organizations/${activeOrg.organizationId}/discrepancies/${detail.discrepancy.id}/comments`, {
        method: 'POST',
        body: { body: commentBody.trim() },
      });
      setCommentBody('');
      await openDetail(detail.discrepancy.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Comment failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleUploadAttachment = async (file: File) => {
    if (!activeOrg || !detail) return;
    setActionBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await apiRequest(
        `/api/organizations/${activeOrg.organizationId}/discrepancies/${detail.discrepancy.id}/attachments`,
        { method: 'POST', body: fd, isFormData: true }
      );
      await openDetail(detail.discrepancy.id);
      notify(`Attached ${file.name}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Attachment upload failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAiExplain = async () => {
    if (!activeOrg || !detail) return;
    setActionBusy(true);
    try {
      await apiRequest(
        `/api/organizations/${activeOrg.organizationId}/discrepancies/${detail.discrepancy.id}/ai-explain`,
        { method: 'POST' }
      );
      await openDetail(detail.discrepancy.id);
      notify('AI root-cause analysis ready', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'AI explanation failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleEmailDraft = async () => {
    if (!activeOrg || !detail) return;
    setActionBusy(true);
    try {
      await apiRequest(
        `/api/organizations/${activeOrg.organizationId}/discrepancies/${detail.discrepancy.id}/email-draft`,
        { method: 'POST' }
      );
      await openDetail(detail.discrepancy.id);
      notify('Follow-up email draft prepared for your review', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Draft generation failed', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const filtered = items.filter((d) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      d.referenceNo.toLowerCase().includes(q) ||
      d.particulars.toLowerCase().includes(q) ||
      (d.jobName || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Discrepancy Management</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Investigate, assign, comment, attach proofs, and resolve unmatched accounting variances across 10 categories.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ref or particulars..."
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-52"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">All 10 Categories</option>
            {Object.entries(DISCREPANCY_CATEGORY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">All Statuses</option>
            <option value="OPEN">Open</option>
            <option value="IN_PROGRESS">In Progress</option>
            <option value="RESOLVED">Resolved</option>
            <option value="REOPENED">Reopened</option>
          </select>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-3 font-semibold">Date / Ref</th>
              <th className="px-4 py-3 font-semibold">Category & Job</th>
              <th className="px-4 py-3 font-semibold">Particulars</th>
              <th className="px-4 py-3 font-semibold text-right">Internal</th>
              <th className="px-4 py-3 font-semibold text-right">External</th>
              <th className="px-4 py-3 font-semibold text-right">Difference</th>
              <th className="px-4 py-3 font-semibold">Assignee / Follow-Up</th>
              <th className="px-4 py-3 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">Loading discrepancies...</td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                  No discrepancies match your current filters.
                </td>
              </tr>
            ) : (
              filtered.map((d) => (
                <tr
                  key={d.id}
                  onClick={() => void openDetail(d.id)}
                  className="hover:bg-slate-50 cursor-pointer"
                >
                  <td className="px-4 py-3 font-mono tabular-nums whitespace-nowrap">
                    <p className="text-slate-900">{formatIndianDate(d.txnDate)}</p>
                    <p className="text-[11px] text-slate-500">{d.referenceNo || '—'}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">{humanizeCategory(d.category)}</p>
                    <p className="text-[11px] text-slate-500 font-mono">{d.jobRef || `Job #${d.jobId}`}</p>
                  </td>
                  <td className="px-4 py-3 max-w-[220px] truncate text-slate-700">{d.particulars}</td>
                  <td className="px-4 py-3 font-mono tabular-nums text-right">{formatCurrencyINR(d.internalAmount)}</td>
                  <td className="px-4 py-3 font-mono tabular-nums text-right">{formatCurrencyINR(d.externalAmount)}</td>
                  <td className="px-4 py-3 font-mono tabular-nums text-right font-semibold text-red-700">
                    {formatCurrencyINR(d.differenceAmount)}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    <p className="truncate max-w-[140px]">{d.assigneeEmail || 'Unassigned'}</p>
                    <p className="text-[11px] font-mono text-slate-400">
                      {d.followUpDate ? `Due ${formatIndianDate(d.followUpDate)}` : 'No follow-up'}
                    </p>
                  </td>
                  <td className="px-4 py-3 font-medium">
                    <span
                      className={
                        d.resolutionStatus === 'RESOLVED'
                          ? 'text-emerald-700'
                          : d.resolutionStatus === 'IN_PROGRESS'
                          ? 'text-sky-700'
                          : 'text-red-700'
                      }
                    >
                      {d.resolutionStatus}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Discrepancy Inspector Modal */}
      {detail && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
          <div className="bg-white w-full max-w-2xl h-full overflow-y-auto border-l border-slate-200 p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-mono text-slate-500">
                  Discrepancy #{detail.discrepancy.id} · {formatIndianDate(detail.discrepancy.txnDate)} · Ref {detail.discrepancy.referenceNo || 'N/A'}
                </p>
                <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                  {humanizeCategory(detail.discrepancy.category)}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] text-slate-500">Internal Books</p>
                <p className="text-sm font-mono tabular-nums font-bold mt-1">
                  {formatCurrencyINR(detail.discrepancy.internalAmount)}
                </p>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] text-slate-500">External Statement</p>
                <p className="text-sm font-mono tabular-nums font-bold mt-1">
                  {formatCurrencyINR(detail.discrepancy.externalAmount)}
                </p>
              </div>
              <div className="p-3 bg-red-50/70 border border-red-200 rounded-lg">
                <p className="text-[11px] text-red-700">Difference</p>
                <p className="text-sm font-mono tabular-nums font-bold text-red-800 mt-1">
                  {formatCurrencyINR(detail.discrepancy.differenceAmount)}
                </p>
              </div>
            </div>

            <div className="text-xs space-y-1.5">
              <p className="font-semibold text-slate-900">Particulars</p>
              <p className="text-slate-700">{detail.discrepancy.particulars}</p>
              <p className="font-semibold text-slate-900 pt-2">Suggested Action</p>
              <p className="text-slate-600">{detail.discrepancy.suggestedAction}</p>
            </div>

            {/* Workflow Controls: Status, Assignee, Follow-Up Date */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-200">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Resolution Status</label>
                <select
                  disabled={actionBusy}
                  value={detail.discrepancy.resolutionStatus}
                  onChange={(e) =>
                    void updateDiscrepancy(detail.discrepancy.id, { resolutionStatus: e.target.value })
                  }
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="OPEN">Open</option>
                  <option value="IN_PROGRESS">In Progress</option>
                  <option value="RESOLVED">Resolved</option>
                  <option value="REOPENED">Reopened</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Assigned Accountant</label>
                <select
                  disabled={actionBusy}
                  value={detail.discrepancy.assignedToUserId ?? ''}
                  onChange={(e) =>
                    void updateDiscrepancy(detail.discrepancy.id, {
                      assignedToUserId: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId!} value={m.userId!}>
                      {m.fullName || m.invitedEmail}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Follow-Up Date</label>
                <input
                  type="date"
                  disabled={actionBusy}
                  value={detail.discrepancy.followUpDate || ''}
                  onChange={(e) =>
                    void updateDiscrepancy(detail.discrepancy.id, { followUpDate: e.target.value || null })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
            </div>

            {/* AI Explanation & Approval-Gated Vendor Communication Draft */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {activeOrg?.aiEnabled && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleAiExplain()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-teal-700" />
                    <span>Explain Discrepancy (AI)</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleEmailDraft()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5 text-sky-700" />
                  <span>Generate Follow-Up Email Draft</span>
                </button>
              </div>

              {detail.discrepancy.aiExplanation && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 leading-relaxed">
                  <p className="font-semibold text-teal-800 mb-1">AI Root-Cause Analysis (Read-Only Advisory)</p>
                  {detail.discrepancy.aiExplanation}
                </div>
              )}

              {detail.discrepancy.emailDraft && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-900">
                      Follow-Up Communication Draft (Approval Required Before Sending)
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(detail.discrepancy.emailDraft || '');
                        notify('Email draft copied to clipboard for review & sending', 'success');
                      }}
                      className="text-xs font-semibold text-teal-700 hover:text-teal-900 cursor-pointer"
                    >
                      Copy Draft
                    </button>
                  </div>
                  <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed">
                    {detail.discrepancy.emailDraft}
                  </pre>
                </div>
              )}
            </div>

            {/* Supporting Documents */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>Supporting Documents ({detail.attachments.length})</span>
                </h3>
                <label className="px-3 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer">
                  Upload Proof
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadAttachment(f);
                    }}
                  />
                </label>
              </div>
              {detail.attachments.length > 0 && (
                <div className="space-y-1.5">
                  {detail.attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between px-3 py-2 bg-slate-50 border border-slate-200 rounded-md text-xs"
                    >
                      <span className="truncate font-medium text-slate-800">{att.fileName}</span>
                      <button
                        type="button"
                        onClick={() =>
                          void apiDownloadFile(
                            `/api/organizations/${activeOrg!.organizationId}/attachments/${att.id}`,
                            att.fileName
                          )
                        }
                        className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-900 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Threaded Comments */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Audit Discussion ({detail.comments.length})</span>
              </h3>
              <div className="space-y-2">
                {detail.comments.map((c) => (
                  <div key={c.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                    <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                      <span className="font-semibold text-slate-800">{c.authorName || c.authorEmail}</span>
                      <span className="font-mono">{c.createdAt.slice(0, 16).replace('T', ' ')}</span>
                    </div>
                    <p className="text-slate-700">{c.body}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddComment} className="flex gap-2">
                <input
                  type="text"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Add verification note or vendor confirmation reference..."
                  className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  disabled={actionBusy || !commentBody.trim()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  Post
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
