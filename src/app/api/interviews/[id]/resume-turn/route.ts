import { NextResponse } from 'next/server';
import { ChatGroq } from '@langchain/groq';
import { z } from 'zod';
import { FREE_TIER_INTERVIEW_LIMIT, GROQ_FAST_MODEL, GROQ_LLM_MODEL } from '@/config/constants';
import { TOPIC_POOLS } from '@/features/interview/graph';
import { cleanAnswer, runResumeTurn } from '@/features/interview/resume-graph';
import { getUserFromRequest } from '@/lib/auth-server';
import prisma from '@/lib/prisma';
import { ResumeError } from '@/lib/resume/errors';
import { getActiveProfile } from '@/lib/resume/profile-access';
import { turnStateSchema } from '@/lib/resume/turn-state';
import type { TurnState } from '@/lib/resume/turn-state';

export const runtime = 'nodejs';

const route = '/api/interviews/[id]/resume-turn';
const limitError = "You've reached your monthly interview limit. Upgrade to continue.";
const turnRequest = z.strictObject({
  answer: z.string().max(4000).default(''),
  // A revision-prefixed ID makes retries unambiguous without storing any client IDs.
  clientTurnId: z.string().max(64).regex(/^\d{1,8}:[a-zA-Z0-9_-]{1,48}$/).optional(),
});
const revisionConflict = () => new TurnError('REVISION_CONFLICT', 409);

class TurnError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}

async function getOwnedInterview(req: Request, params: Promise<{ id: string }>) {
  const user = await getUserFromRequest(req);
  if (!user) throw new TurnError('NOT_OWNER', 401);
  const { id } = await params;
  const owner = { id, userId: user.userId };
  const interview = await prisma.interview.findFirst({ where: owner, select: {
    id: true, mode: true, status: true, type: true, jobRole: true, experienceLevel: true,
    difficulty: true, updatedAt: true,
  } });
  if (!interview) throw new ResumeError('NOT_OWNER');
  if (interview.mode !== 'RESUME_TEXT') throw new ResumeError('MODE_NOT_RESUME');
  if (process.env.RESUME_MODE_ENABLED !== 'true') throw new ResumeError('FLAG_OFF');
  return { owner, interview };
}

function publicTurn(state: TurnState, revision: number) {
  const closing = state.activeTopicId === null;
  return {
    question: state.question,
    closing,
    questionNumber: state.activeTopicId === null ? state.covered.length : state.pool.indexOf(state.activeTopicId) + 1,
    difficulty: state.difficulty,
    revision,
  };
}

function turnErrorResponse(error: unknown) {
  if (error instanceof ResumeError || error instanceof TurnError) {
    return NextResponse.json({ error: error.code }, { status: error.status });
  }
  console.error(route, 'RESUME_TURN_FAILED');
  return NextResponse.json({ error: 'RESUME_TURN_FAILED' }, { status: 500 });
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { owner } = await getOwnedInterview(req, params);
    // Recovery must never run the expired-profile cleanup used by POST.
    const profile = await prisma.resumeProfile.findUnique({
      where: { interviewId: owner.id, interview: { userId: owner.userId, mode: 'RESUME_TEXT' } },
      select: { revision: true, turnState: true, expiresAt: true },
    });
    if (!profile || profile.expiresAt.getTime() <= Date.now()) throw new ResumeError('EXPIRED_OR_MISSING');
    const body = profile.revision === 0 ? { started: false } :
      { started: true, ...publicTurn(turnStateSchema.parse(profile.turnState), profile.revision) };
    return NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return turnErrorResponse(error);
  }
}

