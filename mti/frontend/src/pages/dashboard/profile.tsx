/**
 * MTI – Profile Page (/dashboard/profile)
 *
 * Lets users:
 * – View their full profile (name, business, county, score)
 * – Update location (required for "Find Near Me")
 * – Change password (triggers full session revocation)
 * – Enable / disable 2FA (QR code + TOTP confirmation)
 * – View their MTI score history (retailers only)
 */

'use client';

import React, { useState } from 'react';
import {
  User, MapPin, Lock, ShieldCheck, Eye, EyeOff,
  CheckCircle, QrCode, Loader2,
} from 'lucide-react';
import { DashboardLayout } from '../../components/layout/DashboardLayout';
import { MtiScoreBadge } from '../../components/MtiScoreBadge';
import { useRequireRole, useAuth } from '../../context/AuthContext';
import { authApi, discoveryApi, ApiError } from '../../lib/api';
import toast from 'react-hot-toast';

export default function ProfilePage() {
  useRequireRole(['RETAILER', 'WHOLESALER']);
  const { user, refreshUser } = useAuth();

  // Password change
  const [pwdSection, setPwdSection]   = useState(false);
  const [currentPwd, setCurrentPwd]   = useState('');
  const [newPwd, setNewPwd]           = useState('');
  const [confirmPwd, setConfirmPwd]   = useState('');
  const [showPwd, setShowPwd]         = useState(false);
  const [pwdLoading, setPwdLoading]   = useState(false);

  // 2FA
  const [twoFaSection, setTwoFaSection] = useState(false);
  const [qrCodeUrl, setQrCodeUrl]       = useState('');
  const [manualKey, setManualKey]       = useState('');
  const [totpCode, setTotpCode]         = useState('');
  const [twoFaStep, setTwoFaStep]       = useState<'setup' | 'confirm' | 'disable'>('setup');
  const [twoFaLoading, setTwoFaLoading] = useState(false);

  // Location
  const [locLoading, setLocLoading] = useState(false);

  if (!user) return null;

  // ── Password change ──────────────────────────────────────────

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPwd !== confirmPwd) { toast.error('Passwords do not match.'); return; }
    if (newPwd.length < 8) { toast.error('New password must be at least 8 characters.'); return; }

    setPwdLoading(true);
    try {
      await authApi.changePassword({ currentPassword: currentPwd, newPassword: newPwd });
      toast.success('Password changed. Please log in again.');
      // Auth context will handle redirect after 401
      setCurrentPwd(''); setNewPwd(''); setConfirmPwd('');
      setPwdSection(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to change password.');
    } finally {
      setPwdLoading(false);
    }
  };

  // ── 2FA setup ────────────────────────────────────────────────

  const handleSetup2fa = async () => {
    setTwoFaLoading(true);
    try {
      const res = await authApi.setup2fa();
      setQrCodeUrl(res.qrCodeDataUrl);
      setManualKey(res.manualEntryKey);
      setTwoFaStep('confirm');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to set up 2FA.');
    } finally {
      setTwoFaLoading(false);
    }
  };

  const handleConfirm2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFaLoading(true);
    try {
      await authApi.confirm2fa({ totpCode });
      toast.success('Two-factor authentication enabled!');
      await refreshUser();
      setTwoFaSection(false);
      setTotpCode('');
      setQrCodeUrl('');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Invalid code. Please try again.');
      setTotpCode('');
    } finally {
      setTwoFaLoading(false);
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFaLoading(true);
    try {
      await authApi.disable2fa({ totpCode });
      toast.success('Two-factor authentication disabled.');
      await refreshUser();
      setTwoFaSection(false);
      setTotpCode('');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Invalid code. Please try again.');
      setTotpCode('');
    } finally {
      setTwoFaLoading(false);
    }
  };

  // ── Location update ──────────────────────────────────────────

  const handleUpdateLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported by your browser.');
      return;
    }
    setLocLoading(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          await discoveryApi.updateLocation(coords.latitude, coords.longitude);
          toast.success('Location updated! You will now appear in "Find Near Me" searches.');
        } catch (err) {
          toast.error(err instanceof ApiError ? err.message : 'Failed to update location.');
        } finally {
          setLocLoading(false);
        }
      },
      (err) => {
        setLocLoading(false);
        if (err.code === err.PERMISSION_DENIED) {
          toast.error('Location permission denied. Enable it in your browser settings.');
        } else {
          toast.error('Could not get your location. Please try again.');
        }
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  // ── Render ─────────────────────────────────────────────────

  return (
    <DashboardLayout title="My Profile">
      <div className="p-4 sm:p-6 max-w-xl mx-auto space-y-4">

        {/* Profile card */}
        <div className="mti-card p-5">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-blue-100 flex items-center justify-center flex-shrink-0">
              <User className="w-7 h-7 text-blue-600" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-lg font-bold text-slate-900 truncate">{user.fullName}</h2>
              <p className="text-sm text-slate-500 truncate">{user.businessName}</p>
              <div className="flex flex-wrap gap-2 mt-2">
                <span className="inline-flex items-center gap-1 text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                  <MapPin className="w-3 h-3" /> {user.county}
                </span>
                <span className="text-xs text-slate-400 bg-slate-50 px-2 py-0.5 rounded-full border">
                  {user.role.charAt(0) + user.role.slice(1).toLowerCase()}
                </span>
                {user.tillVerified && (
                  <span className="inline-flex items-center gap-1 text-xs text-green-700 bg-green-50 px-2 py-0.5 rounded-full border border-green-200">
                    <CheckCircle className="w-3 h-3" /> M-PESA Verified
                  </span>
                )}
              </div>
            </div>
            {user.role === 'RETAILER' && (
              <div className="flex-shrink-0">
                <MtiScoreBadge score={user.mtiScore} size="lg" />
              </div>
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs text-slate-400">Email</p>
              <p className="text-slate-700 truncate text-xs mt-0.5">{user.email}</p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Phone</p>
              <p className="text-slate-700 text-xs mt-0.5">{user.phoneNumber}</p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Email verified</p>
              <p className={`text-xs mt-0.5 font-medium ${user.emailVerified ? 'text-green-600' : 'text-amber-600'}`}>
                {user.emailVerified ? '✓ Verified' : '✗ Not verified'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">2FA</p>
              <p className={`text-xs mt-0.5 font-medium ${user.twoFaEnabled ? 'text-green-600' : 'text-slate-400'}`}>
                {user.twoFaEnabled ? '✓ Enabled' : 'Disabled'}
              </p>
            </div>
          </div>
        </div>

        {/* Update location */}
        <div className="mti-card p-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-blue-600" /> My Location
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Required for "Find Near Me" to show you in results.
              </p>
            </div>
            <button
              onClick={handleUpdateLocation}
              disabled={locLoading}
              className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold px-3 py-2 rounded-lg transition-colors"
            >
              {locLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
              {locLoading ? 'Updating…' : 'Update Location'}
            </button>
          </div>
        </div>

        {/* Change password */}
        <div className="mti-card p-4">
          <button
            onClick={() => setPwdSection((v) => !v)}
            className="w-full flex items-center justify-between text-sm font-semibold text-slate-900"
          >
            <span className="flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-slate-600" /> Change Password
            </span>
            <span className="text-xs text-blue-600">{pwdSection ? 'Cancel' : 'Change'}</span>
          </button>

          {pwdSection && (
            <form onSubmit={(e) => void handleChangePassword(e)} className="mt-4 space-y-3">
              {[
                { label: 'Current password',  value: currentPwd, set: setCurrentPwd, auto: 'current-password' },
                { label: 'New password',       value: newPwd,     set: setNewPwd,     auto: 'new-password' },
                { label: 'Confirm new password', value: confirmPwd, set: setConfirmPwd, auto: 'new-password' },
              ].map(({ label, value, set, auto }) => (
                <div key={label}>
                  <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
                  <div className="relative">
                    <input
                      type={showPwd ? 'text' : 'password'}
                      required
                      autoComplete={auto}
                      value={value}
                      onChange={(e) => set(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-9 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                    {label === 'Current password' && (
                      <button type="button" onClick={() => setShowPwd((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400">
                        {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <button
                type="submit"
                disabled={pwdLoading}
                className="w-full py-2 bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                {pwdLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                {pwdLoading ? 'Saving…' : 'Save new password'}
              </button>
            </form>
          )}
        </div>

        {/* 2FA management */}
        <div className="mti-card p-4">
          <button
            onClick={() => {
              setTwoFaSection((v) => !v);
              setTwoFaStep(user.twoFaEnabled ? 'disable' : 'setup');
              setTotpCode('');
            }}
            className="w-full flex items-center justify-between text-sm font-semibold text-slate-900"
          >
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-slate-600" />
              Two-Factor Authentication
              {user.twoFaEnabled && (
                <span className="text-xs text-green-600 font-normal">(enabled)</span>
              )}
            </span>
            <span className="text-xs text-blue-600">
              {twoFaSection ? 'Cancel' : user.twoFaEnabled ? 'Disable' : 'Enable'}
            </span>
          </button>

          {twoFaSection && !user.twoFaEnabled && twoFaStep === 'setup' && (
            <div className="mt-4">
              <p className="text-xs text-slate-500 mb-3">
                Add an extra layer of security. You&apos;ll need an authenticator app like
                Google Authenticator or Authy.
              </p>
              <button
                onClick={() => void handleSetup2fa()}
                disabled={twoFaLoading}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
              >
                {twoFaLoading
                  ? <Loader2 className="w-4 h-4 animate-spin" />
                  : <QrCode className="w-4 h-4" />}
                {twoFaLoading ? 'Generating…' : 'Generate QR Code'}
              </button>
            </div>
          )}

          {twoFaSection && twoFaStep === 'confirm' && qrCodeUrl && (
            <div className="mt-4 space-y-4">
              <p className="text-xs text-slate-600">
                Scan this QR code with your authenticator app, then enter the 6-digit code below.
              </p>
              <div className="flex justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrCodeUrl} alt="2FA QR Code" className="w-48 h-48 rounded-xl border border-slate-200 p-2" />
              </div>
              {manualKey && (
                <div className="bg-slate-50 rounded-lg p-3 text-center">
                  <p className="text-xs text-slate-400 mb-1">Manual entry key</p>
                  <p className="font-mono text-sm text-slate-700 select-all break-all">{manualKey}</p>
                </div>
              )}
              <form onSubmit={(e) => void handleConfirm2fa(e)} className="space-y-3">
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  placeholder="000000"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full text-center text-xl font-mono tracking-[0.5em] rounded-lg border border-slate-300 px-3 py-3 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
                <button
                  type="submit"
                  disabled={twoFaLoading || totpCode.length !== 6}
                  className="w-full py-2 bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
                >
                  {twoFaLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  {twoFaLoading ? 'Verifying…' : 'Activate 2FA'}
                </button>
              </form>
            </div>
          )}

          {twoFaSection && user.twoFaEnabled && twoFaStep === 'disable' && (
            <form onSubmit={(e) => void handleDisable2fa(e)} className="mt-4 space-y-3">
              <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg p-3">
                ⚠️ Disabling 2FA will reduce your account security.
              </p>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="Enter your 6-digit authenticator code"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="w-full text-center text-xl font-mono tracking-[0.5em] rounded-lg border border-slate-300 px-3 py-3 focus:border-red-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={twoFaLoading || totpCode.length !== 6}
                className="w-full py-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                {twoFaLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                {twoFaLoading ? 'Disabling…' : 'Disable 2FA'}
              </button>
            </form>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
