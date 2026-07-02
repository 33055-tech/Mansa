/**
 * MTI – Discovery Page (/discovery)
 *
 * The "Find Near Me" page shown on both Retailer and Wholesaler dashboards.
 * Uses Next.js dynamic import to load the Leaflet map client-side only
 * (Leaflet depends on window/document which don't exist in SSR).
 *
 * Retailers see:   "Find Wholesalers Near Me"
 * Wholesalers see: "Find Retailers Near Me"
 * Admins see:      Both tabs
 */

'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { MapPin, Users, Store } from 'lucide-react';

// Load map dynamically – no SSR (Leaflet requires window)
const DiscoveryMap = dynamic(
  () => import('../components/map/DiscoveryMap').then((m) => m.DiscoveryMap),
  {
    ssr:     false,
    loading: () => (
      <div className="flex-1 flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <MapPin className="w-12 h-12 text-blue-400 mx-auto mb-3 animate-pulse" />
          <p className="text-gray-500 text-sm">Loading map…</p>
        </div>
      </div>
    ),
  },
);

type MapMode = 'wholesalers' | 'retailers';

const tabs: Array<{ mode: MapMode; label: string; icon: React.ReactNode; description: string }> = [
  {
    mode:        'wholesalers',
    label:       'Find Wholesalers',
    icon:        <Store className="w-4 h-4" />,
    description: 'Discover wholesalers near you offering stock advances',
  },
  {
    mode:        'retailers',
    label:       'Find Retailers',
    icon:        <Users className="w-4 h-4" />,
    description: 'Browse nearby retailers looking for stock advances',
  },
];

export default function DiscoveryPage(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<MapMode>('wholesalers');

  const activeTabData = tabs.find((t) => t.mode === activeTab)!;

  return (
    <div className="flex flex-col h-screen bg-gray-50">

      {/* Header */}
      <header className="bg-white border-b border-gray-200 px-4 py-3 flex-shrink-0">
        <div className="max-w-7xl mx-auto">
          <div className="flex items-center gap-3">
            <MapPin className="w-6 h-6 text-blue-600" />
            <div>
              <h1 className="text-lg font-semibold text-gray-900">Discovery</h1>
              <p className="text-xs text-gray-500 hidden sm:block">
                {activeTabData.description}
              </p>
            </div>
          </div>

          {/* Tab switcher */}
          <div className="flex gap-1 mt-3">
            {tabs.map((tab) => (
              <button
                key={tab.mode}
                onClick={() => setActiveTab(tab.mode)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium
                           transition-colors ${
                             activeTab === tab.mode
                               ? 'bg-blue-600 text-white shadow-sm'
                               : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                           }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Map (fills remaining height) */}
      <main className="flex-1 overflow-hidden">
        <DiscoveryMap
          mode={activeTab}
          className="h-full"
        />
      </main>

      {/* Mobile footer hint */}
      <footer className="bg-white border-t border-gray-200 px-4 py-2 text-center sm:hidden flex-shrink-0">
        <p className="text-xs text-gray-400">
          Tap &quot;Find Near Me&quot; to use your current location
        </p>
      </footer>
    </div>
  );
}
