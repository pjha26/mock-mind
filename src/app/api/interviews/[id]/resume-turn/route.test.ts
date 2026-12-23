import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { freezePool, type TurnState } from '@/lib/resume/turn-state';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  interview: vi.fn(),
  profile: vi.fn(),
  transaction: vi.fn(),
  model: vi.fn(),
}));
vi.mock('@/config/constants', () => ({ FREE_TIER_INTERVIEW_LIMIT: 5, GROQ_FAST_MODEL: 'fixture', GROQ_LLM_MODEL: 'fixture' }));
vi.mock('@/features/interview/graph', () => ({ TOPIC_POOLS: { Technical: ['Design', 'Debugging', 'Performance', 'Architecture'] } }));
vi.mock('@/lib/auth-server', () => ({ getUserFromRequest: mocks.auth }));
vi.mock('@/lib/prisma', () => ({
  default: { interview: { findFirst: mocks.interview }, resumeProfile: { findUnique: mocks.profile }, $transaction: mocks.transaction },
}));
vi.mock('@langchain/groq', () => ({ ChatGroq: class {
  client = { chat: { completions: { create: mocks.model } } };
} }));

const params = { params: Promise.resolve({ id: 'fixture' }) };
const pool = freezePool('fixture', ['a', 'b', 'c', 'd'], ['Design', 'Debugging', 'Performance', 'Architecture']);
const state: TurnState = { pool, activeTopicId: pool[0], question: 'What approach did you choose?',
  covered: [], difficulty: 2, weakStreak: 0, followUps: 0, evidence: ['Private evidence.'] };
const extractedJson = { version: 1, resumeProjects: [], resumeTopics: ['Cache', 'Testing', 'Queues', 'Metrics'].map((label, index) => ({
  id: `00000000-0000-4000-8000-00000000000${index}`, kind: 'skill', label, angle: 'Explain a decision',
})) };
const expiresAt = () => new Date(Date.now() + 60_000);
const get = () => GET(new Request('http://localhost/resume-turn'), params);
const open = () => POST(new Request('http://localhost/resume-turn', {
  method: 'POST', body: JSON.stringify({ answer: '', clientTurnId: '0:opening-1' }),
}), params);
const read = (revision: number, turnState: TurnState | null) => ({ revision, turnState, expiresAt: expiresAt(), extractedJson });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('RESUME_MODE_ENABLED', 'true');
  mocks.auth.mockResolvedValue({ userId: 'owner' });
  mocks.interview.mockResolvedValue({
    id: 'fixture', mode: 'RESUME_TEXT', status: 'IN_PROGRESS', type: 'Technical',
    jobRole: 'Engineer', experienceLevel: 'Entry', difficulty: 2, updatedAt: new Date(),
  });
  mocks.model.mockResolvedValue({ choices: [{ message: { content: '{"focus":"decision"}' } }] });
});

afterEach(() => vi.unstubAllEnvs());

it.each([
  [read(0, null), { started: false }],
  [read(1, state), { started: true, question: state.question, closing: false, questionNumber: 1, difficulty: 2, revision: 1 }],
  [read(8, { ...state, activeTopicId: null, question: null, covered: pool }),
    { started: true, question: null, closing: true, questionNumber: 8, difficulty: 2, revision: 8 }],
])('GET recovers only public fields without writing %#', async (profile, expected) => {
  mocks.profile.mockResolvedValue(profile);
  const response = await get();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toEqual(expected);
  expect(mocks.transaction).not.toHaveBeenCalled();
  expect(mocks.model).not.toHaveBeenCalled();
});

