import { NextResponse } from "next/server";

import { reelRepo } from "@/lib/db/reelRepo";
import { writeFactCards } from "@/lib/pipeline/factCards";
import { withSource } from "@/lib/pipeline/publishCopy";

type Params = { params: Promise<{ reelId: string }> };

/**
 * Writes the on-screen place, date, fact and source cards for a reel that
 * already has its voiceover — for reels made before cards existed, or to try
 * again. Editing or removing a card goes through PATCH /api/reels/:id.
 */
export async function POST(_req: Request, { params }: Params) {
    const { reelId } = await params;
    try {
        const reel = await reelRepo.getById(reelId);
        if (!reel) return NextResponse.json({ error: "Reel not found" }, { status: 404 });
        if (!reel.captionWords?.length || !reel.actualDuration) {
            return NextResponse.json({ error: "Fact cards need the voiceover first" }, { status: 409 });
        }

        const cards = await writeFactCards({
            title: reel.businessName,
            script: reel.script,
            language: reel.language ?? "english",
            words: reel.captionWords,
            durationMs: reel.actualDuration,
        });
        const updated = await reelRepo.update(reelId, {
            factCards: cards,
            ...(reel.publishCopy && cards.source
                ? { publishCopy: withSource(reel.publishCopy, cards.source, reel.language ?? "english") }
                : {}),
        });
        return NextResponse.json(updated);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[api/reels/:id/fact-cards] failed:", message);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
