/**
 * MTI – Wholesaler Dashboard (/dashboard) – Wholesaler view
 *
 * Home view for Wholesalers. Shows:
 * – Earnings summary (principal + interest from settlements)
 * – Pending credit requests with approve/decline actions
 * – Active stock advances out (with retailer MTI scores)
 * – Wallet balance
 * – Interest rate preference setting
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  TrendingUp, Users, Clock, CheckCircle, X,
  Wallet, ChevronRight, AlertCircle, Star,
} from 'lucide-react';
import { DashboardLayout } from '../../components/layout/DashboardLayout';
import { MtiScoreBadge } from '../../components/MtiScoreBadge';
import { useRequireRole } from '../../context/AuthContext';
import { walletApi, tradeCreditApi, TradeCredit, WalletBalance } from '../../lib/api';
import toast from 'react-hot-toast';

// ── Component ─────────────────────────────────────────────────

export default function WholesalerDashboard() {
  const { user, loading: authLoading } = useRequireRole(['WHOLESALER']);

  const [balance, setBalance]           = useState<WalletBalance | null>(null);
  const [pendingCredits, setPendingCredits] = useState<TradeCredit[]>([]);
  const [activeCredits, setActiveCredits]   = useState<TradeCredit[]>([]);
  const [recentSettled, setRecentSettled]   = useState<TradeCredit[]>([]);
  const [dataLoading, setDataLoading]   = useState(true);

  // Approve/decline state
  const [actioning, setActioning] = useState<string | null>(null);
  const [declineTarget, setDeclineTarget] = useState<TradeCredit | null>(null);
  const [declineReason, setDeclineReason] = useState('');

  const fetchData = useCallback(async () => {
    if (!user) return;
    setDataLoading(true);
    try {
      const [bal, pending, active, settled] = await Promise.all([
        walletApi.balance(),
        tradeCreditApi.list({ status: 'PENDING', limit: 20 }),
        tradeCreditApi.list({ status: 'ACTIVE', limit: 10 }),
        tradeCreditApi.list({ status: 'SETTLED', limit: 5 }),
      ]);
      setBalance(bal);
      setPendingCredits(pending.tradeCredits);
      setActiveCredits(active.tradeCredits);
      setRecentSettled(settled.tradeCredits);
    } catch (err) {
      console.error(err);
    } finally {
      setDataLoading(false);
    }
  }, [user]);

  useEffect(() => { void fetchData(); }, [fetchData]);

  // ── Approve ───────────────────────────────────────────────

  const approve = async (credit: TradeCredit) => {
    setActioning(credit.id);
    try {
      await tradeCreditApi.approve(credit.id, {});
      toast.success(`Stock advance approved for ${credit.retailerName ?? 'retailer'}.`);
      void fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setActioning(null);
    }
  };

  // ── Decline ───────────────────────────────────────────────

  const submitDecline = async () => {
    if (!declineTarget) return;
    if (!declineReason.trim()) { toast.error('Please provide a reason.'); return; }
    setActioning(declineTarget.id);
    try {
      await tradeCreditApi.decline(declineTarget.id, declineReason);
      toast.success('Request declined.');
      setDeclineTarget(null);
      setDeclineReason('');
      void fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to decline.');
    } finally {
      setActioning(null);
    }
  };

  if (authLoading || !user) return <LoadingScreen />;

  // Earnings summary from wallet statement (simplified)
  const totalActiveKes   = activeCredits.reduce((s, c) => s + (c.totalDueKes ?? 0), 0);
  const totalSettledKes  = recentSettled.reduce((s, c) => s + (c.principalKes ?? 0), 0);

  return (
    <DashboardLayout title="My Dashboard">
      <div className="max-w-2xl mx-auto space-y-4 pb-20 lg:pb-4">

        {/* ── Summary cards ──────────────────────────────── */}
        <div className="grid grid-cols-2 gap-3">
          {/* Wallet balance */}
          <div className="mti-card p-4">
            <div className="flex items-center gap-2 mb-2">
              <Wallet className="w-4 h-4 text-green-500" />
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Wallet</span>
            </div>
            {dataLoading ? (
              <div className="skeleton h-7 w-28 rounded" />
            ) : (
              <p className="text-xl font-bold text-slate-900">{balance?.balanceFormatted ?? 'KES 0.00'}</p>
            )}
            <Link href="/dashboard/wallet" className="text-xs text-blue-600 mt-1 block hover:underline">
              View ledger <ChevronRight className="w-3 h-3 inline" />
            </Link>
          </div>

          {/* Active advances */}
          <div className="mti-card p-4">
            <div className="flex items-center gap-2 mb-2">
              <TrendingUp className="w-4 h-4 text-blue-500" />
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Out</span>
            </div>
            <p className="text-xl font-bold text-slate-900">
              KES {totalActiveKes.toLocaleString()}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">{activeCredits.length} active advance{activeCredits.length !== 1 ? 's' : ''}</p>
          </div>
        </div>

        {/* ── Pending credit requests ─────────────────────── */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-500" />
              Pending Requests
              {pendingCredits.length > 0 && (
                <span className="bg-amber-100 text-amber-700 text-xs font-bold px-1.5 py-0.5 rounded-full">
                  {pendingCredits.length}
                </span>
              )}
            </h2>
            <Link href="/dashboard/requests" className="text-xs text-blue-600 hover:underline">View all</Link>
          </div>

          {dataLoading ? (
            <div className="space-y-2">
              {[1,2].map(i => <div key={i} className="mti-card p-4 h-24 skeleton rounded-xl" />)}
            </div>
          ) : pendingCredits.length === 0 ? (
            <div className="mti-card p-6 text-center text-slate-400 text-sm">
              No pending requests at the moment.
            </div>
          ) : (
            <div className="space-y-2">
              {pendingCredits.map(credit => (
                <PendingRequestCard
                  key={credit.id}
                  credit={credit}
                  onApprove={() => void approve(credit)}
                  onDecline={() => { setDeclineTarget(credit); setDeclineReason(''); }}
                  actioning={actioning === credit.id}
                />
              ))}
            </div>
          )}
        </div>

        {/* ── Active stock advances ──────────────────────── */}
        {activeCredits.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-500" />
                Active Advances
              </h2>
              <Link href="/dashboard/credits" className="text-xs text-blue-600 hover:underline">View all</Link>
            </div>
            <div className="space-y-2">
              {activeCredits.map(credit => (
                <ActiveAdvanceCard key={credit.id} credit={credit} />
              ))}
            </div>
          </div>
        )}

        {/* ── Recent settlements ─────────────────────────── */}
        {recentSettled.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-green-500" />
                Recent Settlements
              </h2>
              <Link href="/dashboard/settlements" className="text-xs text-blue-600 hover:underline">View all</Link>
            </div>
            <div className="space-y-2">
              {recentSettled.map(credit => (
                <div key={credit.id} className="mti-card p-4 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{credit.retailerName ?? 'Retailer'}</p>
                    <p className="text-xs text-slate-400">
                      Settled {credit.settledAt ? new Date(credit.settledAt).toLocaleDateString('en-KE') : '—'}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold text-green-700">+KES {credit.principalKes?.toLocaleString()}</p>
                    <p className="text-xs text-slate-400">Principal received</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Decline reason modal ──────────────────────────── */}
      {declineTarget && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <h3 className="text-base font-bold text-slate-900 mb-1">Decline Stock Advance Request</h3>
            <p className="text-sm text-slate-500 mb-4">
              From: <strong>{declineTarget.retailerName ?? 'Retailer'}</strong>
              {' · '} KES {declineTarget.principalKes?.toLocaleString()}
            </p>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Reason for declining <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={3}
              value={declineReason}
              onChange={e => setDeclineReason(e.target.value)}
              placeholder="e.g. Currently out of stock, please try next week…"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm resize-none focus:border-blue-500 focus:outline-none"
            />
            <div className="flex gap-3 mt-4">
              <button onClick={() => setDeclineTarget(null)}
                className="flex-1 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200">
                Cancel
              </button>
              <button onClick={() => void submitDecline()} disabled={!!actioning || !declineReason.trim()}
                className="flex-1 px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50">
                {actioning ? 'Declining…' : 'Decline'}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}

// ── Sub-components ────────────────────────────────────────────

function PendingRequestCard({ credit, onApprove, onDecline, actioning }: {
  credit: TradeCredit;
  onApprove: () => void;
  onDecline: () => void;
  actioning: boolean;
}) {
  return (
    <div className="mti-card p-4 border-amber-200">
      <div className="flex items-start gap-3 mb-3">
        <div className="w-10 h-10 rounded-xl bg-blue-100 flex items-center justify-center flex-shrink-0">
          <span className="font-bold text-blue-700 text-sm">
            {(credit.retailerName ?? 'R').charAt(0)}
          </span>
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold text-slate-900 truncate">
              {credit.retailerName ?? 'Retailer'}
            </p>
            <MtiScoreBadge score={credit.retailerMtiScoreAtRequest} size="sm" />
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Requested {new Date(credit.requestedAt).toLocaleDateString('en-KE')}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 mb-3 text-center">
        <div className="bg-slate-50 rounded-lg p-2">
          <p className="text-xs text-slate-400">Amount</p>
          <p className="text-sm font-bold text-slate-900">KES {credit.principalKes?.toLocaleString()}</p>
        </div>
        <div className="bg-slate-50 rounded-lg p-2">
          <p className="text-xs text-slate-400">Interest</p>
          <p className="text-sm font-bold text-slate-900">{credit.interestRatePct}%</p>
        </div>
        <div className="bg-slate-50 rounded-lg p-2">
          <p className="text-xs text-slate-400">Period</p>
          <p className="text-sm font-bold text-slate-900">{credit.creditPeriodDays}d</p>
        </div>
      </div>

      <div className="flex gap-2">
        <button onClick={onDecline} disabled={actioning}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-red-600 bg-red-50 rounded-lg hover:bg-red-100 disabled:opacity-50">
          <X className="w-3.5 h-3.5" /> Decline
        </button>
        <button onClick={onApprove} disabled={actioning}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-white bg-green-600 rounded-lg hover:bg-green-700 disabled:opacity-50">
          <CheckCircle className="w-3.5 h-3.5" />
          {actioning ? 'Approving…' : 'Approve'}
        </button>
      </div>
    </div>
  );
}

function ActiveAdvanceCard({ credit }: { credit: TradeCredit }) {
  const daysUntilDue = credit.dueDate
    ? Math.ceil((new Date(credit.dueDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
    : null;
  const isOverdue = (daysUntilDue ?? 0) < 0;

  return (
    <div className={`mti-card p-4 flex items-center justify-between ${isOverdue ? 'border-red-200' : ''}`}>
      <div>
        <div className="flex items-center gap-2">
          <p className="text-sm font-semibold text-slate-900">{credit.retailerName ?? 'Retailer'}</p>
          {isOverdue && <AlertCircle className="w-3.5 h-3.5 text-red-500" />}
        </div>
        <p className="text-xs text-slate-400 mt-0.5">
          {daysUntilDue !== null
            ? isOverdue ? `${Math.abs(daysUntilDue)}d overdue` : `Due in ${daysUntilDue}d`
            : 'No due date'}
        </p>
      </div>
      <div className="text-right">
        <p className="text-sm font-bold text-slate-900">KES {credit.totalDueKes?.toLocaleString()}</p>
        <p className="text-xs text-slate-400">{credit.interestRatePct}% interest</p>
      </div>
    </div>
  );
}

function LoadingScreen() {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center">
      <div className="text-center">
        <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-sm text-slate-500 mt-3">Loading…</p>
      </div>
    </div>
  );
}
