-- AlterTable
ALTER TABLE "Series" ADD COLUMN "youtubeChannelId" TEXT;
ALTER TABLE "Series" ADD COLUMN "statsSyncedAt" DATETIME;

-- CreateTable
CREATE TABLE "ChannelVideo" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "seriesId" TEXT NOT NULL,
    "videoId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "publishedAt" DATETIME NOT NULL,
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "views" INTEGER NOT NULL DEFAULT 0,
    "likes" INTEGER NOT NULL DEFAULT 0,
    "comments" INTEGER NOT NULL DEFAULT 0,
    "reelId" TEXT,
    "fetchedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChannelVideo_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "Series" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ChannelVideo_seriesId_videoId_key" ON "ChannelVideo"("seriesId", "videoId");
CREATE INDEX "ChannelVideo_reelId_idx" ON "ChannelVideo"("reelId");
