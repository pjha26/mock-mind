-- CreateEnum
CREATE TYPE "InterviewMode" AS ENUM ('STANDARD', 'RESUME_TEXT');

-- AlterTable
ALTER TABLE "Interview" ADD COLUMN     "experienceLevel" TEXT,
ADD COLUMN     "jobRole" TEXT,
ADD COLUMN     "mode" "InterviewMode" NOT NULL DEFAULT 'STANDARD';

-- CreateTable
CREATE TABLE "ResumeProfile" (
    "interviewId" TEXT NOT NULL,
    "extractedJson" JSONB NOT NULL,
    "turnState" JSONB,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ResumeProfile_pkey" PRIMARY KEY ("interviewId")
);

-- CreateIndex
CREATE INDEX "ResumeProfile_expiresAt_idx" ON "ResumeProfile"("expiresAt");

-- AddForeignKey
ALTER TABLE "ResumeProfile" ADD CONSTRAINT "ResumeProfile_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;
