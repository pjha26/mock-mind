import { NextResponse } from 'next/server';
import { ChatGroq } from '@langchain/groq';
import { Prisma } from '../../../../../../prisma/generated/client';
import { GROQ_FAST_MODEL, GROQ_LLM_MODEL } from '@/config/constants';
import { getUserFromRequest } from '@/lib/auth-server';
import prisma from '@/lib/prisma';
import { rateLimit } from '@/lib/rate-limiter';
import { ResumeError } from '@/lib/resume/errors';
import { extractProfile, type ResumeLlm } from '@/lib/resume/extract-profile';
import { extractPdfText, MAX_PDF_BYTES, MAX_RESUME_CHARS } from '@/lib/resume/extract-text';
import { redactContact } from '@/lib/resume/redact';

export const runtime = 'nodejs';

const RATE_WINDOW_MS = 10 * 60 * 1000;
const PROFILE_TTL_MS = 24 * 60 * 60 * 1000;
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const MAX_JSON_BYTES = 128 * 1024;
const route = '/api/interviews/[id]/resume';

const sessionSelect = {
  mode: true,
  status: true,
  endedAt: true,
  transcript: true,
  topicsCovered: true,
  updatedAt: true,
  answerEvaluations: { take: 1, select: { id: true } },
  resumeProfile: { select: { revision: true, turnState: true } },
} satisfies Prisma.InterviewSelect;

function checkUploadSession(interview: Prisma.InterviewGetPayload<{ select: typeof sessionSelect }> | null) {
  if (!interview) throw new ResumeError('NOT_OWNER');
  if (interview.mode !== 'RESUME_TEXT') throw new ResumeError('MODE_NOT_RESUME');
  if (process.env.RESUME_MODE_ENABLED !== 'true') throw new ResumeError('FLAG_OFF');
  const state = interview.resumeProfile;
  if (interview.status !== 'IN_PROGRESS' || interview.endedAt || interview.transcript !== null ||
    interview.topicsCovered !== null || interview.answerEvaluations.length ||
    (state && (state.turnState !== null || state.revision > 0))) {
    throw new ResumeError('ALREADY_STARTED');
  }
  return interview;
}

async function readBody(req: Request, limit: number, code: 'FILE_TOO_LARGE' | 'TEXT_TOO_LONG') {
  if (Number(req.headers.get('content-length')) > limit) throw new ResumeError(code);
  const reader = req.body?.getReader();
  if (!reader) throw new ResumeError('NO_CONSENT');

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw new ResumeError(code);
      }
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

async function readResumeText(req: Request): Promise<string> {
  const contentType = req.headers.get('content-type') ?? '';
  const mimeType = contentType.split(';', 1)[0].trim().toLowerCase();
  if (mimeType === 'multipart/form-data') {
    const bytes = await readBody(req, MAX_PDF_BYTES + MULTIPART_OVERHEAD_BYTES, 'FILE_TOO_LARGE');
    const form = await new Response(new Uint8Array(bytes), { headers: { 'content-type': contentType } })
      .formData().catch(() => { throw new ResumeError('NOT_A_PDF'); });
    const consent = form.getAll('consent');
    if (consent.length !== 1 || consent[0] !== 'true') throw new ResumeError('NO_CONSENT');
    const files = form.getAll('file');
    const file = files[0];
    if (files.length !== 1 || typeof file === 'string' || file.type !== 'application/pdf' ||
      [...form.keys()].some((key) => key !== 'file' && key !== 'consent')) {
      throw new ResumeError('NOT_A_PDF');
    }
    if (file.size > MAX_PDF_BYTES) throw new ResumeError('FILE_TOO_LARGE');
    return extractPdfText(Buffer.from(await file.arrayBuffer()));
  }

  if (mimeType !== 'application/json') throw new ResumeError('NOT_A_PDF');
  const bytes = await readBody(req, MAX_JSON_BYTES, 'TEXT_TOO_LONG');
  let body: { consent?: unknown; text?: unknown } | null;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new ResumeError('EXTRACTION_FAILED');
  }
  if (body?.consent !== true) throw new ResumeError('NO_CONSENT');
  if (typeof body.text !== 'string' || Object.keys(body).some((key) => key !== 'text' && key !== 'consent')) {
    throw new ResumeError('EXTRACTION_FAILED');
  }
  if (body.text.length > MAX_RESUME_CHARS) throw new ResumeError('TEXT_TOO_LONG');
  if (!body.text.trim()) throw new ResumeError('EXTRACTION_FAILED');
  return body.text;
}

