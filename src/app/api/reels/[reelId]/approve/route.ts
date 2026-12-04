import { NextResponse } from "next/server";

import { prisma } from "@/lib/db/client";
import { reelRepo } from "@/lib/db/reelRepo";
import { generateReel, isGenerating } from "@/lib/pipeline/generateReel";
import { topicOptionsForReel } from "@/lib/pipeline/topicQueue";
import { resplitScript } from "@/lib/pipeline/resplit";

type Params = { params: Promise<{ reelId: string }> };

/**
 * Approves a script that is waiting for review, with any edits, and carries
 * on making the reel: upload copy, voice, fact cards, images.
 */
export async function POST(req: Request, { params }: Params) {
    const { reelId } = await params;
    try {
        const body = await req.json().catch(() => ({}));
        const reel = await reelRepo.getById(reelId);
        if (!reel) return NextResponse.json({ error: "Reel not found" }, { status: 404 });
        if (reel.generationStatus !== "review") {
            return NextResponse.json({ error: "This reel is not waiting for review" }, { status: 409 });
        }
        if (isGenerating(reelId)) {
            return NextResponse.json({ error: "Generation is already running for this reel" }, { status: 409 });
        }

        const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : reel.businessName;
        const script = typeof body.script === "string" && body.script.trim() ? body.script.trim() : reel.script;
        const edited = script !== reel.script;

        await reelRepo.update(reelId, {
            businessName: title,
            script,
            ...(edited ? { scenes: resplitScript(script, reel.scenes) } : {}),
            scriptApprovedAt: new Date(),
            generationStatus: "pending",
        });

        // Copy written for the old wording would describe the wrong video.
        if (edited || title !== reel.businessName) {
            await prisma.reel.update({ where: { id: reelId }, data: { publishCopy: null } });
        }

        void generateReel(reelId, await topicOptionsForReel(reelId));

        return NextResponse.json({ ...(await reelRepo.getById(reelId)), generationStatus: "pending" }, { status: 202 });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[api/reels/:id/approve] failed:", message);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
