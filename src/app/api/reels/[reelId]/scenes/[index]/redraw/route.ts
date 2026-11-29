import { NextResponse } from "next/server";

import { prisma } from "@/lib/db/client";
import { generateImage } from "@/lib/visuals/imageGen";
import { persistMedia } from "@/lib/media/persistDataUrl";
import { reviewImage } from "@/lib/visuals/reviewImage";
import { looksGenerated } from "@/lib/pipeline/generateReel";
import { resolveDeck } from "@/compositions/cards/deck";

type Params = { params: Promise<{ reelId: string; index: string }> };

/** Draws per click: the first, plus redraws when the review rejects one. */
const MAX_ATTEMPTS = 3;

/**
 * Draws a new picture for one shot.
 *
 * "Regenerate" used to send the reel's seed for that shot, which is fixed, so
 * the same prompt came back as the same picture: clicking it on a shot with
 * an extra arm returned the extra arm. It also stored the generator's own URL,
 * which expires. Here every click draws with a fresh seed, the picture is
 * copied to local disk, and it goes through the same review the pipeline
 * uses, redrawing with the reviewer's fix when it finds a physical mistake.
 */
export async function POST(req: Request, { params }: Params) {
    const { reelId, index: rawIndex } = await params;
    const index = Number(rawIndex);

    try {
        const body = await req.json().catch(() => ({}));
        const reel = await prisma.reel.findUnique({ where: { id: reelId }, include: { series: true } });
        if (!reel) return NextResponse.json({ error: "Reel not found" }, { status: 404 });

        const scene = await prisma.scene.findUnique({ where: { reelId_index: { reelId, index } } });
        if (!scene) return NextResponse.json({ error: "Scene not found" }, { status: 404 });

        // The page may hold an edited prompt that is not saved yet.
        const prompt = String(body.prompt ?? scene.visualPrompt ?? "").trim();
        if (!prompt) return NextResponse.json({ error: "This shot has no visual prompt" }, { status: 400 });

        const deckId = reel.deckId ?? reel.series.deckId;
        const style = deckId ? resolveDeck(deckId).imageStyle : (reel.artStyle ?? reel.series.artStyle);
        const usePremium = reel.usePremiumImageStack || reel.series.usePremiumImageStack;

        let accepted: string | null = null;
        let lastDrawn: string | null = null;
        let problems: string[] = [];
        let fix = "";

        for (let attempt = 1; attempt <= MAX_ATTEMPTS && !accepted; attempt++) {
            const url = await generateImage({
                prompt: fix ? `${fix}, ${prompt}` : prompt,
                style,
                seed: Math.floor(Math.random() * 2147483647),
                usePremium,
            });
            const stored = await persistMedia(url, "uploads");
            if (!stored || !(await looksGenerated(stored))) {
                console.warn(`[redraw ${reelId}#${index}] attempt ${attempt} came back blank`);
                continue;
            }
            lastDrawn = stored;

            const review = await reviewImage(stored, prompt);
            if (!review || review.ok) {
                accepted = stored;
                problems = [];
            } else {
                problems = review.problems;
                fix = review.fix;
                console.warn(`[redraw ${reelId}#${index}] attempt ${attempt} rejected: ${problems.join("; ")}`);
            }
        }

        // Every draw rejected: keep the last one anyway, since the user asked
        // for a new picture, and say what is still wrong with it.
        const background = accepted ?? lastDrawn;
        if (!background) {
            return NextResponse.json({ error: "The image provider returned nothing usable. Try again." }, { status: 502 });
        }

        await prisma.scene.update({
            where: { id: scene.id },
            // A new still replaces any clip that was made from the old one.
            data: { backgroundPath: background, backgroundType: "image", visualPrompt: prompt },
        });

        return NextResponse.json({ backgroundUrl: background, problems });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[api/reels/:id/scenes/:index/redraw] failed:", message);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
