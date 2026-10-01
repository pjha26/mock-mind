'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Clock, FileText, Loader2 } from 'lucide-react';
import { getToken } from '@/lib/auth-client';

export default function DashboardPage() {
  const router = useRouter();
  const [pastInterviews, setPastInterviews] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [usage, setUsage] = useState<{current: number, limit: number} | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const token = getToken();
        if (!token) {
          router.push('/login');
          return;
        }

        const [interviewsRes, analyticsRes] = await Promise.all([
          fetch('/api/interviews', { headers: { 'Authorization': `Bearer ${token}` } }),
          fetch('/api/analytics/overview', { headers: { 'Authorization': `Bearer ${token}` } })
        ]);

        if (!interviewsRes.ok) throw new Error('Failed to fetch interviews');
        
        const data = await interviewsRes.json();
        setPastInterviews(data.interviews || []);
        if (data.usage) {
          setUsage(data.usage);
        }

        if (analyticsRes.ok) {
          const analyticsData = await analyticsRes.json();
          setAnalytics(analyticsData);
        }
      } catch (error) {
        console.error(error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [router]);

  const isAtLimit = usage ? usage.current >= usage.limit : false;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 p-8 md:p-16">
      <div className="max-w-5xl mx-auto space-y-12">
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <h1 className="text-3xl font-bold">Your Dashboard</h1>
            <p className="text-neutral-400 mt-2">Welcome back. Ready for your next practice session?</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            {isAtLimit ? (
              <button disabled className="flex items-center gap-2 px-6 py-3 bg-neutral-700 text-neutral-400 font-medium rounded-xl cursor-not-allowed">
                <Plus className="w-5 h-5" />
                Limit Reached
              </button>
            ) : (
              <Link href="/setup">
                <button className="flex items-center gap-2 px-6 py-3 bg-emerald-500 hover:bg-emerald-600 text-white font-medium rounded-xl transition-all">
                  <Plus className="w-5 h-5" />
                  New Interview
                </button>
              </Link>
            )}
            {!isLoading && usage && (
              <div className="text-sm font-medium">
                <span className={isAtLimit ? "text-red-400" : "text-neutral-400"}>
                  {usage.current} of {usage.limit} interviews used this month
                </span>
                {isAtLimit && (
                  <div className="text-xs text-red-400 mt-1">Upgrade to continue practicing.</div>
                )}
              </div>
            )}
          </div>
        </header>

        {/* Analytics Overview Section */}
        {!isLoading && analytics && (
          <section className="space-y-6">
            <h2 className="text-xl font-semibold flex items-center gap-2">
              <FileText className="w-5 h-5 text-emerald-500" />
              Performance Overview
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="p-6 border border-neutral-800 rounded-2xl bg-neutral-900">
                <h3 className="text-neutral-400 text-sm font-medium mb-2">Total Evaluations</h3>
                <p className="text-3xl font-bold">{analytics.totalEvaluationsRecorded}</p>
              </div>
              <div className="p-6 border border-neutral-800 rounded-2xl bg-neutral-900">
                <h3 className="text-neutral-400 text-sm font-medium mb-2">Average Scores</h3>
                <div className="flex justify-between items-end mt-2">
                  <div className="text-center">
                    <div className="text-xl font-bold text-emerald-400">{analytics.averageScoresAcrossAllInterviews.clarity}</div>
                    <div className="text-xs text-neutral-500">Clarity</div>
                  </div>
                  <div className="text-center">
                    <div className="text-xl font-bold text-blue-400">{analytics.averageScoresAcrossAllInterviews.depth}</div>
                    <div className="text-xs text-neutral-500">Depth</div>
                  </div>
                  <div className="text-center">
                    <div className="text-xl font-bold text-purple-400">{analytics.averageScoresAcrossAllInterviews.relevance}</div>
                    <div className="text-xs text-neutral-500">Relevance</div>
                  </div>
                </div>
              </div>
              <div className="p-6 border border-neutral-800 rounded-2xl bg-neutral-900 overflow-hidden">
                <h3 className="text-neutral-400 text-sm font-medium mb-2">Common Weak Topics</h3>
                {analytics.mostCommonWeakTopics?.length > 0 ? (
                  <ul className="text-sm space-y-2 mt-2">
                    {analytics.mostCommonWeakTopics.map((t: any, i: number) => (
                      <li key={i} className="flex justify-between items-center">
                        <span className="truncate pr-2 text-neutral-300">{t.topic}</span>
                        <span className="text-red-400 font-medium shrink-0">{t.averageDepthScore}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-neutral-500 mt-2 italic">Not enough data yet</p>
                )}
              </div>
            </div>
          </section>
        )}

        <section className="space-y-6">
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <Clock className="w-5 h-5 text-emerald-500" />
            Recent Sessions
          </h2>
          
          {isLoading ? (
            <div className="flex justify-center items-center py-20">
              <Loader2 className="w-8 h-8 animate-spin text-emerald-500" />
            </div>
          ) : pastInterviews.length === 0 ? (
            <div className="p-8 border border-neutral-800 rounded-2xl bg-neutral-900/50 flex flex-col items-center justify-center text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-neutral-800 flex items-center justify-center">
                <FileText className="w-8 h-8 text-neutral-500" />
              </div>
              <div>
                <h3 className="font-medium text-lg">No interviews yet</h3>
                <p className="text-neutral-400">Start a new session to see your progress and feedback here.</p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {pastInterviews.map((interview: any) => {
                const isCompleted = interview.status === 'COMPLETED';
                const isAbandoned = interview.status === 'ABANDONED';
                
                const CardContent = (
                  <div className={`p-6 border border-neutral-800 rounded-2xl bg-neutral-900 transition-colors group h-full flex flex-col ${isCompleted ? 'hover:border-emerald-500/50 cursor-pointer' : isAbandoned ? 'hover:border-neutral-700 cursor-pointer' : 'opacity-75'}`}>
                    <div className="flex justify-between items-start mb-4">
                      <span className={`px-3 py-1 text-sm font-medium rounded-full ${isCompleted ? 'bg-emerald-500/10 text-emerald-400' : isAbandoned ? 'bg-neutral-800 text-neutral-400' : 'bg-neutral-500/10 text-neutral-400'}`}>
                        {interview.type}
                      </span>
                      <span className="text-sm text-neutral-500">
                        {new Date(interview.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <h3 className={`font-semibold mb-2 transition-colors ${isCompleted ? 'group-hover:text-emerald-400' : 'text-neutral-300'}`}>
                      {isCompleted ? 'View Feedback Report' : isAbandoned ? 'Abandoned Session' : 'Incomplete Session'}
                    </h3>
                    <p className="text-sm text-neutral-400 mt-auto mb-3">
                      Status: {interview.status}
                    </p>
                    {(isCompleted || isAbandoned) && (
                      <Link href={`/interviews/${interview.id}/metrics`} className="text-emerald-500 text-sm font-medium hover:underline inline-flex items-center">
                        View Metrics <span className="ml-1">→</span>
                      </Link>
                    )}
                  </div>
                );

                return (
                  <div key={interview.id}>
                    {CardContent}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
