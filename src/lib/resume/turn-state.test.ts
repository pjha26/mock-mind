import { expect, it } from 'vitest';
import { decideTurn, freezePool, trimEvidence, turnStateSchema, type TurnState } from './turn-state';

const generic = Array.from({ length: 12 }, (_, i) => `topic ${i}`);
const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
const pool = freezePool('fixture', ids.slice(0, 4), generic);
const state: TurnState = {
  pool, question: 'What action did you take?', activeTopicId: pool[0],
  difficulty: 3, covered: [], weakStreak: 0, followUps: 0, evidence: [],
};
const decide = (label: Parameters<typeof decideTurn>[1], overrides: Partial<TurnState> = {}) =>
  decideTurn({ ...state, ...overrides }, label, 'Described a decision.');

it.each([4, 5, 6])('freezes a deterministic alternating pool for %i resume topics', (count) => {
  const order = freezePool('fixture', ids.slice(0, count), generic);
  expect(order).toEqual(freezePool('fixture', ids.slice(0, count), generic));
  expect(order).toHaveLength(count * 2);
  expect(order.filter((_, i) => i % 2 === 0)).toEqual(ids.slice(0, count).map((id) => `resume:${id}`));
  expect(order.filter((_, i) => i % 2 === 1).every((topic) => topic.startsWith('generic:'))).toBe(true);
  expect(turnStateSchema.safeParse({ ...state, pool: order }).success).toBe(true);
});

it('strong advances without raising difficulty and resets follow-ups', () => {
  expect(decide('strong', { followUps: 2, weakStreak: 2 })).toMatchObject({ activeTopicId: pool[1], followUps: 0, difficulty: 3, weakStreak: 0 });
});

it('excellent raises difficulty to a ceiling of five', () => {
  expect(decide('excellent').difficulty).toBe(4);
  expect(decide('excellent', { difficulty: 5 }).difficulty).toBe(5);
});

it('vague issues a single same-topic follow-up and marks the topic covered', () => {
  expect(decide('vague')).toMatchObject({ activeTopicId: pool[0], followUps: 1, covered: [pool[0]], weakStreak: 1 });
});

it('weak lowers difficulty to a floor of one and moves on after one challenge', () => {
  const challenge = decide('weak');
  expect(challenge).toMatchObject({ activeTopicId: pool[0], challenge: true, difficulty: 2, followUps: 1 });
  expect(decide('weak', { difficulty: 1 }).difficulty).toBe(1);
  expect(decideTurn(challenge, 'vague', 'Some evidence.')).toMatchObject({ activeTopicId: pool[1], followUps: 0 });
});

it('closes at streak four', () => {
  expect(decide('weak', { weakStreak: 3 })).toMatchObject({ activeTopicId: null, question: null, weakStreak: 4 });
});

it('closes after every topic is covered', () => {
  expect(decide('strong', { activeTopicId: pool.at(-1), covered: pool.slice(0, -1) })).toMatchObject({ activeTopicId: null, question: null, covered: pool });
});

it('bounds evidence and discards notes with contact details or verbatim answers', () => {
  expect(trimEvidence('x'.repeat(300), 'I built a cache.', 'strong')).toHaveLength(200);
  expect(trimEvidence('Ask ada@example.test', 'Built a cache', 'strong')).toBe('Answer assessed as strong.');
  expect(trimEvidence('I built a cache for the service', 'I built a cache for the service', 'strong')).toBe('Answer assessed as strong.');
});

it('accepts legacy state and rejects more than 48 scored turns', () => {
  expect(turnStateSchema.safeParse(state).success).toBe(true);
  const record = { topicId: pool[0], kind: 'resume', label: 'strong', clarity: 3, depth: 3, relevance: 3, difficultyAtTurn: 2 };
  const scored = { ...state, startingDifficulty: 2, covered: [pool[0]], evidence: Array(48).fill('A note.'),
    turns: { version: 1, records: Array.from({ length: 48 }, (_, i) => ({ ...record, turnIndex: i + 1 })) } };
  expect(turnStateSchema.safeParse(scored).success).toBe(true);
  scored.turns.records.push({ ...record, turnIndex: 49 });
  scored.evidence.push('A note.');
  expect(turnStateSchema.safeParse(scored).success).toBe(false);
});
