/**
 * MTI – Admin Config Page (/admin/config)
 *
 * CRUD interface for all global_config entries.
 * Changes are applied immediately, broadcast via Socket.io,
 * and written to audit_logs.
 *
 * Config keys are displayed grouped by category:
 * – Fee Tiers (FACILITATION_FEE_T1/T2/T3)
 * – MTI Scoring (BASE, BONUS, PENALTY, OVERDUE)
 * – Interest Split (WHOLESALER/PLATFORM %)
 * – System (support email/phone, platform name)
 */

'use client';

import React, { useState, useEffect } from 'react';
import { Settings, Save, RefreshCw, AlertCircle, CheckCircle } from 'lucide-react';
import { api } from '../../lib/api';

interface ConfigEntry {
  key:         string;
  value:       unknown;
  description: string;
  updatedAt:   string;
}

// Keys that represent JSON objects (not simple strings)
const JSON_KEYS = new Set([
  'FACILITATION_FEE_T1',
  'FACILITATION_FEE_T2',
  'FACILITATION_FEE_T3',
]);

// Group keys by category for display
const CONFIG_GROUPS = [
  {
    title: 'Facilitation Fees',
    keys:  ['FACILITATION_FEE_T1', 'FACILITATION_FEE_T2', 'FACILITATION_FEE_T3'],
  },
  {
    title: 'MTI Scoring',
    keys:  [
      'MTI_SCORE_BASE',
      'MTI_SCORE_ON_TIME_BONUS',
      'MTI_SCORE_LATE_PENALTY',
      'OVERDUE_THRESHOLD_DAYS',
    ],
  },
  {
    title: 'Interest Distribution',
    keys:  ['INTEREST_SPLIT_WHOLESALER_PCT', 'INTEREST_SPLIT_PLATFORM_PCT'],
  },
  {
    title: 'Daraja / M-PESA',
    keys:  ['DARAJA_VERIFICATION_AMOUNT_PAISA'],
  },
  {
    title: 'System',
    keys:  ['PLATFORM_NAME', 'SUPPORT_EMAIL', 'SUPPORT_PHONE'],
  },
];

export default function AdminConfigPage() {
  const [config, setConfig]   = useState<ConfigEntry[]>([]);
  const [edits, setEdits]     = useState<Record<string, string>>({});
  const [saving, setSaving]   = useState<Record<string, boolean>>({});
  const [saved, setSaved]     = useState<Record<string, boolean>>({});
  const [error, setError]     = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchConfig = async () => {
    setLoading(true);
    try {
      const data = await api.get<{ config: ConfigEntry[] }>('/admin-portal/config');
      setConfig(data.config);
      // Initialise edit values with current values
      const initial: Record<string, string> = {};
      for (const e of data.config) {
        initial[e.key] = JSON_KEYS.has(e.key)
          ? JSON.stringify(e.value, null, 2)
          : String(e.value);
      }
      setEdits(initial);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load config.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void fetchConfig(); }, []);

  const handleSave = async (key: string) => {
    setSaving((s) => ({ ...s, [key]: true }));
    setError(null);
    try {
      let value: unknown = edits[key];
      if (JSON_KEYS.has(key)) {
        value = JSON.parse(edits[key]); // Validate JSON
      }
      await api.patch<unknown>(`/admin-portal/config/${key}`, { value });
      setSaved((s) => ({ ...s, [key]: true }));
      setTimeout(() => setSaved((s) => ({ ...s, [key]: false })), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to save ${key}.`);
    } finally {
      setSaving((s) => ({ ...s, [key]: false }));
    }
  };

  const configByKey = Object.fromEntries(config.map((e) => [e.key, e]));

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <div className="bg-white border-b border-slate-200 px-6 py-4 sticky top-0 z-10">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Settings className="w-5 h-5 text-blue-600" />
            Global Configuration
          </h1>
          <button
            onClick={() => void fetchConfig()}
            className="p-2 rounded-lg hover:bg-slate-100 text-slate-500"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {error && (
          <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="mti-card p-4 space-y-3">
                <div className="skeleton h-5 w-32" />
                <div className="skeleton h-10 w-full" />
              </div>
            ))}
          </div>
        ) : (
          CONFIG_GROUPS.map((group) => {
            const groupEntries = group.keys
              .map((k) => configByKey[k])
              .filter(Boolean);

            if (groupEntries.length === 0) return null;

            return (
              <div key={group.title} className="mti-card overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-100">
                  <h2 className="text-sm font-semibold text-slate-700">{group.title}</h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {groupEntries.map((entry) => (
                    <div key={entry.key} className="px-4 py-4">
                      <div className="flex items-start justify-between gap-4 mb-2">
                        <div>
                          <code className="text-xs font-mono text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                            {entry.key}
                          </code>
                          <p className="text-xs text-slate-500 mt-1">{entry.description}</p>
                        </div>
                        <button
                          onClick={() => void handleSave(entry.key)}
                          disabled={saving[entry.key]}
                          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                        >
                          {saved[entry.key] ? (
                            <><CheckCircle className="w-3 h-3" /> Saved</>
                          ) : (
                            <><Save className="w-3 h-3" /> {saving[entry.key] ? 'Saving…' : 'Save'}</>
                          )}
                        </button>
                      </div>
                      <textarea
                        value={edits[entry.key] ?? ''}
                        onChange={(e) => setEdits((prev) => ({ ...prev, [entry.key]: e.target.value }))}
                        rows={JSON_KEYS.has(entry.key) ? 3 : 1}
                        className="w-full font-mono text-sm border border-slate-300 rounded-lg px-3 py-2 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 resize-y"
                      />
                      <p className="text-xs text-slate-400 mt-1">
                        Last updated: {new Date(entry.updatedAt).toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
