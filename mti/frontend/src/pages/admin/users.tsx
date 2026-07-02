/**
 * MTI – Admin User Management Page (/admin/users)
 *
 * Full user management for Super-Admins:
 * – Paginated user list with role/status/county/score filters
 * – Elasticsearch-powered global search
 * – Suspend / reinstate users (with reason)
 * – MTI score override (with reason, audit-logged, Socket.io broadcast)
 * – Drill-down to user detail (ledger, active credits, score history)
 *
 * All actions write to audit_logs and broadcast to admin dashboards.
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Search, UserX, UserCheck, Star, ChevronLeft, ChevronRight,
  AlertTriangle, User, Store, Shield, RefreshCw,
} from 'lucide-react';
import { MtiScoreBadge } from '../../components/MtiScoreBadge';
import { CountySelector } from '../../components/CountySelector';
import { api, ApiError } from '../../lib/api';
import toast from 'react-hot-toast';

// ── Types ─────────────────────────────────────────────────────

interface AdminUser {
  id:             string;
  fullName:       string;
  businessName:   string;
  email:          string;
  phoneNumber:    string;
  role:           'RETAILER' | 'WHOLESALER' | 'SUPER_ADMIN';
  status:         'ACTIVE' | 'SUSPENDED' | 'PENDING_VERIFICATION' | 'DEACTIVATED';
  county:         string;
  mtiScore:       number;
  emailVerified:  boolean;
  tillVerified:   boolean;
  createdAt:      string;
  lastLoginAt:    string | null;
  activeTradeCredits?: number;
}

interface UserListResponse {
  users:      AdminUser[];
  total:      number;
  page:       number;
  totalPages: number;
}

const ITEMS_PER_PAGE = 25;

const roleIcons: Record<string, React.ReactNode> = {
  RETAILER:    <User  className="w-3.5 h-3.5" />,
  WHOLESALER:  <Store className="w-3.5 h-3.5" />,
  SUPER_ADMIN: <Shield className="w-3.5 h-3.5" />,
};

const roleColours: Record<string, string> = {
  RETAILER:    'bg-blue-50 text-blue-700',
  WHOLESALER:  'bg-emerald-50 text-emerald-700',
  SUPER_ADMIN: 'bg-purple-50 text-purple-700',
};

const statusColours: Record<string, string> = {
  ACTIVE:               'bg-green-50 text-green-700',
  SUSPENDED:            'bg-red-50 text-red-700',
  PENDING_VERIFICATION: 'bg-amber-50 text-amber-700',
  DEACTIVATED:          'bg-slate-100 text-slate-500',
};

// ── Main Component ────────────────────────────────────────────

export default function AdminUsersPage() {
  const [users, setUsers]     = useState<AdminUser[]>([]);
  const [total, setTotal]     = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage]       = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState<string | null>(null);

  // Filters
  const [search, setSearch]         = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [role, setRole]             = useState('');
  const [status, setStatus]         = useState('');
  const [county, setCounty]         = useState('');

  // Modal state
  const [actionUser, setActionUser]     = useState<AdminUser | null>(null);
  const [actionType, setActionType]     = useState<'suspend' | 'reinstate' | 'score' | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [newScore, setNewScore]         = useState('');
  const [submitting, setSubmitting]     = useState(false);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(ITEMS_PER_PAGE),
        ...(search ? { search } : {}),
        ...(role   ? { role   } : {}),
        ...(status ? { status } : {}),
        ...(county ? { county } : {}),
      });

      const res = await api.get<UserListResponse>(`/admin-portal/users?${params}`);
      setUsers(res.users);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  }, [page, search, role, status, county]);

  useEffect(() => { void fetchUsers(); }, [fetchUsers]);

  // Debounce search
  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput); setPage(1); }, 500);
    return () => clearTimeout(t);
  }, [searchInput]);

  // ── Actions ────────────────────────────────────────────────

  const openAction = (user: AdminUser, type: 'suspend' | 'reinstate' | 'score') => {
    setActionUser(user);
    setActionType(type);
    setActionReason('');
    setNewScore(String(user.mtiScore));
  };

  const closeAction = () => {
    setActionUser(null);
    setActionType(null);
    setActionReason('');
    setNewScore('');
  };

  const submitAction = async () => {
    if (!actionUser || !actionType) return;
    if (!actionReason.trim()) { toast.error('Reason is required.'); return; }

    setSubmitting(true);
    try {
      if (actionType === 'suspend') {
        await api.post(`/admin-portal/users/${actionUser.id}/suspend`, { reason: actionReason });
        toast.success(`${actionUser.businessName} has been suspended.`);
      } else if (actionType === 'reinstate') {
        await api.post(`/admin-portal/users/${actionUser.id}/reinstate`, { reason: actionReason });
        toast.success(`${actionUser.businessName} has been reinstated.`);
      } else if (actionType === 'score') {
        const score = parseInt(newScore, 10);
        if (isNaN(score) || score < 0 || score > 100) {
          toast.error('Score must be 0–100.');
          return;
        }
        await api.post(`/admin-portal/users/${actionUser.id}/override-score`, {
          newScore: score,
          reason:   actionReason,
        });
        toast.success(`MTI score updated to ${score} for ${actionUser.businessName}.`);
      }
      closeAction();
      void fetchUsers();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Render ─────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-slate-50">

      {/* Header */}
      <div className="bg-white border-b border-slate-200 px-6 py-5">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900">User Management</h1>
            <p className="text-sm text-slate-500 mt-0.5">{total.toLocaleString()} total users</p>
          </div>
          <button
            onClick={() => void fetchUsers()}
            className="flex items-center gap-2 text-sm text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border-b border-slate-200 px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap gap-3">
          {/* Global search */}
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search name, email, phone, business…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* Role filter */}
          <select
            value={role}
            onChange={(e) => { setRole(e.target.value); setPage(1); }}
            className="text-sm rounded-lg border border-slate-300 px-3 py-2 focus:border-blue-500 focus:outline-none"
          >
            <option value="">All Roles</option>
            <option value="RETAILER">Retailers</option>
            <option value="WHOLESALER">Wholesalers</option>
          </select>

          {/* Status filter */}
          <select
            value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}
            className="text-sm rounded-lg border border-slate-300 px-3 py-2 focus:border-blue-500 focus:outline-none"
          >
            <option value="">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="PENDING_VERIFICATION">Pending Verification</option>
          </select>

          {/* County filter */}
          <div className="w-44">
            <CountySelector value={county} onChange={(c) => { setCounty(c); setPage(1); }} includeAll placeholder="All Counties" />
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="max-w-7xl mx-auto px-6 py-4">
        {error && (
          <div className="mti-card border-red-200 bg-red-50 text-red-700 text-sm p-4 mb-4 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" /> {error}
          </div>
        )}

        <div className="mti-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  {['Business', 'Role', 'County', 'MTI Score', 'Status', 'Joined', 'Actions'].map(h => (
                    <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i}>
                      {Array.from({ length: 7 }).map((_, j) => (
                        <td key={j} className="px-4 py-3">
                          <div className="skeleton h-4 w-full rounded" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : users.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-slate-400 text-sm">
                      No users found matching your filters.
                    </td>
                  </tr>
                ) : (
                  users.map((user) => (
                    <tr key={user.id} className="hover:bg-slate-50 transition-colors">
                      {/* Business */}
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 truncate max-w-[200px]">{user.businessName}</div>
                        <div className="text-xs text-slate-400 truncate">{user.email}</div>
                      </td>

                      {/* Role */}
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${roleColours[user.role] ?? ''}`}>
                          {roleIcons[user.role]}
                          {user.role.charAt(0) + user.role.slice(1).toLowerCase()}
                        </span>
                      </td>

                      {/* County */}
                      <td className="px-4 py-3 text-slate-600">{user.county}</td>

                      {/* MTI Score */}
                      <td className="px-4 py-3">
                        {user.role === 'RETAILER'
                          ? <MtiScoreBadge score={user.mtiScore} size="sm" />
                          : <span className="text-slate-400 text-xs">N/A</span>
                        }
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${statusColours[user.status] ?? ''}`}>
                          {user.status.replace('_', ' ')}
                        </span>
                      </td>

                      {/* Joined */}
                      <td className="px-4 py-3 text-slate-500 text-xs">
                        {new Date(user.createdAt).toLocaleDateString('en-KE')}
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          {/* Score override (retailers only) */}
                          {user.role === 'RETAILER' && (
                            <button
                              onClick={() => openAction(user, 'score')}
                              title="Override MTI Score"
                              className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50 transition-colors"
                            >
                              <Star className="w-4 h-4" />
                            </button>
                          )}

                          {/* Suspend / Reinstate */}
                          {user.status === 'ACTIVE' ? (
                            <button
                              onClick={() => openAction(user, 'suspend')}
                              title="Suspend User"
                              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 transition-colors"
                            >
                              <UserX className="w-4 h-4" />
                            </button>
                          ) : user.status === 'SUSPENDED' ? (
                            <button
                              onClick={() => openAction(user, 'reinstate')}
                              title="Reinstate User"
                              className="p-1.5 rounded-lg text-green-600 hover:bg-green-50 transition-colors"
                            >
                              <UserCheck className="w-4 h-4" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 bg-slate-50">
              <span className="text-xs text-slate-500">
                Showing {((page - 1) * ITEMS_PER_PAGE) + 1}–{Math.min(page * ITEMS_PER_PAGE, total)} of {total.toLocaleString()}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="p-1.5 rounded border border-slate-300 disabled:opacity-40 hover:bg-slate-100"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="text-xs text-slate-600">Page {page} / {totalPages}</span>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                  className="p-1.5 rounded border border-slate-300 disabled:opacity-40 hover:bg-slate-100"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Action Modal */}
      {actionUser && actionType && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md">
            <div className="p-6">
              <h2 className="text-lg font-bold text-slate-900 mb-1">
                {actionType === 'suspend'   ? '⛔ Suspend User' :
                 actionType === 'reinstate' ? '✅ Reinstate User' :
                                             '⭐ Override MTI Score'}
              </h2>
              <p className="text-sm text-slate-500 mb-5">
                <strong>{actionUser.businessName}</strong> · {actionUser.email}
              </p>

              {/* Score input (score override only) */}
              {actionType === 'score' && (
                <div className="mb-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    New MTI Score (0–100)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={newScore}
                    onChange={(e) => setNewScore(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                  <p className="text-xs text-slate-400 mt-1">
                    Current score: <strong>{actionUser.mtiScore}</strong>
                  </p>
                </div>
              )}

              {/* Reason */}
              <div className="mb-5">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Reason <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={3}
                  placeholder="Provide a clear reason for this action (required for audit log)…"
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm resize-none focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              {/* Buttons */}
              <div className="flex gap-3">
                <button
                  onClick={closeAction}
                  disabled={submitting}
                  className="flex-1 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => void submitAction()}
                  disabled={submitting || !actionReason.trim()}
                  className={[
                    'flex-1 px-4 py-2 text-sm font-medium text-white rounded-lg transition-colors',
                    'disabled:opacity-50 disabled:cursor-not-allowed',
                    actionType === 'suspend'
                      ? 'bg-red-600 hover:bg-red-700'
                      : actionType === 'reinstate'
                      ? 'bg-green-600 hover:bg-green-700'
                      : 'bg-amber-500 hover:bg-amber-600',
                  ].join(' ')}
                >
                  {submitting ? 'Saving…' :
                   actionType === 'suspend'   ? 'Suspend' :
                   actionType === 'reinstate' ? 'Reinstate' :
                                               'Update Score'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
