/**
 * MTI – Admin Audit Log Page (/admin/audit)
 *
 * Live stream of all platform actions.
 * – Socket.io pushes new entries in real-time to all admin dashboards
 * – Filterable by action type, actor, date range
 * – Colour-coded severity (auth events, payment events, admin actions)
 * – Paginated for historical viewing with live prepend for new events
 */

'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Activity, Filter, Wifi, WifiOff, ChevronLeft, ChevronRight } from 'lucide-react';
import { io, Socket } from 'socket.io-client';
import { api, ApiError } from '../../lib/api';

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

// ── Types ─────────────────────────────────────────────────────

interface AuditEntry {
  id:            string;
  action:        string;
  actorId?:      string | null;
  actorEmail?:   string | null;
  targetUserId?: string | null;
  targetEmail?:  string | null;
  resourceType?: string | null;
  resourceId?:   string | null;
  ipAddress?:    string | null;
  metadata?:     Record<string, unknown> | null;
  createdAt:     string;
}

const ACTION_COLOURS: Record<string, string> = {
  USER_LOGIN:                  'text-blue-700 bg-blue-50',
  USER_LOGOUT:                 'text-slate-700 bg-slate-50',
  USER_LOGIN_FAILED:           'text-red-700 bg-red-50',
  USER_REGISTERED:             'text-green-700 bg-green-50',
  PASSWORD_CHANGED:            'text-amber-700 bg-amber-50',
  PASSWORD_RESET_REQUESTED:    'text-amber-700 bg-amber-50',
  PASSWORD_RESET_COMPLETED:    'text-amber-700 bg-amber-50',
  TWO_FA_ENABLED:              'text-purple-700 bg-purple-50',
  TWO_FA_DISABLED:             'text-red-700 bg-red-50',
  TRADE_CREDIT_REQUESTED:      'text-indigo-700 bg-indigo-50',
  TRADE_CREDIT_APPROVED:       'text-green-700 bg-green-50',
  TRADE_CREDIT_DECLINED:       'text-red-700 bg-red-50',
  TRADE_CREDIT_SETTLED:        'text-emerald-700 bg-emerald-50',
  TRADE_CREDIT_OVERDUE_FLAGGED:'text-red-700 bg-red-50',
  MTI_SCORE_OVERRIDE:          'text-amber-700 bg-amber-50',
  USER_SUSPENDED:              'text-red-700 bg-red-50',
  USER_REINSTATED:             'text-green-700 bg-green-50',
  GLOBAL_CONFIG_UPDATED:       'text-purple-700 bg-purple-50',
  SETTLEMENT_RECEIVED:         'text-emerald-700 bg-emerald-50',
  SETTLEMENT_RECONCILED:       'text-emerald-700 bg-emerald-50',
  DARAJA_STK_PUSH_FAILED:      'text-red-700 bg-red-50',
};

const DEFAULT_COLOUR = 'text-slate-700 bg-slate-50';

const ITEMS_PER_PAGE = 50;

// ── Component ─────────────────────────────────────────────────

