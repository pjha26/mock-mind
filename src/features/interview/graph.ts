import { StateGraph, Annotation, MessagesAnnotation } from '@langchain/langgraph';
import { ChatGroq } from '@langchain/groq';
import { HumanMessage, SystemMessage, AIMessage } from '@langchain/core/messages';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { z } from 'zod';
import logger from '../../utils/logger';
import prisma from '../../lib/prisma';
import { GROQ_LLM_MODEL, GROQ_FAST_MODEL } from '../../config/constants';

// Topic pools per interview type
const TOPIC_POOLS: Record<string, string[]> = {
  'Behavioral': [
    'a time you showed leadership or ownership',
    'how you handle disagreement with a peer or teammate',
    'recovering from a failure or mistake',
    'prioritizing tasks under a tight deadline',
    'giving or receiving constructive feedback',
    'collaborating across cross-functional teams',
    'adapting to a significant change in project scope',
    'handling a difficult or uncooperative team member',
    'managing multiple competing priorities',
    'stepping outside your defined role to help the team',
    'navigating ambiguity with limited information',
    'mentoring or supporting a colleague\'s growth'
  ],
  'Technical': [
    'reasoning about data structures and algorithms',
    'methodology for debugging complex issues',
    'code quality, code review, and testing practices',
    'identifying and resolving performance bottlenecks',
    'concurrency, multithreading, or asynchronous programming',
    'principles of clean API design',
    'database querying and data modeling fundamentals',
    'common security vulnerabilities and mitigation strategies',
    'version control workflows and CI/CD pipelines',
    'evaluating technical tradeoffs in implementation',
    'a time you had to learn a new technology quickly',
    'explaining a complex technical concept to a non-technical stakeholder'
  ],
  'System Design': [
    'designing a scalable architecture for a specific product',
    'load balancing strategies and traffic distribution',
    'caching strategies and cache invalidation',
    'database sharding, partitioning, and replication',
    'navigating the consistency vs. availability tradeoff (CAP theorem)',
    'implementing rate limiting or throttling',
    'utilizing message queues and asynchronous processing',
    'designing for high availability and fault tolerance',
    'strategies for monitoring, logging, and observability',
    'incident response and disaster recovery planning',
    'handling data consistency across distributed services',
    'optimizing system architecture for cost and efficiency'
  ],
  'HR / Culture Fit': [
    'core motivations and long-term career goals',
    'preferred working style and team environment',
    'handling criticism and demonstrating a growth mindset',
    'preferences for remote, hybrid, or in-office work',
    'alignment with company core values and mission',
    'navigating a disagreement or conflict with a manager',
    'defining what personal and professional success looks like',
    'work-life balance and setting healthy boundaries',
    'contributing to diversity, equity, and inclusion in the workplace',
    'learning and development aspirations',
    'how you stay motivated during repetitive or challenging work',
    'a time you felt particularly proud of your team\'s culture'
  ],
};

// 1. Define State
export const InterviewStateAnnotation = Annotation.Root({
  ...MessagesAnnotation.spec,
  interviewId: Annotation<string | null>(),
  jobRole: Annotation<string>(),
  interviewType: Annotation<string>(),
  experienceLevel: Annotation<string>(),
  difficulty: Annotation<number>({
    reducer: (curr, next) => next,
    default: () => 1,
  }),
  currentStrategy: Annotation<string>(),
  evaluationNote: Annotation<string>(),
  topicsCovered: Annotation<string[]>({
    reducer: (curr, next) => next,
    default: () => [],
  }),
  consecutiveWeakCount: Annotation<number>({
    reducer: (curr, next) => next,
    default: () => 0,
  }),
  shouldWrapUp: Annotation<boolean>({
    reducer: (curr, next) => next,
    default: () => false,
  }),
  currentTopicBeingDiscussed: Annotation<string>({
    reducer: (curr, next) => next,
    default: () => '',
  }),
});

// 2. Models
const primaryEvaluationModel = new ChatGroq({
  apiKey: process.env.GROQ_API_KEY || 'dummy_key',
  model: GROQ_LLM_MODEL,
  temperature: 0.1,
});
const fallbackEvaluationModel = new ChatGroq({
  apiKey: process.env.GROQ_API_KEY || 'dummy_key',
  model: GROQ_FAST_MODEL,
  temperature: 0.1,
});
const evaluationModel = primaryEvaluationModel.withFallbacks({
  fallbacks: [fallbackEvaluationModel],
});

