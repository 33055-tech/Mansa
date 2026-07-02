/**
 * MTI – Stock Advances List Page (/dashboard/credits)
 *
 * Retailer's full list of stock advances (all statuses).
 * – Filter by status: ALL / PENDING / ACTIVE / SETTLED / OVERDUE
 * – Pay button for ACTIVE credits (initiates STK Push)
 * – Cancel button for PENDING credits
 * – Settlement breakdown tooltip showing 70/30 split
 * – Colour-coded due date (red when <3 days)
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Plus, Phone, Ban, Clock, AlertTriangle, ChevronRight,
  TrendingUp, CheckCircle, RefreshCw,
} from 'lucide-react';
import { DashboardLayout } from '../../../components/layout/DashboardLayout';
import { useRequireRole } from '../../../context/AuthContext';
import { tradeCreditApi, darajaApi, TradeCredit, TradeCreditStatus, ApiError } from '../../../lib/api';
import toast from 'react-hot-toast';

const FILTERS: Array<{ label: string; value: '' | TradeCreditStatus }> = [
  { label: 'All',       value: '' },
  { label: 'Pending',   value: 'PENDING' },
  { label: 'Active',    value: 'ACTIVE' },
  { label: 'Overdue',   value: 'OVERDUE' },
  { label: 'Settled',   value: 'SETTLED' },
  { label: 'Declined',  value: 'DECLINED' },
];

const STATUS_STYLES: Record<string, { label: string; className: string; icon: React.ReactNode }> = {
  PENDING:   { label: 'Awaiting Approval', className: 'bg-amber-50 text-amber-700',  icon: <Clock className="w-3 h-3" /> },
  ACTIVE:    { label: 'Active',             className: 'bg-blue-50 text-blue-700',   icon: <TrendingUp className="w-3 h-3" /> },
  OVERDUE:   { label: 'Overdue',            className: 'bg-red-50 text-red-700',     icon: <AlertTriangle className="w-3 h-3" /> },
  SETTLED:   { label: 'Settled',            className: 'bg-green-50 text-green-700', icon: <CheckCircle className="w-3 h-3" /> },
  DECLINED:  { label: 'Declined',           className: 'bg-slate-100 text-slate-500', icon: null },
  CANCELLED: { label: 'Cancelled',          className: 'bg-slate-100 text-slate-500', icon: null },
  SOFT_LOCKED:{ label: 'Soft-Locked',       className: 'bg-red-50 text-red-700',     icon: <AlertTriangle className="w-3 h-3" /> },
};

const formatKes = (kes: number): string =>
  `KES ${kes.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const daysUntilDue = (dueDate?: string | null): number | null => {
  if (!dueDate) return null;
  const diff = new Date(dueDate).getTime() - Date.now();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
};

export default function CreditsPage() {
  useRequireRole(['RETAILER']);

  const [credits, setCredits]       = useState<TradeCredit[]>([]);
  const [total, setTotal]           = useState(0);
  const [page, setPage]             = useState(1);
  const [filter, setFilter]         = useState<'' | TradeCreditStatus>('');
  const [loading, setLoading]       = useState(true);
  const [paying, setPaying]         = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const fetchCredits = useCallback(async () => {
    setLoading(true);
    try {
      const res = await tradeCreditApi.list({
        page,
        limit: 15,
        status: filter || undefined,
      });
      setCredits(res.tradeCredits);
      setTotal(res.total);
    } catch {
      toast.error('Failed to load stock advances.');
    } finally {
      setLoading(false);
    }
  }, [page, filter]);

  useEffect(() => { void fetchCredits(); }, [fetchCredits]);

  const handlePay = async (credit: TradeCredit) => {
    setPaying(credit.id);
    try {
      const res = await darajaApi.pay(credit.id);
      toast('M-PESA prompt sent to your phone. Enter your PIN to settle.', {
        icon: '📱',
        duration: 8000,
      });
      // Poll for status
      const poll = setInterval(async () => {
        try {
          const status = await darajaApi.stkStatus(res.checkoutRequestId);
          if (status.resultCode === 0) {
            clearInterval(poll);
            toast.success('Settlement complete!');
            void fetchCredits();
            setPaying(null);
          } else if (status.resultCode !== undefined && status.resultCode !== null) {
            clearInterval(poll);
            toast.error('Payment cancelled or failed. Please try again.');
            setPaying(null);
          }
        } catch {/* ignore poll errors */}
      }, 4000);
      setTimeout(() => { clearInterval(poll); setPaying(null); }, 90_000);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to initiate payment.');
      setPaying(null);
    }
  };

  const handleCancel = async (creditId: string) => {
    setCancelling(creditId);
    try {
      await tradeCreditApi.cancel(creditId);
      toast.success('Stock advance request cancelled.');
      void fetchCredits();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not cancel.');
    } finally {
      setCancelling(null);
    }
  };

  return (
    <DashboardLayout title="Stock Advances">
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-4">

        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Stock Advances</h1>
            <p className="text-xs text-slate-500">{total} total</p>
          </div>
          <Link
            href="/dashboard/credits/request"
            className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-3 py-2 rounded-lg transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New Request
          </Link>
        </div>

        {/* Status filter tabs */}
        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              onClick={() => { setFilter(f.value); setPage(1); }}
              className={[
                'flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap',
                filter === f.value
                  ? 'bg-blue-600 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:border-blue-300',
              ].join(' ')}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Refresh */}
        <div className="flex justify-end">
          <button onClick={() => void fetchCredits()} className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>

        {/* Credits list */}
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="mti-card p-4 space-y-2">
                <div className="skeleton h-4 w-48" />
                <div className="skeleton h-3 w-32" />
              </div>
            ))}
          </div>
        ) : credits.length === 0 ? (
          <div className="mti-card p-10 text-center">
            <p className="text-slate-400 text-sm">No stock advances found.</p>
            <Link href="/dashboard/credits/request"
              className="mt-3 inline-flex items-center gap-1 text-blue-600 text-sm font-medium hover:underline">
              Request your first stock advance <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            {credits.map((credit) => {
              const style  = STATUS_STYLES[credit.status] ?? STATUS_STYLES['PENDING'];
              const days   = daysUntilDue(credit.dueDate);
              const urgent = days !== null && days <= 3 && days >= 0;
              const isOverdue = days !== null && days < 0;

              return (
                <div key={credit.id} className="mti-card p-4">
                  {/* Top row */}
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {formatKes(credit.principalKes)}
                      </p>
                      <p className="text-xs text-slate-500">{credit.wholesalerName}</p>
                    </div>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 ${style.className}`}>
                      {style.icon} {style.label}
                    </span>
                  </div>

                  {/* Details row */}
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                    <span>Interest: {credit.interestRatePct}% · {formatKes(credit.interestKes)}</span>
                    <span>Fee: {formatKes(credit.facilitationFeeKes)}</span>
                    <span className="font-medium text-slate-700">
                      Total due: {formatKes(credit.totalDueKes)}
                    </span>
                  </div>

                  {/* Due date */}
                  {credit.dueDate && (
                    <p className={`text-xs mt-1 font-medium ${
                      isOverdue ? 'text-red-600' : urgent ? 'text-amber-600' : 'text-slate-400'
                    }`}>
                      {isOverdue
                        ? `⚠️ Overdue by ${Math.abs(days!)} day${Math.abs(days!) !== 1 ? 's' : ''}`
                        : days === 0
                        ? '⚠️ Due today'
                        : `Due ${new Date(credit.dueDate).toLocaleDateString('en-KE')}`}
                    </p>
                  )}

                  {/* Actions */}
                  <div className="flex gap-2 mt-3">
                    {credit.status === 'ACTIVE' && (
                      <button
                        onClick={() => void handlePay(credit)}
                        disabled={paying === credit.id}
                        className="flex items-center gap-1.5 bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white text-xs font-semibold px-3 py-2 rounded-lg transition-colors"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        {paying === credit.id ? 'Processing…' : 'Pay via M-PESA'}
                      </button>
                    )}
                    {credit.status === 'PENDING' && (
                      <button
                        onClick={() => void handleCancel(credit.id)}
                        disabled={cancelling === credit.id}
                        className="flex items-center gap-1.5 text-slate-500 hover:text-red-600 border border-slate-200 hover:border-red-300 text-xs font-medium px-3 py-2 rounded-lg transition-colors"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        {cancelling === credit.id ? 'Cancelling…' : 'Cancel Request'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Load more */}
        {credits.length > 0 && credits.length < total && (
          <button
            onClick={() => setPage((p) => p + 1)}
            className="w-full py-2.5 text-sm text-blue-600 border border-blue-200 rounded-lg hover:bg-blue-50 transition-colors"
          >
            Load more
          </button>
        )}
      </div>
    </DashboardLayout>
  );
}