async function runModel(instruction: string, data: unknown, signal: AbortSignal) {
  async function invoke(model: string) {
    const { client } = new ChatGroq({ model, timeout: 15_000 });
    client.logLevel = 'off';
    const response = await client.chat.completions.create({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      max_completion_tokens: 350,
      messages: [
        { role: 'system', content: instruction },
        { role: 'user', content: JSON.stringify(data) },
      ],
    }, { signal });
    return response.choices[0]?.message.content ?? '';
  }
  try {
    return await invoke(GROQ_LLM_MODEL);
  } catch {
    signal.throwIfAborted();
    return invoke(GROQ_FAST_MODEL);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { owner, interview } = await getOwnedInterview(req, params);
    const { id, userId } = owner;

    const input = turnRequest.safeParse(await req.json().catch(() => null));
    if (!input.success) throw new TurnError('INVALID_TURN_REQUEST', 400);
    const profile = await getActiveProfile(id, userId);
    if (input.data.clientTurnId && Number(input.data.clientTurnId.split(':', 1)[0]) !== profile.revision) {
      throw revisionConflict();
    }
    const prior = profile.turnState === null ? null : turnStateSchema.parse(profile.turnState);
    if (interview.status !== 'IN_PROGRESS' || (prior && !prior.activeTopicId)) {
      throw new TurnError('INTERVIEW_CLOSED', 409);
    }
    const answer = cleanAnswer(input.data.answer);
    if (prior ? !answer : !!input.data.answer.trim()) throw new TurnError('INVALID_TURN_REQUEST', 400);

    const generic = Object.hasOwn(TOPIC_POOLS, interview.type) ? TOPIC_POOLS[interview.type] : TOPIC_POOLS.Behavioral;
    const state = turnStateSchema.parse(await runResumeTurn(
      interview, profile.extractedJson, generic, prior, answer, (instruction, data) => runModel(instruction, data, req.signal),
    ).catch(async (error: unknown) => {
      const active = await prisma.resumeProfile.findUnique({
        where: { interviewId: id, interview: { userId } }, select: { expiresAt: true },
      });
      if (!active || active.expiresAt.getTime() <= Date.now()) throw new ResumeError('EXPIRED_OR_MISSING');
      throw error;
    }));
    const closing = state.activeTopicId === null;

    await prisma.$transaction(async (tx) => {
      req.signal.throwIfAborted();
      const now = new Date();
      const locked = await tx.interview.updateMany({
        where: { ...owner, mode: 'RESUME_TEXT', status: 'IN_PROGRESS', updatedAt: interview.updatedAt },
        data: { updatedAt: new Date(Math.max(now.getTime(), interview.updatedAt.getTime() + 1)) },
      });
      const current = await tx.resumeProfile.findUnique({
        where: { interviewId: id }, select: { revision: true, expiresAt: true },
      });
      if (!current || current.expiresAt.getTime() <= Date.now()) throw new ResumeError('EXPIRED_OR_MISSING');
      if (locked.count !== 1 || current.revision !== profile.revision) throw revisionConflict();

      if (!prior) {
        const account = await tx.user.findUniqueOrThrow({
          where: { id: userId }, select: { interviewsThisMonth: true, usageResetAt: true },
        });
        const reset = account.usageResetAt.getTime() < now.getTime() - 30 * 24 * 60 * 60 * 1000;
        if (!reset && account.interviewsThisMonth >= FREE_TIER_INTERVIEW_LIMIT) {
          throw new TurnError(limitError, 403);
        }
        const charged = await tx.user.updateMany({
          where: { id: userId, interviewsThisMonth: account.interviewsThisMonth, usageResetAt: account.usageResetAt },
          data: reset ? { interviewsThisMonth: 1, usageResetAt: now } : { interviewsThisMonth: { increment: 1 } },
        });
        if (charged.count !== 1) throw revisionConflict();
        // This start marker survives profile deletion and is already checked by the upload route.
        await tx.interview.update({ where: { id }, data: { topicsCovered: [] } });
      }

      const saved = await tx.resumeProfile.updateMany({
        where: { interviewId: id, revision: profile.revision, expiresAt: { gt: new Date() } },
        data: { turnState: state, revision: { increment: 1 } },
      });
      if (!saved.count) {
        if (current.expiresAt.getTime() <= Date.now()) throw new ResumeError('EXPIRED_OR_MISSING');
        throw revisionConflict();
      }
      if (closing) await tx.interview.update({
        where: { id }, data: { status: 'COMPLETED', endedAt: new Date() },
      });
      req.signal.throwIfAborted();
      if (current.expiresAt.getTime() <= Date.now()) throw new ResumeError('EXPIRED_OR_MISSING');
    });

    return NextResponse.json({
      ...publicTurn(state, profile.revision + 1),
      ...(closing && { message: 'That concludes the interview.' }),
    });
  } catch (error) {
    return turnErrorResponse(error);
  }
}