it('GET denies the wrong owner before reading the profile', async () => {
  mocks.auth.mockResolvedValue({ userId: 'different-user' });
  mocks.interview.mockResolvedValue(null);
  const response = await get();
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'NOT_OWNER' });
  expect(mocks.interview).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'different-user', id: 'fixture' } }));
  expect(mocks.profile).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it('GET denies a standard interview before reading the profile', async () => {
  mocks.interview.mockResolvedValue({ mode: 'STANDARD' });
  const response = await get();
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'MODE_NOT_RESUME' });
  expect(mocks.profile).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it('GET rejects an expired profile without attempting cleanup', async () => {
  mocks.profile.mockResolvedValue({ ...read(0, null), expiresAt: new Date(0) });
  const response = await get();
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'EXPIRED_OR_MISSING' });
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it('POST rejects a stale client revision before scoring or writing', async () => {
  mocks.profile.mockResolvedValue(read(1, state));
  const response = await open();
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'REVISION_CONFLICT' });
  expect(mocks.transaction).not.toHaveBeenCalled();
  expect(mocks.model).not.toHaveBeenCalled();
});

function fakeTransaction(writeCount: number) {
  let total = 0;
  let revision = 0;
  let persisted: TurnState | null = null;
  const charge = vi.fn();
  const save = vi.fn();
  mocks.profile.mockImplementation(async () => read(revision, persisted));
  mocks.transaction.mockImplementation(async (callback) => {
    let pendingCharge = 0;
    let pendingRevision = revision;
    let pendingState = persisted;
    const result = await callback({
      interview: { updateMany: async () => ({ count: 1 }), update: async () => ({}) },
      user: {
        findUniqueOrThrow: async () => ({ interviewsThisMonth: total, usageResetAt: new Date() }),
        updateMany: async () => { pendingCharge++; charge(); return { count: 1 }; },
      },
      resumeProfile: {
        findUnique: async () => read(revision, null),
        updateMany: async (args: { data: { turnState: TurnState } }) => {
          save(args);
          pendingRevision += writeCount;
          pendingState = args.data.turnState;
          return { count: writeCount };
        },
      },
    });
    total += pendingCharge;
    revision = pendingRevision;
    persisted = pendingState;
    return result;
  });
  return { charge, save, total: () => total, state: () => persisted };
}

it('charges for the first question once and rejects its retry', async () => {
  const database = fakeTransaction(1);
  expect((await open()).status).toBe(200);
  expect((await open()).status).toBe(409);
  expect(database.charge).toHaveBeenCalledTimes(1);
  expect(database.save).toHaveBeenCalledTimes(1);
  expect(database.save).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ revision: 0 }),
    data: expect.objectContaining({ turnState: expect.objectContaining({ turns: { version: 1, records: [] } }) }),
  }));
  expect(database.total()).toBe(1);
});

it('rolls back the staged charge when saving the turn conflicts', async () => {
  const database = fakeTransaction(0);
  const response = await open();
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'REVISION_CONFLICT' });
  expect(database.charge).toHaveBeenCalledTimes(1);
  expect(database.total()).toBe(0);
});

it('commits each evaluated answer once and leaves state unchanged on retry or invalid scores', async () => {
  const database = fakeTransaction(1);
  expect((await open()).status).toBe(200);
  const answer = (revision: number, text: string) => POST(new Request('http://localhost/resume-turn', {
    method: 'POST', body: JSON.stringify({ answer: text, clientTurnId: `${revision}:answer` }),
  }), params);
  const reply = (clarity: number) => ({ choices: [{ message: { content: JSON.stringify({
    label: 'strong', clarity, depth: 4, relevance: 3, evidence: 'Described the selected approach.',
  }) } }] });
  mocks.model.mockResolvedValueOnce(reply(4));
  expect((await answer(1, 'I selected an index.')).status).toBe(200);
  expect(database.state()?.turns?.records).toEqual([expect.objectContaining({
    turnIndex: 1, label: 'strong', clarity: 4, depth: 4, relevance: 3,
  })]);
  expect((await answer(1, 'I selected an index.')).status).toBe(409);
  mocks.model.mockResolvedValueOnce(reply(0)).mockResolvedValueOnce(reply(6));
  expect((await answer(2, 'I measured the result.')).status).toBe(422);
  expect(database.save).toHaveBeenCalledTimes(2);
  expect(database.state()?.turns?.records).toHaveLength(1);
  expect(database.total()).toBe(1);
});
