// Server-side access only.
import prisma from '../prisma';
import { ResumeError } from './errors';
import { resumeProfileSchema } from './profile-schema';

export async function getActiveProfile(interviewId: string, ownerId: string) {
  const where = { interviewId, interview: { userId: ownerId, mode: 'RESUME_TEXT' as const } };
  const profile = await prisma.resumeProfile.findUnique({ where });
  if (!profile) throw new ResumeError('EXPIRED_OR_MISSING');

  const now = new Date();
  if (profile.expiresAt <= now) {
    await prisma.resumeProfile.deleteMany({ where: { ...where, expiresAt: { lte: now } } });
    throw new ResumeError('EXPIRED_OR_MISSING');
  }

  const extracted = resumeProfileSchema.safeParse(profile.extractedJson);
  if (!extracted.success) throw new ResumeError('EXTRACTION_FAILED');
  return { ...profile, extractedJson: extracted.data };
}
