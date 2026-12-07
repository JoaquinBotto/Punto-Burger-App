import { NextRequest, NextResponse } from 'next/server';
import { checkPresence, logPresenceRejection } from '@/lib/security/presence';

export async function GET(request: NextRequest) {
  const result = checkPresence(request.headers, request.cookies);

  if (result.mode === 'enforce' && !result.verified && result.reasonCode) {
    logPresenceRejection({
      endpoint: '/api/v1/presence/status',
      headers: request.headers,
      cookies: request.cookies,
      reasonCode: result.reasonCode,
    });
  }

  return NextResponse.json(
    {
      ok: true,
      status: {
        mode: result.mode,
        verified: result.verified,
        required: result.required,
        reason: result.reason,
        reasonCode: result.reasonCode,
        wifi: result.wifi,
      },
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
    }
  );
}
