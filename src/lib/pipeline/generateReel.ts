import fs from "fs/promises";
import path from "path";

import { prisma } from "../db/client";
import { reelRepo } from "../db/reelRepo";
import { generateScriptWithAI } from "../ai/llm";
import { generateImage } from "../visuals/imageGen";
import { generateClip, clipProvidersAvailable, stockFootageSuits } from "../visuals/clipGen";
import { synthesizeVoiceover } from "../audio/synthesizeVoiceover";
import { restoreDisplayNumbers, spellHindiNumbersWithMap } from "../audio/hindiNumbers";
import { speakable, speakableDiff } from "../audio/speakable";
import { transcribeAudio } from "../audio/transcribe";
import { persistMedia } from "../media/persistDataUrl";
import { assignSceneTimings, estimateCaptionWords, resolveDurationMs } from "./timing";
import { planShots, summarizeShotPlan } from "./shotPlan";
import { withSource, writePublishCopy } from "./publishCopy";
import { writeShotPrompts } from "./shotPrompts";
import { reviewImage } from "../visuals/reviewImage";
import { isOnline } from "../net/online";
import { PAUSED_NO_INTERNET } from "../scheduler/schedule";
import { assignShotMedia, resolveFormat } from "./format";
import { planCards } from "./planCards";
import { resolveDeck } from "../../compositions/cards/deck";
import {
    captionStyleFor,
    classifyTitle,
    hasNameHead,
    parseRecipe,
    pickRecipe,
    recipeBrief,
    type RecentReel,
    type StoryRecipe,
} from "./variety";
import { checkSimilarity } from "./similarity";
import { recentReels } from "./recentReels";
import { retitle } from "./retitle";
import { writeFactCards } from "./factCards";
import { trackForMood } from "../audio/moodMusic";
import { performanceSignals } from "../trends/channelStats";

// Reported stages, in order. These drive the UI only.
export const STAGES = ["pending", "scripted", "voicing", "visualizing", "completed"] as const;
export type Stage = (typeof STAGES)[number];

// What still needs doing is derived from what is actually saved on the row, not
// from generationStatus. A failed run sets status to "failed", which would
// otherwise erase the fact that the script and voiceover already exist and make
// every retry re-bill the LLM and TTS. Artifacts are the source of truth; the
// status is a label.
type Progress = { hasScript: boolean; hasVoiceover: boolean; missingImages: number };

/**
 * Smallest plausible generated still.
 *
 * A safety-filtered generation is not an error: fal answers 200 with a solid
 * black PNG, ~13.5KB of it, and stored as-is that becomes a black frame with
 * narration playing over it. Real art at this resolution runs 400-600KB. The
 * flag is checked first (see imageGen), but the backup model does not always
 * report one, so size is the backstop — the same reasoning as
 * MIN_VOICEOVER_BYTES, where a silent 251-byte MP3 passed for audio.
 */
const MIN_IMAGE_BYTES = 40_000;

/**
 * Most redraws one reel may spend on images the review rejected. Each costs one
 * more generation, so a reviewer being too strict is a bounded loss.
 */
const MAX_REDRAWS_PER_REEL = 6;

export async function looksGenerated(publicPath: string | undefined): Promise<boolean> {
    if (!publicPath) return false;
    if (!publicPath.startsWith("/")) return true; // still on the generator's host
    try {
        const { size } = await fs.stat(path.join(process.cwd(), "public", publicPath));
        return size >= MIN_IMAGE_BYTES;
    } catch {
        return false;
    }
}

/**
 * Whether a shot still owes an image.
 *
 * On a card reel this is not the same as "has no background": a statement page
 * is type alone and was never meant to have one. Counting those as missing
 * would mark every card reel failed and send every retry back to the image
 * provider for pictures nothing will ever show.
 */
function wantsImage(scene: { backgroundPath?: string | null; visualPrompt?: string | null }): boolean {
    return !scene.backgroundPath && !!scene.visualPrompt?.trim();
}

