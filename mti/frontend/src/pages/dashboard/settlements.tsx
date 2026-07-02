/**
 * MTI – Settlements History Page (/dashboard/settlements)
 *
 * Shared by both Retailers and Wholesalers.
 *
 * Retailers see: payments they have made, amount, receipt, on-time status.
 * Wholesalers see: payments received, principal + their 70% interest share.
 *
 * Both see: M-PESA receipt number, MTI score change on each settlement,
 * and the 70/30 distribution breakdown.
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle, Clock, AlertTriangle, TrendingUp, TrendingDown,
  Receipt, RefreshCw,
} from 'lucide-react';
import { DashboardLayout } from '../../components/layout/DashboardLayout';
import { useRequireRole } from '../../context/AuthContext';
import { api, ApiError } from '../../lib/api';
import toast from 'react-hot-toast';

interface Settlement {
  id:                     string;
  tradeCreditId:          string;
  retailerName:           string;
  wholesalerName:         string;
  amountKes:              number;
  principalPortionKes:    number;
  interestPortionKes:     number;
  wholesalerShareKes:     number;
  platformShareKes:       number;
  facilitationFeeKes:     number;
  mpesaReceiptNumber:     string;
  mpesaTransactionDate:   string;
  wasOnTime:              boolean;
  daysFromDueDate:        number;
  mtiScoreBeforeSettlement: number;
  mtiScoreAfterSettlement:  number;
  status:                 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  createdAt:              string;
}

interface SettlementsResponse {
  settlements: Settlement[];
  total:       number;
  page:        number;
  totalPages:  number;
}

const formatKes = (kes: number): string =>
  `KES ${kes.toLocaleString('en-KE', { minimumFractionDigits: 2 })}`;

const scoreDelta = (before: number, after: number): number => after - before;

export default function SettlementsPage() {
  const { user } = useRequireRole(['RETAILER', 'WHOLESALER']);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [total, setTotal]             = useState(0);
  const [page, setPage]               = useState(1);
  const [loading, setLoading]         = useState(true);
  const [expanded, setExpanded]       = useState<string | null>(null);

  const fetchSettlements = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '15' });
      const res = await api.get<SettlementsResponse>(
        `/api/settlements?${params.toString()}`,
      );
      setSettlements(res.settlements);
      setTotal(res.total);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to load settlements.');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { void fetchSettlements(); }, [fetchSettlements]);

  const isRetailer = user?.role === 'RETAILER';

  return (
    <DashboardLayout title="Settlements">
      <div className="p-4 sm:p-6 max-w-2xl mx-auto space-y-4">

        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Settlement History</h1>
            <p className="text-xs text-slate-500">{total} total settlements</p>
          </div>
          <button
            onClick={() => void fetchSettlements()}
            className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>

        {/* List */}
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="mti-card p-4 space-y-2">
                <div className="flex justify-between">
                  <div className="space-y-1.5">
                    <div className="skeleton h-4 w-40" />
                    <div className="skeleton h-3 w-28" />
                  </div>
                  <div className="skeleton h-6 w-24 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ) : settlements.length === 0 ? (
          <div className="mti-card p-10 text-center">
            <Receipt className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-400">No settlements yet.</p>
            <p className="text-xs text-slate-300 mt-1">
              Settlements appear here once a stock advance is paid via M-PESA.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {settlements.map((s) => {
              const isOpen = expanded === s.id;
              const delta  = scoreDelta(s.mtiScoreBeforeSettlement, s.mtiScoreAfterSettlement);

              return (
                <div key={s.id} className="mti-card overflow-hidden">
                  {/* Main row */}
                  <button
                    className="w-full p-4 text-left hover:bg-slate-50 transition-colors"
                    onClick={() => setExpanded(isOpen ? null : s.id)}
                  >
                    <div className="flex items-start justify-between gap-3">
                      {/* Left */}
                      <div className="flex items-start gap-3">
                        <div className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${
                          s.wasOnTime ? 'bg-green-50' : 'bg-red-50'
                        }`}>
                          {s.wasOnTime
                            ? <CheckCircle className="w-4.5 h-4.5 text-green-600" />
                            : <AlertTriangle className="w-4.5 h-4.5 text-red-500" />}
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {isRetailer ? s.wholesalerName : s.retailerName}
                          </p>
                          <p className="text-xs text-slate-500">
                            {new Date(s.mpesaTransactionDate).toLocaleDateString('en-KE')}
                            {' · '}
                            <span className="font-mono text-slate-400">{s.mpesaReceiptNumber}</span>
                          </p>
                          <p className={`text-xs mt-0.5 font-medium ${
                            s.wasOnTime ? 'text-green-600' : 'text-red-500'
                          }`}>
                            {s.wasOnTime
                              ? `✓ On time${s.daysFromDueDate < 0 ? ` (${Math.abs(s.daysFromDueDate)} days early)` : ''}`
                              : `✗ ${s.daysFromDueDate} day${s.daysFromDueDate !== 1 ? 's' : ''} late`}
                          </p>
                        </div>
                      </div>

                      {/* Right */}
                      <div className="text-right flex-shrink-0">
                        <p className="text-sm font-bold text-slate-900">
                          {isRetailer
                            ? formatKes(s.amountKes)          /* what retailer paid */
                            : formatKes(s.wholesalerShareKes) /* what wholesaler received */}
                        </p>
                        {/* MTI score delta (retailer only) */}
                        {isRetailer && delta !== 0 && (
                          <p className={`text-xs font-medium flex items-center justify-end gap-0.5 mt-0.5 ${
                            delta > 0 ? 'text-green-600' : 'text-red-500'
                          }`}>
                            {delta > 0
                              ? <TrendingUp className="w-3 h-3" />
                              : <TrendingDown className="w-3 h-3" />}
                            MTI {delta > 0 ? '+' : ''}{delta}
                          </p>
                        )}
                      </div>
                    </div>
                  </button>

                  {/* Expanded breakdown */}
                  {isOpen && (
                    <div className="border-t border-slate-100 px-4 py-3 bg-slate-50 space-y-2">
                      <p className="text-xs font-semibold text-slate-600 mb-1">Settlement Breakdown</p>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <p className="text-slate-400">Total paid</p>
                          <p className="font-medium text-slate-700">{formatKes(s.amountKes)}</p>
                        </div>
                        <div>
                          <p className="text-slate-400">Principal</p>
                          <p className="font-medium text-slate-700">{formatKes(s.principalPortionKes)}</p>
                        </div>
                        <div>
                          <p className="text-slate-400">Interest</p>
                          <p className="font-medium text-slate-700">{formatKes(s.interestPortionKes)}</p>
                        </div>
                        <div>
                          <p className="text-slate-400">Facilitation fee</p>
                          <p className="font-medium text-slate-700">{formatKes(s.facilitationFeeKes)}</p>
                        </div>
                        <div className="bg-emerald-50 rounded p-1.5">
                          <p className="text-emerald-500">Wholesaler received (70%+principal)</p>
                          <p className="font-bold text-emerald-700">{formatKes(s.wholesalerShareKes)}</p>
                        </div>
                        <div className="bg-blue-50 rounded p-1.5">
                          <p className="text-blue-400">Platform fee (30%+fee)</p>
                          <p className="font-bold text-blue-700">{formatKes(s.platformShareKes)}</p>
                        </div>
                      </div>
                      {isRetailer && (
                        <div className="flex items-center gap-2 pt-1">
                          <div className="flex items-center gap-1 text-xs">
                            <span className="text-slate-400">MTI score:</span>
                            <span className="font-medium text-slate-700">{s.mtiScoreBeforeSettlement}</span>
                            <span className="text-slate-300">→</span>
                            <span className={`font-bold ${delta > 0 ? 'text-green-600' : 'text-red-600'}`}>
                              {s.mtiScoreAfterSettlement}
                            </span>
                            <span className={`font-medium ${delta > 0 ? 'text-green-600' : 'text-red-500'}`}>
                              ({delta > 0 ? '+' : ''}{delta})
                            </span>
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

        {/* Load more */}
        {settlements.length > 0 && settlements.length < total && (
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
