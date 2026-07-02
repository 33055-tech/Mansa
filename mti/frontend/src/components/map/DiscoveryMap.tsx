/**
 * MTI – DiscoveryMap Component
 *
 * Interactive Leaflet map for the "Find Wholesalers/Retailers Near Me" feature.
 *
 * Features:
 * – HTML5 Geolocation button to detect user's position
 * – Radius circle visualisation (configurable: 5/10/25/50 km)
 * – Marker clusters to avoid overlap on dense maps
 * – Popup cards with MTI score badge, distance, and business name
 * – Wholesaler view (shown to Retailers) and Retailer view (shown to Wholesalers)
 * – Redis-cached results (fromCache indicator)
 * – Mobile-responsive layout
 *
 * Note: Leaflet is loaded dynamically (Next.js SSR incompatibility).
 *       Import this component with next/dynamic and ssr: false.
 */

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { MapPin, Loader2, AlertCircle, RefreshCw, Navigation } from 'lucide-react';
import { useGeolocation } from '../../hooks/useGeolocation';
import { discoveryApi, NearbyUser, NearbyResult } from '../../lib/api';
import { MtiScoreBadge } from '../MtiScoreBadge';

// Leaflet types (loaded dynamically)
type LeafletMap     = import('leaflet').Map;
type LeafletMarker  = import('leaflet').Marker;
type LeafletCircle  = import('leaflet').Circle;

interface DiscoveryMapProps {
  mode:        'wholesalers' | 'retailers';
  initialZoom?: number;
  className?:  string;
}

const RADIUS_OPTIONS = [5, 10, 25, 50] as const;

const KENYA_CENTRE = { lat: -0.0236, lng: 37.9062 }; // Geographic centre of Kenya
const DEFAULT_ZOOM = 7;

// ── Marker icon colours by MTI tier ──────────────────────────
const getMarkerColour = (score: number): string => {
  if (score <= 40) return '#b45309';   // Bronze
  if (score <= 70) return '#6b7280';   // Silver
  if (score <= 90) return '#d97706';   // Gold
  return '#1d4ed8';                    // Platinum
};

