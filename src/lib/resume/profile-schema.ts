import { z } from 'zod';

const text = (max: number) => z.string().trim().min(1).max(max);
const kind = z.enum(['project', 'skill', 'experience']);
const projectFacts = {
  name: text(80),
  techStack: z.array(text(40)).max(8),
  candidateRole: text(120).nullable(),
};
const topicFacts = { label: text(80), kind, angle: text(160) };

export const extractedProfileSchema = z.strictObject({
  resumeProjects: z.array(z.strictObject({ ...projectFacts, claimedOutcomes: z.array(text(160)).max(4) })).max(4),
  resumeTopics: z.array(z.strictObject({
    ...topicFacts,
    projectRef: z.number().int().min(1).max(4).nullable(),
  })).min(4).max(6),
}).refine(({ resumeProjects, resumeTopics }) => resumeTopics.every(({ projectRef }) =>
  projectRef === null || projectRef <= resumeProjects.length
), { path: ['resumeTopics'], message: 'Invalid project reference' });

export const resumeProfileSchema = z.strictObject({
  version: z.literal(1),
  resumeProjects: z.array(z.strictObject({
    ...projectFacts,
    id: z.uuid(),
    claimedOutcomes: z.array(z.strictObject({ id: z.uuid(), summary: text(160) })).max(4),
  })).max(4),
  resumeTopics: z.array(z.strictObject({
    ...topicFacts,
    id: z.uuid(),
    projectId: z.uuid().optional(),
  })).min(4).max(6),
}).superRefine(({ resumeProjects, resumeTopics }, ctx) => {
  const projectIds = new Set(resumeProjects.map(({ id }) => id));
  const ids = [...resumeProjects.flatMap(({ id, claimedOutcomes }) => [id, ...claimedOutcomes.map((claim) => claim.id)]),
    ...resumeTopics.map(({ id }) => id)];
  if (new Set(ids).size !== ids.length ||
    new Set(resumeTopics.map(({ label }) => topicKey(label))).size !== resumeTopics.length ||
    resumeTopics.some(({ projectId }) => projectId !== undefined && !projectIds.has(projectId))) {
    ctx.addIssue({ code: 'custom', message: 'Invalid or duplicate profile references' });
  }
});

export type ResumeProfile = z.infer<typeof resumeProfileSchema>;

export function topicKey(label: string): string {
  return label.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
}
