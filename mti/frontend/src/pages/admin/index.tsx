/**
 * MTI – Admin Portal Dashboard (/admin)
 *
 * Real-time platform dashboard for Super-Admins.
 * Stats update live via Socket.io — no manual refresh needed.
 *
 * Sections:
 * – Summary stat cards (users, active credits, platform revenue)
 * – MTI score distribution bar chart
 * – Recent audit log stream (live)
 * – Quick action links (user search, config, audit full view)
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Users, TrendingUp, AlertTriangle, CheckCircle,
  Activity, Settings, Search, Shield, RefreshCw,
} from 'lucide-react';
import { io, Socket } from 'socket.io-client';
import { api } from '../../lib/api';

// ── Types ─────────────────────────────────────────────────────

interface PlatformStats {
  users:        { total: number; retailers: number; wholesalers: number; active: number; suspended: number };
  tradeCredits: { total: number; active: number; settled: number; overdue: number; totalValueKes: number };
  settlements:  { totalAmountKes: number; platformShareKes: number; last30DaysKes: number; last30DaysCount: number };
  scores:       { averageMtiScore: number; softLockedCount: number; tier1Count: number; tier2Count: number; tier3Count: number; tier4Count: number };
}

interface AuditLogEntry {
  id:           string;
  action:       string;
  actorId?:     string | null;
  targetUserId?: string | null;
  resourceType?: string | null;
  resourceId?:   string | null;
  metadata?:    unknown;
  createdAt:    string;
}

// ── Constants ─────────────────────────────────────────────────

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const MAX_LIVE_LOGS = 50;

// ── Dashboard ─────────────────────────────────────────────────

export default function AdminDashboard() {
  const [stats, setStats]       = useState<PlatformStats | null>(null);
  const [liveLogs, setLiveLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading]   = useState(true);
  const [connected, setConnected] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // ── Fetch initial stats ───────────────────────────────────────
  const fetchStats = useCallback(async () => {
    try {
      const data = await api.get<{ stats: PlatformStats }>('/admin-portal/stats');
      setStats(data.stats);
      setLastUpdated(new Date());
    } catch (err) {
      console.error('Failed to fetch stats:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  // ── Socket.io real-time updates ───────────────────────────────
  useEffect(() => {
    const socket: Socket = io(API_URL, {
      path: '/socket.io',
      withCredentials: true,   // Send HttpOnly cookie
      transports: ['websocket'],
    });

    socket.on('connect', () => {
      setConnected(true);
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    // Real-time audit log stream
    socket.on('admin:audit_log', (entry: AuditLogEntry) => {
      setLiveLogs((prev) => [entry, ...prev].slice(0, MAX_LIVE_LOGS));
    });

    // Stats refresh pushed from server
    socket.on('admin:stats_update', (updatedStats: PlatformStats) => {
      setStats(updatedStats);
      setLastUpdated(new Date());
    });

    // System alerts
    socket.on('admin:system_alert', (alert: { severity: string; message: string }) => {
      console.warn('SYSTEM ALERT:', alert);
      // In production: show toast + persist to alerts list
    });

    return () => { socket.disconnect(); };
  }, []);

  if (loading) return <DashboardSkeleton />;

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 px-6 py-4 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Shield className="w-6 h-6 text-blue-600" />
            <h1 className="text-lg font-bold text-slate-900">MTI Admin Portal</h1>
          </div>
          <div className="flex items-center gap-4">
            {/* Live connection indicator */}
            <div className="flex items-center gap-2 text-sm">
              <span className={`w-2 h-2 rounded-full ${connected ? 'bg-green-500 animate-pulse' : 'bg-red-400'}`} />
              <span className="text-slate-500">{connected ? 'Live' : 'Reconnecting…'}</span>
            </div>
            {lastUpdated && (
              <span className="text-xs text-slate-400">
                Updated {lastUpdated.toLocaleTimeString()}
              </span>
            )}
            <button
              onClick={() => void fetchStats()}
              className="p-2 rounded-lg hover:bg-slate-100 text-slate-500"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Quick actions */}
        <div className="flex gap-2 flex-wrap">
          {[
            { href: '/admin/users',  icon: <Search className="w-4 h-4" />,   label: 'Search Users' },
            { href: '/admin/config', icon: <Settings className="w-4 h-4" />,  label: 'Config' },
            { href: '/admin/audit',  icon: <Activity className="w-4 h-4" />,  label: 'Audit Logs' },
          ].map(({ href, icon, label }) => (
            <a
              key={href}
              href={href}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors"
            >
              {icon}
              {label}
            </a>
          ))}
        </div>

        {/* Stats grid */}
        {stats && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <StatCard
                label="Total Users"
                value={stats.users.total.toLocaleString()}
                sub={`${stats.users.suspended} suspended`}
                icon={<Users className="w-5 h-5 text-blue-600" />}
                color="blue"
              />
              <StatCard
                label="Active Credits"
                value={stats.tradeCredits.active.toLocaleString()}
                sub={`${stats.tradeCredits.overdue} overdue`}
                icon={<TrendingUp className="w-5 h-5 text-green-600" />}
                color={stats.tradeCredits.overdue > 0 ? 'amber' : 'green'}
              />
              <StatCard
                label="Soft-Locked"
                value={stats.scores.softLockedCount.toLocaleString()}
                sub="retailers"
                icon={<AlertTriangle className="w-5 h-5 text-amber-500" />}
                color="amber"
              />
              <StatCard
                label="Platform Revenue (30d)"
                value={`KES ${stats.settlements.last30DaysKes.toLocaleString()}`}
                sub={`${stats.settlements.last30DaysCount} settlements`}
                icon={<CheckCircle className="w-5 h-5 text-purple-600" />}
                color="purple"
              />
            </div>

            {/* Score distribution */}
            <div className="mti-card p-4">
              <h2 className="text-sm font-semibold text-slate-700 mb-4">MTI Score Distribution</h2>
              <ScoreDistribution
                tier1={stats.scores.tier1Count}
                tier2={stats.scores.tier2Count}
                tier3={stats.scores.tier3Count}
                tier4={stats.scores.tier4Count}
                avg={stats.scores.averageMtiScore}
              />
            </div>

            {/* Financial summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="mti-card p-4">
                <p className="text-xs text-slate-500 mb-1">Total Stock Advances</p>
                <p className="text-xl font-bold text-slate-900">
                  KES {stats.tradeCredits.totalValueKes.toLocaleString()}
                </p>
                <p className="text-xs text-slate-400 mt-1">{stats.tradeCredits.total} credits total</p>
              </div>
              <div className="mti-card p-4">
                <p className="text-xs text-slate-500 mb-1">Total Settled</p>
                <p className="text-xl font-bold text-green-700">
                  KES {stats.settlements.totalAmountKes.toLocaleString()}
                </p>
                <p className="text-xs text-slate-400 mt-1">{stats.tradeCredits.settled} completed</p>
              </div>
              <div className="mti-card p-4">
                <p className="text-xs text-slate-500 mb-1">Platform Revenue (all-time)</p>
                <p className="text-xl font-bold text-purple-700">
                  KES {stats.settlements.platformShareKes.toLocaleString()}
                </p>
                <p className="text-xs text-slate-400 mt-1">Fee + 30% interest</p>
              </div>
            </div>
          </>
        )}

        {/* Live audit log feed */}
        <div className="mti-card">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <Activity className="w-4 h-4 text-blue-500" />
              Live Activity Feed
            </h2>
            <span className="text-xs text-slate-400">{liveLogs.length} recent events</span>
          </div>
          <div className="divide-y divide-slate-50 max-h-80 overflow-y-auto">
            {liveLogs.length === 0 ? (
              <div className="px-4 py-8 text-center text-slate-400 text-sm">
                Waiting for activity…
              </div>
            ) : (
              liveLogs.map((log) => (
                <AuditLogRow key={log.id} log={log} />
              ))
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────

function StatCard({ label, value, sub, icon, color }: {
  label: string; value: string; sub: string;
  icon: React.ReactNode;
  color: 'blue' | 'green' | 'amber' | 'purple';
}) {
  const colors = {
    blue:   'bg-blue-50',
    green:  'bg-green-50',
    amber:  'bg-amber-50',
    purple: 'bg-purple-50',
  };
  return (
    <div className="mti-card p-4">
      <div className={`inline-flex p-2 rounded-lg ${colors[color]} mb-3`}>{icon}</div>
      <p className="text-xl font-bold text-slate-900">{value}</p>
      <p className="text-xs text-slate-500 mt-1">{label}</p>
      <p className="text-xs text-slate-400">{sub}</p>
    </div>
  );
}

function ScoreDistribution({ tier1, tier2, tier3, tier4, avg }: {
  tier1: number; tier2: number; tier3: number; tier4: number; avg: number;
}) {
  const total = tier1 + tier2 + tier3 + tier4 || 1;
  const bars = [
    { label: 'Bronze (0–40)',    count: tier1, color: 'bg-orange-400', pct: (tier1 / total) * 100 },
    { label: 'Silver (41–70)',   count: tier2, color: 'bg-slate-400',  pct: (tier2 / total) * 100 },
    { label: 'Gold (71–90)',     count: tier3, color: 'bg-yellow-400', pct: (tier3 / total) * 100 },
    { label: 'Platinum (91–100)',count: tier4, color: 'bg-purple-500', pct: (tier4 / total) * 100 },
  ];
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-xs text-slate-500">Average MTI Score:</span>
        <span className="font-bold text-slate-900">{avg}</span>
      </div>
      {bars.map((b) => (
        <div key={b.label} className="flex items-center gap-3">
          <span className="text-xs text-slate-500 w-36 shrink-0">{b.label}</span>
          <div className="flex-1 bg-slate-100 rounded-full h-2">
            <div
              className={`h-2 rounded-full ${b.color} transition-all`}
              style={{ width: `${b.pct}%` }}
            />
          </div>
          <span className="text-xs text-slate-600 w-8 text-right">{b.count}</span>
        </div>
      ))}
    </div>
  );
}

function AuditLogRow({ log }: { log: AuditLogEntry }) {
  const time = new Date(log.createdAt).toLocaleTimeString();
  return (
    <div className="px-4 py-2.5 flex items-start gap-3 hover:bg-slate-50">
      <span className="text-xs text-slate-400 shrink-0 mt-0.5 w-16">{time}</span>
      <span className="text-xs font-mono text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded shrink-0">
        {log.action}
      </span>
      <span className="text-xs text-slate-500 truncate">
        {log.resourceType ? `${log.resourceType} ${log.resourceId ?? ''}` : ''}
      </span>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-7xl mx-auto space-y-4">
        <div className="skeleton h-12 w-48" />
        <div className="grid grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="mti-card p-4 space-y-3">
              <div className="skeleton h-8 w-8 rounded-lg" />
              <div className="skeleton h-6 w-24" />
              <div className="skeleton h-4 w-16" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
