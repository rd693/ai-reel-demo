/**
 * Keeps reels in a series from reading as one template filled in again and again.
 *
 * YouTube's "inauthentic content" policy (formerly "repetitious content") is
 * judged across a channel, not one video at a time: reviewers look at the
 * uploads together and ask whether they are mass-produced from a template with
 * little variation. Before this file, the kings series showed exactly that:
 * almost every title was "<place> में <enemy> कैसे …?", almost every script
 * opened with "जब …" and closed on a moral, every reel ran 63-77 s, and all of
 * them shared one music track, one caption style and one hashtag line.
 *
 * So each reel now gets a recipe — opening, story shape, ending, title shape,
 * length, caption look, motion and music mood — picked to differ from the
 * channel's recent reels, and stored on the reel so the next one can avoid it.
 */

import type { Series } from "../../types/series";

export type RecipeOption = { id: string; label: string; instruction: string };

export const OPENINGS: RecipeOption[] = [
    {
        id: "climax",
        label: "Starts at the climax",
        instruction:
            "Open on the single most dramatic instant of the story, mid-action, then step back and show how it came to this.",
    },
    {
        id: "myth",
        label: "Myth, then the record",
        instruction:
            "Open by stating what people commonly believe about this, then turn: the record says something different.",
    },
    {
        id: "question",
        label: "A question to the viewer",
        instruction: "Open with a direct question to the viewer that the story answers by its end.",
    },
    {
        id: "number",
        label: "One hard number",
        instruction:
            "Open on one concrete number — a count, a distance, a span of days — and why it should have made this impossible.",
    },
    {
        id: "object",
        label: "One object",
        instruction:
            "Open on one physical object — a weapon, a letter, a gate, a coin, a map — and let the story unfold from it.",
    },
    {
        id: "witness",
        label: "Through one witness",
        instruction:
            "Open close on one person who was there — a soldier, a messenger, a rival — and tell the first beat through what they see.",
    },
    {
        id: "aftermath",
        label: "The morning after",
        instruction: "Open on the aftermath — what was left when it was over — and then reveal how it happened.",
    },
    {
        id: "stakes",
        label: "What could be lost",
        instruction:
            "Open by stating plainly what would be lost if one decision went wrong, before naming who had to make it.",
    },
];

export const SHAPES: RecipeOption[] = [
    {
        id: "countdown",
        label: "Race against time",
        instruction: "Tell it as a race against time: hours or days running out, each beat closer to the deadline.",
    },
    {
        id: "reversal",
        label: "Reversal",
        instruction: "Build towards the outcome everyone expects, then overturn it about two-thirds of the way in.",
    },
    {
        id: "mystery",
        label: "Mystery",
        instruction: "Pose a puzzle early and hold back the explanation until near the end.",
    },
    {
        id: "duel",
        label: "Duel of minds",
        instruction: "Frame it as two minds against each other: each move answered by a counter-move.",
    },
    {
        id: "single-choice",
        label: "One decision",
        instruction: "Everything turns on one decision. Spend the middle on the moment of deciding and what it cost.",
    },
    {
        id: "ripple",
        label: "Small cause, big effect",
        instruction: "Start from a small event and follow how it grew into something far larger.",
    },
];

/** No "moral" option, on purpose: a lesson line at the end was the commonest repeat. */
export const ENDINGS: RecipeOption[] = [
    {
        id: "irony",
        label: "Irony",
        instruction: "End on an irony — something the people involved never knew, or how it backfired later.",
    },
    {
        id: "open-question",
        label: "Open question",
        instruction: "End on an open question the viewer could answer in the comments.",
    },
    {
        id: "what-next",
        label: "What happened next",
        instruction: "End with one concrete consequence that followed, years or decades later.",
    },
    {
        id: "today",
        label: "Still there today",
        instruction: "End by pointing at something connected to the story that can still be seen or visited today.",
    },
    {
        id: "image",
        label: "A final image",
        instruction: "End on one quiet, specific image. No summary, no lesson.",
    },
    {
        id: "cliffhanger",
        label: "Unresolved",
        instruction: "End on a tension the story leaves unresolved, so the viewer wants to know more.",
    },
];

/**
 * Every title is "<a name the audience already knows>: <hook>". On the kings
 * channel every title that drew 5,000 to 35,000 views has that form —
 * "दौलताबाद किला: …", "रणथंभौर का दर्रा: …" — and the 164-view one opened with
 * a shipbuilder few viewers had heard of. So the head is fixed, and only the
 * hook after the colon takes one of these shapes.
 */
