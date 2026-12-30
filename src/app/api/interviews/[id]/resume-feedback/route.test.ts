import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { freezePool } from '@/lib/resume/turn-state';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), interview: vi.fn(), profile: vi.fn(), model: vi.fn(), charge: vi.fn(),
}));
vi.mock('@/config/constants', () => ({ GROQ_FAST_MODEL: 'fixture', GROQ_LLM_MODEL: 'fixture' }));
vi.mock('@/lib/auth-server', () => ({ getUserFromRequest: mocks.auth }));
vi.mock('@/lib/rate-limiter', () => ({ rateLimit: () => ({ allowed: true }) }));
vi.mock('@/lib/prisma', () => ({ default: {
  interview: { findFirst: mocks.interview }, resumeProfile: { findUnique: mocks.profile },
  user: { update: mocks.charge, updateMany: mocks.charge }, $transaction: mocks.charge,
} }));
vi.mock('@langchain/groq', () => ({ ChatGroq: class {
  client = { chat: { completions: { create: mocks.model } } };
} }));

const pool = freezePool('fixture', ['a', 'b', 'c', 'd'], ['Design', 'Debugging', 'Performance', 'Architecture']);
const run = () => POST(new Request('http://localhost/resume-feedback', { method: 'POST' }), {
  params: Promise.resolve({ id: 'fixture' }),
});
const emptyCoaching = { strengths: [], weaknesses: [], practiceTargets: [], claims: [], improvements: [] };
type Scores = [number, number, number];
function stored(rows: (Scores | null)[], legacy = false) {
  const records = rows.filter((row): row is Scores => row !== null).map(([clarity, depth, relevance], index) => ({
    turnIndex: index + 1, topicId: pool[0], kind: 'resume', label: 'weak', clarity, depth, relevance, difficultyAtTurn: 2,
  }));
  return {
    revision: 1, expiresAt: new Date(Date.now() + 60_000), extractedJson: {
      version: 1, resumeProjects: [],
      resumeTopics: ['Cache', 'Queues', 'Testing', 'Metrics'].map((label, index) => ({
        id: `00000000-0000-4000-8000-00000000000${index}`, label, kind: 'skill', angle: 'Explain a decision',
      })),
    },
    turnState: {
      pool, question: null, activeTopicId: null, covered: [pool[0]], difficulty: 1,
      weakStreak: 4, followUps: 0, evidence: records.map(() => 'Explained why indexing was chosen.'),
      ...(!legacy && { startingDifficulty: 2, turns: { version: 1, records } }),
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('RESUME_MODE_ENABLED', 'true');
  mocks.auth.mockResolvedValue({ userId: 'owner' });
  mocks.interview.mockResolvedValue({ mode: 'RESUME_TEXT', status: 'COMPLETED' });
  mocks.model.mockResolvedValue({ choices: [{ message: { content: JSON.stringify(emptyCoaching) } }] });
});
afterEach(() => { expect(mocks.charge).not.toHaveBeenCalled(); vi.unstubAllEnvs(); });

it.each<{ name: string; rows: (Scores | null)[]; expected: number[] }>([
  { name: 'one answer', rows: [[3, 4, 5]], expected: [60, 80, 100, 80] },
  { name: 'two answers', rows: [[3, 3, 3], [4, 4, 4]], expected: [70, 70, 70, 70] },
  { name: 'skip excluded', rows: [[4, 2, 3], null, [5, 3, 4]], expected: [90, 50, 70, 70] },
  { name: 'exact half', rows: [...Array.from({ length: 7 }, (): Scores => [3, 4, 5]), [4, 4, 5]], expected: [63, 80, 100, 81] },
  { name: 'all ones', rows: [[1, 1, 1]], expected: [20, 20, 20, 20] },
  { name: 'all fives', rows: [[5, 5, 5]], expected: [100, 100, 100, 100] },
])('calculates $name and keeps labels independent', async ({ rows, expected }) => {
  mocks.profile.mockResolvedValue(stored(rows));
  const response = await run();
  expect(response.status).toBe(200);
  const data = await response.json();
  const [clarity, depth, relevance, overall] = expected;
  const count = rows.filter(Boolean).length;
  expect(data).toMatchObject({ scores: { clarity, depth, relevance, overall }, answeredTurns: count,
    labelCounts: { weak: count }, limited: count < 3, startingDifficulty: 2, finalDifficulty: 1 });
  if (count < 3) expect(data.notice).toContain('limited');
});

it.each([false, true])('leaves scores unavailable for zero or legacy turns (legacy: %s)', async (legacy) => {
  mocks.profile.mockResolvedValue(stored(legacy ? [[5, 5, 5]] : [], legacy));
  expect(await (await run()).json()).toMatchObject({ scores: null, coaching: null, limited: true });
  expect(mocks.model).not.toHaveBeenCalled();
});

it.each([null, { ...stored([]), expiresAt: new Date(0) }])('returns only the expiration error for deleted or expired data %#', async (profile) => {
  mocks.profile.mockResolvedValue(profile);
  const response = await run();
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'EXPIRED_OR_MISSING', message: 'The session data has expired.' });
  expect(mocks.model).not.toHaveBeenCalled();
});

