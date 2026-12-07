import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '@/lib/env';

export const VENUE_PRESENCE_COOKIE_NAME = 'pb_venue_presence';
export const VENUE_WIFI_SSID = 'Punto Burger';
export const VENUE_WIFI_PASSWORD = 'papasfritas';

export type PresenceFailureReasonCode =
  'ipv6_unlisted' | 'cookie_expired_or_invalid' | 'ip_not_allowed';

export interface PresencePayload {
  venueId: string;
  issuedAt: number; // seconds
  expiresAt: number; // seconds
}

export interface PresenceCheckResult {
  mode: 'off' | 'observe' | 'enforce';
  verified: boolean;
  required: boolean;
  expiresAt?: string;
  reason?: string;
  reasonCode?: PresenceFailureReasonCode;
  wifi?: {
    ssid: string;
    password: string;
  };
}

/**
 * Obtiene la clave secreta de firma HMAC para tokens de presencia.
 */
function getPresenceSecret(): string {
  return (
    process.env.VENUE_PRESENCE_SECRET ||
    process.env.SESSION_SECRET ||
    'punto_burger_default_presence_secret_key_32_chars!'
  );
}

/**
 * Normaliza direcciones IP (incluyendo IPv4-mapeadas en IPv6 como ::ffff:186.0.248.37).
 */