export default function AdminAuditPage() {
  const [entries, setEntries]     = useState<AuditEntry[]>([]);
  const [total, setTotal]         = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage]           = useState(1);
  const [loading, setLoading]     = useState(false);
  const [liveCount, setLiveCount] = useState(0);
  const [connected, setConnected] = useState(false);
  const [filterAction, setFilterAction] = useState('');
  const socketRef = useRef<Socket | null>(null);

  // ── Load historical entries ──────────────────────────────────

  const fetchEntries = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page:  String(page),
        limit: String(ITEMS_PER_PAGE),
        ...(filterAction ? { action: filterAction } : {}),
      });
      const res = await api.get<{
        entries: AuditEntry[];
        total: number;
        totalPages: number;
      }>(`/admin-portal/audit?${params}`);

      setEntries(res.entries);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      console.error('Failed to load audit log:', err instanceof ApiError ? err.message : err);
    } finally {
      setLoading(false);
    }
  }, [page, filterAction]);

  useEffect(() => { void fetchEntries(); }, [fetchEntries]);

  // ── Socket.io live stream ─────────────────────────────────────

  useEffect(() => {
    const socket = io(BASE_URL, {
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket'],
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('admin:audit_log', (entry: AuditEntry) => {
      // Only prepend to the first page
      if (page === 1 && !filterAction) {
        setEntries((prev) => [entry, ...prev].slice(0, ITEMS_PER_PAGE));
        setTotal((t) => t + 1);
        setLiveCount((c) => c + 1);
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [page, filterAction]);

  // ── Render ─────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-slate-50">

      {/* Header */}
      <div className="bg-white border-b border-slate-200 px-6 py-5">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <Activity className="w-5 h-5 text-blue-600" />
              Audit Log
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">{total.toLocaleString()} total events</p>
          </div>

          {/* Live status */}
          <div className={`flex items-center gap-2 text-xs font-medium px-3 py-1.5 rounded-full ${
            connected ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-500'
          }`}>
            {connected
              ? <><Wifi className="w-3.5 h-3.5" /> Live · {liveCount} new</>
              : <><WifiOff className="w-3.5 h-3.5" /> Offline</>
            }
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border-b border-slate-200 px-6 py-3">
        <div className="max-w-7xl mx-auto flex items-center gap-3">
          <Filter className="w-4 h-4 text-slate-400" />
          <select
            value={filterAction}
            onChange={(e) => { setFilterAction(e.target.value); setPage(1); setLiveCount(0); }}
            className="text-sm rounded-lg border border-slate-300 px-3 py-1.5 focus:border-blue-500 focus:outline-none"
          >
            <option value="">All Actions</option>
            <optgroup label="Authentication">
              <option value="USER_LOGIN">Login</option>
              <option value="USER_LOGIN_FAILED">Login Failed</option>
              <option value="USER_REGISTERED">Registration</option>
              <option value="PASSWORD_CHANGED">Password Changed</option>
              <option value="TWO_FA_ENABLED">2FA Enabled</option>
            </optgroup>
            <optgroup label="Trade Credits">
              <option value="TRADE_CREDIT_REQUESTED">Credit Requested</option>
              <option value="TRADE_CREDIT_APPROVED">Credit Approved</option>
              <option value="TRADE_CREDIT_SETTLED">Credit Settled</option>
              <option value="TRADE_CREDIT_OVERDUE_FLAGGED">Credit Overdue</option>
            </optgroup>
            <optgroup label="Admin Actions">
              <option value="MTI_SCORE_OVERRIDE">Score Override</option>
              <option value="USER_SUSPENDED">User Suspended</option>
              <option value="USER_REINSTATED">User Reinstated</option>
              <option value="GLOBAL_CONFIG_UPDATED">Config Updated</option>
            </optgroup>
            <optgroup label="Payments">
              <option value="SETTLEMENT_RECEIVED">Settlement Received</option>
              <option value="SETTLEMENT_RECONCILED">Settlement Reconciled</option>
              <option value="DARAJA_STK_PUSH_FAILED">STK Push Failed</option>
            </optgroup>
          </select>

          {filterAction && (
            <button
              onClick={() => { setFilterAction(''); setPage(1); }}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              × Clear filter
            </button>
          )}
        </div>
      </div>

      {/* Entries */}
      <div className="max-w-7xl mx-auto px-6 py-4">
        <div className="mti-card overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-slate-400 text-sm">Loading audit log…</div>
          ) : entries.length === 0 ? (
            <div className="p-8 text-center text-slate-400 text-sm">No audit entries found.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {entries.map((entry) => (
                <AuditRow key={entry.id} entry={entry} />
              ))}
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 bg-slate-50">
              <span className="text-xs text-slate-500">
                Page {page} of {totalPages}
              </span>
              <div className="flex gap-2">
                <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}
                  className="p-1.5 rounded border border-slate-300 disabled:opacity-40 hover:bg-slate-100">
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}
                  className="p-1.5 rounded border border-slate-300 disabled:opacity-40 hover:bg-slate-100">
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Audit Row ─────────────────────────────────────────────────

function AuditRow({ entry }: { entry: AuditEntry }) {
  const colour = ACTION_COLOURS[entry.action] ?? DEFAULT_COLOUR;
  const time = new Date(entry.createdAt);

  return (
    <div className="flex items-start gap-4 px-4 py-3 hover:bg-slate-50 transition-colors">
      {/* Action badge */}
      <span className={`inline-flex px-2 py-0.5 rounded text-xs font-mono font-medium mt-0.5 flex-shrink-0 ${colour}`}>
        {entry.action}
      </span>

      {/* Details */}
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2 flex-wrap">
          {entry.actorEmail && (
            <span className="text-xs font-medium text-slate-700">{entry.actorEmail}</span>
          )}
          {entry.targetEmail && entry.targetEmail !== entry.actorEmail && (
            <span className="text-xs text-slate-400">→ {entry.targetEmail}</span>
          )}
          {entry.resourceType && (
            <span className="text-xs text-slate-400">[{entry.resourceType}]</span>
          )}
        </div>

        <div className="flex items-center gap-3 mt-0.5">
          {entry.ipAddress && (
            <span className="text-xs text-slate-400 font-mono">{entry.ipAddress}</span>
          )}
        </div>
      </div>

      {/* Timestamp */}
      <div className="text-xs text-slate-400 flex-shrink-0 text-right">
        <div>{time.toLocaleDateString('en-KE')}</div>
        <div className="font-mono">{time.toLocaleTimeString('en-KE')}</div>
      </div>
    </div>
  );
}
