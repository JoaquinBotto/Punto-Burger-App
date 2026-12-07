'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';

interface PresenceStatus {
  mode: 'off' | 'observe' | 'enforce';
  verified: boolean;
  required: boolean;
  reason?: string;
  reasonCode?: string;
  wifi?: {
    ssid: string;
    password: string;
  };
}

interface PresenceRefresherProps {
  silent?: boolean;
}

const DEFAULT_WIFI = {
  ssid: 'Punto Burger',
  password: 'papasfritas',
};

const TRANSIENT_RETRY_DELAYS_MS = [800, 1800];

export function PresenceRefresher({ silent = false }: PresenceRefresherProps) {
  const [status, setStatus] = useState<PresenceStatus | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [transientError, setTransientError] = useState(false);
  const lastRefreshAtRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);

  const checkStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/presence/status', {
        cache: 'no-store',
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setStatus(data.status);
        setTransientError(false);
      }
    } catch {
      // Ignorar errores transitorios en consulta pasiva
    }
  }, []);

  const refreshPresence = useCallback(
    async (options?: { force?: boolean }) => {
      const now = Date.now();
      if (!options?.force && (inFlightRef.current || now - lastRefreshAtRef.current < 2500)) {
        return;
      }

      inFlightRef.current = true;
      lastRefreshAtRef.current = now;

      try {
        let attempt = 0;
        while (attempt <= TRANSIENT_RETRY_DELAYS_MS.length) {
          try {
            const res = await fetch('/api/v1/presence/refresh', {
              method: 'POST',
              cache: 'no-store',
            });
            const data = await res.json();

            if (res.ok && data.ok) {
              setTransientError(false);
              setStatus((prev) =>
                prev
                  ? { ...prev, verified: true, reason: undefined, reasonCode: undefined }
                  : { mode: 'enforce', verified: true, required: true }
              );
              return;
            }

            if (res.status === 403) {
              setTransientError(false);
              setStatus((prev) => ({
                mode: prev?.mode ?? 'enforce',
                verified: false,
                required: true,
                reason: data?.error?.message,
                reasonCode: data?.error?.reasonCode,
                wifi: data?.error?.wifi ?? DEFAULT_WIFI,
              }));
              return;
            }

            // 5xx: error transitorio del servidor, reintentar con backoff
          } catch {
            // Error de red transitorio (cambio de 4G a Wi-Fi, etc.), reintentar
          }

          if (attempt < TRANSIENT_RETRY_DELAYS_MS.length) {
            const delay = TRANSIENT_RETRY_DELAYS_MS[attempt]!;
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
          attempt += 1;
        }

        setTransientError(true);
        await checkStatus();
      } finally {
        inFlightRef.current = false;
      }
    },
    [checkStatus]
  );

  useEffect(() => {
    // Verificación y emisión inmediata de cookie al ingresar
    void refreshPresence({ force: true });

    // Refresco periódico silencioso cada 25 segundos (TTL = 90s)
    const interval = setInterval(() => {
      void refreshPresence();
    }, 25_000);

    const handleOnline = () => {
      void refreshPresence({ force: true });
    };

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void refreshPresence();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('focus', handleVisibilityOrFocus);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    }

    return () => {
      clearInterval(interval);
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('focus', handleVisibilityOrFocus);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      }
    };
  }, [refreshPresence]);

  const handleManualRetry = async () => {
    setRetrying(true);
    await refreshPresence({ force: true });
    await checkStatus();
    setRetrying(false);
  };

  // Solo mostrar alerta interactiva si no es silencioso, mode=enforce y no está verificado
  if (silent || !status || status.mode !== 'enforce' || status.verified) {
    return null;
  }

  const wifiInfo = status.wifi ?? DEFAULT_WIFI;
  const specificMessage = transientError
    ? 'Detectamos un microcorte de red al validar tu conexión. Verificá que estés conectado al Wi-Fi del local y reintentá.'
    : status.reason ||
      `Conectate al Wi-Fi "${wifiInfo.ssid}" para continuar jugando en la competencia.`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-3xl border-2 border-pb-red bg-white p-6 text-center shadow-2xl">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-3xl">
          📶
        </div>
        <h2 className="text-xl font-black text-pb-charcoal">Verificación de Wi-Fi</h2>
        <p className="mt-2 text-sm text-neutral-600">{specificMessage}</p>

        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/80 p-3 text-left text-xs text-pb-charcoal">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-neutral-600">Red Wi-Fi:</span>
            <span className="font-black text-pb-charcoal">{wifiInfo.ssid}</span>
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span className="font-semibold text-neutral-600">Contraseña:</span>
            <span className="font-mono font-black text-pb-red">{wifiInfo.password}</span>
          </div>
        </div>

        <button
          onClick={handleManualRetry}
          disabled={retrying}
          className="mt-5 w-full rounded-2xl bg-pb-red py-3 text-sm font-bold text-white shadow-md transition hover:bg-pb-red-hover disabled:opacity-50"
        >
          {retrying ? 'Verificando conexión...' : 'Reintentar conexión'}
        </button>
      </div>
    </div>
  );
}
