CREATE TABLE "service_definitions" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "script" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "intervalSeconds" INTEGER NOT NULL,
    "timeoutSeconds" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "lastHeartbeatAt" TIMESTAMP(3),
    "lastStartedAt" TIMESTAMP(3),
    "lastFinishedAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastResult" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "service_definitions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "service_commands" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'pending',
    CONSTRAINT "service_commands_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "service_runs" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "result" JSONB,
    "error" TEXT,
    CONSTRAINT "service_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "service_commands_status_requestedAt_idx" ON "service_commands"("status", "requestedAt");
CREATE INDEX "service_commands_serviceId_requestedAt_idx" ON "service_commands"("serviceId", "requestedAt");
CREATE INDEX "service_runs_serviceId_startedAt_idx" ON "service_runs"("serviceId", "startedAt");

ALTER TABLE "service_commands" ADD CONSTRAINT "service_commands_serviceId_fkey"
FOREIGN KEY ("serviceId") REFERENCES "service_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "service_runs" ADD CONSTRAINT "service_runs_serviceId_fkey"
FOREIGN KEY ("serviceId") REFERENCES "service_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
