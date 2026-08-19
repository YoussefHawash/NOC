CREATE TABLE "voice_quality_calls" (
    "id" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "voice_quality_calls_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "voice_quality_calls_startedAt_idx" ON "voice_quality_calls"("startedAt");
