/**
 * MTI – Root Page (/)
 *
 * Redirects authenticated users to their role dashboard.
 * Shows landing CTA for unauthenticated visitors.
 */

'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { ShieldCheck, MapPin, TrendingUp, Zap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) {
      const dest =
        user.role === 'SUPER_ADMIN'   ? '/admin' :
        user.role === 'WHOLESALER'    ? '/dashboard/wholesaler' :
        '/dashboard';
      void router.replace(dest);
    }
  }, [user, loading, router]);

  if (loading || user) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900">
      {/* Nav */}
      <nav className="flex items-center justify-between px-6 py-4 max-w-5xl mx-auto">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-7 h-7 text-blue-400" />
          <span className="text-white font-bold text-lg">MTI</span>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/login"
            className="text-sm text-blue-300 hover:text-white transition-colors">
            Sign in
          </Link>
          <Link href="/register"
            className="text-sm bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg transition-colors font-medium">
            Get started
          </Link>
        </div>
      </nav>

      {/* Hero */}
      <main className="max-w-3xl mx-auto px-6 pt-20 pb-24 text-center">
        <div className="inline-flex items-center gap-2 bg-blue-900/50 border border-blue-700/50 text-blue-300 text-xs px-3 py-1.5 rounded-full mb-8">
          <Zap className="w-3.5 h-3.5" />
          Bank-grade Trade Credit · All 47 Kenya Counties
        </div>

        <h1 className="text-4xl sm:text-5xl font-bold text-white leading-tight mb-5">
          Trade Credit for<br />
          <span className="text-blue-400">Kenyan Businesses</span>
        </h1>

        <p className="text-lg text-blue-200 mb-10 max-w-xl mx-auto">
          MTI connects retailers and wholesalers through transparent,
          score-based stock advances — settled via M-PESA.
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link href="/register?role=RETAILER"
            className="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-xl transition-colors">
            I&apos;m a Retailer →
          </Link>
          <Link href="/register?role=WHOLESALER"
            className="px-6 py-3 bg-white/10 hover:bg-white/20 text-white font-semibold rounded-xl border border-white/20 transition-colors">
            I&apos;m a Wholesaler →
          </Link>
        </div>

        {/* Features */}
        <div className="grid grid-cols-3 gap-5 mt-20">
          {[
            { icon: <ShieldCheck className="w-6 h-6 text-blue-400" />, title: 'MTI Score', desc: 'Build your credit history with every on-time settlement.' },
            { icon: <MapPin className="w-6 h-6 text-blue-400" />,      title: 'Find Near Me', desc: 'Locate wholesalers and retailers within any radius across Kenya.' },
            { icon: <TrendingUp className="w-6 h-6 text-blue-400" />,  title: 'M-PESA Settlement', desc: 'Settle directly via STK Push or C2B — no bank account required.' },
          ].map(({ icon, title, desc }) => (
            <div key={title} className="bg-white/5 border border-white/10 rounded-xl p-5 text-left">
              <div className="mb-3">{icon}</div>
              <h3 className="text-sm font-semibold text-white mb-1">{title}</h3>
              <p className="text-xs text-blue-300">{desc}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