export function normalizeIp(ip: string): string {
  const trimmed = ip.trim();
  if (trimmed.toLowerCase().startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

/**
 * Extrae la IP real del cliente respetando estrictamente el encabezado
 * inyectado y sobreescrito por Nginx (X-PB-Client-IP).
 */
export function getClientIp(headers: Headers): string {
  const pbIp = headers.get('x-pb-client-ip');
  if (pbIp && pbIp.trim() !== '') {
    return normalizeIp(pbIp);
  }

  const forwarded = headers.get('x-forwarded-for');
  if (forwarded && forwarded.trim() !== '') {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return normalizeIp(first);
  }

  const realIp = headers.get('x-real-ip');
  if (realIp && realIp.trim() !== '') {
    return normalizeIp(realIp);
  }

  return '127.0.0.1';
}

/**
 * Comprueba si una dirección IP IPv4 pertenece a un rango CIDR.
 */
function isIpv4InCidr(ip: string, cidr: string): boolean {
  const [rangeIp, prefixStr] = cidr.split('/');
  if (!rangeIp || !prefixStr) return false;

  const prefix = parseInt(prefixStr, 10);
  if (isNaN(prefix) || prefix < 0 || prefix > 32) return false;

  const ipToLong = (dot: string) => {
    const parts = dot.split('.').map((p) => parseInt(p, 10));
    if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) return null;
    return (((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!) >>> 0;
  };

  const ipLong = ipToLong(ip);
  const rangeLong = ipToLong(rangeIp);
  if (ipLong === null || rangeLong === null) return false;

  const mask = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0) >>> 0;
  return (ipLong & mask) === (rangeLong & mask);
}

/**
 * Comprueba si la IP de un cliente está incluida en la lista permitida de IPs públicas del local.
 */
export function isIpAllowed(clientIp: string, allowedListRaw: string): boolean {
  if (!allowedListRaw || allowedListRaw.trim() === '') {
    return false;
  }

  const trimmedIp = normalizeIp(clientIp);
  const allowedEntries = allowedListRaw
    .split(',')
    .map((e) => normalizeIp(e))
    .filter((e) => e.length > 0);

  for (const entry of allowedEntries) {
    if (entry.includes('/')) {
      if (isIpv4InCidr(trimmedIp, entry)) {
        return true;
      }
    } else if (entry.toLowerCase() === trimmedIp.toLowerCase()) {
      return true;
    }
  }

  return false;
}

/**
 * Clasifica el motivo de rechazo de presencia sin exponer secretos ni tokens.
 */
export function classifyPresenceFailure(
  clientIp: string,
  hadCookie: boolean,
  cookieValid: boolean
): { reasonCode: PresenceFailureReasonCode; message: string } {
  const isIpv6 = clientIp.includes(':') && !clientIp.toLowerCase().startsWith('::ffff:');
  if (isIpv6) {
    return {
      reasonCode: 'ipv6_unlisted',
      message: `Conectate al Wi-Fi "${VENUE_WIFI_SSID}" (contraseña "${VENUE_WIFI_PASSWORD}") y desactivá datos móviles o Private Relay si seguís viendo este aviso.`,
    };
  }
  if (hadCookie && !cookieValid) {
    return {
      reasonCode: 'cookie_expired_or_invalid',
      message: `Tu verificación de Wi-Fi venció. Conectate a la red "${VENUE_WIFI_SSID}" (contraseña "${VENUE_WIFI_PASSWORD}") y reintentá.`,
    };
  }
  return {
    reasonCode: 'ip_not_allowed',
    message: `Conectate al Wi-Fi "${VENUE_WIFI_SSID}" (contraseña "${VENUE_WIFI_PASSWORD}") para continuar jugando.`,
  };
}

/**
 * Registra un evento de diagnóstico ante rechazo de presencia sin exponer tokens ni secretos.
 */
export function logPresenceRejection(params: {
  endpoint: string;
  headers: Headers;
  cookies: { get(name: string): { value: string } | undefined };
  venueId?: string;
  reasonCode: PresenceFailureReasonCode;
}): void {
  const clientIp = getClientIp(params.headers);
  const ipFamily = clientIp.includes(':') ? 'ipv6' : 'ipv4';
  const hasCookie = Boolean(params.cookies.get(VENUE_PRESENCE_COOKIE_NAME)?.value);
  const xff = params.headers.get('x-forwarded-for');
  const xRealIp = params.headers.get('x-real-ip');
  const xPbIp = params.headers.get('x-pb-client-ip');
  const ua = params.headers.get('user-agent') ?? '';

  console.warn('[presence-rejected]', {
    endpoint: params.endpoint,
    mode: env.VENUE_PRESENCE_MODE,
    reasonCode: params.reasonCode,
    ipFamily,
    clientIp,
    venueId: params.venueId ?? null,
    hasPresenceCookie: hasCookie,
    headersPresent: {
      xPbClientIp: Boolean(xPbIp),
      xForwardedForCount: xff ? xff.split(',').length : 0,
      xRealIp: Boolean(xRealIp),
    },
    userAgentHint: ua.slice(0, 80),
  });
}

/**
 * Firma un payload de presencia generando un token seguro codificado en Base64URL.
 */
export function signPresenceToken(payload: PresencePayload): string {
  const secret = getPresenceSecret();
  const serialized = JSON.stringify(payload);
  const dataB64 = Buffer.from(serialized, 'utf-8').toString('base64url');
  const signature = createHmac('sha256', secret).update(dataB64).digest('base64url');
  return `${dataB64}.${signature}`;
}

/**
 * Verifica la firma y vigencia temporal de un token de presencia.
 */
export function verifyPresenceToken(
  token: string,
  expectedVenueId?: string
): PresencePayload | null {
  if (!token || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [dataB64, signature] = parts;
  if (!dataB64 || !signature) return null;

  const secret = getPresenceSecret();
  const expectedSignature = createHmac('sha256', secret).update(dataB64).digest('base64url');

  const sigBuffer = Buffer.from(signature);
  const expBuffer = Buffer.from(expectedSignature);

  if (sigBuffer.length !== expBuffer.length) {
    return null;
  }

  if (!timingSafeEqual(sigBuffer, expBuffer)) {
    return null;
  }

  try {
    const jsonStr = Buffer.from(dataB64, 'base64url').toString('utf-8');
    const payload = JSON.parse(jsonStr) as PresencePayload;

    if (!payload.venueId || !payload.issuedAt || !payload.expiresAt) {
      return null;
    }

    if (expectedVenueId && payload.venueId !== expectedVenueId) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec > payload.expiresAt) {
      return null; // Token expirado
    }

    return payload;
  } catch {
    return null;
  }
}

/**
 * Evalúa el estado de presencia para una petición HTTP.
 */
export function checkPresence(
  headers: Headers,
  cookies: { get(name: string): { value: string } | undefined },
  venueId?: string
): PresenceCheckResult {
  const mode = env.VENUE_PRESENCE_MODE;

  if (mode === 'off') {
    return {
      mode: 'off',
      verified: true,
      required: false,
    };
  }

  // Comprobar token en cookie
  const presenceCookie = cookies.get(VENUE_PRESENCE_COOKIE_NAME)?.value;
  let validPayload: PresencePayload | null = null;

  if (presenceCookie) {
    validPayload = verifyPresenceToken(presenceCookie, venueId);
  }

  // Comprobar IP actual
  const clientIp = getClientIp(headers);
  const ipAllowed = isIpAllowed(clientIp, env.VENUE_ALLOWED_PUBLIC_IPS);

  const isVerified = Boolean(validPayload || ipAllowed);

  if (mode === 'observe') {
    return {
      mode: 'observe',
      verified: isVerified,
      required: false,
      expiresAt: validPayload ? new Date(validPayload.expiresAt * 1000).toISOString() : undefined,
    };
  }

  // mode === 'enforce'
  if (isVerified) {
    return {
      mode: 'enforce',
      verified: true,
      required: true,
      expiresAt: validPayload ? new Date(validPayload.expiresAt * 1000).toISOString() : undefined,
    };
  }

  const failure = classifyPresenceFailure(clientIp, Boolean(presenceCookie), Boolean(validPayload));

  return {
    mode: 'enforce',
    verified: false,
    required: true,
    reason: failure.message,
    reasonCode: failure.reasonCode,
    wifi: {
      ssid: VENUE_WIFI_SSID,
      password: VENUE_WIFI_PASSWORD,
    },
  };
}

/**
 * Emite un nuevo token de presencia para un local.
 */
export function issuePresenceToken(
  venueId: string,
  ttlSeconds: number = env.VENUE_PRESENCE_TOKEN_TTL_SECONDS
): {
  token: string;
  expiresAt: Date;
  cookieOptions: {
    name: string;
    value: string;
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'lax';
    path: string;
    maxAge: number;
  };
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAtSec = nowSec + ttlSeconds;
  const expiresAt = new Date(expiresAtSec * 1000);

  const payload: PresencePayload = {
    venueId,
    issuedAt: nowSec,
    expiresAt: expiresAtSec,
  };

  const token = signPresenceToken(payload);

  return {
    token,
    expiresAt,
    cookieOptions: {
      name: VENUE_PRESENCE_COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: ttlSeconds,
    },
  };
}
