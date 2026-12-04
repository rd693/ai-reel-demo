import { classifyTitle, firstWord, type RecentReel, type SimilarityReport } from "./variety";

/**
 * How close a new script sits to the channel's recent reels.
 *
 * Runs right after the script is written, before the voiceover and images
 * are paid for, so a reel that came out as a near-copy of last week's costs
 * one more script call to fix rather than a whole reel.
 *
 * Only cheap text measures, no model: character trigrams for the opening and
 * closing lines (Hindi inflects heavily, so word overlap misses rephrasings),
 * word trigrams for the body, and the first word and title shape for the
 * habits a viewer scrolling the channel actually sees.
 */

/** Above these, a line or script counts as a repeat. Set against the kings series. */
export const OPENING_LIMIT = 0.38;
export const ENDING_LIMIT = 0.38;
export const BODY_LIMIT = 0.08;

/** A closing line that delivers a lesson instead of a story beat. */
const MORAL_ENDING =
    /(साबित|सिखाता|सिखाती|सबक|सीख|यही (है|था) |याद दिलाता|बताता है कि|सर्वोपरि|हमेशा के लिए बदल|proves?|lesson|teaches|reminds us|shows that|the moral)/i;

function last<T>(items: T[]): T | undefined {
    return items[items.length - 1];
}

export function sentences(text: string): string[] {
    return text
        .split(/(?<=[।.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
}

function normalize(text: string): string {
    return text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function charGrams(text: string, n = 3): Set<string> {
    const s = normalize(text).replace(/\s/g, "_");
    const out = new Set<string>();
    for (let i = 0; i + n <= s.length; i++) out.add(s.slice(i, i + n));
    return out;
}

function wordGrams(text: string, n = 3): Set<string> {
    const w = normalize(text).split(" ").filter(Boolean);
    const out = new Set<string>();
    for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
    return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
    if (!a.size || !b.size) return 0;
    let shared = 0;
    for (const x of a) if (b.has(x)) shared++;
    return shared / (a.size + b.size - shared);
}

export function endsOnMoral(script: string): boolean {
    return MORAL_ENDING.test(last(sentences(script)) ?? "");
}

export function checkSimilarity(
    draft: { title: string; script: string },
    recent: RecentReel[],
): SimilarityReport {
    const issues: string[] = [];
    const lines = sentences(draft.script);
    const opening = charGrams(lines[0] ?? "");
    const ending = charGrams(last(lines) ?? "");
    const body = wordGrams(draft.script);

    let score = 0;
    let closestTitle: string | undefined;

    for (const r of recent) {
        const theirs = sentences(r.script);
        if (!theirs.length) continue;
        const o = jaccard(opening, charGrams(theirs[0]));
        const e = jaccard(ending, charGrams(last(theirs) ?? ""));
        const b = jaccard(body, wordGrams(r.script));

        const closeness = Math.max(o / OPENING_LIMIT, e / ENDING_LIMIT, b / BODY_LIMIT) / 2;
        if (closeness > score) {
            score = closeness;
            closestTitle = r.title;
        }
        if (o > OPENING_LIMIT) issues.push(`The opening line reads like the opening of "${r.title}". Open another way.`);
        if (e > ENDING_LIMIT) issues.push(`The closing line reads like the ending of "${r.title}". End another way.`);
        if (b > BODY_LIMIT) issues.push(`Whole passages repeat phrasing from "${r.title}". Retell it in fresh words.`);
    }

    const word = firstWord(draft.script);
    const sameStart = recent.slice(0, 5).filter((r) => firstWord(r.script) === word).length;
    if (word && sameStart >= 2) {
        issues.push(`${sameStart} of the last 5 scripts also start with "${word}". Start with a different word.`);
    }

    if (endsOnMoral(draft.script)) {
        issues.push("The last sentence states a moral or a summary. End on a story beat instead.");
    }

    const shape = classifyTitle(draft.title);
    const lastShapes = recent.slice(0, 2).map((r) => r.recipe?.titleShape ?? classifyTitle(r.youtubeTitle || r.title));
    if (lastShapes.length === 2 && lastShapes.every((s) => s === shape)) {
        issues.push(`The last two titles are also "${shape}" titles.`);
    }

    return { score: Math.min(1, Number(score.toFixed(3))), closestTitle, issues: [...new Set(issues)] };
}
