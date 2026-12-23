import { expect, it, vi } from 'vitest';
import { extractProfile } from './extract-profile';
import { extractedProfileSchema, resumeProfileSchema } from './profile-schema';

const source = {
  resumeProjects: [{ name: 'Cache project', techStack: ['TypeScript'], candidateRole: 'Developer', claimedOutcomes: ['Fewer repeat reads'] }],
  resumeTopics: ['Cache', 'Queues', 'Metrics', 'Testing'].map((label) => ({
    label, kind: 'project', projectRef: 1, angle: 'Explain one decision',
  })),
};

it.each([
  { ...source, extra: true },
  { ...source, resumeProjects: [{ ...source.resumeProjects[0], name: 'x'.repeat(81) }] },
  { ...source, resumeTopics: source.resumeTopics.map((topic) => ({ ...topic, projectRef: 2 })) },
  { ...source, resumeTopics: source.resumeTopics.slice(0, 3) },
])('rejects invalid model output %#', (value) => {
  expect(extractedProfileSchema.safeParse(value).success).toBe(false);
});

it('accepts valid output, resolves references and rejects duplicate IDs', async () => {
  const model = vi.fn().mockResolvedValueOnce('{}').mockResolvedValue(JSON.stringify(source));
  const profile = await extractProfile('Built a cache.', model);
  expect(model).toHaveBeenCalledTimes(2);
  expect(resumeProfileSchema.safeParse(profile).success).toBe(true);
  expect(profile.resumeTopics[0].projectId).toBe(profile.resumeProjects[0].id);
  profile.resumeTopics[1].id = profile.resumeTopics[0].id;
  expect(resumeProfileSchema.safeParse(profile).success).toBe(false);
});

it.each(['ada@example.test', '+1 (415) 555-0105', 'https://github.com/example'])('rejects contact details in model output: %s', async (contact) => {
  const value = { ...source, resumeTopics: source.resumeTopics.map((topic) => ({ ...topic, angle: contact })) };
  await expect(extractProfile('Built a cache.', async () => JSON.stringify(value))).rejects.toMatchObject({ code: 'EXTRACTION_FAILED' });
});
