import { createHash } from 'node:crypto';
import { z } from 'zod';
import { hasContactDetails } from './redact';

export const labels = ['strong', 'weak', 'vague', 'incomplete', 'excellent'] as const;
type Label = typeof labels[number];
export const dimensionScore = z.number().int().min(1).max(5);
const dimensions = { clarity: dimensionScore, depth: dimensionScore, relevance: dimensionScore };
export const evaluationSchema = z.strictObject({ label: z.enum(labels), evidence: z.string().max(200), ...dimensions });
const scoredTurn = z.strictObject({
  turnIndex: z.number().int().min(1).max(48),
  topicId: z.string(),
  kind: z.enum(['resume', 'generic']),
  label: z.enum(labels),
  difficultyAtTurn: dimensionScore,
  ...dimensions,
});

export const turnStateSchema = z.strictObject({
  pool: z.array(z.string().min(1).max(160)).min(8).max(12),
  activeTopicId: z.string().nullable(),
  question: z.string().max(300).nullable(),
  covered: z.array(z.string()).max(12),
  difficulty: z.number().int().min(1).max(5),
  weakStreak: z.number().int().min(0).max(4),
  followUps: z.number().int().min(0).max(3),
  challenge: z.boolean().optional(),
  evidence: z.array(z.string().min(1).max(200)).max(48),
  startingDifficulty: dimensionScore.optional(),
  turns: z.strictObject({ version: z.literal(1), records: z.array(scoredTurn).max(48) }).optional(),
}).refine((s) => s.pool.length % 2 === 0 && new Set(s.pool).size === s.pool.length &&
  s.pool.every((id, i) => id.startsWith(i % 2 === 0 ? 'resume:' : 'generic:')) &&
  new Set(s.covered).size === s.covered.length && s.covered.every((id) => s.pool.includes(id)) &&
  ((s.activeTopicId === null && s.question === null) ||
    (s.activeTopicId !== null && s.pool.includes(s.activeTopicId) && !!s.question && !hasContactDetails(s.question))) &&
  s.evidence.every((note) => !hasContactDetails(note)) &&
  (!s.turns || (s.startingDifficulty !== undefined && s.turns.records.length === s.evidence.length &&
    s.turns.records.every((turn, i) => turn.turnIndex === i + 1 && s.covered.includes(turn.topicId) &&
      turn.topicId.startsWith(`${turn.kind}:`)))));

export type TurnState = z.infer<typeof turnStateSchema>;

export function freezePool(interviewId: string, resumeIds: string[], genericTopics: string[]): string[] {
  const shuffled = genericTopics.map((topic) => ({
    topic, order: createHash('sha256').update(JSON.stringify([interviewId, topic])).digest('hex'),
  })).sort((a, b) => a.order < b.order ? -1 : a.order > b.order ? 1 : 0);
  return resumeIds.flatMap((id, i) => [`resume:${id}`, `generic:${shuffled[i].topic}`]);
}

export function nextTopic(state: TurnState) {
  return state.pool.find((id) => !state.covered.includes(id)) ?? null;
}

export function trimEvidence(note: string, answer: string, label: Label) {
  const cleaned = note.replace(/\s+/g, ' ').trim().slice(0, 200);
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const original = words(answer);
  const summary = ` ${words(cleaned).join(' ')} `;
  const quotesAnswer = original.length > 0 && (
    summary === ` ${original.join(' ')} ` ||
    original.some((_, i) => i + 5 <= original.length && summary.includes(` ${original.slice(i, i + 5).join(' ')} `))
  );
  return cleaned && !quotesAnswer && !hasContactDetails(note) ? cleaned : `Answer assessed as ${label}.`;
}

export function decideTurn(state: TurnState, label: Label, evidence: string) {
  const struggling = label === 'weak' || label === 'vague' || label === 'incomplete';
  const weakStreak = struggling ? state.weakStreak + 1 : 0;
  const covered = [...new Set([...state.covered, state.activeTopicId!])];
  const updated = { ...state, weakStreak, covered, evidence: [...state.evidence, evidence] };
  const next = nextTopic(updated);
  if (weakStreak >= 4 || !next) return { ...updated, activeTopicId: null, question: null };

  const change = label === 'excellent' ? 1 : label === 'weak' || (struggling && weakStreak > 1) ? -1 : 0;
  const difficulty = Math.max(1, Math.min(5, state.difficulty + change));
  const followUp = struggling && !state.challenge && state.followUps < 3;
  return { ...updated, difficulty, activeTopicId: followUp ? state.activeTopicId : next,
    followUps: followUp ? state.followUps + 1 : 0, challenge: followUp && label === 'weak' };
}
