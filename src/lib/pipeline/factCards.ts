import { callJsonLlm } from "../ai/jsonLlm";
import type { TranscriptWord } from "../audio/transcribe";
import { MUSIC_MOODS, type MusicMood } from "./variety";

/**
 * What the reel shows on screen beyond the narration: where and when it
 * happened, one fact worth pausing on, and what the telling is based on.
 *
 * This is the part of a reel that is plainly more than a voice over pictures.
 * A reviewer deciding whether a channel adds anything sees a located place, a
 * date and a cited source; a viewer gets something to screenshot.
 *
 * Accuracy matters more than coverage here, so every field is optional and the
 * writer is told to leave out anything it is not sure of. A wrong source on
 * screen is worse than none. The reel page shows these cards so a person can
 * correct or remove them before export.
 */

export type FactCards = {
    place?: { name: string; region?: string; lat?: number; lon?: number };
    when?: string;
    fact?: { text: string; atMs: number };
    source?: string;
    /** Picks the background track; see moodMusic.ts. */
    mood?: MusicMood;
    generatedAt: string;
    provider: string;
};

const SYSTEM_PROMPT = `You add the on-screen fact cards to a short history video. You are given its title and narration. Return:

- place: where the story happens. name = the specific place as viewers know it, region = the modern state/province and country. lat/lon = its approximate coordinates in decimal degrees. Write name and region in the channel language and its own script.
- when: the year or date of the story, short, as it should appear on screen (e.g. "1661" or "मई 1545"). Digits, not words.
- fact: ONE short, concrete, well-established fact that deepens the story — a figure, a distance, a duration, a detail the narration does not dwell on. Under 70 characters, channel language. Must be consistent with the narration and true.
- anchor: two to four consecutive words copied exactly from the narration, at the moment the fact should appear.
- source: the standard published work or primary record a reader could check this story in — author and title, e.g. "Jadunath Sarkar, Shivaji and His Times". Only a real work you are confident exists and covers this. If unsure, return null.
- mood: the feeling of the story for its background music, exactly one of: ${MUSIC_MOODS.join(", ")}.

Leave any field null rather than guess. Return ONLY valid JSON.`;

function cleanText(value: unknown, max: number): string | undefined {
    if (typeof value !== "string") return undefined;
    const text = value.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
    return text && text.toLowerCase() !== "null" ? text.slice(0, max) : undefined;
}

function coordinate(value: unknown, limit: number): number | undefined {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) && Math.abs(n) <= limit ? Math.round(n * 100) / 100 : undefined;
}

function bare(word: string): string {
    return word.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
}

/**
 * When the anchor phrase is spoken, in ms. Falls back to 45% of the reel,
 * which lands mid-story, away from the opening card and the closing source.
 */
export function anchorTime(anchor: string | undefined, words: TranscriptWord[], durationMs: number): number {
    const fallback = Math.round(durationMs * 0.45);
    const target = (anchor ?? "").split(/\s+/).map(bare).filter(Boolean);
    if (!target.length || !words.length) return fallback;

    const spoken = words.map((w) => bare(w.word));
    for (let i = 0; i < spoken.length; i++) {
        if (target.every((t, k) => spoken[i + k] === t)) {
            const ms = Math.round(words[i].start * 1000);
            // Too close to either end would collide with the other cards.
            return ms > 4500 && ms < durationMs - 6000 ? ms : fallback;
        }
    }
    return fallback;
}

export function toFactCards(
    raw: Record<string, unknown>,
    words: TranscriptWord[],
    durationMs: number,
    provider: string,
): FactCards {
    const place = (raw.place ?? {}) as Record<string, unknown>;
    const placeName = cleanText(place.name, 60);
    const factText = cleanText(raw.fact, 90);
    const mood = typeof raw.mood === "string" && (MUSIC_MOODS as readonly string[]).includes(raw.mood) ? (raw.mood as MusicMood) : undefined;

    return {
        place: placeName
            ? {
                  name: placeName,
                  region: cleanText(place.region, 60),
                  lat: coordinate(place.lat, 90),
                  lon: coordinate(place.lon, 180),
              }
            : undefined,
        when: cleanText(raw.when, 30),
        fact: factText ? { text: factText, atMs: anchorTime(cleanText(raw.anchor, 80), words, durationMs) } : undefined,
        source: cleanText(raw.source, 110),
        mood,
        generatedAt: new Date().toISOString(),
        provider,
    };
}

export async function writeFactCards(input: {
    title: string;
    script: string;
    language: string;
    words: TranscriptWord[];
    durationMs: number;
}): Promise<FactCards> {
    const { data, provider } = await callJsonLlm<Record<string, unknown>>({
        system: SYSTEM_PROMPT,
        user: `Channel language: ${input.language}
Title: ${input.title}

Narration:
${input.script}

Return:
{ "place": { "name": "", "region": "", "lat": 0, "lon": 0 }, "when": "", "fact": "", "anchor": "", "source": null, "mood": "" }`,
        temperature: 0.2,
        label: "fact cards",
    });
    return toFactCards(data ?? {}, input.words, input.durationMs, provider);
}

export function parseFactCards(raw: string | null | undefined): FactCards | null {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? (parsed as FactCards) : null;
    } catch {
        return null;
    }
}