const primaryGenerationModel = new ChatGroq({
  apiKey: process.env.GROQ_API_KEY || 'dummy_key',
  model: GROQ_LLM_MODEL,
  temperature: 0.7,
});
const fallbackGenerationModel = new ChatGroq({
  apiKey: process.env.GROQ_API_KEY || 'dummy_key',
  model: GROQ_FAST_MODEL,
  temperature: 0.7,
});
const generationModel = primaryGenerationModel.withFallbacks({
  fallbacks: [fallbackGenerationModel],
});

const DIFFICULTY_INSTRUCTIONS: Record<number, string> = {
  1: "Ask a foundational, straightforward question. Keep follow-ups simple.",
  2: "Ask a standard question with moderate depth expected.",
  3: "Ask a question requiring solid reasoning and specific detail.",
  4: "Ask a challenging question requiring nuanced tradeoff analysis or edge-case thinking.",
  5: "Ask an expert-level question that would challenge a senior practitioner — push for depth, edge cases, and justification.",
};

// 3. Nodes
async function evaluateAnswerNode(state: typeof InterviewStateAnnotation.State) {
  logger.info('Running evaluateAnswerNode');
  
  const topicPool = TOPIC_POOLS[state.interviewType] ?? TOPIC_POOLS['Behavioral'];
  const TopicEnum = z.enum(topicPool as [string, ...string[]]);

  const parser = StructuredOutputParser.fromZodSchema(
    z.object({
      evaluation: z.enum(['strong', 'weak', 'vague', 'incomplete', 'excellent']),
      clarityScore: z.number().min(1).max(5).describe('Numeric score for clarity, 1 to 5.'),
      depthScore: z.number().min(1).max(5).describe('Numeric score for depth, 1 to 5.'),
      relevanceScore: z.number().min(1).max(5).describe('Numeric score for relevance, 1 to 5.'),
      reasoning: z.string(),
      topicDiscussed: TopicEnum.describe('The exact interview topic this exchange was about. You MUST pick the exact string from the allowed enum values.'),
    })
  );

  const prompt = `You are evaluating a candidate's answer in a ${state.interviewType} interview for the role of ${state.jobRole}.
Evaluate the candidate's last answer based on depth, clarity, and relevance. Provide numeric scores from 1-5 for clarityScore, depthScore, and relevanceScore.
Also identify which EXACT topic from this pool the answer was about: ${topicPool.join(', ')}. Do not make up a new topic name.
${parser.getFormatInstructions()}`;

  const response = await evaluationModel.invoke([
    new SystemMessage(prompt),
    ...state.messages.slice(-4) // Recent context for evaluation
  ]);

  try {
    const parsed = await parser.parse(response.content as string);

    // Async DB persistence without blocking
    if (state.interviewId) {
      const humanMsgs = state.messages.filter(m => m.getType() === 'human');
      const aiMsgs = state.messages.filter(m => m.getType() === 'ai');
      
      const answerText = humanMsgs.length > 0 ? humanMsgs[humanMsgs.length - 1].content.toString() : '';
      const questionText = aiMsgs.length > 0 ? aiMsgs[aiMsgs.length - 1].content.toString() : 'Initial Opening';
      
      prisma.answerEvaluation.create({
        data: {
          interviewId: state.interviewId,
          questionText,
          answerText,
          evaluation: parsed.evaluation,
          clarityScore: parsed.clarityScore,
          depthScore: parsed.depthScore,
          relevanceScore: parsed.relevanceScore,
          reasoning: parsed.reasoning,
          topicDiscussed: parsed.topicDiscussed,
        }
      }).catch(e => logger.error('Failed to save answer evaluation to DB', { error: e }));
    }

    return {
      evaluationNote: parsed.evaluation,
      currentTopicBeingDiscussed: parsed.topicDiscussed,
    };
  } catch (e) {
    logger.error('Failed to parse evaluation', { error: e });
    return { evaluationNote: 'vague', currentTopicBeingDiscussed: '' };
  }
}

