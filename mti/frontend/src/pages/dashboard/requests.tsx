/**
 * MTI – Wholesaler Credit Requests Page (/dashboard/requests)
 *
 * Shows all incoming stock advance requests from retailers.
 * – Pending tab: approve / decline with reason
 * – Active tab: view active credits with settlement status
 * – Each card shows retailer's MTI score, capacity, and credit details
 * – Approve triggers wallet lock and status transition to ACTIVE
 * – Decline requires a reason (audit-logged)
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle, XCircle, AlertTriangle,
  Store, RefreshCw, ChevronDown, ChevronUp,
} from 'lucide-react';
import { DashboardLayout } from '../../components/layout/DashboardLayout';
import { MtiScoreBadge } from '../../components/MtiScoreBadge';
import { useRequireRole } from '../../context/AuthContext';
import { tradeCreditApi, TradeCredit, ApiError } from '../../lib/api';
import toast from 'react-hot-toast';

type Tab = 'PENDING' | 'ACTIVE' | 'SETTLED';

const formatKes = (kes: number): string =>
  `KES ${kes.toLocaleString('en-KE', { minimumFractionDigits: 2 })}`;

export default function WholesalerRequestsPage() {
  useRequireRole(['WHOLESALER']);

  const [tab, setTab]         = useState<Tab>('PENDING');
  const [credits, setCredits] = useState<TradeCredit[]>([]);
  const [total, setTotal]     = useState(0);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  // Action state
  const [actingOn, setActingOn]         = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [showDeclineFor, setShowDeclineFor] = useState<string | null>(null);

  const fetchCredits = useCallback(async () => {
    setLoading(true);
    try {
      const res = await tradeCreditApi.list({ status: tab, page: 1, limit: 30 });
      setCredits(res.tradeCredits);
      setTotal(res.total);
    } catch {
      toast.error('Failed to load requests.');
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => { void fetchCredits(); }, [fetchCredits]);

  const handleApprove = async (creditId: string) => {
    setActingOn(creditId);
    try {
      await tradeCreditApi.approve(creditId);
      toast.success('Stock advance approved and retailer notified.');
      void fetchCredits();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Approval failed.');
    } finally {
      setActingOn(null);
    }
  };

  const handleDecline = async (creditId: string) => {
    if (!declineReason.trim()) { toast.error('Please provide a reason for declining.'); return; }
    setActingOn(creditId);
    try {
      await tradeCreditApi.decline(creditId, declineReason);
      toast.success('Request declined. Retailer has been notified.');
      setShowDeclineFor(null);
      setDeclineReason('');
      void fetchCredits();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to decline.');
    } finally {
      setActingOn(null);
    }
  };

  const tabs: Array<{ key: Tab; label: string; badge?: number }> = [
    { key: 'PENDING', label: 'Pending', badge: tab === 'PENDING' ? total : undefined },
    { key: 'ACTIVE',  label: 'Active'  },
    { key: 'SETTLED', label: 'Settled' },
  ];

  return (
    <DashboardLayout title="Credit Requests">
      <div className="p-4 sm:p-6 max-w-2xl mx-auto space-y-4">

        <div className="flex items-center justify-between">
          <h1 className="text-lg font-bold text-slate-900">Credit Requests</h1>
          <button onClick={() => void fetchCredits()} className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200">
          {tabs.map(({ key, label, badge }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={[
                'px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors flex items-center gap-1.5',
                tab === key
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700',
              ].join(' ')}
            >
              {label}
              {badge !== undefined && badge > 0 && (
                <span className="bg-amber-500 text-white text-xs rounded-full px-1.5 py-0.5 leading-none">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Content */}
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="mti-card p-4 space-y-2">
                <div className="skeleton h-4 w-52" />
                <div className="skeleton h-3 w-36" />
              </div>
            ))}
          </div>
        ) : credits.length === 0 ? (
          <div className="mti-card p-10 text-center text-slate-400 text-sm">
            No {tab.toLowerCase()} requests.
          </div>
        ) : (
          <div className="space-y-3">
            {credits.map((credit) => {
              const isExpanded    = expanded === credit.id;
              const showDecline   = showDeclineFor === credit.id;
              const days          = credit.dueDate
                ? Math.ceil((new Date(credit.dueDate).getTime() - Date.now()) / 86400000)
                : null;

              return (
                <div key={credit.id} className="mti-card overflow-hidden">
                  {/* Card header */}
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      {/* Retailer info */}
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center flex-shrink-0">
                          <Store className="w-4.5 h-4.5 text-slate-500" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{credit.retailerName}</p>
                          <p className="text-xs text-slate-500">{credit.wholesalerName ?? ""}</p>
                          <div className="mt-1">
                            <MtiScoreBadge score={credit.retailerMtiScoreAtRequest ?? 50} size="sm" />
                          </div>
                        </div>
                      </div>

                      {/* Amount */}
                      <div className="text-right">
                        <p className="text-sm font-bold text-slate-900">{formatKes(credit.principalKes)}</p>
                        <p className="text-xs text-slate-500">{credit.interestRatePct}% interest</p>
                      </div>
                    </div>

                    {/* Summary */}
                    <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                      <div className="bg-slate-50 rounded-lg p-2 text-center">
                        <p className="text-slate-400">Principal</p>
                        <p className="font-medium text-slate-700">{formatKes(credit.principalKes)}</p>
                      </div>
                      <div className="bg-slate-50 rounded-lg p-2 text-center">
                        <p className="text-slate-400">Interest</p>
                        <p className="font-medium text-slate-700">{formatKes(credit.interestKes)}</p>
                      </div>
                      <div className="bg-blue-50 rounded-lg p-2 text-center">
                        <p className="text-blue-400">Your share</p>
                        <p className="font-bold text-blue-700">
                          {formatKes(credit.principalKes + credit.interestKes * 0.7)}
                        </p>
                      </div>
                    </div>

                    {/* Due date for active credits */}
                    {tab === 'ACTIVE' && credit.dueDate && days !== null && (
                      <p className={`text-xs mt-2 font-medium ${
                        days < 0 ? 'text-red-600' : days <= 3 ? 'text-amber-600' : 'text-slate-400'
                      }`}>
                        {days < 0
                          ? `⚠️ Overdue by ${Math.abs(days)} days`
                          : days === 0 ? '⚠️ Due today'
                          : `📅 Due in ${days} days · ${new Date(credit.dueDate).toLocaleDateString('en-KE')}`}
                      </p>
                    )}

                    {/* Requested at */}
                    <p className="text-xs text-slate-400 mt-1">
                      Requested {new Date(credit.requestedAt).toLocaleDateString('en-KE')}
                    </p>

                    {/* Expand toggle for goods description */}
                    {credit.goodsDescription && (
                      <button
                        onClick={() => setExpanded(isExpanded ? null : credit.id)}
                        className="flex items-center gap-1 text-xs text-blue-600 mt-2 hover:underline"
                      >
                        {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        {isExpanded ? 'Hide details' : 'View goods description'}
                      </button>
                    )}

                    {isExpanded && credit.goodsDescription && (
                      <p className="text-xs text-slate-600 mt-2 p-2 bg-slate-50 rounded-lg">
                        {credit.goodsDescription}
                      </p>
                    )}
                  </div>

                  {/* Action bar (PENDING only) */}
                  {tab === 'PENDING' && (
                    <div className="border-t border-slate-100 p-3 bg-slate-50">
                      {!showDecline ? (
                        <div className="flex gap-2">
                          <button
                            onClick={() => void handleApprove(credit.id)}
                            disabled={actingOn === credit.id}
                            className="flex-1 flex items-center justify-center gap-1.5 bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white text-xs font-semibold py-2 rounded-lg transition-colors"
                          >
                            <CheckCircle className="w-3.5 h-3.5" />
                            {actingOn === credit.id ? 'Approving…' : 'Approve'}
                          </button>
                          <button
                            onClick={() => setShowDeclineFor(credit.id)}
                            className="flex-1 flex items-center justify-center gap-1.5 border border-red-300 text-red-600 hover:bg-red-50 text-xs font-medium py-2 rounded-lg transition-colors"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Decline
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <textarea
                            rows={2}
                            placeholder="Reason for declining (required)…"
                            value={declineReason}
                            onChange={(e) => setDeclineReason(e.target.value)}
                            className="w-full text-xs rounded-lg border border-slate-300 px-3 py-2 resize-none focus:border-red-400 focus:outline-none"
                          />
                          <div className="flex gap-2">
                            <button
                              onClick={() => { setShowDeclineFor(null); setDeclineReason(''); }}
                              className="flex-1 text-xs text-slate-500 border border-slate-200 py-2 rounded-lg hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={() => void handleDecline(credit.id)}
                              disabled={actingOn === credit.id || !declineReason.trim()}
                              className="flex-1 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold py-2 rounded-lg transition-colors"
                            >
                              {actingOn === credit.id ? 'Declining…' : 'Confirm Decline'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
