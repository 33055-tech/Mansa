/**
 * MTI – Wallet Page (/dashboard/wallet)
 *
 * Shows:
 * – Current balance (available vs locked)
 * – 30-day statement summary (credits / debits / net)
 * – Paginated ledger with category labels and colour coding
 * – M-PESA number management (verify till / Pochi)
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Wallet, TrendingUp, TrendingDown, Lock, RefreshCw, Phone } from 'lucide-react';
import { DashboardLayout } from '../../components/layout/DashboardLayout';
import { useRequireRole } from '../../context/AuthContext';
import { walletApi, darajaApi, WalletBalance, LedgerEntry, ApiError } from '../../lib/api';
import toast from 'react-hot-toast';

const CATEGORY_LABELS: Record<string, { label: string; colour: string }> = {
  TRADE_CREDIT_PRINCIPAL: { label: 'Stock Advance',          colour: 'text-blue-600' },
  INTEREST:               { label: 'Interest',               colour: 'text-blue-500' },
  FACILITATION_FEE:       { label: 'Facilitation Fee',       colour: 'text-amber-600' },
  SETTLEMENT_PRINCIPAL:   { label: 'Settlement – Principal', colour: 'text-green-600' },
  SETTLEMENT_INTEREST:    { label: 'Settlement – Interest',  colour: 'text-green-500' },
  WHOLESALER_INCOME:      { label: 'Wholesaler Share',       colour: 'text-emerald-600' },
  PLATFORM_FEE_INCOME:    { label: 'Platform Fee',           colour: 'text-slate-600' },
  DARAJA_FEE_ABSORPTION:  { label: 'M-PESA Fee (absorbed)',  colour: 'text-slate-400' },
  WALLET_TRANSFER:        { label: 'Transfer',               colour: 'text-slate-600' },
};

const formatKes = (kes: number): string =>
  `KES ${kes.toLocaleString('en-KE', { minimumFractionDigits: 2 })}`;

export default function WalletPage() {
  const { user } = useRequireRole(['RETAILER', 'WHOLESALER']);

  const [balance, setBalance]   = useState<WalletBalance | null>(null);
  const [entries, setEntries]   = useState<LedgerEntry[]>([]);
  const [total, setTotal]       = useState(0);
  const [page, setPage]         = useState(1);
  const [loading, setLoading]   = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [tillInput, setTillInput] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [bal, ledger] = await Promise.all([
        walletApi.balance(),
        walletApi.ledger({ page, limit: 20 }),
      ]);
      setBalance(bal);
      setEntries(ledger.entries);
      setTotal(ledger.pagination.total);
    } catch {
      toast.error('Failed to load wallet data.');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { void fetchData(); }, [fetchData]);

  const handleVerifyTill = async () => {
    if (!tillInput.trim()) { toast.error('Enter your Till or Pochi number.'); return; }
    setVerifying(true);
    try {
      await darajaApi.verifyTill(tillInput.trim());
      toast('KES 1 sent to your Till/Pochi. Check M-PESA and confirm.', {
        icon: '📱', duration: 8000,
      });
      setTillInput('');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <DashboardLayout title="Wallet">
      <div className="p-4 sm:p-6 max-w-xl mx-auto space-y-5">

        {/* Balance card */}
        <div className="bg-gradient-to-br from-blue-600 to-blue-800 rounded-2xl p-5 text-white shadow-lg shadow-blue-500/20">
          <div className="flex items-center gap-2 mb-1">
            <Wallet className="w-4 h-4 opacity-70" />
            <span className="text-xs opacity-70">Available Balance</span>
          </div>
          {loading ? (
            <div className="skeleton h-9 w-40 bg-blue-500/50 rounded-lg" />
          ) : (
            <p className="text-3xl font-bold">{formatKes(balance?.availableKes ?? 0)}</p>
          )}

          {balance && balance.lockedKes > 0 && (
            <div className="flex items-center gap-1.5 mt-2 text-xs text-blue-200">
              <Lock className="w-3 h-3" />
              <span>{formatKes(balance.lockedKes)} locked</span>
            </div>
          )}

          <div className="mt-3 pt-3 border-t border-blue-500/40 text-xs text-blue-200">
            Total balance: {formatKes(balance?.balanceKes ?? 0)}
          </div>
        </div>

        {/* M-PESA verification */}
        {user && !user.tillVerified && (
          <div className="mti-card p-4 border-amber-200 bg-amber-50">
            <div className="flex items-start gap-3">
              <Phone className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-semibold text-amber-800">Verify your M-PESA number</p>
                <p className="text-xs text-amber-600 mt-0.5">Required before requesting stock advances.</p>
                <div className="flex gap-2 mt-3">
                  <input
                    type="text"
                    placeholder="Till or Pochi number"
                    value={tillInput}
                    onChange={(e) => setTillInput(e.target.value)}
                    className="flex-1 text-sm rounded-lg border border-amber-300 px-3 py-1.5 focus:border-amber-500 focus:outline-none bg-white"
                  />
                  <button
                    onClick={() => void handleVerifyTill()}
                    disabled={verifying}
                    className="bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
                  >
                    {verifying ? 'Sending…' : 'Verify'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Ledger */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-700">Transaction History</h2>
            <button onClick={() => void fetchData()} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-700">
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>

          <div className="mti-card divide-y divide-slate-100 overflow-hidden">
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3">
                  <div className="skeleton w-8 h-8 rounded-full" />
                  <div className="flex-1 space-y-1">
                    <div className="skeleton h-3 w-36" />
                    <div className="skeleton h-2.5 w-24" />
                  </div>
                  <div className="skeleton h-4 w-20" />
                </div>
              ))
            ) : entries.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-400">No transactions yet.</p>
            ) : (
              entries.map((entry) => {
                const cat    = CATEGORY_LABELS[entry.category] ?? { label: entry.category, colour: 'text-slate-600' };
                const isCredit = entry.entryType === 'CREDIT';
                return (
                  <div key={entry.id} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                    {/* Icon */}
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                      isCredit ? 'bg-green-50' : 'bg-red-50'
                    }`}>
                      {isCredit
                        ? <TrendingUp className="w-4 h-4 text-green-600" />
                        : <TrendingDown className="w-4 h-4 text-red-500" />}
                    </div>

                    {/* Details */}
                    <div className="flex-1 min-w-0">
                      <p className={`text-xs font-medium ${cat.colour}`}>{cat.label}</p>
                      <p className="text-xs text-slate-400 truncate">{entry.description}</p>
                      <p className="text-xs text-slate-300">
                        {new Date(entry.entryDate).toLocaleDateString('en-KE')}
                      </p>
                    </div>

                    {/* Amount */}
                    <p className={`text-sm font-semibold flex-shrink-0 ${
                      isCredit ? 'text-green-600' : 'text-red-500'
                    }`}>
                      {isCredit ? '+' : '-'}{formatKes(entry.amountKes)}
                    </p>
                  </div>
                );
              })
            )}
          </div>

          {/* Pagination */}
          {entries.length < total && (
            <button
              onClick={() => setPage((p) => p + 1)}
              className="w-full mt-3 py-2.5 text-sm text-blue-600 border border-blue-200 rounded-lg hover:bg-blue-50 transition-colors"
            >
              Load more
            </button>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