it.each([
  [null, 'true', 403, 'NOT_OWNER'],
  [{ mode: 'STANDARD' }, 'true', 403, 'MODE_NOT_RESUME'],
  [{ mode: 'RESUME_TEXT' }, 'false', 403, 'FLAG_OFF'],
  [{ mode: 'RESUME_TEXT', status: 'IN_PROGRESS' }, 'true', 409, 'INTERVIEW_OPEN'],
] as const)('rejects an ineligible interview %#', async (interview, flag, status, error) => {
  mocks.interview.mockResolvedValue(interview);
  vi.stubEnv('RESUME_MODE_ENABLED', flag);
  const response = await run();
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error });
  expect(mocks.profile).not.toHaveBeenCalled();
});

it('retries a fabricated evidence reference and preserves scores when coaching fails', async () => {
  mocks.profile.mockResolvedValue(stored([[3, 4, 5]]));
  mocks.model.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({
    ...emptyCoaching, strengths: [{ turnIndex: 99, text: 'Unsupported feedback.' }],
  }) } }] });
  expect(await (await run()).json()).toMatchObject({ coaching: null, scores: { overall: 80 } });
  expect(mocks.model).toHaveBeenCalledTimes(2);
});

it('discards the report if the profile disappears while coaching runs', async () => {
  mocks.profile.mockResolvedValueOnce(stored([[3, 4, 5]])).mockResolvedValueOnce(null);
  expect(await (await run()).json()).toEqual({ error: 'EXPIRED_OR_MISSING', message: 'The session data has expired.' });
});

it('restricts claim assessments to evidence from the related resume topic', async () => {
  const profile = stored([[3, 4, 5]]);
  const projectId = '00000000-0000-4000-8000-000000000010';
  const claimId = '00000000-0000-4000-8000-000000000011';
  const topic = profile.extractedJson.resumeTopics[0];
  const topicId = `resume:${topic.id}`;
  profile.turnState.pool = [topicId, ...pool.slice(1)];
  profile.turnState.covered = [topicId];
  profile.turnState.turns!.records[0].topicId = topicId;
  mocks.profile.mockResolvedValue({
    ...profile,
    extractedJson: { ...profile.extractedJson,
      resumeTopics: [{ ...topic, projectId }, ...profile.extractedJson.resumeTopics.slice(1)],
      resumeProjects: [{ id: projectId, name: 'Indexing', techStack: [], candidateRole: null,
        claimedOutcomes: [{ id: claimId, summary: 'Chose an index.' }] }],
    },
  });
  const reply = (turnIndex: number) => ({ choices: [{ message: { content: JSON.stringify({
    ...emptyCoaching, claims: [{ claimId, turnIndex, status: 'supported in this interview' }],
  }) } }] });
  mocks.model.mockResolvedValueOnce(reply(2)).mockResolvedValueOnce(reply(1));
  const report = await (await run()).json();
  expect(report.resume.claims).toEqual([{ summary: 'Chose an index.', status: 'supported in this interview' }]);
  expect(JSON.stringify(report)).not.toContain('Explained why indexing was chosen.');
  expect(mocks.model).toHaveBeenCalledTimes(2);
});
