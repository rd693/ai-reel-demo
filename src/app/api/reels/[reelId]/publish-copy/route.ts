import { NextResponse } from "next/server";
import type { PublishCopy } from "@/types/series";
import { prisma } from "@/lib/db/client";
import { reelRepo } from "@/lib/db/reelRepo";
import { withSource, writePublishCopy } from "@/lib/pipeline/publishCopy";
import { recentReels } from "@/lib/pipeline/recentReels";
import { performanceSignals } from "@/lib/trends/channelStats";
import { parseRecipe } from "@/lib/pipeline/variety";
import { parseFactCards } from "@/lib/pipeline/factCards";

type Params = { params: Promise<{ reelId: string }> };

/**
 * Writes the reel's upload copy, replacing any it already has.
 *
 * The pipeline writes copy once the script exists; this is for reels made
 * before that, and for a second draft. Awaited rather than backgrounded: it is
 * one model call, and the page is waiting to show the result.
 */
export async function POST(_req: Request, { params }: Params) {
    const { reelId } = await params;

    try {
        const row = await prisma.reel.findUnique({
            where: { id: reelId },
            include: { series: true },
        });
        if (!row) return NextResponse.json({ error: "Reel not found" }, { status: 404 });
        if (!row.script.trim()) {
            return NextResponse.json({ error: "This reel has no script yet" }, { status: 409 });
        }

        // The planned angle is what the title was written to promise.
        const topic = await prisma.topicIdea.findFirst({
            where: { usedReelId: reelId },
            select: { angle: true, subject: true },
        });

        const copy = await writePublishCopy({
            title: row.title,
            script: row.script,
            niche: row.series.niche,
            language: row.language ?? row.series.language,
            artStyle: row.artStyle ?? row.series.artStyle,
            seriesContext: row.series.seriesContext,
            angle: topic?.angle,
            subject: topic?.subject,
            // A recent lookup is reused: tags on a subject do not move in days,
            // and each lookup costs ~200 units of YouTube quota.
            discovered: recentDiscovery(row.publishCopy),
            variety: row.series.varyReels ? await varietyFor(row.seriesId, reelId, row.recipe) : undefined,
        });
        const language = row.language ?? row.series.language;
        const withCards = withSource(copy, parseFactCards(row.factCards)?.source, language);

        await reelRepo.update(reelId, { publishCopy: withCards });
        return NextResponse.json(withCards);
    } catch (error) {
        console.error("[api/reels/:id/publish-copy] failed:", error);
        const message = error instanceof Error ? error.message : "Failed to write upload copy";
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

async function varietyFor(seriesId: string, reelId: string, recipe: string | null) {
    const recent = await recentReels(seriesId, reelId);
    return {
        titleShape: parseRecipe(recipe)?.titleShape,
        winningTitles: (await performanceSignals(seriesId)).winners,
        recentTitles: recent.map((r) => r.youtubeTitle || r.title),
        recentHashtags: recent.map((r) => r.hashtags ?? []),
    };
}

const DISCOVERY_FRESH_MS = 14 * 24 * 60 * 60 * 1000;

/** The stored YouTube lookup if it is recent; undefined means look it up again. */
function recentDiscovery(raw: string | null) {
    const found = parsePublishCopy(raw)?.discovery;
    return found && Date.now() - Date.parse(found.fetchedAt) < DISCOVERY_FRESH_MS ? found : undefined;
}

function parsePublishCopy(raw: string | null): PublishCopy | null {
    if (!raw) return null;
    try {
        return JSON.parse(raw) as PublishCopy;
    } catch {
        return null;
    }
}
