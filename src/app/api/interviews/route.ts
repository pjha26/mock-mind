export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import prisma from '../../../lib/prisma';
import { getUserFromRequest } from '../../../lib/auth-server';
import { generateBeaconToken } from '../../../lib/beacon-auth';
import { FREE_TIER_INTERVIEW_LIMIT } from '../../../config/constants';
import { rateLimit, tooManyRequestsResponse } from '../../../lib/rate-limiter';

// 3 requests per minute per user — prevents bots or bugs from hammering the endpoint
const INTERVIEW_CREATE_LIMIT = 3;
const INTERVIEW_CREATE_WINDOW_MS = 60 * 1000;

// POST /api/interviews — Create a new interview session
export async function POST(req: Request) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const userId = user.userId;

    const rl = rateLimit(`interview-create:${userId}`, INTERVIEW_CREATE_LIMIT, INTERVIEW_CREATE_WINDOW_MS);
    if (!rl.allowed) {
      return tooManyRequestsResponse('Too many requests. Please slow down.', rl.resetAt);
    }
    
    const dbUser = await prisma.user.findUnique({ where: { id: userId } });
    if (!dbUser) return NextResponse.json({ error: 'User not found' }, { status: 404 });

    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    
    let currentUsage = dbUser.interviewsThisMonth;
    let resetAt = dbUser.usageResetAt;

    if (resetAt < thirtyDaysAgo) {
      currentUsage = 0;
      resetAt = now;
    }

    if (currentUsage >= FREE_TIER_INTERVIEW_LIMIT) {
      return NextResponse.json(
        { error: 'You\'ve reached your monthly interview limit. Upgrade to continue.' },
        { status: 403 }
      );
    }

    const { type, role, experienceLevel, difficulty, mode = 'STANDARD' } = await req.json();

    if (mode !== 'STANDARD' && mode !== 'RESUME_TEXT') {
      return NextResponse.json({ error: 'INVALID_INTERVIEW_MODE' }, { status: 400 });
    }

    if (mode === 'RESUME_TEXT') {
      if (process.env.RESUME_MODE_ENABLED !== 'true') {
        return NextResponse.json({ error: 'RESUME_MODE_DISABLED' }, { status: 403 });
      }
      if (
        typeof role !== 'string' || !role.trim() ||
        !['Entry', 'Mid-Level', 'Senior'].includes(experienceLevel) ||
        !Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5
      ) {
        return NextResponse.json({ error: 'INVALID_RESUME_INTERVIEW_SETTINGS' }, { status: 400 });
      }
    }

    // Use a transaction to ensure atomicity
    const [interview] = await prisma.$transaction([
      prisma.interview.create({
        data: {
          userId: userId,
          type: type || 'Behavioral',
          status: 'IN_PROGRESS',
          ...(mode === 'RESUME_TEXT' && { mode, jobRole: role.trim(), experienceLevel, difficulty }),
        },
      }),
      ...(mode === 'STANDARD' ? [prisma.user.update({
        where: { id: userId },
        data: {
          interviewsThisMonth: currentUsage + 1,
          usageResetAt: resetAt,
        }
      })] : [])
    ]);

    const beaconToken = await generateBeaconToken(interview.id, userId);
    return NextResponse.json({ id: interview.id, beaconToken }, { status: 201 });
  } catch {
    console.error('POST /api/interviews', 'INTERVIEW_CREATE_FAILED');
    return NextResponse.json({ error: 'INTERVIEW_CREATE_FAILED' }, { status: 500 });
  }
}

// GET /api/interviews — Fetch user's interviews
export async function GET(req: Request) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000);
    
    // Auto-cleanup stale sessions
    await prisma.interview.updateMany({
      where: {
        userId: user.userId,
        status: 'IN_PROGRESS',
        lastActivityAt: {
          lt: thirtyMinsAgo,
        },
      },
      data: {
        status: 'ABANDONED',
      },
    });

    const interviews = await prisma.interview.findMany({
      where: { userId: user.userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        userId: true,
        type: true,
        status: true,
        transcript: true,
        feedback: true,
        topicsCovered: true,
        difficulty: true,
        consecutiveWeakCount: true,
        startedAt: true,
        endedAt: true,
        createdAt: true,
        updatedAt: true,
        lastActivityAt: true,
      },
    });
    
    const dbUser = await prisma.user.findUnique({ where: { id: user.userId } });
    const usage = {
      current: dbUser?.interviewsThisMonth || 0,
      limit: FREE_TIER_INTERVIEW_LIMIT,
    };

    return NextResponse.json({ interviews, usage });
  } catch {
    console.error('GET /api/interviews', 'INTERVIEW_LIST_FAILED');
    return NextResponse.json({ error: 'INTERVIEW_LIST_FAILED' }, { status: 500 });
  }
}
