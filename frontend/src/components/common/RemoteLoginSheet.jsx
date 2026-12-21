import React, { useMemo, useState } from 'react';
import ModalPortal from './ModalPortal';
import { submitGeofencePunch } from '../../api/apiClient';

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function RemoteLoginSheet({
  isOpen,
  onClose,
  orgKey,
  allowedLocations = [],
  action = 'login', // 'login' | 'logout'
  onSuccess
}) {
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [coords, setCoords] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [serverError, setServerError] = useState('');

  const locate = () => {
    setGpsError('');
    setServerError('');
    if (!navigator.geolocation) {
      setGpsError('GPS location is not supported on this device/browser.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0)
        });
        setLocating(false);
      },
      (err) => {
        setGpsError(err.message || 'Please allow Location access to use Remote login.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  React.useEffect(() => {
    if (isOpen) {
      setCoords(null);
      setGpsError('');
      setServerError('');
      locate();
    }
  }, [isOpen]);

  const nearest = useMemo(() => {
    if (!coords || !Array.isArray(allowedLocations) || allowedLocations.length === 0) return null;
    let best = null;
    for (const loc of allowedLocations) {
      const dist = haversineMeters(coords.lat, coords.lng, Number(loc.lat), Number(loc.lng));
      if (!best || dist < best.distanceMeters) {
        best = { ...loc, distanceMeters: dist };
      }
    }
    return best;
  }, [coords, allowedLocations]);

  const isInside = nearest ? nearest.distanceMeters <= Number(nearest.radiusMeters || 150) : false;
  const distRounded = nearest ? Math.round(nearest.distanceMeters) : 0;
  const pct = nearest ? Math.min(100, Math.round((nearest.distanceMeters / Math.max(1, Number(nearest.radiusMeters))) * 100)) : 0;
  const label = action === 'logout' ? 'Remote logout' : 'Remote login';

  const handleConfirm = async () => {
    if (!coords || !isInside || submitting) return;
    setSubmitting(true);
    setServerError('');
    try {
      const res = await submitGeofencePunch({
        orgKey,
        action,
        lat: coords.lat,
        lng: coords.lng,
        accuracy: coords.accuracy
      });
      if (res && res.ok) {
        if (onSuccess) onSuccess(res);
        onClose();
      } else {
        setServerError(res?.error || `You are outside the permitted range and the ${action} cannot be completed.`);
      }
    } catch (err) {
      setServerError(err?.message || `Failed to complete ${label}.`);
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <ModalPortal>
      <div
        style={{ zIndex: 99999, backgroundColor: 'rgba(15, 23, 42, 0.58)' }}
        className="fixed inset-0 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          style={{ borderTop: '4px solid #DC2626', backgroundColor: '#FFFFFF' }}
          className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-extrabold text-slate-900">Verify Geofence Location</h3>
              <p className="text-[11px] text-slate-500">
                Action: <strong>{label}</strong> • Tagged as <span className="font-mono font-bold text-red-700">GEO</span>
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl bg-slate-100 text-slate-500 hover:text-red-600 flex items-center justify-center cursor-pointer"
              aria-label="Close"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>

          {locating ? (
            <div className="py-8 text-center text-xs text-slate-500">
              <i className="fa-solid fa-location-crosshairs fa-spin text-red-600 text-lg mb-2 block"></i>
              Checking your live GPS location...
            </div>
          ) : gpsError ? (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 space-y-2">
              <div>{gpsError}</div>
              <button type="button" onClick={locate} className="px-3 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 font-bold cursor-pointer">
                Retry GPS
              </button>
            </div>
          ) : nearest ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold text-slate-900 truncate">{nearest.name}</span>
                <span
                  className={`px-2.5 py-0.5 rounded-full font-mono text-[11px] font-extrabold border ${
                    isInside
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                >
                  {distRounded}m / {nearest.radiusMeters}m
                </span>
              </div>

              <div className="h-2.5 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${isInside ? 'bg-emerald-500' : 'bg-rose-600'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>

              {isInside ? (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold">
                  You are inside the permitted range of <strong>{nearest.name}</strong> ({distRounded}m away). Tap below to complete your {label}.
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
                  You are outside the permitted range ({distRounded}m from <strong>{nearest.name}</strong>, max {nearest.radiusMeters}m) and hence the {action} cannot be completed.
                </div>
              )}

              {serverError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                  {serverError}
                </div>
              )}
            </div>
          ) : null}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={locate}
              disabled={locating || submitting}
              className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <i className="fa-solid fa-rotate-right mr-1"></i>Refresh GPS
            </button>
            <button
              type="button"
              disabled={!isInside || locating || submitting}
              onClick={handleConfirm}
              style={
                isInside && !locating
                  ? {
                      backgroundColor: action === 'logout' ? '#0284C7' : '#DC2626',
                      color: '#FFFFFF',
                      border: `1px solid ${action === 'logout' ? '#0369A1' : '#B91C1C'}`
                    }
                  : {
                      backgroundColor: '#E2E8F0',
                      color: '#94A3B8',
                      border: '1px solid #CBD5E1'
                    }
              }
              className={`flex-1 py-2.5 rounded-xl text-xs font-extrabold transition ${
                isInside && !locating ? 'hover:opacity-90 cursor-pointer' : 'cursor-not-allowed'
              }`}
            >
              {submitting ? 'Recording...' : isInside ? `Confirm ${label}` : `${label} disabled`}
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
