/**
 * MTI – useGeolocation Hook
 *
 * Wraps the browser HTML5 Geolocation API.
 * Handles permission states, errors, and loading gracefully.
 * Auto-syncs position to the MTI backend when obtained.
 */

'use client';

import { useState, useCallback, useEffect } from 'react';
import { discoveryApi } from '../lib/api';

export type GeolocationStatus =
  | 'idle'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'error';

export interface GeolocationState {
  status:    GeolocationStatus;
  latitude:  number | null;
  longitude: number | null;
  accuracy:  number | null;    // metres
  error:     string | null;
}

export interface UseGeolocationReturn extends GeolocationState {
  requestLocation: () => void;
  clearLocation:   () => void;
}

const initialState: GeolocationState = {
  status:    'idle',
  latitude:  null,
  longitude: null,
  accuracy:  null,
  error:     null,
};

/**
 * useGeolocation
 *
 * @param autoRequest  – Request location immediately on mount (default false)
 * @param syncBackend  – Send coordinates to /api/discovery/location (default true)
 */
export const useGeolocation = (
  autoRequest = false,
  syncBackend = true,
): UseGeolocationReturn => {
  const [state, setState] = useState<GeolocationState>(initialState);

  const requestLocation = useCallback(() => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setState((s) => ({
        ...s,
        status: 'unavailable',
        error:  'Geolocation is not supported by your browser.',
      }));
      return;
    }

    setState((s) => ({ ...s, status: 'requesting', error: null }));

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude, accuracy } = position.coords;

        setState({
          status:   'granted',
          latitude,
          longitude,
          accuracy,
          error:    null,
        });

        // Sync to backend so the user appears in geo searches
        if (syncBackend) {
          try {
            await discoveryApi.updateLocation(latitude, longitude);
          } catch {
            // Non-fatal — user location sync failure shouldn't break the UI
            console.warn('MTI: Failed to sync location to backend');
          }
        }
      },
      (error) => {
        let message: string;
        let status: GeolocationStatus = 'error';

        switch (error.code) {
          case GeolocationPositionError.PERMISSION_DENIED:
            message = 'Location access was denied. Please enable location in your browser settings.';
            status  = 'denied';
            break;
          case GeolocationPositionError.POSITION_UNAVAILABLE:
            message = 'Your location is currently unavailable. Please try again.';
            status  = 'unavailable';
            break;
          case GeolocationPositionError.TIMEOUT:
            message = 'Location request timed out. Please try again.';
            break;
          default:
            message = 'An unknown error occurred while getting your location.';
        }

        setState((s) => ({ ...s, status, error: message, latitude: null, longitude: null }));
      },
      {
        enableHighAccuracy: true,
        timeout:            15_000,  // 15 s
        maximumAge:         60_000,  // Cache for 1 min
      },
    );
  }, [syncBackend]);

  const clearLocation = useCallback(() => {
    setState(initialState);
  }, []);

  // Auto-request on mount if opted in
  useEffect(() => {
    if (autoRequest) requestLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { ...state, requestLocation, clearLocation };
};
