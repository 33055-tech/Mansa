/**
 * MTI – Registration Page (/register)
 *
 * Self-registration for Retailers and Wholesalers.
 * Role selector: RETAILER or WHOLESALER (SUPER_ADMIN not self-registerable).
 * All 47 Kenya counties in dropdown.
 * Password requirements enforced client-side with live feedback.
 */

'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { ShieldCheck, Eye, EyeOff, CheckCircle, XCircle, Loader2 } from 'lucide-react';
import { authApi, ApiError } from '../lib/api';
import { CountySelector } from '../components/CountySelector';
import toast from 'react-hot-toast';

interface PasswordStrength {
  hasUpper:   boolean;
  hasLower:   boolean;
  hasNumber:  boolean;
  hasSpecial: boolean;
  hasLength:  boolean;
}

const checkPassword = (pwd: string): PasswordStrength => ({
  hasUpper:   /[A-Z]/.test(pwd),
  hasLower:   /[a-z]/.test(pwd),
  hasNumber:  /[0-9]/.test(pwd),
  hasSpecial: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(pwd),
  hasLength:  pwd.length >= 8,
});

const isStrong = (s: PasswordStrength): boolean =>
  Object.values(s).every(Boolean);

export default function RegisterPage() {
  const router  = useRouter();

  const [role,         setRole]         = useState<'RETAILER' | 'WHOLESALER'>('RETAILER');
  const [email,        setEmail]        = useState('');
  const [phone,        setPhone]        = useState('');
  const [fullName,     setFullName]     = useState('');
  const [businessName, setBusinessName] = useState('');
  const [county,       setCounty]       = useState('');
  const [password,     setPassword]     = useState('');
  const [confirmPwd,   setConfirmPwd]   = useState('');
  const [showPwd,      setShowPwd]      = useState(false);

  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  const pwdStrength = checkPassword(password);
  const strong      = isStrong(pwdStrength);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!strong) { setError('Please meet all password requirements.'); return; }
    if (password !== confirmPwd) { setError('Passwords do not match.'); return; }
    if (!county) { setError('Please select your county.'); return; }

    const normalizedPhone = phone.replace(/[^0-9+]/g, '');
    if (!/^[+]?254[0-9]{9}$/.test(normalizedPhone)) {
      setError('Phone number must be a valid Kenyan number in format +254XXXXXXXXX.');
      return;
    }

    setLoading(true);
    try {
      await authApi.register({ role, email, password, phoneNumber: normalizedPhone, fullName, businessName, county });
      toast.success('Account created! Check your email to verify your address.');
      await router.replace('/login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 flex items-center justify-center p-4 py-10">
      <div className="w-full max-w-md">

        {/* Logo */}
        <div className="text-center mb-7">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-blue-600 mb-3 shadow-lg shadow-blue-500/30">
            <ShieldCheck className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-xl font-bold text-white">Create your MTI account</h1>
          <p className="text-sm text-blue-300 mt-1">Merchant Trust-Link · Kenya</p>
        </div>

        <div className="bg-white rounded-2xl shadow-2xl p-7">

          {error && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">

            {/* Role selector */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">I am a</label>
              <div className="grid grid-cols-2 gap-2">
                {(['RETAILER', 'WHOLESALER'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRole(r)}
                    className={[
                      'py-2.5 px-3 rounded-lg border-2 text-sm font-medium transition-all',
                      role === r
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-200 text-slate-600 hover:border-slate-300',
                    ].join(' ')}
                  >
                    {r === 'RETAILER' ? '🛍️ Retailer' : '🏭 Wholesaler'}
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-400 mt-1.5">
                {role === 'RETAILER'
                  ? 'Request stock advances from wholesalers.'
                  : 'Offer trade credit to retailers.'}
              </p>
            </div>

            {/* Full name */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Full name</label>
              <input
                type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                placeholder="Jane Wanjiru"
              />
            </div>

            {/* Business name */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Business name</label>
              <input
                type="text" required value={businessName} onChange={(e) => setBusinessName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                placeholder={role === 'RETAILER' ? 'Wanjiru Kiosk' : 'Kamau Supplies Ltd'}
              />
            </div>

            {/* Email */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email address</label>
              <input
                type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                placeholder="jane@example.com"
              />
            </div>

            {/* Phone */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Phone (M-PESA number)</label>
              <input
                type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                placeholder="+254712345678"
              />
            </div>

            {/* County */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">County</label>
              <CountySelector value={county} onChange={setCounty} required placeholder="Select your county" />
            </div>

            {/* Password */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
              <div className="relative">
                <input
                  type={showPwd ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 pr-10 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  placeholder="Create a strong password"
                />
                <button type="button" onClick={() => setShowPwd((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                  {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Password strength checklist */}
              {password && (
                <ul className="mt-2 space-y-1">
                  {[
                    { key: 'hasLength',  label: 'At least 8 characters' },
                    { key: 'hasUpper',   label: 'One uppercase letter' },
                    { key: 'hasLower',   label: 'One lowercase letter' },
                    { key: 'hasNumber',  label: 'One number' },
                    { key: 'hasSpecial', label: 'One special character' },
                  ].map(({ key, label }) => (
                    <li key={key} className={`flex items-center gap-1.5 text-xs ${
                      pwdStrength[key as keyof PasswordStrength] ? 'text-green-600' : 'text-slate-400'
                    }`}>
                      {pwdStrength[key as keyof PasswordStrength]
                        ? <CheckCircle className="w-3.5 h-3.5" />
                        : <XCircle className="w-3.5 h-3.5" />}
                      {label}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Confirm password */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Confirm password</label>
              <input
                type={showPwd ? 'text' : 'password'}
                required
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                className={[
                  'w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none focus:ring-2',
                  confirmPwd && password !== confirmPwd
                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                    : 'border-slate-300 focus:border-blue-500 focus:ring-blue-500/20',
                ].join(' ')}
                placeholder="Re-enter your password"
              />
            </div>

            <button
              type="submit"
              disabled={loading || !strong}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 mt-2"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {loading ? 'Creating account…' : 'Create account'}
            </button>
          </form>

          <p className="text-center text-xs text-slate-500 mt-5">
            Already have an account?{' '}
            <Link href="/login" className="text-blue-600 hover:text-blue-700 font-medium">Sign in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
