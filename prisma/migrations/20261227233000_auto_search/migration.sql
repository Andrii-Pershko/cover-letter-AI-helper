-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "autoSearchDailyAnalysesLimit" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "autoSearchDailyLimit" INTEGER NOT NULL DEFAULT 20,
ADD COLUMN     "autoSearchEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "autoSearchKeywords" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "autoSearchLastRunAt" TIMESTAMP(3),
ADD COLUMN     "autoSearchLastStatus" TEXT,
ADD COLUMN     "autoSearchLocation" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "autoSearchMinMatch" INTEGER NOT NULL DEFAULT 60;

-- CreateTable
CREATE TABLE "JobLead" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'linkedin',
    "externalId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "jobText" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "matchAvg" INTEGER,
    "error" TEXT,
    "analysisId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "analyzedAt" TIMESTAMP(3),

    CONSTRAINT "JobLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchRun" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'linkedin',
    "status" TEXT NOT NULL,
    "message" TEXT,
    "found" INTEGER NOT NULL DEFAULT 0,
    "analyzed" INTEGER NOT NULL DEFAULT 0,
    "recommended" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JobLead_analysisId_key" ON "JobLead"("analysisId");

-- CreateIndex
CREATE INDEX "JobLead_profileId_status_createdAt_idx" ON "JobLead"("profileId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "JobLead_profileId_analyzedAt_idx" ON "JobLead"("profileId", "analyzedAt");

-- CreateIndex
CREATE UNIQUE INDEX "JobLead_profileId_source_externalId_key" ON "JobLead"("profileId", "source", "externalId");

-- CreateIndex
CREATE INDEX "SearchRun_profileId_startedAt_idx" ON "SearchRun"("profileId", "startedAt");

-- AddForeignKey
ALTER TABLE "JobLead" ADD CONSTRAINT "JobLead_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobLead" ADD CONSTRAINT "JobLead_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchRun" ADD CONSTRAINT "SearchRun_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