export const TITLE_FORM =
    'Write it as "<NAME>: <HOOK>". NAME is the most famous place, fort, battle, ruler or object in the story — the one this audience already recognises. If the story\'s own hero is obscure, NAME is the famous thing he is tied to, never him. HOOK follows the requested shape.';

export const TITLE_SHAPES: RecipeOption[] = [
    { id: "statement", label: "Statement", instruction: "A flat, surprising statement of fact. Not a question." },
    { id: "number", label: "Number first", instruction: "Lead the hook with one specific number from the story." },
    {
        id: "myth",
        label: "Belief vs fact",
        instruction: "Contrast what people believe with what actually happened.",
    },
    { id: "consequence", label: "Consequence first", instruction: "State the outcome first, then hint at the cause." },
    { id: "why", label: "Why question", instruction: "A 'why' question." },
    { id: "how", label: "How question", instruction: "A 'how' question." },
    {
        id: "question",
        label: "Open question",
        instruction: "A question that is not 'how' or 'why': where, who, what, which.",
    },
];

/** Caption looks a reel can wear. Fonts are left alone: renders use whatever the machine has. */
export const CAPTION_LOOKS: Array<{ id: string; style: Series["captionStyle"] }> = [
    {
        id: "gold-pop-box",
        style: { type: "word", animation: "pop", color: "#FFD700", fontSize: 120, fontFamily: "Inter", boxEnabled: true },
    },
    {
        id: "white-phrase-fade",
        style: {
            type: "phrase",
            animation: "fade",
            color: "#FFFFFF",
            fontSize: 130,
            fontFamily: "Inter",
            boxEnabled: false,
            yOffset: 80,
        },
    },
    {
        id: "amber-word-slide",
        style: { type: "word", animation: "slide", color: "#FFB347", fontSize: 115, fontFamily: "Inter", boxEnabled: false },
    },
    {
        id: "cream-sentence-box",
        style: {
            type: "sentence",
            animation: "fade",
            color: "#F5F0E1",
            fontSize: 150,
            fontFamily: "Inter",
            boxEnabled: true,
            yOffset: 40,
        },
    },
    {
        id: "red-phrase-pop",
        style: { type: "phrase", animation: "pop", color: "#FF5A4E", fontSize: 125, fontFamily: "Inter", boxEnabled: false },
    },
];

/** How the camera and the cuts behave. Read by shotMotion. */
export const MOTION_PROFILES = ["calm", "standard", "brisk"] as const;
export type MotionProfile = (typeof MOTION_PROFILES)[number];

export const MUSIC_MOODS = ["tension", "mystery", "triumph", "grief", "march", "wonder"] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];

export type SimilarityReport = {
    /** 0-1, how close the script came to the closest recent reel. */
    score: number;
    closestTitle?: string;
    issues: string[];
    /** True when a rewrite was asked for because of the issues. */
    rewritten?: boolean;
};

export type StoryRecipe = {
    version: 1;
    opening: string;
    shape: string;
    ending: string;
    titleShape: string;
    targetSeconds: number;
    captionLook: string;
    motion: MotionProfile;
    mood?: MusicMood;
    musicTrack?: string;
    /** Set when the planned title was rewritten into another shape. */
    originalTitle?: string;
    similarity?: SimilarityReport;
    pickedAt: string;
};

/** What the recent reels used, recipe or not. Older reels are read from their title and length. */
export type RecentReel = {
    title: string;
    script: string;
    recipe?: Partial<StoryRecipe> | null;
    durationMs?: number | null;
    captionStyle?: Partial<Series["captionStyle"]> | null;
    musicTrack?: string | null;
    hashtags?: string[];
    youtubeTitle?: string;
};

/** Reels looked back over when picking. */
export const LOOKBACK = 10;

/**
 * The shape of a title, read from its words.
 *
 * Works on Hindi and English, which is what the channels are written in. It is
 * only precise enough to catch a channel leaning on one shape, which is what
 * a reviewer notices.
 */
