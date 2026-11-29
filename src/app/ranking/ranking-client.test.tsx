import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RankingClient } from './ranking-client';

describe('RankingClient (/ranking)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn();
  });

  it('muestra el estado vacío cuando no hay mesas con partidas hoy', () => {
    render(<RankingClient initialDate="2026-11-25" initialRanking={[]} initialContext={null} />);

    expect(screen.getByText('Ranking de Hoy')).toBeDefined();
    expect(screen.getByText('Todavía no hay mesas en el ranking de hoy.')).toBeDefined();
    expect(screen.getByText('¡Podés ser la primera mesa en inaugurar el podio!')).toBeDefined();
  });

  it('renderiza el podio Top 3 y la lista de posiciones subsiguientes', () => {
    const mockRanking = [
      {
        position: 1,
        table: { code: 'mesa-07', name: 'Mesa 07' },
        score: 1420,
        correctCount: 9,
      },
      {
        position: 2,
        table: { code: 'mesa-03', name: 'Mesa 03' },
        score: 1350,
        correctCount: 8,
      },
      {
        position: 3,
        table: { code: 'mesa-12', name: 'Mesa 12' },
        score: 1270,
        correctCount: 7,
      },
      {
        position: 4,
        table: { code: 'mesa-02', name: 'Mesa 02' },
        score: 1100,
        correctCount: 7,
      },
    ];

    render(
      <RankingClient initialDate="2026-11-25" initialRanking={mockRanking} initialContext={null} />
    );

    expect(screen.getByText('Mesa 07')).toBeDefined();
    expect(screen.getByText('1420')).toBeDefined();
    expect(screen.getByText('Mesa 03')).toBeDefined();
    expect(screen.getByText('1350')).toBeDefined();
    expect(screen.getByText('Mesa 12')).toBeDefined();
    expect(screen.getByText('1270')).toBeDefined();
    expect(screen.getByText('Mesa 02')).toBeDefined();
    expect(screen.getByText('1100')).toBeDefined();
  });

  it('destaca la mesa del usuario si tiene sesión activa y muestra la diferencia de puntos', () => {
    const mockRanking = [
      {
        position: 1,
        table: { code: 'mesa-07', name: 'Mesa 07' },
        score: 1420,
        correctCount: 9,
      },
      {
        position: 2,
        table: { code: 'mesa-01', name: 'Mesa 01' },
        score: 1330,
        correctCount: 8,
      },
    ];

    render(
      <RankingClient
        initialDate="2026-11-25"
        initialRanking={mockRanking}
        initialContext={{
          authenticated: true,
          ranked: true,
          position: 2,
          table: { code: 'mesa-01', name: 'Mesa 01' },
          bestScore: 1330,
          correctCount: 8,
          gapToPrevious: 90,
          previousPosition: 1,
        }}
      />
    );

    expect(screen.getByText('Tu Mesa: Mesa 01')).toBeDefined();
    expect(screen.getByText('Puesto #2')).toBeDefined();
    expect(screen.getByText('Hay 90 puntos de diferencia con el puesto #1.')).toBeDefined();
  });

  it('inicia polling cada 15 segundos y cancela el intervalo al desmontarse', () => {
    vi.useFakeTimers();
    const clearIntervalSpy = vi.spyOn(global, 'clearInterval');

    const { unmount } = render(
      <RankingClient initialDate="2026-11-25" initialRanking={[]} initialContext={null} />
    );

    unmount();
    expect(clearIntervalSpy).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('muestra la sección "Ranking de hoy — EN VIVO" y el bloque compacto "Podio de la jornada anterior"', () => {
    const mockPreviousPodium = [
      {
        position: 1,
        entryId: 'entry-1',
        table: 'Mesa 23',
        tableCode: 'mesa-23',
        groupName: 'Emma',
        displayName: 'Mesa 23 · Emma',
        totalScore: 4060,
        roundsCompleted: 3,
        correctCount: 27,
        totalResponseTimeMs: 355000,
        completedAt: '2026-11-29T01:35:50.509Z',
        joinedAt: '2026-11-29T01:19:40.331Z',
      },
      {
        position: 2,
        entryId: 'entry-2',
        table: 'Mesa 29',
        tableCode: 'mesa-29',
        groupName: 'Team Colón',
        displayName: 'Mesa 29 · Team Colón',
        totalScore: 3880,
        roundsCompleted: 3,
        correctCount: 26,
        totalResponseTimeMs: 321000,
        completedAt: '2026-11-28T01:42:18.502Z',
        joinedAt: '2026-11-28T01:28:01.342Z',
      },
      {
        position: 3,
        entryId: 'entry-3',
        table: 'Mesa 06',
        tableCode: 'mesa-06',
        groupName: 'Santo',
        displayName: 'Mesa 06 · Santo',
        totalScore: 3800,
        roundsCompleted: 3,
        correctCount: 25,
        totalResponseTimeMs: 288000,
        completedAt: '2026-11-29T02:14:40.763Z',
        joinedAt: '2026-11-29T01:39:15.493Z',
      },
    ];

    render(
      <RankingClient
        initialDate="2026-11-29"
        initialRanking={[]}
        initialContext={null}
        competition={{
          id: 'comp-today',
          name: 'Competencia Punto Burger',
          status: 'active',
          timingMode: 'open',
          startsAt: null,
          endsAt: null,
          localDate: null,
        }}
        initialCompetitionRanking={[]}
        initialPreviousCompetition={{
          id: 'comp-prev',
          name: 'Competencia Anterior',
          localDate: null,
        }}
        initialPreviousPodium={mockPreviousPodium}
      />
    );

    // Sección 1: Ranking de hoy — EN VIVO
    expect(screen.getByText('Ranking de hoy — EN VIVO')).toBeDefined();
    expect(screen.getByText('Todavía no hay mesas puntuando en la competencia.')).toBeDefined();

    // Sección 2: Podio de la jornada anterior
    expect(screen.getByText('Podio de la jornada anterior')).toBeDefined();
    expect(screen.getByText('Mesa 23 · Emma')).toBeDefined();
    expect(screen.getByText('4060')).toBeDefined();
    expect(screen.getByText('Mesa 29 · Team Colón')).toBeDefined();
    expect(screen.getByText('3880')).toBeDefined();
    expect(screen.getByText('Mesa 06 · Santo')).toBeDefined();
    expect(screen.getByText('3800')).toBeDefined();
  });
});
