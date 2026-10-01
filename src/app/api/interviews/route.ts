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

    const { type, role } = await req.json();

    // Use a transaction to ensure atomicity
    const [interview] = await prisma.$transaction([
      prisma.interview.create({
        data: {
          userId: userId,
          type: type || 'Behavioral',
          status: 'IN_PROGRESS',
        },
      }),
      prisma.user.update({
        where: { id: userId },
        data: {
          interviewsThisMonth: currentUsage + 1,
          usageResetAt: resetAt,
        }
      })
    ]);

    const beaconToken = await generateBeaconToken(interview.id, userId);
    return NextResponse.json({ id: interview.id, beaconToken }, { status: 201 });
  } catch (error: any) {
    console.error('Failed to create interview:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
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
    });
    
    const dbUser = await prisma.user.findUnique({ where: { id: user.userId } });
    const usage = {
      current: dbUser?.interviewsThisMonth || 0,
      limit: FREE_TIER_INTERVIEW_LIMIT,
    };

    return NextResponse.json({ interviews, usage });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
