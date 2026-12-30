import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (!timingSafeEqual(digest(req.headers.get('authorization') ?? ''), digest(`Bearer ${cronSecret}`))) {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }

  const cutoff = new Date();
  const expiresAt = { lt: cutoff };
  let deleted = 0;
  try {
    for (;;) {
      const batch = await prisma.resumeProfile.findMany({
        where: { expiresAt }, orderBy: [{ expiresAt: 'asc' }, { interviewId: 'asc' }],
        take: 500, select: { interviewId: true },
      });
      if (!batch.length) break;
      const result = await prisma.resumeProfile.deleteMany({
        where: { expiresAt, interviewId: { in: batch.map(({ interviewId }) => interviewId) } },
      });
      deleted += result.count;
    }
    return NextResponse.json({ ok: true, deleted });
  } catch {
    console.error('/api/cron/purge-resume-profiles', 'RESUME_PURGE_FAILED');
    return NextResponse.json({ error: 'RESUME_PURGE_FAILED' }, { status: 500 });
  }
}