function createResumeLlm(signal: AbortSignal): ResumeLlm {
  return async (instructions, redactedText) => {
    const invoke = async (model: string) => {
      const { client } = new ChatGroq({ model, timeout: 15_000 });
      client.logLevel = 'off';
      // Call the configured client directly to avoid tracing resume text through LangChain callbacks.
      const response = await client.chat.completions.create({
        model,
        temperature: 0,
        max_completion_tokens: 2200,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: JSON.stringify({ resume: redactedText }) },
        ],
      }, { signal });
      return response.choices[0]?.message.content ?? '';
    };

    try {
      return await invoke(GROQ_LLM_MODEL);
    } catch {
      signal.throwIfAborted();
      return invoke(GROQ_FAST_MODEL);
    }
  };
}

function errorResponse(error: unknown) {
  if (error instanceof ResumeError) return NextResponse.json({ error: error.code }, { status: error.status });
  console.error(route, 'EXTRACTION_FAILED');
  return NextResponse.json({ error: 'EXTRACTION_FAILED' }, { status: 500 });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return NextResponse.json({ error: 'NOT_OWNER' }, { status: 401 });
    const { id } = await params;
    const where = { id, userId: user.userId };
    const interview = checkUploadSession(await prisma.interview.findFirst({ where, select: sessionSelect }));

    const limit = rateLimit(`resume-upload:${user.userId}`, 3, RATE_WINDOW_MS);
    if (!limit.allowed) {
      return NextResponse.json({ error: 'RATE_LIMITED' }, {
        status: 429,
        headers: { 'Retry-After': String(Math.max(0, Math.ceil((limit.resetAt - Date.now()) / 1000))) },
      });
    }

    const text = await readResumeText(req);
    const redacted = redactContact(text);
    if (redacted.length > MAX_RESUME_CHARS) throw new ResumeError('TEXT_TOO_LONG');
    const profile = await extractProfile(redacted, createResumeLlm(req.signal));

    await prisma.$transaction(async (tx) => {
      const current = checkUploadSession(await tx.interview.findFirst({ where, select: sessionSelect }));
      req.signal.throwIfAborted();
      const now = new Date();
      // Order profile writes and deletes through the same interview row.
      const advanced = await tx.interview.updateMany({
        where: { ...where, updatedAt: interview.updatedAt, status: 'IN_PROGRESS', mode: 'RESUME_TEXT' },
        data: { updatedAt: new Date(Math.max(now.getTime(), current.updatedAt.getTime() + 1)) },
      });
      if (advanced.count !== 1) throw new ResumeError('EXTRACTION_FAILED');

      const stored = {
        extractedJson: profile,
        expiresAt: new Date(now.getTime() + PROFILE_TTL_MS),
        revision: 0,
        turnState: Prisma.DbNull,
      };
      await tx.resumeProfile.upsert({
        where: { interviewId: id },
        create: { interviewId: id, ...stored },
        update: stored,
      });
    });

    return NextResponse.json({ ok: true, topicCount: profile.resumeTopics.length, projectCount: profile.resumeProjects.length });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return NextResponse.json({ error: 'NOT_OWNER' }, { status: 401 });
    const { id } = await params;
    const where = { id, userId: user.userId };

    await prisma.$transaction(async (tx) => {
      const interview = await tx.interview.findFirst({ where, select: { mode: true, updatedAt: true } });
      if (!interview) throw new ResumeError('NOT_OWNER');
      if (interview.mode !== 'RESUME_TEXT') return;

      const now = new Date(Math.max(Date.now(), interview.updatedAt.getTime() + 1));
      const changed = await tx.interview.updateMany({
        where: { ...where, updatedAt: interview.updatedAt },
        data: { updatedAt: now },
      });
      if (changed.count !== 1) throw new ResumeError('EXTRACTION_FAILED');
      await tx.resumeProfile.deleteMany({ where: { interviewId: id, interview: { userId: user.userId } } });
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