function inspect(reel: {
    script: string;
    voiceoverPath: string | null;
    actualDurationMs: number | null;
    scenes: { backgroundPath: string | null; visualPrompt: string | null }[];
}): Progress {
    return {
        hasScript: !!reel.script?.trim() && reel.scenes.length > 0,
        hasVoiceover: !!reel.voiceoverPath && !!reel.actualDurationMs,
        missingImages: reel.scenes.filter(wantsImage).length,
    };
}

export type GenerateOptions = {
    niche?: string;
    subject?: string;
    customScript?: string;
    artStyle?: string;
    visualStyleOverride?: string;
    /**
     * Title from the topic queue, when the reel came from a planned topic.
     *
     * It wins over the title the script model invents. The planned one was
     * written against what is being searched for and what is performing in
     * the niche; the script model's is a by-product of writing narration.
     */
    topicTitle?: string;
    /** The turn the planner intended this telling to take. */
    topicAngle?: string;
};

/**
 * Runs a reel from an empty row to a finished set of scenes, saving after every
 * stage. Safe to call again on a failed or half-finished reel.
 *
 * Throws only if the reel cannot be loaded; stage failures are recorded on the
 * row as `failed` with a message, because the caller is a fire-and-forget
 * background task with nobody to catch them.
 */
/**
 * Reels being generated right now, in this process.
 *
 * generationStatus cannot answer "is something running": it records the last
 * stage that finished, so a reel left at "scripted" by a crash is
 * indistinguishable from one mid-flight. Timestamps are no better — any edit
 * bumps updatedAt. This is the only signal that is actually about the run.
 */
const runningReels = new Set<string>();

export function isGenerating(reelId: string): boolean {
    return runningReels.has(reelId);
}

export async function generateReel(reelId: string, options: GenerateOptions = {}): Promise<void> {
    if (runningReels.has(reelId)) {
        console.warn(`[pipeline ${reelId}] already running; ignoring duplicate start`);
        return;
    }
    runningReels.add(reelId);
    try {
        await runPipeline(reelId, options);
    } finally {
        runningReels.delete(reelId);
    }
}

