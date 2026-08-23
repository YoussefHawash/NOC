CREATE TABLE "collector_snapshots" (
    "namespace" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "data" JSONB NOT NULL,
    CONSTRAINT "collector_snapshots_pkey" PRIMARY KEY ("namespace","subjectId")
);

CREATE TABLE "collector_samples" (
    "id" BIGSERIAL NOT NULL,
    "namespace" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "state" TEXT NOT NULL,
    "latencyMs" INTEGER,
    "metrics" JSONB NOT NULL,
    CONSTRAINT "collector_samples_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "collector_samples_namespace_subjectId_at_idx" ON "collector_samples"("namespace", "subjectId", "at");

CREATE INDEX "collector_samples_namespace_at_idx" ON "collector_samples"("namespace", "at");
