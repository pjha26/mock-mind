export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import prisma from '../../../../../lib/prisma';

// PUT /api/interviews/[id]/transcript — Save transcript when interview ends
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const interview = await prisma.interview.findUnique({
      where: { id },
      select: { mode: true },
    });
    if (interview?.mode === 'RESUME_TEXT') {
      return NextResponse.json({ error: 'LEGACY_INTERVIEW_MODE_FORBIDDEN' }, { status: 403 });
    }
    const { transcript } = await req.json();

    if (!transcript || !Array.isArray(transcript)) {
      return NextResponse.json({ error: 'Invalid transcript array' }, { status: 400 });
    }

    const updated = await prisma.interview.update({
      where: { id },
      data: {
        transcript: transcript,
        status: 'COMPLETED',
        endedAt: new Date(),
      },
    });
    return NextResponse.json({ success: true, interviewId: updated.id });
  } catch {
    console.error('PUT /api/interviews/[id]/transcript', 'TRANSCRIPT_SAVE_FAILED');
    return NextResponse.json({ error: 'TRANSCRIPT_SAVE_FAILED' }, { status: 500 });
  }
}