async function runPipeline(reelId: string, options: GenerateOptions): Promise<void> {
    const row = await prisma.reel.findUnique({
        where: { id: reelId },
        include: { series: true, scenes: { orderBy: { index: "asc" } } },
    });
    if (!row) throw new Error(`Reel ${reelId} not found`);

    const series = row.series;
    const language = row.language ?? series.language;
    const artStyle = options.artStyle ?? row.artStyle ?? series.artStyle;
    const usePremium = row.usePremiumImageStack || series.usePremiumImageStack;
    const format = resolveFormat(row.format, series.format);
    // A series without a deck keeps the original full-bleed slideshow.
    const deck = series.deckId ? resolveDeck(series.deckId) : null;

    // ── Recipe: what makes this reel different from the last ones ────────
    // Picked once, before the script, and kept on the reel so a resume and
    // the next reel both see it. A card reel keeps its deck's look, so only
    // the story parts of the recipe apply there.
    const varied = series.varyReels;
    const recent: RecentReel[] = varied ? await recentReels(series.id, reelId) : [];
    // Real YouTube results: which titles and stories this audience watched.
    const performance = varied ? await performanceSignals(series.id).catch(() => ({ winners: [], flops: [] })) : { winners: [], flops: [] };
    let recipe: StoryRecipe | null = parseRecipe(row.recipe);
    // Only for a reel that has no script yet: resuming an older reel must not
    // change the look it was made with.
    if (varied && !recipe && !inspect(row).hasScript) {
        recipe = pickRecipe(recent, { seriesTarget: series.targetDuration || 60 });
        const look = deck ? undefined : captionStyleFor(recipe.captionLook);
        await reelRepo.update(reelId, { recipe, ...(look ? { captionStyle: look } : {}) });
        console.log(
            `[pipeline ${reelId}] recipe — opening ${recipe.opening}, shape ${recipe.shape}, ending ${recipe.ending}, ` +
                `title ${recipe.titleShape}, ${recipe.targetSeconds}s, captions ${recipe.captionLook}, motion ${recipe.motion}`,
        );
    }
    const saveRecipe = async (patch: Partial<StoryRecipe>) => {
        if (!recipe) return;
        recipe = { ...recipe, ...patch };
        await reelRepo.update(reelId, { recipe });
    };
    const targetDuration = recipe?.targetSeconds ?? (series.targetDuration || 60);

    const progress = inspect(row);
    console.log(
        `[pipeline ${reelId}] resuming — script:${progress.hasScript} voice:${progress.hasVoiceover} images missing:${progress.missingImages}`,
    );

    try {
        // ── Stage 1: script ───────────────────────────────────────────────
        if (!progress.hasScript) {
            console.log(`[pipeline ${reelId}] script`);

            // A planned topic is a promise to the viewer: the title was written
            // first and the narration has to pay it off, so both the title and
            // the angle go to the writer as context rather than being applied
            // to the finished script.
            const writeScript = (feedback?: string[]) => {
                const brief =
                    [
                        series.seriesContext,
                        options.topicTitle
                            ? `This reel is titled "${options.topicTitle}" and the narration must deliver exactly that promise.`
                            : null,
                        options.topicAngle ? `Angle to take: ${options.topicAngle}` : null,
                        recipe && !options.customScript ? recipeBrief(recipe, recent, feedback) : null,
                    ]
                        .filter(Boolean)
                        .join("\n\n") || undefined;

                return generateScriptWithAI(
                    options.niche ?? series.niche,
                    language,
                    targetDuration,
                    options.customScript,
                    artStyle,
                    options.subject ?? series.niche,
                    brief,
                    series.visualStylePrompt ?? undefined,
                    options.visualStyleOverride ?? row.visualStyleOverride ?? undefined,
                    usePremium,
                );
            };

            let script = await writeScript();
            let title = options.topicTitle || script.title || series.niche;

            // ── Similarity check, before any money goes on voice and images ──
            // One rewrite at most: it costs a script call, and a second miss
            // is better flagged on the reel page than looped on.
            let similarity = varied ? checkSimilarity({ title, script: script.script }, recent) : null;
            const storyIssues = (r: typeof similarity) => (r?.issues ?? []).filter((i) => !i.includes("titles are also"));
            if (similarity && storyIssues(similarity).length && !options.customScript) {
                console.warn(`[pipeline ${reelId}] script too close to recent reels: ${storyIssues(similarity).join(" | ")} — rewriting`);
                const second = await writeScript(storyIssues(similarity)).catch(() => null);
                if (second?.script) {
                    const recheck = checkSimilarity({ title, script: second.script }, recent);
                    if (storyIssues(recheck).length <= storyIssues(similarity).length) {
                        script = second;
                        similarity = { ...recheck, rewritten: true };
                    }
                }
            }

            // ── Title shape ──────────────────────────────────────────────
            // A planned title keeps its shape when the channel has not used
            // that shape lately; otherwise it is rewritten into the recipe's.
            if (recipe && !options.customScript) {
                const shape = classifyTitle(title);
                const lately = recent.slice(0, 3).map((r) => r.recipe?.titleShape ?? classifyTitle(r.youtubeTitle || r.title));
                const shapeRepeats = lately.includes(shape) && shape !== recipe.titleShape;
                // Every title leads with a name the audience knows; a queued
                // title without one is rewritten even when its shape is fresh.
                if (shapeRepeats || !hasNameHead(title)) {
                    const rewritten = await retitle({
                        title,
                        script: script.script,
                        language,
                        shape: shapeRepeats ? recipe.titleShape : shape,
                        avoid: recent.map((r) => r.youtubeTitle || r.title),
                        winners: performance.winners,
                    }).catch(() => null);
                    if (rewritten) {
                        console.log(`[pipeline ${reelId}] title reshaped: "${title}" → "${rewritten}"`);
                        await saveRecipe({ originalTitle: title });
                        title = rewritten;
                    }
                }
                await saveRecipe({ titleShape: classifyTitle(title) });
                similarity = { ...checkSimilarity({ title, script: script.script }, recent), rewritten: similarity?.rewritten };
            }
            if (similarity) await saveRecipe({ similarity });

            // A caller-supplied script is authoritative; the model may only
            // shape it into scenes, never rewrite the words.
            const finalScript = options.customScript || script.script;
            if (!finalScript) throw new Error("Script generation returned no text");

            await reelRepo.update(reelId, {
                businessName: title,
                script: finalScript,
                artStyle: artStyle as never,
                seed: row.seed ?? Math.floor(Math.random() * 2147483647),
                scenes: script.scenes.map((s, i) => ({
                    id: `${reelId}-${i}`,
                    type: "hook",
                    headline: s.headline,
                    narrationText: s.narrationText,
                    visualPrompt: s.visualPrompt,
                    durationInSeconds: s.durationInSeconds || 3,
                })),
            });
            await reelRepo.setStatus(reelId, "scripted");
        }

        let current = await reelRepo.getById(reelId);
        if (!current) throw new Error("Reel disappeared mid-generation");

        // ── Review: a person reads the script before anything is paid for ──
        if (series.holdForReview && !current.scriptApprovedAt) {
            console.log(`[pipeline ${reelId}] waiting for script approval`);
            await reelRepo.setStatus(reelId, "review");
            return;
        }

        // ── Upload copy: title, description, hashtags, tags ──────────────
        // Needs only the script, so it runs here rather than at the end. It
        // is not a stage the reel waits on: a reel without copy is still a
        // finished video, and the reel page can write the copy later.
        if (!current.publishCopy && current.script?.trim()) {
            try {
                const copy = await writePublishCopy({
                    title: current.businessName,
                    script: current.script,
                    niche: options.niche ?? series.niche,
                    language,
                    artStyle,
                    seriesContext: series.seriesContext,
                    angle: options.topicAngle,
                    subject: options.subject,
                    variety: varied
                        ? {
                              titleShape: recipe?.titleShape,
                              winningTitles: performance.winners,
                              recentTitles: recent.map((r) => r.youtubeTitle || r.title),
                              recentHashtags: recent.map((r) => r.hashtags ?? []),
                          }
                        : undefined,
                });
                await reelRepo.update(reelId, { publishCopy: copy });
                console.log(`[pipeline ${reelId}] upload copy — "${copy.title}"`);
            } catch (error) {
                console.warn(`[pipeline ${reelId}] upload copy skipped:`, error instanceof Error ? error.message : error);
            }
        }

        // ── Stage 2: voiceover ────────────────────────────────────────────

        if (!progress.hasVoiceover) {
            console.log(`[pipeline ${reelId}] voiceover`);

            // Spoken text only — the stored script keeps its punctuation, and
            // captions follow the synthesiser's word timings either way.
            // Hindi numbers are spelled out first: the voice reads digits
            // inside Devanagari in English ("seventeen fifty-seven"). Keyed on
            // the script itself, since the writer switches Indian subjects to
            // Hindi even on an English series.
            const isHindi = /[\u0900-\u097F]/.test(current.script);
            const spelled = isHindi ? spellHindiNumbersWithMap(current.script) : { text: current.script, numbers: [] };
            const spoken = speakable(spelled.text);
            const latin = isHindi ? spoken.match(/[A-Za-z][A-Za-z'-]*/g) : null;
            if (latin?.length) {
                console.warn(`[pipeline ${reelId}] Roman-script words in a Hindi script will be read with an English accent: ${[...new Set(latin)].slice(0, 10).join(", ")}`);
            }
            const diff = speakableDiff(current.script);
            if (diff.changed) {
                console.log(`[pipeline ${reelId}] softened ${diff.pauses} hard pause(s) for speech`);
            }

            const voice = await synthesizeVoiceover(spoken, {
                voiceId: series.voiceId,
                language,
                // Niche and series blurb are what decide whether this wants a
                // narrator, an educator or a social-media read.
                context: [series.niche, series.seriesContext, current.businessName]
                    .filter(Boolean)
                    .join(" "),
            });
            if (!voice) {
                throw new Error("Voice synthesis failed. Check ELEVEN_LABS_API_KEY.");
            }

            await reelRepo.update(reelId, { voiceoverUrl: voice.path });

            // ── Timings, derived from the audio that was just produced ────
            let words = voice.words?.length ? voice.words : undefined;
            let transcriptDuration: number | undefined;

            if (!words) {
                const audio = await fs
                    .readFile(path.join(process.cwd(), "public", voice.path))
                    .catch(() => null);
                if (audio) {
                    const transcript = await transcribeAudio(audio, language);
                    if (transcript?.words.length) {
                        words = transcript.words;
                        transcriptDuration = transcript.duration;
                    }
                }
            }

            // Captions show "1757" where the voice said "सत्रह सौ सत्तावन".
            if (words) words = restoreDisplayNumbers(words, spelled.numbers);

            const durationMs = resolveDurationMs(words, transcriptDuration, targetDuration);
            const captionWords = words ?? estimateCaptionWords(current.script, durationMs);
            const timed = assignSceneTimings(current.scenes, captionWords, durationMs);

            // Beats become shots here, once the real audio length is known.
            // Doing it earlier would cut against an estimate, and the estimate
            // is routinely 30% out.
            // Cards are printed stills, so a card reel never plans motion: a
            // clip inside a page would be a video playing on a sheet of paper.
            const planned = planShots(timed, captionWords);

            // Card reels get their pictures from the card planner below. For the
            // rest, a storyboard failure leaves the planner's prompts, which are
            // repetitive but valid: worth a warning, not worth losing the reel.
            const styleSuffix = [series.visualStylePrompt, options.visualStyleOverride ?? row.visualStyleOverride]
                .filter(Boolean)
                .join(", ");
            const storyboarded = deck
                ? planned
                : await writeShotPrompts({
                      title: current.businessName,
                      niche: options.niche ?? series.niche,
                      script: current.script,
                      shots: planned,
                      styleSuffix: styleSuffix || undefined,
                  }).catch((error) => {
                      console.warn(
                          `[pipeline ${reelId}] shot prompts skipped:`,
                          error instanceof Error ? error.message : error,
                      );
                      return planned;
                  });

            const shots = deck ? storyboarded : assignShotMedia(storyboarded, format);
            const motionCount = shots.filter((s) => s.backgroundType === "video").length;
            console.log(
                `[pipeline ${reelId}] shot plan — ${timed.length} beats → ${summarizeShotPlan(shots)}; ` +
                    `format ${deck ? `cards (${deck.id})` : format}, ${motionCount} motion shot(s)`,
            );

            let laidOut = shots;
            if (deck) {
                const plan = await planCards(
                    shots.map((shot, index) => ({
                        index,
                        narrationText: shot.narrationText ?? shot.headline ?? "",
                        durationInSeconds: shot.durationInSeconds ?? 3,
                    })),
                    deck,
                    options.subject ?? series.niche,
                );
                // The page decides what gets drawn, so the subject replaces the
                // cinematographer's scene prompt entirely. A page with no
                // subject is set in type alone and asks for no image at all.
                laidOut = shots.map((shot, i) => ({
                    ...shot,
                    cardSpec: plan.cards[i],
                    visualPrompt: plan.subjects[i],
                    backgroundType: "image" as const,
                }));
            }

            await reelRepo.update(reelId, {
                actualDuration: durationMs,
                captionWords,
                scenes: laidOut,
                // Recorded on the reel, so the renderer knows which composition
                // prints it without having to go back to the series.
                ...(deck ? { deckId: deck.id } : {}),
            });
            await reelRepo.setStatus(reelId, "voicing");
        }

        // ── Fact cards and music mood ─────────────────────────────────────
        // Need the word timings, so they follow the voiceover. Neither is a
        // stage the reel waits on: a failure leaves a reel without cards.
        current = await reelRepo.getById(reelId);
        if (!current) throw new Error("Reel disappeared mid-generation");
        if (recipe && !deck && !current.factCards && current.captionWords?.length && current.actualDuration) {
            try {
                const cards = await writeFactCards({
                    title: current.businessName,
                    script: current.script,
                    language,
                    words: current.captionWords,
                    durationMs: current.actualDuration,
                });
                await reelRepo.update(reelId, {
                    factCards: cards,
                    ...(current.publishCopy && cards.source
                        ? { publishCopy: withSource(current.publishCopy, cards.source, language) }
                        : {}),
                });
                console.log(
                    `[pipeline ${reelId}] fact cards — ${cards.place?.name ?? "no place"}, ${cards.when ?? "no date"}, ` +
                        `${cards.source ? "source" : "no source"}, mood ${cards.mood ?? "?"}`,
                );

                const music = current.musicSettings ?? (JSON.parse(series.musicSettings) as typeof current.musicSettings);
                if (cards.mood && music && music.enabled !== false) {
                    const track = await trackForMood(
                        cards.mood,
                        recent.map((r) => r.musicTrack ?? "").filter(Boolean),
                    );
                    if (track) {
                        await reelRepo.update(reelId, { musicSettings: { ...music, enabled: true, trackId: track } });
                        await saveRecipe({ mood: cards.mood, musicTrack: track });
                    }
                }
            } catch (error) {
                console.warn(`[pipeline ${reelId}] fact cards skipped:`, error instanceof Error ? error.message : error);
            }
        }

        // ── Stage 3: visuals ──────────────────────────────────────────────
        current = await reelRepo.getById(reelId);
        if (!current) throw new Error("Reel disappeared mid-generation");

        if (current.scenes.some((s) => wantsImage({ backgroundPath: s.backgroundUrl, visualPrompt: s.visualPrompt }))) {
            await reelRepo.setStatus(reelId, "visualizing");

            const seed = current.seed ?? Math.floor(Math.random() * 2147483647);
            const scenes = [...current.scenes];
            let redrawsLeft = MAX_REDRAWS_PER_REEL;

            // Checked once rather than per shot: with no provider configured a
            // motion reel would otherwise make the same futile call 30 times.
            const canAnimate = clipProvidersAvailable(usePremium);
            const motionWanted = scenes.filter((s) => s.backgroundType === "video").length;
            if (motionWanted > 0 && !canAnimate) {
                console.warn(
                    `[pipeline ${reelId}] ${motionWanted} shots want motion but no clip provider is configured ` +
                        `(needs FAL_KEY with the premium stack, or PEXELS_API_KEY/PIXABAY_API_KEY). Rendering stills.`,
                );
            } else if (motionWanted > 0 && !usePremium && !stockFootageSuits(artStyle)) {
                console.warn(
                    `[pipeline ${reelId}] stock footage does not suit the "${artStyle}" style, and the premium ` +
                        `stack is off. Rendering stills.`,
                );
            }

            for (let i = 0; i < scenes.length; i++) {
                // Already-generated scenes are skipped, so a retry only pays for
                // the images that are actually missing.
                if (scenes[i].backgroundUrl) continue;
                // A statement page carries no subject and wants no picture.
                if (deck && !scenes[i].visualPrompt?.trim()) continue;

                const prompt = scenes[i].visualPrompt || scenes[i].narrationText || series.niche;
                console.log(
                    `[pipeline ${reelId}] image ${i + 1}/${scenes.length}` +
                        (scenes[i].backgroundType === "video" ? " (motion shot — still is the source frame)" : ""),
                );

                try {
                    let url = await generateImage({
                        prompt,
                        // A deck draws its own illustrations: one isolated
                        // subject on plain stock, never a scene.
                        style: deck ? deck.imageStyle : artStyle,
                        // Per shot, not per reel. One seed for the whole reel
                        // was meant to hold the look together, but a fixed seed
                        // with a near-identical prompt reproduces the same
                        // composition — which is exactly what splitting a beat
                        // into shots produces. Style consistency comes from the
                        // art-style prompt; the seed only pinned the framing.
                        seed: seed + i,
                        usePremium,
                    });
                    // Copy onto local disk so the reel does not depend on a
                    // third-party host still serving the file at render time.
                    let background = await persistMedia(url, "uploads");
                    let backgroundType = scenes[i].backgroundType;

                    // Leaving a blank on the row would mark the shot finished
                    // and the reel complete. Dropping it means the shot shows
                    // as missing and Resume regenerates just that one.
                    if (!(await looksGenerated(background))) {
                        console.warn(
                            `[pipeline ${reelId}] shot ${i + 1} came back blank (likely a content filter); leaving it unset`,
                        );
                        continue;
                    }

                    // A picture with a rider facing backwards is one redraw from
                    // being fine. The redraw keeps the original if it fails, so a
                    // provider hiccup here never costs a shot that exists.
                    const review = redrawsLeft > 0 && background ? await reviewImage(background, prompt) : null;
                    if (review && !review.ok) {
                        redrawsLeft--;
                        console.warn(
                            `[pipeline ${reelId}] shot ${i + 1} rejected: ${review.problems.join("; ")} — redrawing`,
                        );
                        try {
                            const retryUrl = await generateImage({
                                prompt: review.fix ? `${review.fix}, ${prompt}` : prompt,
                                style: deck ? deck.imageStyle : artStyle,
                                seed: seed + i + 1000,
                                usePremium,
                            });
                            const retried = await persistMedia(retryUrl, "uploads");
                            if (await looksGenerated(retried)) {
                                if (background?.startsWith("/")) {
                                    await fs.unlink(path.join(process.cwd(), "public", background)).catch(() => {});
                                }
                                background = retried;
                                url = retryUrl;
                            }
                        } catch (e) {
                            console.warn(`[pipeline ${reelId}] redraw of shot ${i + 1} failed; keeping the first:`, e);
                        }
                    }

                    // Motion is generated here, while the *generator's* URL is
                    // still in hand. Image-to-video has to fetch the source
                    // frame itself, and by the next line the only copy is a path
                    // under public/ that resolves to nothing from outside this
                    // machine.
                    if (backgroundType === "video" && canAnimate) {
                        const remoteStill = typeof url === "string" && url.startsWith("http") ? url : undefined;
                        const clip = await generateClip({
                            prompt: scenes[i].motionPrompt || prompt,
                            imageUrl: remoteStill,
                            visualPrompt: scenes[i].visualPrompt,
                            durationSeconds: scenes[i].durationInSeconds ?? 3,
                            artStyle,
                            usePremium,
                        });

                        if (clip) {
                            const stored = await persistMedia(clip.url, "uploads");
                            if (stored) {
                                background = stored;
                                console.log(`[pipeline ${reelId}] shot ${i + 1} animated via ${clip.source}`);
                            }
                        } else {
                            // Say so in the data rather than leaving a shot
                            // labelled as footage that is really a still.
                            backgroundType = "image";
                            console.log(`[pipeline ${reelId}] shot ${i + 1} stays a still — no clip produced`);
                        }
                    }

                    scenes[i] = { ...scenes[i], backgroundUrl: background, backgroundType };
                } catch (e) {
                    console.warn(`[pipeline ${reelId}] image ${i + 1} failed:`, e);
                    // Every remaining shot would fail the same way, each one
                    // waiting out the whole provider ladder first.
                    if (!(await isOnline())) {
                        console.warn(`[pipeline ${reelId}] offline; stopping until the connection returns`);
                        break;
                    }
                    continue;
                }

                // Persist per image: an interruption keeps everything so far.
                await reelRepo.update(reelId, { scenes });
            }
        }

        // Final status reflects the artifacts, not how far the loop got. A reel
        // whose image provider failed on every scene is not "completed", and
        // saying so is what lets a retry pick up the missing ones.
        const final = await reelRepo.getById(reelId);
        const stillMissing =
            final?.scenes.filter((s) =>
                wantsImage({ backgroundPath: s.backgroundUrl, visualPrompt: s.visualPrompt }),
            ).length ?? 0;

        if (stillMissing > 0) {
            const message = (await isOnline())
                ? `${stillMissing} of ${final?.scenes.length} scenes have no image. Retry to generate just those.`
                : PAUSED_NO_INTERNET;
            console.warn(`[pipeline ${reelId}] ${message}`);
            await reelRepo.setStatus(reelId, "failed", message);
            return;
        }

        await reelRepo.setStatus(reelId, "completed");
        console.log(`[pipeline ${reelId}] done`);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[pipeline ${reelId}] failed:`, message);
        const stored = (await isOnline()) ? message : PAUSED_NO_INTERNET;
        await reelRepo.setStatus(reelId, "failed", stored).catch(() => {});
    }
}