export function classifyTitle(title: string): string {
    // The shape is the hook's: the part after "<name>:" when there is one.
    const parts = title.trim().split(/\s*[:—–]\s+|\s+-\s+/);
    const t = (parts.length > 1 && parts[0].split(/\s+/).length <= 6 ? parts.slice(1).join(" ") : title).trim();
    if (/कैसे|^how\b|\bhow\b.*\?$/i.test(t)) return "how";
    if (/क्यों|^why\b/i.test(t)) return "why";
    if (/^[\d०-९]/.test(t)) return "number";
    if (/सच|मिथक|असल में|झूठ|\bmyth\b|\bactually\b|\breally\b/i.test(t)) return "myth";
    if (/\?$/.test(t)) return "question";
    return "statement";
}

/** First word of a script, lowercased, punctuation stripped. */
export function firstWord(script: string): string {
    return (script.trim().split(/\s+/)[0] ?? "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
}

/** A seeded generator, so tests can pin the pick. */
export function makeRng(seed = Date.now()): () => number {
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function pick<T>(items: T[], rng: () => number): T {
    return items[Math.floor(rng() * items.length) % items.length];
}

/** Options not used in the last `window` reels; all of them if that leaves nothing. */
function fresh(options: string[], used: (string | undefined)[], window: number): string[] {
    const recent = new Set(used.slice(0, window).filter(Boolean));
    const left = options.filter((o) => !recent.has(o));
    return left.length ? left : options;
}

/**
 * A runtime for this reel, kept away from the last two.
 *
 * Centred on the series target but spread from about 0.6x to 1.45x of it, so
 * a 60 s series makes reels from 35 to 90 s. YouTube Shorts allow up to three
 * minutes; the top is capped at 90 s because past that retention drops off
 * faster than variety helps.
 */
export function pickLength(seriesTarget: number, recentSeconds: number[], rng: () => number): number {
    const base = seriesTarget > 0 ? seriesTarget : 60;
    const steps = [0.6, 0.72, 0.85, 1, 1.15, 1.3, 1.45];
    const candidates = [...new Set(steps.map((f) => Math.min(90, Math.max(30, Math.round((base * f) / 5) * 5))))];
    const lastTwo = recentSeconds.slice(0, 2).filter((s) => s > 0);
    const far = candidates.filter((c) => lastTwo.every((s) => Math.abs(c - s) >= 9));
    return pick(far.length ? far : candidates, rng);
}

/** The caption look a reel's stored style matches, if any. */
export function captionLookOf(style: Partial<Series["captionStyle"]> | null | undefined): string | undefined {
    if (!style) return undefined;
    return CAPTION_LOOKS.find(
        (l) => l.style.type === style.type && l.style.color === style.color && l.style.animation === style.animation,
    )?.id;
}

export function pickRecipe(
    recent: RecentReel[],
    options: { seriesTarget: number; rng?: () => number },
): StoryRecipe {
    const rng = options.rng ?? makeRng();
    const used = <K extends keyof StoryRecipe>(key: K) => recent.map((r) => r.recipe?.[key] as string | undefined);

    // Titles are read from what was actually published, so reels made before
    // recipes existed still count.
    const titleShapes = recent.map((r) => r.recipe?.titleShape ?? classifyTitle(r.youtubeTitle || r.title));
    const looks = recent.map((r) => r.recipe?.captionLook ?? captionLookOf(r.captionStyle));
    const seconds = recent.map((r) => r.recipe?.targetSeconds ?? (r.durationMs ? Math.round(r.durationMs / 1000) : 0));

    // A question title is fine now and then; the problem was every title being one.
    const questionHeavy = titleShapes.slice(0, 5).filter((s) => s === "how" || s === "why" || s === "question").length >= 2;
    const titlePool = fresh(
        TITLE_SHAPES.map((t) => t.id).filter((id) => !questionHeavy || !["how", "why", "question"].includes(id)),
        titleShapes,
        3,
    );

    return {
        version: 1,
        opening: pick(fresh(OPENINGS.map((o) => o.id), used("opening"), 5), rng),
        shape: pick(fresh(SHAPES.map((o) => o.id), used("shape"), 3), rng),
        ending: pick(fresh(ENDINGS.map((o) => o.id), used("ending"), 4), rng),
        titleShape: pick(titlePool, rng),
        targetSeconds: pickLength(options.seriesTarget, seconds, rng),
        captionLook: pick(fresh(CAPTION_LOOKS.map((l) => l.id), looks, 2), rng),
        motion: pick(fresh([...MOTION_PROFILES], used("motion"), 1), rng) as MotionProfile,
        pickedAt: new Date().toISOString(),
    };
}

function optionById(list: RecipeOption[], id: string): RecipeOption | undefined {
    return list.find((o) => o.id === id);
}

/** First words the recent scripts leaned on, which this one must not start with. */
export function overusedOpeners(recent: RecentReel[]): string[] {
    const counts = new Map<string, number>();
    for (const r of recent.slice(0, 6)) {
        const w = firstWord(r.script);
        if (w) counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    // Two of the last six is already a habit; the last reel's opener is never reused.
    const last = recent[0] ? firstWord(recent[0].script) : "";
    return [...counts.entries()].filter(([w, n]) => n >= 2 || w === last).map(([w]) => w);
}

/**
 * Holds whatever opening the recipe picks. The 164-view teak reel opened on
 * "if one plank cracked, British naval supremacy would end" — stakes for the
 * other side, about a name the viewer did not know, over a generic ship. A
 * Short is decided in its first second or two.
 */
export const FIRST_LINE_RULE =
    "FIRST SENTENCE: it must name the famous place, fort, battle or ruler the title leads with, and put the stakes on the side this channel's audience identifies with (on an Indian history channel, the Indian side). Never open on a foreign power's worry or on a person the viewer has not heard of. Someone who has never heard of the subject must understand in five seconds what is at stake and for whom.";

/**
 * The part of the script brief that carries the recipe.
 *
 * Phrased as instructions to the writer. It is appended to the series context,
 * so it reaches every script model the pipeline might fall through to.
 */
export function recipeBrief(recipe: StoryRecipe, recent: RecentReel[], feedback?: string[]): string {
    const opening = optionById(OPENINGS, recipe.opening);
    const shape = optionById(SHAPES, recipe.shape);
    const ending = optionById(ENDINGS, recipe.ending);
    const banned = overusedOpeners(recent);
    const recentOpenings = recent
        .slice(0, 4)
        .map((r) => r.script.split(/[।.!?]/)[0]?.trim())
        .filter(Boolean)
        .map((s) => `"${s!.slice(0, 90)}"`);

    return [
        "STORY RECIPE FOR THIS REEL — chosen so it does not repeat the channel's recent reels. It overrides any general advice about hooks or endings.",
        opening ? `OPENING: ${opening.instruction}` : "",
        FIRST_LINE_RULE,
        shape ? `STORY SHAPE: ${shape.instruction}` : "",
        ending
            ? `ENDING: ${ending.instruction} Never close on a moral, a lesson or a summary sentence ("this proves that…", "history teaches…", "यही साबित करता है…").`
            : "",
        banned.length ? `FIRST WORD: the script must not begin with ${banned.map((w) => `"${w}"`).join(" or ")}.` : "",
        recentOpenings.length
            ? `RECENT OPENING LINES — open differently from all of these:\n${recentOpenings.join("\n")}`
            : "",
        feedback?.length
            ? `A FIRST DRAFT WAS TOO CLOSE TO EARLIER REELS. Fix these:\n- ${feedback.join("\n- ")}`
            : "",
    ]
        .filter(Boolean)
        .join("\n");
}

export function titleShapeInstruction(id: string): string {
    return optionById(TITLE_SHAPES, id)?.instruction ?? "";
}

export function captionStyleFor(lookId: string): Series["captionStyle"] | undefined {
    return CAPTION_LOOKS.find((l) => l.id === lookId)?.style;
}

export function parseRecipe(raw: string | null | undefined): StoryRecipe | null {
    if (!raw) return null;
    try {
        const r = JSON.parse(raw);
        return r && typeof r === "object" && r.version === 1 ? (r as StoryRecipe) : null;
    } catch {
        return null;
    }
}

export function describeRecipe(recipe: StoryRecipe): string {
    const label = (list: RecipeOption[], id: string) => optionById(list, id)?.label ?? id;
    return [
        label(OPENINGS, recipe.opening),
        label(SHAPES, recipe.shape),
        label(ENDINGS, recipe.ending),
        `${label(TITLE_SHAPES, recipe.titleShape)} title`,
        `${recipe.targetSeconds}s`,
        recipe.captionLook,
        `${recipe.motion} motion`,
        recipe.mood ? `${recipe.mood} music` : "",
    ]
        .filter(Boolean)
        .join(" · ");
}

/** Whether a title has the "<known name>: <hook>" form. */
export function hasNameHead(title: string): boolean {
    const m = title.trim().match(/^(.+?)\s*[:—–]\s+\S/);
    return !!m && m[1].split(/\s+/).length <= 6;
}
