'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { z } from 'zod';
import TopNavBar from '@/components/layout/top-nav-bar';
import Footer from '@/components/layout/footer';
import { getToken } from '@/lib/auth-client';
import type { ResumeFeedback } from '@/app/api/interviews/[id]/resume-feedback/route';

const ANSWER_LIMIT = 4000;
const turnSchema = z.object({
  question: z.string().nullable(),
  closing: z.boolean(),
  message: z.string().optional(),
  questionNumber: z.number(),
  difficulty: z.number(),
  revision: z.number(),
});
type Turn = z.infer<typeof turnSchema>;
type TurnResult = { turn: Turn } | { error: string };

const TURN_ERRORS: Record<string, string> = {
  REVISION_CONFLICT: 'The interview changed while this request was pending. Please try again. Your answer is still here.',
  EXPIRED_OR_MISSING: 'Your resume profile expired or was deleted. Return to setup to upload it again.',
  NOT_OWNER: 'This interview is unavailable to your account. Return to setup and sign in with the account that created it.',
  FLAG_OFF: 'Resume interviews are unavailable right now. You can start a standard interview from setup.',
  INTERVIEW_CLOSED: 'This interview has already ended. Return to setup to start a new session.',
};
const retryMessage = 'Could not send your answer. Please try again.';

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchTurn(endpoint: string, payload?: { answer: string; clientTurnId: string }): Promise<TurnResult | { started: false }> {
  try {
    const response = await fetch(endpoint, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json', ...authHeaders() } : authHeaders(),
      body: payload ? JSON.stringify(payload) : undefined,
      cache: 'no-store',
    });
    const data = await response.json();
    if (!response.ok) return { error: typeof data?.error === 'string' && Object.hasOwn(TURN_ERRORS, data.error) ? data.error : 'REQUEST_FAILED' };
    if (!payload && data?.started === false) return { started: false };
    const parsed = turnSchema.safeParse(data);
    return parsed.success ? { turn: parsed.data } : { error: 'REQUEST_FAILED' };
  } catch {
    return { error: 'REQUEST_FAILED' };
  }
}

async function requestTurn(endpoint: string, answer: string, clientTurnId: string): Promise<TurnResult> {
  const result = await fetchTurn(endpoint, { answer, clientTurnId });
  return 'started' in result ? { error: 'REQUEST_FAILED' } : result;
}

async function recoverTurn(endpoint: string): Promise<TurnResult> {
  const result = await fetchTurn(endpoint);
  if (!('started' in result)) return result;
  const opened = await requestTurn(endpoint, '', '0:opening-1');
  if ('error' in opened && opened.error === 'REVISION_CONFLICT') {
    const latest = await fetchTurn(endpoint);
    if (!('started' in latest)) return latest;
  }
  return opened;
}

