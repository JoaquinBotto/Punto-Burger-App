import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Database } from '../../db/client';
import {
  activateQuestion,
  advanceGame,
  getGameState,
  startGame,
  submitAnswer,
} from './gameplay.service';
import * as sessionsService from '../sessions/sessions.service';
import * as groupsRepo from '../../db/repositories/groups.repository';
import * as gameSessionsRepo from '../../db/repositories/game-sessions.repository';
import * as categoriesRepo from '../../db/repositories/categories.repository';
import * as gameQuestionsRepo from '../../db/repositories/game-questions.repository';
import * as answersRepo from '../../db/repositories/answers.repository';
import * as auditRepo from '../../db/repositories/audit-events.repository';
import type { GameQuestion } from '../../db/schema/game-questions';

describe('PPA-HOTFIX-005: Protocolo sincronizado de preparación y activación', () => {
  const fakeSessionId = '11111111-1111-1111-1111-111111111111';
  const fakeDeviceId = '22222222-2222-2222-2222-222222222222';
  const fakeTableId = '33333333-3333-3333-3333-333333333333';
  const fakeVenueId = '44444444-4444-4444-4444-444444444444';
  const fakeGroupId = '55555555-5555-5555-5555-555555555555';
  const fakeCategoryId = '66666666-6666-6666-6666-666666666666';
  const fakeGameSessionId = '77777777-7777-7777-7777-777777777777';

  const mockResolvedSession = {
    device: {
      id: fakeDeviceId,
      status: 'active' as const,
      rankingEligible: true,
      tableSessionId: fakeSessionId,
      tokenHash: 'hash',
      claimedAt: new Date(),
      revokedAt: null,
      lastSeenAt: null,
      createdAt: new Date(),
    },
    session: {
      id: fakeSessionId,
      venueId: fakeVenueId,
      tableId: fakeTableId,
      status: 'active' as const,
      rankingEligible: true,
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 3_600_000),
      closedAt: null,
      cooldownUntil: null,
      activeDeviceId: fakeDeviceId,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    table: {
      id: fakeTableId,
      venueId: fakeVenueId,
      code: 'mesa-01',
      displayName: 'Mesa 01',
      status: 'in_use' as const,
      qrToken: 'pb:mesa-01',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    venue: {
      id: fakeVenueId,
      name: 'Punto Burger Esperanza',
      slug: 'esperanza-central',
      address: 'Calle Falsa 123',
      timezone: 'America/Argentina/Cordoba',
      status: 'active' as const,
      rankingEligible: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  };

  function makeQuestion(position: number): GameQuestion {
    return {
      id: `gq-${position}`,
      gameSessionId: fakeGameSessionId,
      questionId: `orig-q-${position}`,
      position,
      difficulty: position <= 3 ? 'initial' : position <= 7 ? 'medium' : 'advanced',
      targetParticipantId: null,
      promptSnapshot: `Pregunta ${position}`,
      optionASnapshot: 'A',
      optionBSnapshot: 'B',
      optionCSnapshot: 'C',
      optionDSnapshot: 'D',
      correctOptionSnapshot: 'B',
      explanationSnapshot: `Explicación ${position}`,
      ageRangeSnapshot: 'adult',
      educationLevelSnapshot: null,
      presentedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    };
  }

  let gameRow: {
    id: string;
    tableSessionId: string;
    groupId: string;
    categoryId: string;
    status: 'created' | 'active' | 'completed';
    rankingEligible: boolean;
    startedAt: Date | null;
    finishedAt: Date | null;
    totalScore: number;
    correctCount: number;
    incorrectCount: number;
    unansweredCount: number;
    currentQuestionIndex: number;
    createdAt: Date;
    updatedAt: Date;
  };
  let questions: GameQuestion[];
  let answersByQuestionId: Map<
    string,
    {
      id: string;
      selectedOption: 'A' | 'B' | 'C' | 'D' | null;
      result: 'correct' | 'incorrect' | 'unanswered';
      pointsAwarded: number;
    }
  >;
  let mockDb: Database;

  beforeEach(() => {
    vi.restoreAllMocks();

    gameRow = {
      id: fakeGameSessionId,
      tableSessionId: fakeSessionId,
      groupId: fakeGroupId,
      categoryId: fakeCategoryId,
      status: 'created',
      rankingEligible: true,
      startedAt: null,
      finishedAt: null,
      totalScore: 0,
      correctCount: 0,
      incorrectCount: 0,
      unansweredCount: 0,
      currentQuestionIndex: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    questions = Array.from({ length: 10 }, (_, idx) => makeQuestion(idx + 1));
    answersByQuestionId = new Map();

    const mockTx = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            for: vi.fn().mockImplementation(async () => [gameRow]),
          })),
        })),
      })),
    };

    mockDb = {
      transaction: vi.fn(async (cb) => cb(mockTx)),
    } as unknown as Database;

    vi.spyOn(sessionsService, 'resolveSessionFromCookie').mockResolvedValue(mockResolvedSession);
    vi.spyOn(groupsRepo, 'getGroupByTableSessionId').mockResolvedValue({
      id: fakeGroupId,
      tableSessionId: fakeSessionId,
      name: 'Los Bacon',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.spyOn(categoriesRepo, 'getCategoryById').mockResolvedValue({
      id: fakeCategoryId,
      slug: 'deportes',
      name: 'Deportes',
      description: 'Fútbol y más.',
      status: 'active',
      sortOrder: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.spyOn(gameSessionsRepo, 'getGameSessionByTableSessionId').mockImplementation(
      async () => gameRow
    );
    vi.spyOn(gameSessionsRepo, 'updateGameSessionStatus').mockImplementation(
      async (_db, _id, status, startedAt, finishedAt) => {
        gameRow.status = status as 'created' | 'active' | 'completed';
        if (startedAt) gameRow.startedAt = startedAt;
        if (finishedAt) gameRow.finishedAt = finishedAt;
        return { ...gameRow };
      }
    );
    vi.spyOn(gameSessionsRepo, 'advanceGameSessionQuestion').mockImplementation(
      async (_db, _id, nextIndex) => {
        gameRow.currentQuestionIndex = nextIndex;
        return gameRow;
      }
    );
    vi.spyOn(gameSessionsRepo, 'updateGameSessionScoreAndCounts').mockImplementation(
      async (_db, _id, points, result) => {
        gameRow.totalScore += points;
        if (result === 'correct') gameRow.correctCount += 1;
        else if (result === 'incorrect') gameRow.incorrectCount += 1;
        else gameRow.unansweredCount += 1;
        return gameRow;
      }
    );
    vi.spyOn(gameQuestionsRepo, 'getGameQuestionsBySessionId').mockImplementation(
      async () => questions
    );
    vi.spyOn(gameQuestionsRepo, 'getGameQuestionByPosition').mockImplementation(
      async (_db, _id, pos) => questions.find((q) => q.position === pos) ?? null
    );
    vi.spyOn(gameQuestionsRepo, 'updateGameQuestionTiming').mockImplementation(
      async (_db, id, presentedAt, expiresAt) => {
        const q = questions.find((item) => item.id === id)!;
        q.presentedAt = presentedAt;
        q.expiresAt = expiresAt;
        return q;
      }
    );
    vi.spyOn(answersRepo, 'getAnswerByGameQuestionId').mockImplementation(async (_db, gqId) => {
      const a = answersByQuestionId.get(gqId);
      if (!a) return null;
      return {
        id: a.id,
        gameSessionId: fakeGameSessionId,
        gameQuestionId: gqId,
        selectedOption: a.selectedOption,
        result: a.result,
        pointsAwarded: a.pointsAwarded,
        answeredAt: new Date(),
        createdAt: new Date(),
      };
    });
    vi.spyOn(answersRepo, 'createAnswer').mockImplementation(async (_db, input) => {
      const created = {
        id: `ans-${input.gameQuestionId}`,
        gameSessionId: input.gameSessionId,
        gameQuestionId: input.gameQuestionId,
        selectedOption: (input.selectedOption ?? null) as 'A' | 'B' | 'C' | 'D' | null,
        result: input.result as 'correct' | 'incorrect' | 'unanswered',
        pointsAwarded: input.pointsAwarded ?? 0,
        answeredAt: input.answeredAt ?? new Date(),
        createdAt: new Date(),
      };
      answersByQuestionId.set(input.gameQuestionId, created);
      return created;
    });
    vi.spyOn(auditRepo, 'createAuditEvent').mockResolvedValue({
      id: 'audit-1',
      venueId: fakeVenueId,
      eventType: 'question_presented',
      entityType: 'game_question',
      entityId: 'gq-1',
      actorType: 'device',
      actorId: fakeDeviceId,
      metadata: {},
      createdAt: new Date(),
    });
  });

  it.each([3000, 5000, 8000])(
    'simula demora de %ims en preparación sin descontar tiempo de los 20 segundos efectivos',
    async (prepDelayMs) => {
      const t0 = new Date('2026-12-07T20:00:00.000Z');

      // Fase 1: Preparación con deferActivation=true (no revela contenido ni inicia reloj)
      const prepStart = await startGame(mockDb, 'cookie-token', {
        explicitNow: t0,
        deferActivation: true,
      });

      expect(prepStart.pendingActivation).toBe(true);
      expect(prepStart.question).toBeNull();
      expect(questions[0]!.presentedAt).toBeNull();
      expect(questions[0]!.expiresAt).toBeNull();

      // Tampoco debe revelarse en getGameState mientras está pendiente de activación
      const pendingState = await getGameState(
        mockDb,
        'cookie-token',
        new Date(t0.getTime() + prepDelayMs)
      );
      expect(pendingState.pendingActivation).toBe(true);
      expect(pendingState.question).toBeNull();

      // Fase 2: Activación después de la demora de 3s / 5s / 8s
      const tActivated = new Date(t0.getTime() + prepDelayMs);
      const actRes = await activateQuestion(mockDb, 'cookie-token', {
        expectedPosition: 1,
        explicitNow: tActivated,
      });

      expect(actRes.alreadyActivated).toBe(false);
      expect(actRes.question).not.toBeNull();
      expect(actRes.question.prompt).toBe('Pregunta 1');

      const presentedMs = new Date(actRes.question.presentedAt!).getTime();
      const expiresMs = new Date(actRes.question.expiresAt!).getTime();
      expect(presentedMs).toBe(tActivated.getTime());
      expect(expiresMs - presentedMs).toBe(20_000);
    }
  );

  it('impide reiniciar o extender el contador al recargar la página (re-activación idempotente)', async () => {
    const t0 = new Date('2026-12-07T20:00:00.000Z');
    await startGame(mockDb, 'cookie-token', { explicitNow: t0, deferActivation: true });

    const tActivate = new Date(t0.getTime() + 1000);
    const firstAct = await activateQuestion(mockDb, 'cookie-token', {
      expectedPosition: 1,
      explicitNow: tActivate,
    });
    expect(firstAct.alreadyActivated).toBe(false);

    // Recarga a los 9 segundos después de activar
    const tReload = new Date(tActivate.getTime() + 9000);
    const reloadAct = await activateQuestion(mockDb, 'cookie-token', {
      expectedPosition: 1,
      explicitNow: tReload,
    });

    expect(reloadAct.alreadyActivated).toBe(true);
    expect(reloadAct.question.presentedAt).toBe(firstAct.question.presentedAt);
    expect(reloadAct.question.expiresAt).toBe(firstAct.question.expiresAt);
  });

  it('soporta avance sincronizado con demora de preparación en preguntas siguientes y respuestas al borde del vencimiento', async () => {
    const t0 = new Date('2026-12-07T20:00:00.000Z');
    await startGame(mockDb, 'cookie-token', { explicitNow: t0, deferActivation: true });
    await activateQuestion(mockDb, 'cookie-token', { explicitNow: t0 });

    // Responder Q1 a los 19.7 segundos (dentro del plazo de 20s)
    const tNearExpiry = new Date(t0.getTime() + 19_700);
    const ansRes = await submitAnswer(mockDb, 'cookie-token', 'B', tNearExpiry, {
      expectedPosition: 1,
      expectedQuestionId: 'orig-q-1',
    });
    expect(ansRes.answer.result).toBe('correct');
    expect(ansRes.answer.pointsAwarded).toBe(100);

    // Avanzar a Q2 con deferActivation=true (simulando 5s de demora en preparación)
    const advRes = await advanceGame(mockDb, 'cookie-token', {
      explicitNow: tNearExpiry,
      deferActivation: true,
    });
    expect(advRes.pendingActivation).toBe(true);
    expect(advRes.question).toBeNull();
    expect(advRes.currentPosition).toBe(2);
    expect(questions[1]!.presentedAt).toBeNull();

    const tQ2Activated = new Date(tNearExpiry.getTime() + 5000);
    const actQ2 = await activateQuestion(mockDb, 'cookie-token', {
      expectedPosition: 2,
      explicitNow: tQ2Activated,
    });

    expect(actQ2.question.position).toBe(2);
    expect(actQ2.question.prompt).toBe('Pregunta 2');
    expect(
      new Date(actQ2.question.expiresAt!).getTime() -
        new Date(actQ2.question.presentedAt!).getTime()
    ).toBe(20_000);
  });
});
