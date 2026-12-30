import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';

const db = vi.hoisted(() => ({ findMany: vi.fn(), deleteMany: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ default: { resumeProfile: db } }));
const request = (authorization?: string) => GET(new Request('http://localhost/purge', {
  headers: authorization ? { authorization } : undefined,
}));

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllEnvs());

it.each([
  ['fixture', undefined], ['fixture', 'Bearer wrong'], [undefined, 'Bearer fixture'],
])('rejects unauthorized requests %#', async (configured, header) => {
  vi.stubEnv('CRON_SECRET', configured);
  expect((await request(header)).status).toBe(401);
  expect(db.findMany).not.toHaveBeenCalled();
  expect(db.deleteMany).not.toHaveBeenCalled();
});

it('deletes only expired rows in bounded batches and rechecks expiry on delete', async () => {
  vi.stubEnv('CRON_SECRET', 'fixture');
  let rows = [
    ...Array.from({ length: 501 }, (_, index) => ({ interviewId: `expired-${index}`, expiresAt: new Date(0) })),
    { interviewId: 'active', expiresAt: new Date(Date.now() + 60_000) },
  ];
  db.findMany.mockImplementation(async ({ take, where }) =>
    rows.filter(({ expiresAt }) => expiresAt < where.expiresAt.lt).slice(0, take));
  db.deleteMany.mockImplementation(async ({ where }) => {
    const before = rows.length;
    rows = rows.filter(({ interviewId, expiresAt }) => !where.interviewId.in.includes(interviewId) || expiresAt >= where.expiresAt.lt);
    return { count: before - rows.length };
  });
  expect(await (await request('Bearer fixture')).json()).toEqual({ ok: true, deleted: 501 });
  expect(rows.map((row) => row.interviewId)).toEqual(['active']);
  expect(db.deleteMany.mock.calls.map(([{ where }]) => where.interviewId.in.length)).toEqual([500, 1]);
});
