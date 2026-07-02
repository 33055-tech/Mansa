/**
 * MTI – Retailer Dashboard (/dashboard)
 *
 * Home view for Retailers. Shows:
 * – MTI score card with tier badge and capacity breakdown
 * – Wallet balance (Redis-cached, live)
 * – Active stock advances with due dates and pay button
 * – Recent settlement history
 * – Soft-lock alert when active
 * – Quick "Request Stock Advance" CTA
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  TrendingUp, AlertTriangle, CheckCircle, CreditCard,
  ChevronRight, ArrowUpRight, Plus, Wallet, Phone,
} from 'lucide-react';
import { DashboardLayout } from '../../components/layout/DashboardLayout';
import { MtiScoreBadge } from '../../components/MtiScoreBadge';
import { useRequireRole } from '../../context/AuthContext';
import { walletApi, tradeCreditApi, darajaApi, TradeCredit, WalletBalance, TradeCreditCapacity } from '../../lib/api';
import toast from 'react-hot-toast';

// ── Status formatting ─────────────────────────────────────────

const STATUS_CONFIG: Record<string, { label: string; colour: string }> = {
  PENDING:  { label: 'Pending Approval', colour: 'bg-amber-50 text-amber-700' },
  ACTIVE:   { label: 'Active',           colour: 'bg-blue-50 text-blue-700'   },
  SETTLED:  { label: 'Settled',          colour: 'bg-green-50 text-green-700' },
  OVERDUE:  { label: 'Overdue',          colour: 'bg-red-50 text-red-700'     },
  DECLINED: { label: 'Declined',         colour: 'bg-slate-100 text-slate-500' },
  CANCELLED:{ label: 'Cancelled',        colour: 'bg-slate-100 text-slate-500' },
};

// ── Component ─────────────────────────────────────────────────

export default function RetailerDashboard() {
  const { user, loading: authLoading } = useRequireRole(['RETAILER']);

  const [balance, setBalance]       = useState<WalletBalance | null>(null);
  const [capacity, setCapacity]     = useState<TradeCreditCapacity | null>(null);
  const [credits, setCredits]       = useState<TradeCredit[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  // STK Push state
  const [paying, setPaying]         = useState<string | null>(null);   // tradeCreditId
  const [stkPollId, setStkPollId]   = useState<NodeJS.Timeout | null>(null);

  const fetchData = useCallback(async () => {
    if (!user) return;
    setDataLoading(true);
    try {
      const [bal, cap, creditList] = await Promise.all([
        walletApi.balance(),
        tradeCreditApi.capacity(),
        tradeCreditApi.list({ page: 1, limit: 10 }),
      ]);
      setBalance(bal);
      setCapacity(cap);
      setCredits(creditList.tradeCredits);
    } catch {
      /* handled by individual components */
    } finally {
      setDataLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // Cleanup STK poll on unmount
  useEffect(() => {
    return () => { if (stkPollId) clearInterval(stkPollId); };
  }, [stkPollId]);

  // ── STK Push payment flow ─────────────────────────────────

  const initiatePayment = async (credit: TradeCredit) => {
    if (paying) return;
    setPaying(credit.id);
    try {
      const { checkoutRequestId, totalDueKes } = await darajaApi.pay(credit.id);

      toast.success(
        `M-PESA request sent! Check your phone and enter your PIN to pay KES ${totalDueKes.toLocaleString()}.`,
        { duration: 8000 },
      );

      // Poll STK status every 5 seconds for up to 2 minutes
      let attempts = 0;
      const poll = setInterval(async () => {
        attempts++;
        try {
          const status = await darajaApi.stkStatus(checkoutRequestId);
          if (status.status === 'COMPLETED') {
            clearInterval(poll);
            setStkPollId(null);
            setPaying(null);
            toast.success('Payment confirmed! Settlement is being processed.');
            void fetchData();
          } else if (status.status === 'FAILED') {
            clearInterval(poll);
            setStkPollId(null);
            setPaying(null);
            toast.error(status.resultDesc ?? 'Payment failed. Please try again.');
          }
        } catch { /* network error – keep polling */ }

        if (attempts >= 24) {  // 2 minutes
          clearInterval(poll);
          setStkPollId(null);
          setPaying(null);
          toast('Payment request timed out. Please check your M-PESA messages.', { icon: '⚠️' });
        }
      }, 5000);

      setStkPollId(poll);
    } catch (err) {
      setPaying(null);
      toast.error(err instanceof Error ? err.message : 'Failed to initiate payment.');
    }
  };

  if (authLoading || !user) return <LoadingScreen />;

  const activeCredits  = credits.filter(c => c.status === 'ACTIVE' || c.status === 'OVERDUE');
  const recentSettled  = credits.filter(c => c.status === 'SETTLED').slice(0, 3);
  const pendingCredits = credits.filter(c => c.status === 'PENDING');

  return (
    <DashboardLayout title="My Dashboard">
      <div className="max-w-2xl mx-auto space-y-4 pb-20 lg:pb-4">

        {/* ── Soft-lock alert ────────────────────────────── */}
        {capacity?.softLockActive && (
          <div className="mti-card border-red-200 bg-red-50 p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-red-800">Account Soft-Locked</p>
              <p className="text-xs text-red-600 mt-0.5">
                You have an overdue stock advance. Settle it to unlock new credit requests.
              </p>
            </div>
          </div>
        )}

        {/* ── Score + Capacity Card ──────────────────────── */}
        <div className="mti-card p-5">
          <div className="flex items-start justify-between mb-4">
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">MTI Score</p>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-4xl font-bold text-slate-900">{user.mtiScore}</span>
                <MtiScoreBadge score={user.mtiScore} size="sm" showLabel />
              </div>
            </div>
            <TrendingUp className="w-8 h-8 text-blue-200" />
          </div>

          {/* Capacity bar */}
          {capacity && (
            <div>
              <div className="flex justify-between text-xs text-slate-500 mb-1.5">
                <span>Stock Advance Capacity</span>
                <span>{capacity.activeCredits} / {capacity.maxActiveCredits} used</span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    capacity.activeCredits >= capacity.maxActiveCredits
                      ? 'bg-red-500'
                      : capacity.activeCredits / capacity.maxActiveCredits > 0.7
                      ? 'bg-amber-500'
                      : 'bg-blue-500'
                  }`}
                  style={{ width: `${(capacity.activeCredits / capacity.maxActiveCredits) * 100}%` }}
                />
              </div>
              <p className="text-xs text-slate-400 mt-1.5">
                {capacity.availableSlots > 0
                  ? `${capacity.availableSlots} slot${capacity.availableSlots !== 1 ? 's' : ''} available`
                  : 'No capacity available'}
              </p>
            </div>
          )}
        </div>

        {/* ── Wallet Balance Card ────────────────────────── */}
        <div className="mti-card p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Wallet Balance</p>
              {dataLoading ? (
                <div className="skeleton h-8 w-36 mt-1 rounded" />
              ) : (
                <p className="text-3xl font-bold text-slate-900 mt-1">
                  {balance?.balanceFormatted ?? 'KES 0.00'}
                </p>
              )}
              {balance && balance.lockedKes > 0 && (
                <p className="text-xs text-slate-400 mt-0.5">
                  {balance.availableFormatted} available · KES {balance.lockedKes.toLocaleString()} locked
                </p>
              )}
            </div>
            <Wallet className="w-8 h-8 text-green-200" />
          </div>
          <Link href="/dashboard/wallet"
            className="mt-3 flex items-center gap-1 text-xs text-blue-600 font-medium hover:underline">
            View ledger history <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* ── Quick actions ──────────────────────────────── */}
        <div className="grid grid-cols-2 gap-3">
          <Link href="/dashboard/credits/request"
            className={`mti-card p-4 flex flex-col items-center gap-2 text-center transition-colors ${
              capacity?.canRequest === false
                ? 'opacity-50 pointer-events-none'
                : 'hover:border-blue-300 hover:bg-blue-50/30'
            }`}>
            <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
              <Plus className="w-5 h-5 text-blue-600" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Request Advance</p>
              <p className="text-xs text-slate-400">New stock advance</p>
            </div>
          </Link>

          <Link href="/discovery"
            className="mti-card p-4 flex flex-col items-center gap-2 text-center hover:border-emerald-300 hover:bg-emerald-50/30 transition-colors">
            <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
              <ArrowUpRight className="w-5 h-5 text-emerald-600" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Find Wholesalers</p>
              <p className="text-xs text-slate-400">Near me</p>
            </div>
          </Link>
        </div>

        {/* ── Pending approvals ──────────────────────────── */}
        {pendingCredits.length > 0 && (
          <div>
            <h2 className="text-sm font-semibold text-slate-700 mb-2">Awaiting Approval</h2>
            <div className="space-y-2">
              {pendingCredits.map(credit => (
                <TradeCreditCard key={credit.id} credit={credit} />
              ))}
            </div>
          </div>
        )}

        {/* ── Active stock advances ──────────────────────── */}
        {activeCredits.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-semibold text-slate-700">Active Stock Advances</h2>
              <Link href="/dashboard/credits" className="text-xs text-blue-600 hover:underline">
                View all
              </Link>
            </div>
            <div className="space-y-2">
              {activeCredits.map(credit => (
                <TradeCreditCard
                  key={credit.id}
                  credit={credit}
                  onPay={credit.status === 'ACTIVE' || credit.status === 'OVERDUE'
                    ? () => void initiatePayment(credit)
                    : undefined}
                  paying={paying === credit.id}
                />
              ))}
            </div>
          </div>
        )}

        {/* ── Recent settlements ────────────────────────── */}
        {recentSettled.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-semibold text-slate-700">Recent Settlements</h2>
              <Link href="/dashboard/settlements" className="text-xs text-blue-600 hover:underline">View all</Link>
            </div>
            <div className="space-y-2">
              {recentSettled.map(credit => (
                <TradeCreditCard key={credit.id} credit={credit} />
              ))}
            </div>
          </div>
        )}

        {/* Empty state */}
        {!dataLoading && credits.length === 0 && (
          <div className="mti-card p-10 text-center">
            <CreditCard className="w-10 h-10 text-slate-200 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-700">No stock advances yet</p>
            <p className="text-xs text-slate-400 mt-1">Request your first advance to get started.</p>
            <Link href="/dashboard/credits/request"
              className="mt-4 inline-flex items-center gap-1.5 bg-blue-600 text-white text-sm font-medium px-4 py-2 rounded-lg hover:bg-blue-700">
              <Plus className="w-4 h-4" /> Request Advance
            </Link>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

// ── Sub-components ────────────────────────────────────────────

function TradeCreditCard({
  credit, onPay, paying,
}: {
  credit: TradeCredit;
  onPay?: () => void;
  paying?: boolean;
}) {
  const cfg = STATUS_CONFIG[credit.status] ?? STATUS_CONFIG.ACTIVE;
  const isOverdue = credit.status === 'OVERDUE';
  const daysUntilDue = credit.dueDate
    ? Math.ceil((new Date(credit.dueDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
    : null;

  return (
    <div className={`mti-card p-4 ${isOverdue ? 'border-red-200' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${cfg.colour}`}>
              {cfg.label}
            </span>
            {isOverdue && <AlertTriangle className="w-3.5 h-3.5 text-red-500" />}
          </div>

          <p className="text-base font-bold text-slate-900">
            KES {credit.totalDueKes?.toLocaleString() ?? credit.principalKes?.toLocaleString()}
          </p>

          <div className="flex items-center gap-3 mt-1 text-xs text-slate-400">
            <span>{credit.interestRatePct}% interest</span>
            {credit.dueDate && (
              <span className={daysUntilDue !== null && daysUntilDue < 5 ? 'text-red-500 font-medium' : ''}>
                {daysUntilDue !== null && daysUntilDue < 0
                  ? `${Math.abs(daysUntilDue)}d overdue`
                  : daysUntilDue !== null
                  ? `Due in ${daysUntilDue}d`
                  : `Due ${new Date(credit.dueDate).toLocaleDateString('en-KE')}`}
              </span>
            )}
          </div>
        </div>

        {onPay && (
          <button
            onClick={onPay}
            disabled={paying}
            className={[
              'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold',
              'bg-green-600 text-white hover:bg-green-700 transition-colors',
              'disabled:opacity-60 disabled:cursor-not-allowed flex-shrink-0',
            ].join(' ')}
          >
            <Phone className="w-3.5 h-3.5" />
            {paying ? 'Sending…' : 'Pay via M-PESA'}
          </button>
        )}

        {credit.status === 'SETTLED' && (
          <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0" />
        )}
      </div>
    </div>
  );
}

function LoadingScreen() {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center">
      <div className="text-center">
        <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-sm text-slate-500 mt-3">Loading dashboard…</p>
      </div>
    </div>
  );
}