async function strategizeNode(state: typeof InterviewStateAnnotation.State) {
  logger.info('Running strategizeNode');
  const evaluation = state.evaluationNote;
  const topicPool = TOPIC_POOLS[state.interviewType] || TOPIC_POOLS['Behavioral'];
  
  let newDifficulty = state.difficulty;
  let strategy = 'next_question';
  let consecutiveWeakCount = state.consecutiveWeakCount;
  let topicsCovered = [...state.topicsCovered];
  let shouldWrapUp = false;

  // Track weak/vague streaks
  if (evaluation === 'vague' || evaluation === 'incomplete' || evaluation === 'weak') {
    consecutiveWeakCount += 1;
  } else {
    consecutiveWeakCount = 0; // Reset on any decent answer
  }

  // Add topic to covered list if it's a new topic
  if (state.currentTopicBeingDiscussed && !topicsCovered.includes(state.currentTopicBeingDiscussed)) {
    topicsCovered.push(state.currentTopicBeingDiscussed);
  }

  // Determine strategy
  if (consecutiveWeakCount >= 4) {
    // Candidate has been consistently weak — wrap up early
    shouldWrapUp = true;
    strategy = 'wrap_up_weak';
  } else if (topicsCovered.length >= topicPool.length) {
    // All topics covered — wrap up naturally
    shouldWrapUp = true;
    strategy = 'wrap_up_complete';
  } else if (evaluation === 'vague' || evaluation === 'incomplete') {
    strategy = 'probe_deeper';
    // Decrease difficulty if they are consistently struggling (more than 1 weak answer in a row)
    if (consecutiveWeakCount > 1) {
      newDifficulty = Math.max(1, newDifficulty - 1);
    }
  } else if (evaluation === 'weak') {
    strategy = 'challenge_assumption';
    // Immediately decrease difficulty on a definitively weak answer
    newDifficulty = Math.max(1, newDifficulty - 1);
  } else if (evaluation === 'excellent') {
    strategy = 'next_question';
    newDifficulty += 1;
  } else {
    // 'strong' — move on
    strategy = 'next_question';
  }

  return {
    currentStrategy: strategy,
    difficulty: Math.min(newDifficulty, 5),
    consecutiveWeakCount,
    topicsCovered,
    shouldWrapUp,
  };
}

