CREATE SCHEMA IF NOT EXISTS "public";

CREATE TABLE "settings_features" (
    "id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "values" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "settings_features_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "branches" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tunnels" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "tunnels_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tunnel_history_buckets" (
    "tunnelId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "upChecks" INTEGER NOT NULL DEFAULT 0,
    "degradedChecks" INTEGER NOT NULL DEFAULT 0,
    "downChecks" INTEGER NOT NULL DEFAULT 0,
    "unknownChecks" INTEGER NOT NULL DEFAULT 0,
    "latencyTotalMs" INTEGER NOT NULL DEFAULT 0,
    "latencyChecks" INTEGER NOT NULL DEFAULT 0,
    "maxLatencyMs" INTEGER,
    CONSTRAINT "tunnel_history_buckets_pkey" PRIMARY KEY ("tunnelId", "startedAt")
);

CREATE TABLE "ucm_appliances" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ucm_appliances_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "snmp_devices" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "snmp_devices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "snmp_mib_modules" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "snmp_mib_modules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "audit_log" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "detail" JSONB,
    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "tunnel_history_buckets_startedAt_idx" ON "tunnel_history_buckets"("startedAt");
CREATE INDEX "audit_log_at_idx" ON "audit_log"("at");
