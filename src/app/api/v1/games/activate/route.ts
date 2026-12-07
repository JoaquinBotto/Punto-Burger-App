import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { TABLE_SESSION_COOKIE_NAME } from '@/modules/sessions';
import { DomainError, activateQuestion } from '@/modules/trivia';
import { assertCompetitionPresence } from '@/modules/competitions';

export async function POST(request: NextRequest) {
  const sessionCookie = request.cookies.get(TABLE_SESSION_COOKIE_NAME)?.value;
  if (!sessionCookie || sessionCookie.trim() === '') {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'SESSION_NOT_FOUND',
          message:
            'No se encontró una sesión activa. Escaneá el código QR de tu mesa para comenzar.',
        },
      },
      { status: 401 }
    );
  }

  const db = getDb();

  try {
    let expectedPosition: number | undefined;
    try {
      const body = (await request.json()) as { expectedPosition?: number } | null;
      if (typeof body?.expectedPosition === 'number') {
        expectedPosition = body.expectedPosition;
      }
    } catch {
      // Cuerpo opcional
    }

    await assertCompetitionPresence(db, sessionCookie, request.headers, request.cookies);
    const result = await activateQuestion(db, sessionCookie, { expectedPosition });

    result.question.serverNow = new Date().toISOString();

    return NextResponse.json(result, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
    });
  } catch (error: unknown) {
    if (error instanceof DomainError) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
          },
        },
        { status: error.statusCode }
      );
    }

    const message = error instanceof Error ? error.message : String(error);
    console.error('Error no controlado en /api/v1/games/activate:', message);

    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'QUESTION_ACTIVATION_FAILED',
          message: 'Ocurrió un error inesperado al activar la pregunta.',
        },
      },
      { status: 500 }
    );
  }
}
