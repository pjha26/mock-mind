export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { interviewGraph } from '../../../../features/interview/graph';
import { HumanMessage, AIMessage, SystemMessage } from '@langchain/core/messages';
import prisma from '../../../../lib/prisma';
import { rateLimit, tooManyRequestsResponse } from '../../../../lib/rate-limiter';

// Sanity-check: no more than 1 Groq call per 2 seconds per interview session.
// Catches any bug or bot hammering the endpoint unexpectedly.
const CHAT_LIMIT = 1;
const CHAT_WINDOW_MS = 2000;

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { messages } = body;
    
    if (!messages || !Array.isArray(messages)) {
      return NextResponse.json({ error: 'Invalid messages array' }, { status: 400 });
    }

    const interviewType = body?.assistant?.variableValues?.interviewType || 'Behavioral';
    const jobRole = body?.assistant?.variableValues?.jobRole || 'Software Engineer';
    const experienceLevel = body?.assistant?.variableValues?.experienceLevel || 'Entry';
    const interviewId = body?.assistant?.variableValues?.interviewId || null;

    const interview = interviewId ? await prisma.interview.findUnique({
      where: { id: interviewId },
      select: { mode: true, topicsCovered: true, difficulty: true, consecutiveWeakCount: true },
    }) : null;
    if (interview?.mode === 'RESUME_TEXT') {
      return NextResponse.json({ error: 'LEGACY_INTERVIEW_MODE_FORBIDDEN' }, { status: 403 });
    }

    // Rate-limit per interview session (falls back to IP if no interviewId yet)
    const rateLimitKey = interviewId ? `chat:session:${interviewId}` : `chat:session:unknown`;
    const rl = rateLimit(rateLimitKey, CHAT_LIMIT, CHAT_WINDOW_MS);
    if (!rl.allowed) {
      return tooManyRequestsResponse('Request rate too high for this session. Please wait.', rl.resetAt);
    }

    const langChainMessages = messages
      .filter((m: any) => m.role !== 'system')
      .map((m: any) => {
        if (m.role === 'user') return new HumanMessage(m.content);
        if (m.role === 'assistant') return new AIMessage(m.content);
        return new HumanMessage(m.content);
      });

    let dbTopicsCovered: string[] = [];
    let dbDifficulty = 1;
    let dbConsecutiveWeakCount = 0;

    if (interview) {
      if (Array.isArray(interview.topicsCovered)) {
        dbTopicsCovered = interview.topicsCovered as string[];
      }
      dbDifficulty = interview.difficulty ?? 1;
      dbConsecutiveWeakCount = interview.consecutiveWeakCount ?? 0;
    }

    const initialState = {
      messages: langChainMessages,
      interviewId,
      jobRole,
      interviewType,
      experienceLevel,
      difficulty: dbDifficulty,
      currentStrategy: 'next_question',
      evaluationNote: '',
      topicsCovered: dbTopicsCovered,
      consecutiveWeakCount: dbConsecutiveWeakCount,
      shouldWrapUp: false,
      currentTopicBeingDiscussed: '',
    };

    let finalMessage: any = null;

    if (process.env.NODE_ENV !== 'production') console.time('llm-response-time');
    try {
      const finalState = await interviewGraph.invoke(initialState);
      finalMessage = finalState.messages[finalState.messages.length - 1];

      // Update state in the background
      if (interviewId) {
        prisma.interview.update({
          where: { id: interviewId },
          data: { 
            lastActivityAt: new Date(),
            topicsCovered: finalState.topicsCovered,
            difficulty: finalState.difficulty,
            consecutiveWeakCount: finalState.consecutiveWeakCount
          }
        }).catch(() => console.error('POST /api/chat/completions', 'INTERVIEW_STATE_UPDATE_FAILED'));
      }

    } catch {
      console.error('POST /api/chat/completions', 'INTERVIEW_GRAPH_FAILED');
      finalMessage = { content: "I'm sorry, I encountered a temporary technical issue. Could you please repeat that?" };
    }
    if (process.env.NODE_ENV !== 'production') console.timeEnd('llm-response-time');

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        const id = `chatcmpl-${Date.now()}`;
        const created = Math.floor(Date.now() / 1000);

        // 1. Init chunk
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          id, object: 'chat.completion.chunk', created, model: 'langgraph-engine',
          choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
        })}\n\n`));

        // 2. Content chunk
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          id, object: 'chat.completion.chunk', created, model: 'langgraph-engine',
          choices: [{ index: 0, delta: { content: finalMessage.content }, finish_reason: null }],
        })}\n\n`));
        
        // 3. Stop chunk
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          id, object: 'chat.completion.chunk', created, model: 'langgraph-engine',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        })}\n\n`));
        
        // 4. Done
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      }
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });

  } catch {
    console.error('POST /api/chat/completions', 'CHAT_COMPLETION_FAILED');
    return NextResponse.json({ error: 'CHAT_COMPLETION_FAILED' }, { status: 500 });
  }
}
