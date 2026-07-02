/**
 * MTI – Request Stock Advance Page (/dashboard/credits/request)
 *
 * Multi-step form for retailers to request a new stock advance:
 * Step 1 – Select wholesaler (search + directory)
 * Step 2 – Enter goods value, interest rate proposal, credit period
 * Step 3 – Review fee quote and total due
 * Step 4 – Confirm and submit
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/router';
import { ChevronRight, ChevronLeft, Search, Store, CheckCircle, AlertTriangle } from 'lucide-react';
import { DashboardLayout } from '../../../components/layout/DashboardLayout';
import { useRequireRole } from '../../../context/AuthContext';
import { tradeCreditApi, discoveryApi, FeeQuote, DirectoryUser } from '../../../lib/api';
import toast from 'react-hot-toast';

const STEPS = ['Select Wholesaler', 'Advance Details', 'Review & Confirm'];

export default function RequestAdvancePage() {
  const router = useRouter();
  const { user } = useRequireRole(['RETAILER']);

  const [step, setStep]     = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Step 1 – Wholesaler
  const [wholesalers, setWholesalers]       = useState<DirectoryUser[]>([]);
  const [wholesalerSearch, setWholesalerSearch] = useState('');
  const [selectedWholesaler, setSelectedWholesaler] = useState<DirectoryUser | null>(null);

  // Step 2 – Advance details
  const [principalKes, setPrincipalKes]     = useState('');
  const [interestRatePct, setInterestRatePct] = useState('5');
  const [creditPeriodDays, setCreditPeriodDays] = useState('30');
  const [goodsDescription, setGoodsDescription] = useState('');

  // Step 3 – Fee quote
  const [quote, setQuote]   = useState<FeeQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  // Load wholesalers
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const res = await discoveryApi.wholesalers({ search: wholesalerSearch || undefined });
        setWholesalers(res.wholesalers);
      } catch { /* ignore */ }
    }, 400);
    return () => clearTimeout(t);
  }, [wholesalerSearch]);

  // Load fee quote when entering step 2 → step 3
  const loadQuote = useCallback(async () => {
    const principal = parseFloat(principalKes);
    const rate      = parseFloat(interestRatePct);
    if (!principal || !rate) return;
    setQuoteLoading(true);
    try {
      const q = await tradeCreditApi.feeQuote(principal, rate);
      setQuote(q);
    } catch {
      toast.error('Could not calculate fee quote.');
    } finally {
      setQuoteLoading(false);
    }
  }, [principalKes, interestRatePct]);

  useEffect(() => {
    if (step === 2) void loadQuote();
  }, [step, loadQuote]);

  const canNext = () => {
    if (step === 0) return !!selectedWholesaler;
    if (step === 1) {
      const p = parseFloat(principalKes);
      const r = parseFloat(interestRatePct);
      const d = parseInt(creditPeriodDays, 10);
      return p >= 100 && r >= 1 && r <= 15 && d >= 7 && d <= 90;
    }
    return true;
  };

  const handleSubmit = async () => {
    if (!selectedWholesaler || !user) return;
    setSubmitting(true);
    try {
      await tradeCreditApi.request({
        wholesalerId:    selectedWholesaler.id,
        principalKes:   parseFloat(principalKes),
        interestRatePct: parseFloat(interestRatePct),
        creditPeriodDays: parseInt(creditPeriodDays, 10),
        goodsDescription: goodsDescription || undefined,
      });
      toast.success('Stock advance requested! The wholesaler will review it shortly.');
      void router.push('/dashboard');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DashboardLayout title="Request Stock Advance">
      <div className="max-w-lg mx-auto">

        {/* Step indicator */}
        <div className="flex items-center justify-between mb-6">
          {STEPS.map((label, i) => (
            <React.Fragment key={label}>
              <div className="flex flex-col items-center gap-1">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold border-2 transition-colors ${
                  i < step  ? 'bg-blue-600 border-blue-600 text-white' :
                  i === step ? 'bg-white border-blue-600 text-blue-600' :
                               'bg-white border-slate-300 text-slate-400'
                }`}>
                  {i < step ? <CheckCircle className="w-4 h-4" /> : i + 1}
                </div>
                <span className={`text-xs font-medium hidden sm:block ${i === step ? 'text-blue-700' : 'text-slate-400'}`}>
                  {label}
                </span>
              </div>
              {i < STEPS.length - 1 && (
                <div className={`flex-1 h-0.5 mx-2 ${i < step ? 'bg-blue-600' : 'bg-slate-200'}`} />
              )}
            </React.Fragment>
          ))}
        </div>

        {/* ── Step 0: Select Wholesaler ────────────────────── */}
        {step === 0 && (
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search wholesalers by name or county…"
                value={wholesalerSearch}
                onChange={e => setWholesalerSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 text-sm rounded-xl border border-slate-300 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            {wholesalers.length === 0 ? (
              <p className="text-sm text-slate-400 text-center py-6">No wholesalers found.</p>
            ) : (
              <div className="space-y-2 max-h-[60vh] overflow-y-auto">
                {wholesalers.map(w => (
                  <button key={w.id} onClick={() => setSelectedWholesaler(w)}
                    className={`w-full text-left mti-card p-4 flex items-center gap-3 transition-colors ${
                      selectedWholesaler?.id === w.id ? 'border-blue-400 bg-blue-50/40' : 'hover:border-slate-300'
                    }`}>
                    <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center flex-shrink-0">
                      <Store className="w-5 h-5 text-blue-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{w.businessName}</p>
                      <p className="text-xs text-slate-400">{w.county}</p>
                    </div>
                    {selectedWholesaler?.id === w.id && (
                      <CheckCircle className="w-5 h-5 text-blue-600 flex-shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Step 1: Advance Details ──────────────────────── */}
        {step === 1 && (
          <div className="mti-card p-5 space-y-4">
            {selectedWholesaler && (
              <div className="flex items-center gap-3 p-3 bg-blue-50 rounded-xl">
                <Store className="w-5 h-5 text-blue-600 flex-shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">{selectedWholesaler.businessName}</p>
                  <p className="text-xs text-slate-400">{selectedWholesaler.county}</p>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Goods Value (KES) <span className="text-red-500">*</span>
              </label>
              <input type="number" min={100} step={100} value={principalKes}
                onChange={e => setPrincipalKes(e.target.value)} placeholder="e.g. 10000"
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none" />
              <p className="text-xs text-slate-400 mt-1">Minimum KES 100</p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Proposed Interest Rate (%) <span className="text-red-500">*</span>
              </label>
              <input type="number" min={1} max={15} step={0.5} value={interestRatePct}
                onChange={e => setInterestRatePct(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none" />
              <p className="text-xs text-slate-400 mt-1">1% – 15% per credit period</p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Credit Period (days) <span className="text-red-500">*</span>
              </label>
              <select value={creditPeriodDays} onChange={e => setCreditPeriodDays(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none">
                {[7,14,21,30,45,60,90].map(d => (
                  <option key={d} value={d}>{d} days</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Goods Description (optional)
              </label>
              <textarea rows={2} value={goodsDescription} onChange={e => setGoodsDescription(e.target.value)}
                placeholder="e.g. Maize flour, cooking oil, sugar…"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm resize-none focus:border-blue-500 focus:outline-none" />
            </div>
          </div>
        )}

        {/* ── Step 2: Review & Confirm ─────────────────────── */}
        {step === 2 && (
          <div className="mti-card p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Review your request</h3>

            {quoteLoading ? (
              <div className="space-y-2">
                {[1,2,3,4].map(i => <div key={i} className="skeleton h-10 rounded-lg" />)}
              </div>
            ) : quote ? (
              <>
                <div className="space-y-2">
                  {[
                    ['Wholesaler', selectedWholesaler?.businessName ?? '—'],
                    ['Goods Value', `KES ${quote.principalKes.toLocaleString()}`],
                    ['Interest Rate', `${interestRatePct}%`],
                    ['Interest Amount', `KES ${quote.interestKes.toLocaleString()}`],
                    ['Facilitation Fee', `KES ${quote.facilitationFee} (${quote.feeTier})`],
                    ['Credit Period', `${creditPeriodDays} days`],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between text-sm py-2 border-b border-slate-100">
                      <span className="text-slate-500">{label}</span>
                      <span className="font-medium text-slate-900">{value}</span>
                    </div>
                  ))}
                  <div className="flex justify-between py-2">
                    <span className="text-sm font-bold text-slate-900">Total Due at Settlement</span>
                    <span className="text-base font-bold text-blue-700">KES {quote.totalDueKes.toLocaleString()}</span>
                  </div>
                </div>

                <div className="bg-blue-50 rounded-xl p-3 text-xs text-blue-700">
                  <p className="font-semibold mb-0.5">Settlement breakdown</p>
                  <p>Wholesaler receives: KES {quote.wholesalerShareKes.toLocaleString()} (goods + 70% interest)</p>
                  <p>Platform fee: KES {quote.platformShareKes.toLocaleString()} (facilitation + 30% interest)</p>
                </div>

                {goodsDescription && (
                  <div>
                    <p className="text-xs text-slate-500 mb-0.5">Goods description</p>
                    <p className="text-sm text-slate-700">{goodsDescription}</p>
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center gap-2 text-amber-700 text-sm">
                <AlertTriangle className="w-4 h-4" /> Could not load fee quote. Please go back and check your details.
              </div>
            )}
          </div>
        )}

        {/* ── Navigation ───────────────────────────────────── */}
        <div className="flex gap-3 mt-5">
          {step > 0 && (
            <button onClick={() => setStep(s => s - 1)} disabled={submitting}
              className="flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50">
              <ChevronLeft className="w-4 h-4" /> Back
            </button>
          )}

          {step < STEPS.length - 1 ? (
            <button onClick={() => setStep(s => s + 1)} disabled={!canNext()}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-50">
              Next <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button onClick={() => void handleSubmit()} disabled={submitting || !quote}
              className="flex-1 py-2.5 text-sm font-semibold text-white bg-green-600 rounded-xl hover:bg-green-700 disabled:opacity-50">
              {submitting ? 'Submitting…' : 'Submit Request'}
            </button>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
