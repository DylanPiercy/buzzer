import { type Game, type Stats } from '../models/game';
import { roster } from './game-engine';

/** Aggregate competitor or individual scores from the attempt history. */
export function statistics(game: Game, individual = false): Stats[] {
  const rows = new Map<string, Stats>();
  const add = (id: string, name: string): Stats => {
    if (!rows.has(id)) rows.set(id, { id, name, points: 0, buzzes: 0, correct: 0, incorrect: 0, accuracy: 0 });
    return rows.get(id)!;
  };
  const source = individual
    ? Object.fromEntries(Object.entries(game.players ?? {}).map(([id, p]) => [id, { id, name: p.name }]))
    : { ...game.state.competitors, ...roster(game.players, game.teams, game.settings) };
  Object.values(source).forEach((c) => add(c.id, c.name));
  for (const a of Object.values(game.state.attempts ?? {})) {
    const id = individual ? a.playerId : a.competitorId;
    if (!id) continue;
    const row = add(id, game.players?.[id]?.name ?? game.teams?.[id]?.name ?? id);
    if (a.buzzed) row.buzzes++;
    if (a.result === 'correct') row.correct++;
    if (a.result === 'incorrect') row.incorrect++;
    row.points += a.points;
  }
  for (const row of rows.values())
    row.accuracy = row.correct + row.incorrect ? Math.round((100 * row.correct) / (row.correct + row.incorrect)) : 0;
  return [...rows.values()].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}