function ResumeInterview({ id }: { id: string }) {
  const endpoint = `/api/interviews/${id}/resume-turn`;
  const opening = useRef<Promise<TurnResult> | null>(null);
  const inFlight = useRef(false);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [ended, setEnded] = useState<'ended' | 'deleted' | null>(null);
  const [feedback, setFeedback] = useState<ResumeFeedback | null>(null);
  const [feedbackError, setFeedbackError] = useState('');
  const [loadingFeedback, setLoadingFeedback] = useState(false);

  useEffect(() => {
    let active = true;
    const request = opening.current ??= recoverTurn(endpoint);
    void request.then((result) => {
      if (!active) return;
      opening.current = null;
      if ('turn' in result) setTurn(result.turn);
      else setError(result.error);
      setBusy(false);
    });
    return () => { active = false; };
  }, [endpoint]);

  const mustReturnToSetup = error === 'EXPIRED_OR_MISSING' || error === 'NOT_OWNER' ||
    error === 'INTERVIEW_CLOSED' || error === 'FLAG_OFF';
  const closingMessage = ended === 'deleted' ? 'Your resume profile was deleted and this interview has ended.' :
    ended === 'ended' ? 'Interview ended.' : turn?.closing ? turn.message || 'That concludes the interview.' : '';
  const canSend = !!turn?.question && !closingMessage && !mustReturnToSetup &&
    !busy && answer.trim().length > 0 && answer.length <= ANSWER_LIMIT;

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSend || !turn || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await requestTurn(endpoint, answer, `${turn.revision}:${crypto.randomUUID()}`);
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setTurn(result.turn);
      setAnswer('');
    } catch {
      setError('REQUEST_FAILED');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const end = (reason: 'ended' | 'deleted') => {
    setTurn(null);
    setAnswer('');
    setError('');
    setEnded(reason);
    setFeedback(null);
    setFeedbackError('');
  };

  const getFeedback = async () => {
    if (!turn?.closing || inFlight.current) return;
    inFlight.current = true;
    setLoadingFeedback(true);
    setFeedbackError('');
    setFeedback(null);
    try {
      const response = await fetch(`/api/interviews/${id}/resume-feedback`, { method: 'POST', headers: authHeaders(), cache: 'no-store' });
      const data = await response.json();
      if (response.ok) setFeedback(data);
      else setFeedbackError(data.error === 'EXPIRED_OR_MISSING' ? 'The session data has expired.' :
        data.error === 'RATE_LIMITED' ? 'Too many requests. Wait a few minutes and try again.' : 'Feedback is unavailable. Please try again.');
    } catch {
      setFeedbackError('Feedback is unavailable. Please try again.');
    } finally {
      inFlight.current = false;
      setLoadingFeedback(false);
    }
  };

  const removeResume = async () => {
    if (busy || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/interviews/${id}/resume`, { method: 'DELETE', headers: authHeaders() });
      if (response.ok) end('deleted');
      else setError(response.status === 401 || response.status === 403 ? 'NOT_OWNER' : 'DELETE_FAILED');
    } catch {
      setError('DELETE_FAILED');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const message = Object.hasOwn(TURN_ERRORS, error) ? TURN_ERRORS[error] :
    error === 'DELETE_FAILED' ? 'Could not delete your resume. Please try again.' :
      turn ? retryMessage : 'Could not start the interview. Return to setup to start a new session.';

  return (
    <div className="flex min-h-screen flex-col font-body-md text-on-surface antialiased">
      <TopNavBar activeLink="practice" />
      <main className="mx-auto w-full max-w-3xl flex-grow space-y-6 px-margin-mobile pb-16 pt-24 md:px-margin-desktop">
        <header className="space-y-2">
          <h1 className="text-3xl font-bold md:text-4xl">Resume interview</h1>
          {turn && <p className="text-sm tabular-nums text-on-surface-variant">Question {turn.questionNumber} · Difficulty {turn.difficulty}/5</p>}
        </header>

        <section aria-live="polite" aria-label="Interviewer" className="rounded-xl border border-outline-variant bg-surface-container p-5 md:p-7">
          <p className="break-words text-lg leading-relaxed">{closingMessage || (!mustReturnToSetup && turn?.question) || (busy ? 'Preparing your question…' : 'Interview unavailable.')}</p>
        </section>

        {error && <p role="alert" className="text-sm text-on-surface">{message}</p>}
        {closingMessage && <Link href="/dashboard" className="inline-flex min-h-11 items-center underline underline-offset-4">Back to dashboard</Link>}
        {!closingMessage && (mustReturnToSetup || (!turn && !busy)) &&
          <Link href="/setup" className="inline-flex min-h-11 items-center underline underline-offset-4">Back to setup</Link>}

        {!closingMessage && !mustReturnToSetup && turn?.question && (
          <form onSubmit={send} className="space-y-3">
            <label htmlFor="interview-answer" className="block font-semibold">Your answer</label>
            <textarea id="interview-answer" rows={6} value={answer} disabled={busy} maxLength={ANSWER_LIMIT}
              aria-describedby="answer-count" onChange={(event) => setAnswer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              className="w-full resize-y rounded-lg border border-outline-variant bg-surface-container-lowest p-4 disabled:opacity-70"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p id="answer-count" className="text-sm tabular-nums text-on-surface-variant">{answer.length.toLocaleString()} / 4,000 characters</p>
              <button type="submit" disabled={!canSend} className="rounded-lg bg-[#3b82f6] px-6 py-3 font-semibold text-white disabled:opacity-50">{busy ? 'Sending…' : 'Send'}</button>
            </div>
          </form>
        )}

        {error !== 'NOT_OWNER' && error !== 'EXPIRED_OR_MISSING' && (
          <div className="flex flex-wrap gap-x-6 border-t border-outline-variant pt-3 text-sm">
            {turn?.question && !closingMessage && !mustReturnToSetup && <button type="button" disabled={busy} onClick={() => { if (!inFlight.current) end('ended'); }} className="min-h-11 underline underline-offset-4 disabled:opacity-50">End interview</button>}
            {ended !== 'deleted' && <button type="button" disabled={busy || loadingFeedback} onClick={removeResume} className="min-h-11 underline underline-offset-4 disabled:opacity-50">Delete my resume</button>}
          </div>
        )}
        {turn?.closing && (
          <section aria-labelledby="resume-feedback-heading" className="space-y-5 border-t border-outline-variant pt-5">
            <h2 id="resume-feedback-heading" className="text-xl font-semibold">Interview feedback</h2>
            <button type="button" disabled={busy || loadingFeedback} onClick={getFeedback} className="rounded-lg bg-[#3b82f6] px-5 py-3 font-semibold text-white disabled:opacity-50">
              {loadingFeedback ? 'Preparing feedback…' : 'Get feedback'}
            </button>
            {feedbackError && <p role="alert">{feedbackError}</p>}
            {feedback && <div className="space-y-5 break-words">
              <div aria-live="polite" className="space-y-2">
                <p>Answered turns: {feedback.answeredTurns}</p>
                {feedback.notice && <p>{feedback.notice}</p>}
                {feedback.scores ? <dl className="grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-4">
                  {Object.entries(feedback.scores).map(([label, score]) => <div key={label}><dt className="capitalize">{label}</dt><dd>{score}/100</dd></div>)}
                </dl> : <p>Scores unavailable.</p>}
                {feedback.labelCounts && <p>{Object.entries(feedback.labelCounts).map(([label, count]) => `${label}: ${count}`).join(' · ')}</p>}
                {feedback.startingDifficulty !== null && feedback.finalDifficulty !== null &&
                  <p>Difficulty: {feedback.startingDifficulty}/5 to {feedback.finalDifficulty}/5</p>}
              </div>
              {feedback.coaching ? (
                ([
                  ['Strengths', feedback.coaching.strengths],
                  ['Weaknesses', feedback.coaching.weaknesses],
                  ['Practice targets', feedback.coaching.practiceTargets],
                ] as const).map(([title, items]) => items.length > 0 && <section key={title}>
                  <h3 className="font-semibold">{title}</h3>
                  <ul className="list-disc space-y-1 pl-5">{items.map(({ turnIndex, text }, index) =>
                    <li key={index}>Answer {turnIndex}: {text}</li>)}</ul>
                </section>)
              ) : <p>Written coaching is unavailable.</p>}
              {feedback.resume.claims.length > 0 && <section className="space-y-2">
                <h3 className="font-semibold">Resume claims</h3>
                <p>{feedback.resume.notice}</p>
                <ul className="list-disc space-y-1 pl-5">{feedback.resume.claims.map(({ summary, status }, index) =>
                  <li key={index}>{summary} · {status}</li>)}</ul>
              </section>}
              {feedback.resume.improvements.length > 0 && <section>
                <h3 className="font-semibold">Resume improvements</h3>
                <ul className="list-disc space-y-1 pl-5">{feedback.resume.improvements.map(({ turnIndex, text }, index) =>
                  <li key={index}>Answer {turnIndex}: {text}</li>)}</ul>
              </section>}
              <p className="text-sm text-on-surface-variant">{feedback.disclaimer}</p>
            </div>}
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}

export default function ResumeInterviewPage() {
  const { id } = useParams<{ id: string }>();
  return <ResumeInterview key={id} id={id} />;
}
