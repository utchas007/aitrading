CREATE TABLE "VerifiedMarketEvent" (
    "id" TEXT NOT NULL,
    "symbol" TEXT,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerifiedMarketEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VerifiedMarketEvent_symbol_firstSeenAt_idx" ON "VerifiedMarketEvent"("symbol", "firstSeenAt");
