/**
 * MTI – Wholesaler Directory Page (/wholesalers)
 *
 * Open directory of all active wholesalers on the platform.
 * Retailers use this to browse and initiate trade credit requests.
 * Filterable by county, MTI score, and business name search.
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Search, MapPin, Star, ChevronLeft, ChevronRight, Store } from 'lucide-react';
import { discoveryApi, DirectoryUser } from '../lib/api';
import { MtiScoreBadge } from '../components/MtiScoreBadge';
import { CountySelector } from '../components/CountySelector';

const ITEMS_PER_PAGE = 20;

export default function WholesalerDirectoryPage() {
  const [wholesalers, setWholesalers] = useState<DirectoryUser[]>([]);
  const [total, setTotal]     = useState(0);
  const [page, setPage]       = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState<string | null>(null);

  // Filter state
  const [county, setCounty]   = useState('');
  const [search, setSearch]   = useState('');
  const [searchInput, setSearchInput] = useState('');

  const totalPages = Math.ceil(total / ITEMS_PER_PAGE);

  const fetchWholesalers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await discoveryApi.wholesalers({ county: county || undefined, page, search: search || undefined });
      setWholesalers(result.wholesalers);
      setTotal((result.pagination as { total: number }).total ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load wholesalers.');
    } finally {
      setLoading(false);
    }
  }, [county, page, search]);

  useEffect(() => {
    void fetchWholesalers();
  }, [fetchWholesalers]);

  // Debounce search input (500 ms)
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 500);
    return () => clearTimeout(t);
  }, [searchInput]);

  const handleCountyChange = (c: string) => {
    setCounty(c);
    setPage(1);
  };

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <div className="bg-white border-b border-slate-200 px-4 py-5 sm:px-6">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Store className="w-5 h-5 text-blue-600" />
            Wholesaler Directory
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Browse all active wholesalers offering stock advances across Kenya
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border-b border-slate-200 px-4 py-3 sm:px-6">
        <div className="max-w-4xl mx-auto flex flex-col sm:flex-row gap-3">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by business name…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* County filter */}
          <div className="sm:w-48">
            <CountySelector
              value={county}
              onChange={handleCountyChange}
              includeAll
              placeholder="All Counties"
            />
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-4xl mx-auto px-4 py-4 sm:px-6">
        {/* Result count */}
        {!loading && !error && (
          <p className="text-xs text-slate-500 mb-3">
            {total} wholesaler{total !== 1 ? 's' : ''} found
            {county ? ` in ${county}` : ' across Kenya'}
            {search ? ` matching "${search}"` : ''}
          </p>
        )}

        {/* Error state */}
        {error && (
          <div className="mti-card p-4 border-red-200 bg-red-50 text-red-700 text-sm mb-4">
            {error}
          </div>
        )}

        {/* Loading skeletons */}
        {loading && (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="mti-card p-4 flex gap-4">
                <div className="skeleton w-12 h-12 rounded-lg" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-4 w-48" />
                  <div className="skeleton h-3 w-32" />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Wholesaler list */}
        {!loading && !error && (
          <div className="space-y-3">
            {wholesalers.length === 0 ? (
              <div className="mti-card p-8 text-center text-slate-500 text-sm">
                No wholesalers found. Try a different county or search term.
              </div>
            ) : (
              wholesalers.map((w) => (
                <WholesalerCard key={w.id} wholesaler={w} />
              ))
            )}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 mt-6">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="p-2 rounded-lg border border-slate-300 disabled:opacity-40 hover:bg-slate-50"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm text-slate-600">
              Page {page} of {totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
              className="p-2 rounded-lg border border-slate-300 disabled:opacity-40 hover:bg-slate-50"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Wholesaler Card ───────────────────────────────────────────

function WholesalerCard({ wholesaler }: { wholesaler: DirectoryUser }) {
  return (
    <div className="mti-card p-4 flex items-start gap-4 hover:border-blue-200 transition-colors">
      {/* Avatar placeholder */}
      <div className="w-12 h-12 rounded-xl bg-blue-100 flex items-center justify-center flex-shrink-0">
        <Store className="w-6 h-6 text-blue-600" />
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold text-slate-900 text-sm truncate">
            {wholesaler.businessName}
          </h3>
          <MtiScoreBadge score={wholesaler.mtiScore} size="sm" />
        </div>

        <div className="flex items-center gap-1 mt-1 text-xs text-slate-500">
          <MapPin className="w-3 h-3" />
          <span>{wholesaler.county}{wholesaler.subCounty ? `, ${wholesaler.subCounty}` : ''}</span>
        </div>

        <div className="flex items-center gap-3 mt-2">
          {wholesaler.tillVerified && (
            <span className="inline-flex items-center gap-1 text-xs text-green-700 bg-green-50 px-2 py-0.5 rounded-full">
              <Star className="w-3 h-3" />
              M-PESA Verified
            </span>
          )}
          <span className="text-xs text-slate-400">
            Member since {new Date(wholesaler.createdAt).getFullYear()}
          </span>
        </div>
      </div>
    </div>
  );
}