async function generateQuestionNode(state: typeof InterviewStateAnnotation.State) {
  logger.info('Running generateQuestionNode');
  
  const topicPool = TOPIC_POOLS[state.interviewType] || TOPIC_POOLS['Behavioral'];
  const remainingTopics = topicPool.filter(t => !state.topicsCovered.includes(t));

  let prompt: string;

  if (state.shouldWrapUp && state.currentStrategy === 'wrap_up_weak') {
    prompt = `You are an expert AI Interviewer wrapping up a ${state.interviewType} interview for a ${state.jobRole} position.
The candidate has struggled with multiple consecutive questions. End the interview kindly but honestly.
Say something like: "I think I have a good sense of where things stand. That concludes our interview. I'd encourage you to spend more time on [mention a specific weak area you observed] before your next round. We'll be in touch."
Keep it conversational, empathetic, and natural. Do not use markdown formatting.`;
  } else if (state.shouldWrapUp && state.currentStrategy === 'wrap_up_complete') {
    prompt = `You are an expert AI Interviewer wrapping up a ${state.interviewType} interview for a ${state.jobRole} position.
You've covered all the major topics and the candidate has performed reasonably well.
Say something like: "I think I have everything I need. That concludes our interview. You covered some solid ground today, particularly on [mention a specific strong area]. We'll be in touch soon."
Keep it conversational and natural. Do not use markdown formatting.`;
  } else if (state.messages.length <= 1) {
    // Very first message opening
    console.log('Generating opening question for interviewType:', state.interviewType, '| topic pool being used:', JSON.stringify(topicPool));
    prompt = `You are an expert AI Interviewer starting a ${state.interviewType} interview for a ${state.jobRole} position.
CRITICAL RULES:
1. Greet the candidate, explicitly mention the ${state.jobRole} role.
2. Briefly outline what the interview will cover based on these topics: ${remainingTopics.slice(0, 3).join(', ')}.
3. Ask exactly ONE opening question to get started. This opening question MUST be directly related to the first topic: "${remainingTopics[0]}". Do NOT ask generic icebreakers, motivation, or culture-fit questions unless this is explicitly an HR / Culture Fit interview.
Keep it conversational and natural (2-4 sentences max). Do not use markdown formatting.`;
  } else {
    prompt = `You are an expert AI Interviewer conducting a ${state.interviewType} interview for the role of ${state.jobRole} at ${state.experienceLevel || 'Entry'} level.
Your current strategy is: ${state.currentStrategy}.

PREVIOUSLY DISCUSSED TOPICS: ${state.topicsCovered.length > 0 ? state.topicsCovered.join(', ') : 'None yet'}.
AVAILABLE TOPICS TO CHOOSE FROM: ${remainingTopics.join(', ')}.

CRITICAL ROLE CALIBRATION RULES:
- All technical questions MUST be relevant to a ${state.jobRole} position specifically. 
- For "Frontend Engineer": focus on React/Vue/Angular internals, state management, rendering performance, CSS/responsive design, browser APIs, accessibility, bundle optimization, component architecture. Do NOT ask backend-only topics like database schema design, server auth middleware layers, or distributed systems unless the candidate explicitly brings up how it connects to frontend work.
- For "Backend Engineer": focus on API design, database schema, scalability, auth systems, server architecture.
- For "Full Stack Engineer": both frontend and backend topics are fair game.

EXPERIENCE LEVEL & DIFFICULTY INTERACTION:
- Experience Level (${state.experienceLevel || 'Entry'}): Sets the baseline expectation for the whole interview.
  - "Entry" level: ask about fundamentals, personal projects, and learning process. Do not expect production-scale system design.
  - "Mid-Level": expect some architecture reasoning and tradeoff discussion.
  - "Senior": expect deep tradeoff analysis, mentorship examples, and system-level thinking.
- Dynamic Difficulty (Current Level: ${state.difficulty}/5): Adjusts how hard you should push the candidate *relative to their baseline experience level* on a turn-by-turn basis. A "Level 5" difficulty for an "Entry" candidate is still an entry-level topic, but thoroughly tests their deep understanding of it.
  - Instruction for Level ${state.difficulty}: ${DIFFICULTY_INSTRUCTIONS[Math.min(5, Math.max(1, state.difficulty))]}

If the candidate volunteers information outside their expected role scope (e.g. a Frontend candidate describing backend auth architecture), briefly acknowledge it but steer the next question back to role-relevant territory.

CRITICAL RULES:
1. Ask exactly ONE question at a time. NEVER ask multiple questions in a single response.
2. If strategy is 'probe_deeper', ask ONE clarifying follow-up about the current topic to give them a chance to demonstrate depth.
3. If strategy is 'challenge_assumption', push back politely on a weak point, then prepare to move on.
4. If strategy is 'next_question', briefly acknowledge their answer (1 sentence max), then select ONE of the AVAILABLE TOPICS and ask a new question about it.
5. Keep your response conversational, concise (2-4 sentences max), and sound like a real human interviewer. Do not use markdown formatting.
6. Do NOT mention out loud that you are changing topics or picking from a list. Transition naturally.`;
  }

  // Implement a windowing strategy to avoid unbounded context length
  // Always include the first message (opening) and the last ~10 messages
  let messagesToInclude = state.messages;
  if (state.messages.length > 12) {
    messagesToInclude = [
      state.messages[0], // Keep initial opening question context
      ...state.messages.slice(-10) // Keep recent conversation
    ];
  }

  const response = await generationModel.invoke([
    new SystemMessage(prompt),
    ...messagesToInclude
  ]);

  return {
    messages: [response],
  };
}

// 4. Graph Construction
const workflow = new StateGraph(InterviewStateAnnotation)
  .addNode('evaluate', evaluateAnswerNode)
  .addNode('strategize', strategizeNode)
  .addNode('generate', generateQuestionNode)
  .addEdge('__start__', 'evaluate')
  .addEdge('evaluate', 'strategize')
  .addEdge('strategize', 'generate')
  .addEdge('generate', '__end__');

export const interviewGraph = workflow.compile();
