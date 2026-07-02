/**
 * MTI – Dashboard Layout
 *
 * Responsive sidebar + top bar shared by Retailer and Wholesaler dashboards.
 * On mobile: bottom tab navigation.
 * On desktop: left sidebar with collapsible sections.
 *
 * Role-aware: shows different nav items depending on user role.
 */

'use client';

import React, { ReactNode, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import {
  LayoutDashboard, CreditCard, Clock, MapPin, Wallet,
  User, LogOut, Menu, X, ChevronRight, Store, Users,
  Bell, Settings,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { MtiScoreBadge } from '../MtiScoreBadge';

// ── Nav configuration ─────────────────────────────────────────

interface NavItem {
  href:    string;
  label:   string;
  icon:    React.ReactNode;
  roles:   Array<'RETAILER' | 'WHOLESALER' | 'SUPER_ADMIN'>;
  badge?:  number;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: '/dashboard',
    label: 'Dashboard',
    icon:  <LayoutDashboard className="w-5 h-5" />,
    roles: ['RETAILER', 'WHOLESALER'],
  },
  {
    href: '/dashboard/credits',
    label: 'Stock Advances',
    icon:  <CreditCard className="w-5 h-5" />,
    roles: ['RETAILER'],
  },
  {
    href: '/dashboard/requests',
    label: 'Credit Requests',
    icon:  <Users className="w-5 h-5" />,
    roles: ['WHOLESALER'],
  },
  {
    href: '/dashboard/settlements',
    label: 'Settlements',
    icon:  <Clock className="w-5 h-5" />,
    roles: ['RETAILER', 'WHOLESALER'],
  },
  {
    href: '/dashboard/wallet',
    label: 'Wallet',
    icon:  <Wallet className="w-5 h-5" />,
    roles: ['RETAILER', 'WHOLESALER'],
  },
  {
    href: '/discovery',
    label: 'Find Near Me',
    icon:  <MapPin className="w-5 h-5" />,
    roles: ['RETAILER', 'WHOLESALER'],
  },
  {
    href: '/dashboard/profile',
    label: 'My Profile',
    icon:  <User className="w-5 h-5" />,
    roles: ['RETAILER', 'WHOLESALER'],
  },
];

// ── Layout ────────────────────────────────────────────────────

interface DashboardLayoutProps {
  children: ReactNode;
  title?:   string;
}

export function DashboardLayout({ children, title }: DashboardLayoutProps) {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const navItems = NAV_ITEMS.filter(
    (item) => user && item.roles.includes(user.role),
  );

  const isActive = (href: string) =>
    href === '/dashboard'
      ? router.pathname === href
      : router.pathname.startsWith(href);

  return (
    <div className="min-h-screen bg-slate-50 flex">

      {/* ── Sidebar (desktop) ──────────────────────────────── */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-white border-r border-slate-200">
        {/* Logo */}
        <div className="px-6 py-5 border-b border-slate-200">
          <Link href="/dashboard" className="flex items-center gap-2">
            <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
              <Store className="w-4 h-4 text-white" />
            </div>
            <div>
              <span className="font-bold text-slate-900 text-sm">MTI</span>
              <p className="text-xs text-slate-400 leading-none">Merchant Trust-Link</p>
            </div>
          </Link>
        </div>

        {/* User card */}
        {user && (
          <div className="px-4 py-4 border-b border-slate-200">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-100 flex items-center justify-center flex-shrink-0">
                <span className="text-blue-700 font-bold text-sm">
                  {user.fullName.charAt(0).toUpperCase()}
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">{user.businessName}</p>
                <p className="text-xs text-slate-400 truncate">{user.county}</p>
              </div>
            </div>
            {user.role === 'RETAILER' && (
              <div className="mt-2">
                <MtiScoreBadge score={user.mtiScore} size="sm" showLabel />
              </div>
            )}
          </div>
        )}

        {/* Navigation */}
        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={[
                'flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors',
                isActive(item.href)
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
              ].join(' ')}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge != null && item.badge > 0 && (
                <span className="ml-auto bg-red-500 text-white text-xs rounded-full w-5 h-5 flex items-center justify-center">
                  {item.badge > 9 ? '9+' : item.badge}
                </span>
              )}
              {isActive(item.href) && (
                <ChevronRight className="w-3.5 h-3.5 ml-auto text-blue-500" />
              )}
            </Link>
          ))}
        </nav>

        {/* Bottom actions */}
        <div className="px-3 py-4 border-t border-slate-200 space-y-0.5">
          <Link href="/dashboard/settings" className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-50">
            <Settings className="w-5 h-5" /> Settings
          </Link>
          <button
            onClick={() => void logout()}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50"
          >
            <LogOut className="w-5 h-5" /> Log Out
          </button>
        </div>
      </aside>

      {/* ── Mobile sidebar overlay ──────────────────────────── */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <div className="absolute left-0 top-0 bottom-0 w-72 bg-white shadow-xl flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <span className="font-bold text-slate-900">MTI</span>
              <button onClick={() => setSidebarOpen(false)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
              {navItems.map((item) => (
                <Link key={item.href} href={item.href} onClick={() => setSidebarOpen(false)}
                  className={['flex items-center gap-3 px-3 py-3 rounded-xl text-sm font-medium',
                    isActive(item.href) ? 'bg-blue-50 text-blue-700' : 'text-slate-600'].join(' ')}>
                  {item.icon} {item.label}
                </Link>
              ))}
            </nav>
            <div className="px-3 py-4 border-t border-slate-200">
              <button onClick={() => void logout()}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50">
                <LogOut className="w-5 h-5" /> Log Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Main content ────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar (mobile + desktop) */}
        <header className="bg-white border-b border-slate-200 px-4 py-3 flex items-center gap-3 lg:px-6">
          <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100">
            <Menu className="w-5 h-5" />
          </button>
          <h1 className="text-base font-semibold text-slate-900 flex-1 truncate">
            {title ?? 'Dashboard'}
          </h1>
          <button className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 relative">
            <Bell className="w-5 h-5" />
          </button>
        </header>

        {/* Page content */}
        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          {children}
        </main>
      </div>

      {/* ── Mobile bottom tab bar ───────────────────────────── */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 z-30 flex">
        {navItems.slice(0, 5).map((item) => (
          <Link key={item.href} href={item.href}
            className={['flex-1 flex flex-col items-center gap-0.5 py-2 text-xs font-medium',
              isActive(item.href) ? 'text-blue-700' : 'text-slate-400'].join(' ')}>
            <span className={isActive(item.href) ? 'text-blue-600' : 'text-slate-400'}>
              {React.cloneElement(item.icon as React.ReactElement<{ className?: string }>, { className: 'w-5 h-5' })}
            </span>
            <span className="truncate max-w-[56px] text-center">{item.label.split(' ')[0]}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
