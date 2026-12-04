import { prisma } from "../db/client";
import { LOOKBACK, parseRecipe, type RecentReel } from "./variety";

function parse<T>(raw: string | null | undefined): T | null {
    if (!raw) return null;
    try {
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

/** The series' latest reels with a script, newest first, as the variety checks read them. */
export async function recentReels(seriesId: string, excludeId?: string): Promise<RecentReel[]> {
    const rows = await prisma.reel.findMany({
        where: { seriesId, script: { not: "" }, ...(excludeId ? { id: { not: excludeId } } : {}) },
        orderBy: { createdAt: "desc" },
        take: LOOKBACK,
        select: {
            title: true,
            script: true,
            recipe: true,
            actualDurationMs: true,
            captionStyle: true,
            musicSettings: true,
            publishCopy: true,
        },
    });

    return rows.map((r) => {
        const copy = parse<{ title?: string; hashtags?: string[] }>(r.publishCopy);
        return {
            title: r.title,
            script: r.script,
            recipe: parseRecipe(r.recipe),
            durationMs: r.actualDurationMs,
            captionStyle: parse(r.captionStyle),
            musicTrack: parse<{ trackId?: string }>(r.musicSettings)?.trackId ?? null,
            hashtags: copy?.hashtags ?? [],
            youtubeTitle: copy?.title,
        };
    });
}
