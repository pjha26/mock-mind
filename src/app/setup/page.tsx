'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import TopNavBar from '@/components/layout/top-nav-bar';
import Footer from '@/components/layout/footer';
import { Brain, Network, Database, Users, ChevronDown, Rocket } from 'lucide-react';
import { getToken, isLoggedIn } from '@/lib/auth-client';

const INTERVIEW_TYPES = [
  {
    id: 'Behavioral',
    icon: Brain,
    description: 'Leadership, conflict resolution, and past experiences.',
  },
  {
    id: 'Technical',
    icon: Network,
    description: 'System design and architecture principles.',
  },
  {
    id: 'System Design',
    icon: Database,
    description: 'Architecture thinking, tradeoffs, complexity.',
  },
  {
    id: 'HR / Culture Fit',
    icon: Users,
    description: 'Motivation, values, situational judgment.',
  },
];

const DIFFICULTY_LABELS = ['Entry', 'Mid-Level', 'Senior+'];
const DIFFICULTY_DISPLAY = ['Entry', 'Intermediate', 'Advanced'];
const RESUME_MODE_ENABLED = process.env.NEXT_PUBLIC_RESUME_MODE_ENABLED === 'true';
const MAX_PDF_BYTES = 3 * 1024 * 1024;
const MAX_RESUME_CHARS = 20_000;
const RESUME_ERRORS: Record<string, string> = {
  NOT_A_PDF: 'Choose a PDF file or paste your resume instead.',
  FILE_TOO_LARGE: 'Choose a PDF under 3 MiB or paste your resume instead.',
  TOO_MANY_PAGES: 'Use a PDF with up to 10 pages or paste your resume instead.',
  UNREADABLE_OR_SCANNED: 'We could not read text from that PDF. Paste your resume instead.',
  TEXT_TOO_LONG: 'Limit your resume to 20,000 characters and try again.',
  TOO_FEW_TOPICS: 'We could not find enough interview topics. Paste more detail or use a standard interview.',
  EXTRACTION_FAILED: 'We could not process your resume. Please try again.',
  RATE_LIMITED: 'Too many upload attempts. Wait a few minutes and try again.',
  FLAG_OFF: 'Resume interviews are unavailable right now. You can still start a standard interview.',
  EXPIRED_OR_MISSING: 'Your resume profile expired or was removed. Upload it again to continue.',
  NOT_OWNER: 'Sign in with the account that created this interview.',
};