export const DiscoveryMap: React.FC<DiscoveryMapProps> = ({
  mode,
  initialZoom = DEFAULT_ZOOM,
  className = '',
}) => {
  const mapRef      = useRef<LeafletMap | null>(null);
  const mapElRef    = useRef<HTMLDivElement>(null);
  const markersRef  = useRef<LeafletMarker[]>([]);
  const circleRef   = useRef<LeafletCircle | null>(null);

  const [radiusKm,  setRadiusKm]  = useState<number>(10);
  const [results,   setResults]    = useState<NearbyResult | null>(null);
  const [loading,   setLoading]    = useState(false);
  const [error,     setError]      = useState<string | null>(null);
  const [selected,  setSelected]   = useState<NearbyUser | null>(null);
  const [mapReady,  setMapReady]   = useState(false);

  const geo = useGeolocation(false, true);

  // ── Initialise Leaflet (client-side only) ─────────────────
  useEffect(() => {
    if (typeof window === 'undefined' || !mapElRef.current) return;

    let mounted = true;

    const initMap = async () => {
      const L = (await import('leaflet')).default;
      await import('leaflet/dist/leaflet.css');

      if (!mounted || !mapElRef.current) return;

      // Fix default marker icon URLs (broken in webpack)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (L.Icon.Default.prototype as any)._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
        iconUrl:       'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
        shadowUrl:     'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
      });

      const map = L.map(mapElRef.current, {
        center: [KENYA_CENTRE.lat, KENYA_CENTRE.lng],
        zoom:   initialZoom,
        zoomControl: true,
      });

      // OpenStreetMap tiles (free, no API key)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);

      mapRef.current = map;
      setMapReady(true);
    };

    void initMap();
    return () => { mounted = false; };
  }, [initialZoom]);

  // ── Plot markers when results change ─────────────────────
  const plotMarkers = useCallback(async (
    users: NearbyUser[],
    centre: { latitude: number; longitude: number },
  ) => {
    const L = (await import('leaflet')).default;
    const map = mapRef.current;
    if (!map) return;

    // Clear old markers
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    circleRef.current?.remove();

    // Draw radius circle
    const circle = L.circle([centre.latitude, centre.longitude], {
      radius:      radiusKm * 1000,   // metres
      color:       '#2563eb',
      fillColor:   '#3b82f6',
      fillOpacity: 0.05,
      weight:      2,
      dashArray:   '6 4',
    }).addTo(map);
    circleRef.current = circle;

    // User position marker
    const userIcon = L.divIcon({
      className: '',
      html: `<div style="
        width:20px;height:20px;border-radius:50%;
        background:#2563eb;border:3px solid white;
        box-shadow:0 2px 8px rgba(0,0,0,0.4);
      "></div>`,
      iconSize:   [20, 20],
      iconAnchor: [10, 10],
    });

    L.marker([centre.latitude, centre.longitude], { icon: userIcon })
      .bindPopup('<b>Your location</b>')
      .addTo(map);

    // Result markers
    for (const user of users) {
      const colour = getMarkerColour(user.mtiScore);

      const icon = L.divIcon({
        className: '',
        html: `<div style="
          width:32px;height:32px;border-radius:50%;
          background:${colour};border:2px solid white;
          box-shadow:0 2px 6px rgba(0,0,0,0.3);
          display:flex;align-items:center;justify-content:center;
          color:white;font-size:10px;font-weight:bold;
        ">${user.mtiScore}</div>`,
        iconSize:   [32, 32],
        iconAnchor: [16, 16],
      });

      const marker = L.marker([user.latitude, user.longitude], { icon })
        .bindPopup(`
          <div style="min-width:160px;font-family:system-ui,sans-serif">
            <div style="font-weight:700;font-size:14px;margin-bottom:4px">
              ${user.businessName}
            </div>
            <div style="color:#6b7280;font-size:12px">${user.county}</div>
            <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center">
              <span style="
                background:${colour};color:white;
                padding:2px 8px;border-radius:12px;font-size:11px;font-weight:600
              ">MTI ${user.mtiScore}</span>
              <span style="color:#6b7280;font-size:11px">${user.distanceKm} km away</span>
            </div>
          </div>
        `)
        .on('click', () => setSelected(user))
        .addTo(map);

      markersRef.current.push(marker);
    }

    // Fit map to show all markers
    if (users.length > 0) {
      const allPoints: [number, number][] = [
        [centre.latitude, centre.longitude],
        ...users.map((u): [number, number] => [u.latitude, u.longitude]),
      ];
      const L2 = L;
      map.fitBounds(L2.latLngBounds(allPoints), { padding: [40, 40] });
    }
  }, [radiusKm]);

  // ── Search ────────────────────────────────────────────────
  const search = useCallback(async (lat: number, lng: number) => {
    setLoading(true);
    setError(null);
    setSelected(null);

    try {
      const data = mode === 'wholesalers'
        ? await discoveryApi.wholesalersNearMe(lat, lng, radiusKm)
        : await discoveryApi.retailersNearMe(lat, lng, radiusKm);

      setResults(data);

      const users = (data.wholesalers ?? data.retailers ?? []) as NearbyUser[];
      await plotMarkers(users, { latitude: lat, longitude: lng });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Search failed. Please try again.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [mode, radiusKm, plotMarkers]);

  // ── Handle "Find Near Me" button ──────────────────────────
  const handleFindNearMe = useCallback(() => {
    if (geo.latitude && geo.longitude) {
      void search(geo.latitude, geo.longitude);
    } else {
      geo.requestLocation();
    }
  }, [geo, search]);

  // Auto-search when location is granted
  useEffect(() => {
    if (geo.status === 'granted' && geo.latitude && geo.longitude) {
      void search(geo.latitude, geo.longitude);
    }
  }, [geo.status, geo.latitude, geo.longitude, search]);

  const users = ((results?.wholesalers ?? results?.retailers ?? []) as NearbyUser[]);
  const modeLabel = mode === 'wholesalers' ? 'Wholesalers' : 'Retailers';

  // ── Render ────────────────────────────────────────────────
  return (
    <div className={`flex flex-col h-full ${className}`}>

      {/* Controls bar */}
      <div className="flex flex-wrap items-center gap-3 p-3 bg-white border-b border-gray-200">
        {/* Find Near Me button */}
        <button
          onClick={handleFindNearMe}
          disabled={loading || geo.status === 'requesting'}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg
                     text-sm font-medium hover:bg-blue-700 disabled:opacity-50
                     disabled:cursor-not-allowed transition-colors"
        >
          {loading || geo.status === 'requesting' ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Navigation className="w-4 h-4" />
          )}
          Find {modeLabel} Near Me
        </button>

        {/* Radius selector */}
        <div className="flex items-center gap-2 text-sm">
          <span className="text-gray-500">Radius:</span>
          {RADIUS_OPTIONS.map((r) => (
            <button
              key={r}
              onClick={() => setRadiusKm(r)}
              className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                radiusKm === r
                  ? 'bg-blue-100 text-blue-700 border border-blue-300'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {r} km
            </button>
          ))}
        </div>

        {/* Results summary */}
        {results && (
          <div className="ml-auto flex items-center gap-2 text-sm text-gray-500">
            {results.fromCache && (
              <span className="text-xs text-green-600 bg-green-50 px-2 py-0.5 rounded">
                cached
              </span>
            )}
            <span>{results.total} found · {results.queryTimeMs}ms</span>
            <button
              onClick={() => geo.latitude && geo.longitude && void search(geo.latitude, geo.longitude)}
              className="p-1 hover:bg-gray-100 rounded"
              title="Refresh"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Error banner */}
      {(error || geo.error) && (
        <div className="flex items-center gap-2 p-3 bg-red-50 border-b border-red-200 text-red-700 text-sm">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {error ?? geo.error}
        </div>
      )}

      {/* Map + sidebar layout */}
      <div className="flex flex-1 overflow-hidden">

        {/* Map */}
        <div ref={mapElRef} className="flex-1" style={{ minHeight: '400px' }}>
          {!mapReady && (
            <div className="w-full h-full flex items-center justify-center bg-gray-50">
              <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
            </div>
          )}
        </div>

        {/* Results sidebar */}
        {users.length > 0 && (
          <div className="w-72 border-l border-gray-200 bg-white overflow-y-auto flex-shrink-0">
            <div className="p-3 border-b border-gray-100 text-sm font-medium text-gray-700">
              {users.length} {modeLabel} within {radiusKm} km
            </div>

            {users.map((user) => (
              <button
                key={user.id}
                onClick={() => setSelected(selected?.id === user.id ? null : user)}
                className={`w-full text-left p-3 border-b border-gray-100 hover:bg-gray-50
                           transition-colors ${selected?.id === user.id ? 'bg-blue-50' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm text-gray-900 truncate">
                      {user.businessName}
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">{user.county}</div>
                    <div className="text-xs text-blue-600 mt-1">
                      <MapPin className="w-3 h-3 inline mr-0.5" />
                      {user.distanceKm} km away
                    </div>
                  </div>
                  <MtiScoreBadge score={user.mtiScore} size="sm" showTier={false} />
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Empty state */}
        {!loading && results && users.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="bg-white rounded-xl shadow-lg p-6 text-center max-w-xs">
              <MapPin className="w-10 h-10 text-gray-300 mx-auto mb-3" />
              <p className="text-gray-600 font-medium">No {modeLabel} Found</p>
              <p className="text-gray-400 text-sm mt-1">
                Try increasing the radius or searching a different area.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default DiscoveryMap;
