import { NextResponse } from "next/server";

import { prisma } from "@/lib/db/client";
import { reelRepo } from "@/lib/db/reelRepo";
import { generateReel, isGenerating } from "@/lib/pipeline/generateReel";
import { topicOptionsForReel } from "@/lib/pipeline/topicQueue";

type Params = { params: Promise<{ reelId: string }> };

/**
 * Throws away a script waiting for review and writes a new one, with a fresh
 * recipe. Only for reels that have not been voiced yet: after that the
 * script is paid for in audio and images.
 */
export async function POST(_req: Request, { params }: Params) {
    const { reelId } = await params;
    try {
        const reel = await reelRepo.getById(reelId);
        if (!reel) return NextResponse.json({ error: "Reel not found" }, { status: 404 });
        if (reel.voiceoverUrl) {
            return NextResponse.json({ error: "This reel already has a voiceover; its script can no longer be replaced" }, { status: 409 });
        }
        if (isGenerating(reelId)) {
            return NextResponse.json({ error: "Generation is already running for this reel" }, { status: 409 });
        }

        await prisma.$transaction([
            prisma.scene.deleteMany({ where: { reelId } }),
            prisma.reel.update({
                where: { id: reelId },
                data: {
                    script: "",
                    recipe: null,
                    publishCopy: null,
                    scriptApprovedAt: null,
                    generationStatus: "pending",
                    generationError: null,
                },
            }),
        ]);

        void generateReel(reelId, await topicOptionsForReel(reelId));
        return NextResponse.json({ ...(await reelRepo.getById(reelId)) }, { status: 202 });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[api/reels/:id/rewrite-script] failed:", message);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