function ResumeUpload({ id, onStandard }: { id: string; onStandard: () => void }) {
  const [paste, setPaste] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [consent, setConsent] = useState(false);
  const [counts, setCounts] = useState<{ topicCount: number; projectCount: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const endpoint = `/api/interviews/${id}/resume`;
  const ready = consent && (paste ? text.trim().length > 0 && text.length <= MAX_RESUME_CHARS : !!file);

  const chooseFile = (next: File | null) => {
    setFile(null);
    setError('');
    if (!next) return;
    if (next.type !== 'application/pdf') return setError(RESUME_ERRORS.NOT_A_PDF);
    if (next.size > MAX_PDF_BYTES) return setError(RESUME_ERRORS.FILE_TOO_LARGE);
    setFile(next);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const headers = new Headers();
      const token = getToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      let body: FormData | string;
      if (paste) {
        headers.set('Content-Type', 'application/json');
        body = JSON.stringify({ text, consent: true });
      } else {
        body = new FormData();
        body.append('file', file!);
        body.append('consent', 'true');
      }
      const response = await fetch(endpoint, { method: 'POST', headers, body });
      const data = await response.json();
      if (!response.ok || data.ok !== true) {
        const code = typeof data.error === 'string' ? data.error : '';
        setError(Object.hasOwn(RESUME_ERRORS, code) ? RESUME_ERRORS[code] : RESUME_ERRORS.EXTRACTION_FAILED);
        if (code === 'UNREADABLE_OR_SCANNED' || code === 'TOO_FEW_TOPICS') setPaste(true);
        return;
      }
      setCounts({ topicCount: data.topicCount, projectCount: data.projectCount });
      setFile(null);
      setText('');
    } catch {
      setError(RESUME_ERRORS.EXTRACTION_FAILED);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const remove = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const token = getToken();
      const response = await fetch(endpoint, { method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!response.ok) {
        setError('We could not delete your resume. Please try again.');
        return;
      }
      setCounts(null);
      setConsent(false);
    } catch {
      setError('We could not delete your resume. Please try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <section className="w-full max-w-2xl space-y-6 rounded-xl border border-outline-variant bg-surface-container p-6 md:p-8">
      <h1 className="text-3xl font-bold text-on-surface">Upload your resume</h1>
      {counts ? (
        <div className="space-y-5">
          <p role="status">Resume processed: {counts.topicCount} topics from {counts.projectCount} projects</p>
          <div className="flex flex-wrap items-center gap-5">
            <Link href={`/interview/${id}/resume`} aria-disabled={busy} onClick={(event) => { if (inFlight.current) event.preventDefault(); }} className="rounded-lg bg-[#3b82f6] px-5 py-3 font-semibold text-white aria-disabled:opacity-50">Start</Link>
            <button type="button" disabled={busy} onClick={remove} className="min-h-11 underline underline-offset-4 disabled:opacity-50">Delete my resume</button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={busy} className="space-y-5">
            {paste ? (
              <div className="space-y-2">
                <label className="block font-semibold" htmlFor="resume-text">Resume text</label>
                <textarea id="resume-text" rows={8} maxLength={MAX_RESUME_CHARS} value={text} onChange={(event) => setText(event.target.value)} aria-describedby="resume-count" className="w-full rounded-lg border border-outline-variant bg-surface-container-lowest p-3" />
                <p id="resume-count" className="text-right text-sm tabular-nums text-on-surface-variant">{text.length.toLocaleString()} / 20,000 characters</p>
              </div>
            ) : (
              <div onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (!inFlight.current) chooseFile(event.dataTransfer.files[0] ?? null); }} className="space-y-3 rounded-lg border border-dashed border-outline-variant bg-surface-container-lowest p-5">
                <label htmlFor="resume-file" className="block font-semibold">Drop a PDF here or choose a file</label>
                <input id="resume-file" type="file" accept="application/pdf,.pdf" aria-describedby="resume-file-limit" onChange={(event) => { chooseFile(event.target.files?.[0] ?? null); event.target.value = ''; }} className="max-w-full text-sm file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-surface-container-high file:px-3 file:py-2 file:text-on-surface" />
                <p id="resume-file-limit" className="break-all text-sm text-on-surface-variant">{file ? file.name : 'PDF only, up to 3 MiB.'}</p>
              </div>
            )}
            <button type="button" onClick={() => { setPaste(!paste); setError(''); }} className="min-h-11 text-sm underline underline-offset-4">{paste ? 'Upload a PDF instead' : 'Paste text instead'}</button>
            <label className="flex items-start gap-3 text-sm leading-relaxed">
              <input type="checkbox" required checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-1 size-4 shrink-0 accent-[#3b82f6]" />
              <span>Use this resume to personalize this interview. We send contact-redacted text to Groq to extract a short profile. MockMind does not save the file or extracted text. You can delete the profile, and it expires after 24 hours.</span>
            </label>
            <button type="submit" disabled={!ready || busy} className="rounded-lg bg-[#3b82f6] px-5 py-3 font-semibold text-white disabled:opacity-50">{busy ? 'Processing resume…' : 'Process resume'}</button>
          </fieldset>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-on-surface">{error}</p>}
      <Link href="/setup" aria-disabled={busy} onClick={(event) => { event.preventDefault(); if (!inFlight.current) onStandard(); }} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4 aria-disabled:opacity-50">Use a standard interview instead</Link>
    </section>
  );
}

export default function SetupPage() {
  const router = useRouter();
  const [selectedType, setSelectedType] = useState<string>('Behavioral');
  const [role, setRole] = useState<string>('Frontend Engineer');
  const [difficulty, setDifficulty] = useState<number>(2);
  const [resumeMode, setResumeMode] = useState(false);
  const [resumeDifficulty, setResumeDifficulty] = useState(2);
  const [experienceLevel, setExperienceLevel] = useState('Entry');
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [resumeError, setResumeError] = useState('');
  const creatingResume = useRef(false);

  const [isLaunching, setIsLaunching] = useState(false);

  const handleLaunch = async () => {
    if (creatingResume.current) return;
    if (!isLoggedIn()) {
      alert('Please sign up or log in to launch an interview.');
      router.push('/signup');
      return;
    }

    if (resumeMode) {
      creatingResume.current = true;
      setResumeError('');
    }
    setIsLaunching(true);
    try {
      const token = getToken();
      const res = await fetch('/api/interviews', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify(resumeMode
          ? { type: selectedType, role, difficulty: resumeDifficulty, experienceLevel, mode: 'RESUME_TEXT' }
          : { type: selectedType, role, difficulty })
      });
      const data = await res.json();
      if (resumeMode) {
        if (res.ok && typeof data.id === 'string') setResumeId(data.id);
        else setResumeError(data.error === 'RESUME_MODE_DISABLED' ? RESUME_ERRORS.FLAG_OFF : 'Could not create the interview. Check your allowance and try again.');
        return;
      }
      
      if (!res.ok) throw new Error(data.error || 'Failed to create interview');
      
      if (data.beaconToken) {
        sessionStorage.setItem(`beaconToken_${data.id}`, data.beaconToken);
      }
      router.push(`/interview/${data.id}?type=${selectedType}&role=${role}`);
    } catch (error) {
      if (resumeMode) {
        setResumeError('Could not create the interview. Please try again.');
        return;
      }
      console.error(error);
      alert('Failed to launch interview. Please ensure you are logged in.');
    } finally {
      creatingResume.current = false;
      setIsLaunching(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col font-body-md text-body-md antialiased selection:bg-primary-container selection:text-on-primary-container">
      <TopNavBar activeLink="practice" />

      {/* Main Content Canvas */}
      <main className="flex-grow pt-24 pb-20 px-margin-mobile md:px-margin-desktop w-full max-w-[1200px] mx-auto flex flex-col items-center justify-center">
        {resumeId ? <ResumeUpload id={resumeId} onStandard={() => { setResumeId(null); setResumeMode(false); }} /> :
        <div className="w-full max-w-3xl space-y-8">
          <div className="text-center space-y-4 mb-8">
            <h1 className="font-display-lg text-4xl md:text-5xl font-bold text-on-surface">Choose your challenge.</h1>
            <p className="font-body-lg text-body-lg text-on-surface-variant">Configure your environment for the upcoming session.</p>
          </div>

          {/* Interview Type Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-6">
            {INTERVIEW_TYPES.map((type) => {
              const isActive = selectedType === type.id;
              const Icon = type.icon;
              return (
                <button
                  key={type.id}
                  onClick={() => setSelectedType(type.id)}
                  className={`glass-card rounded-xl p-8 flex flex-col items-center justify-center gap-4 text-center group cursor-pointer transition-all duration-300 relative overflow-hidden ${
                    isActive 
                      ? 'border border-blue-500 shadow-[0_0_20px_rgba(59,130,246,0.2)] bg-blue-500/5 transform -translate-y-1' 
                      : 'border border-outline-variant hover:border-zinc-500 hover:bg-zinc-800/30'
                  }`}
                  aria-label={`Select ${type.id} interview`}
                >
                  {/* Selected Indicator Dot */}
                  {isActive && (
                    <div className="absolute top-4 right-4 w-3 h-3 rounded-full bg-blue-500 shadow-[0_0_10px_rgba(59,130,246,0.8)] animate-pulse" />
                  )}
                  
                  <div className={`w-16 h-16 rounded-full flex items-center justify-center transition-colors ${
                    isActive ? 'bg-[#3b82f6]/20 text-[#3b82f6]' : 'bg-surface-container-high text-on-surface-variant group-hover:text-[#3b82f6] group-hover:bg-[#3b82f6]/10'
                  }`}>
                    <Icon className="w-8 h-8" />
                  </div>
                  <div>
                    <h3 className="font-bold text-on-surface mb-2 uppercase tracking-widest text-sm">{type.id}</h3>
                    <p className="font-body-sm text-sm text-on-surface-variant leading-relaxed">{type.description}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Configuration Section */}
          <div className="glass-card rounded-xl p-8 space-y-8 border border-outline-variant">
            {RESUME_MODE_ENABLED && (
              <label className="flex min-h-11 items-center gap-3 font-semibold">
                <input type="checkbox" checked={resumeMode} disabled={isLaunching} onChange={(event) => { setResumeMode(event.target.checked); setResumeError(''); }} className="size-4 accent-[#3b82f6]" />
                Start from my resume
              </label>
            )}
            {/* Role Selection */}
            <div className="space-y-4">
              <label className="block font-title-md text-title-md text-on-surface font-semibold" htmlFor="role-select">
                Target Role
              </label>
              <div className="relative">
                <select
                  className="w-full bg-surface-container-lowest border border-outline-variant text-on-surface font-body-lg text-body-lg rounded-lg py-4 px-4 appearance-none focus:border-[#3b82f6] focus:ring-1 focus:ring-[#3b82f6] transition-colors cursor-pointer"
                  id="role-select"
                  aria-label="Select target role"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                >
                  <option className="bg-zinc-900 text-white" value="Senior Product Manager">Senior Product Manager</option>
                  <option className="bg-zinc-900 text-white" value="Frontend Engineer">Frontend Engineer</option>
                  <option className="bg-zinc-900 text-white" value="Backend Engineer">Backend Engineer</option>
                  <option className="bg-zinc-900 text-white" value="Data Scientist">Data Scientist</option>
                </select>
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-4 text-on-surface-variant">
                  <ChevronDown className="w-5 h-5 text-on-surface-variant" />
                </div>
              </div>
            </div>

            {resumeMode ? (
              <div className="grid gap-5 sm:grid-cols-2">
                <label className="space-y-2 font-semibold">Experience level
                  <select value={experienceLevel} onChange={(event) => setExperienceLevel(event.target.value)} className="block w-full rounded-lg border border-outline-variant bg-surface-container-lowest p-3">
                    {['Entry', 'Mid-Level', 'Senior'].map((level) => <option key={level}>{level}</option>)}
                  </select>
                </label>
                <label className="space-y-2 font-semibold">Difficulty
                  <select value={resumeDifficulty} onChange={(event) => setResumeDifficulty(Number(event.target.value))} className="block w-full rounded-lg border border-outline-variant bg-surface-container-lowest p-3">
                    {[1, 2, 3, 4, 5].map((level) => <option key={level}>{level}</option>)}
                  </select>
                </label>
              </div>
            ) : <div className="space-y-6">
              <div className="flex justify-between items-center">
                <label className="block font-title-md text-title-md text-on-surface font-semibold">Difficulty Level</label>
                <span className="font-label-sm text-label-sm font-bold text-[#3b82f6] px-3 py-1 rounded-full bg-[#3b82f6]/10 border border-[#3b82f6]/20">
                  {DIFFICULTY_DISPLAY[difficulty - 1]}
                </span>
              </div>
              <div className="px-2 pt-2">
                <input
                  aria-label="Difficulty level"
                  className="w-full h-2 rounded-lg appearance-none cursor-pointer"
                  style={{ background: `linear-gradient(to right, #3b82f6 ${(difficulty - 1) * 50}%, #27272a ${(difficulty - 1) * 50}%)` }}
                  max={3}
                  min={1}
                  type="range"
                  value={difficulty}
                  onChange={(e) => setDifficulty(Number(e.target.value))}
                />
                <div className="flex justify-between mt-3 font-label-sm text-xs font-medium text-on-surface-variant uppercase tracking-wider">
                  {DIFFICULTY_LABELS.map((label) => (
                    <span key={label}>{label}</span>
                  ))}
                </div>
              </div>
            </div>}
            {resumeMode && resumeError && <p role="alert" className="text-sm text-on-surface">{resumeError}</p>}
          </div>

          {/* CTA - Now Sticky at Bottom */}
          <div className="fixed bottom-0 left-0 w-full p-6 bg-gradient-to-t from-background via-background/95 to-transparent backdrop-blur-sm flex justify-center z-50">
            <button
              onClick={handleLaunch}
              disabled={resumeMode && isLaunching}
              className="bg-[#3b82f6] text-white font-title-md text-lg font-bold py-4 px-16 rounded-full flex items-center gap-3 transition-all duration-300 hover:scale-[1.02] shadow-[0_0_40px_rgba(59,130,246,0.4)] active:scale-95 border border-blue-400/50"
            >
              {resumeMode ? (isLaunching ? 'Creating interview…' : 'Continue to resume upload') : 'Launch Interview'}
              <Rocket className="w-5 h-5" />
            </button>
          </div>
        </div>}
      </main>

      {/* Add padding to footer to account for sticky CTA */}
      <div className="pb-24">
        <Footer />
      </div>
    </div>
  );
}
