import { randomInt } from "crypto";

import { generateMusic, listMusicTracks } from "./generateMusic";
import { MUSIC_MOODS, type MusicMood } from "../pipeline/variety";

/**
 * A background track that fits the reel's mood, and is not the last reel's.
 *
 * Every reel in a series used to play the same track, which is one of the
 * plainest signs of a template. Tracks are generated on ElevenLabs the first
 * time a mood is needed (so they belong to the channel and draw no Content ID
 * claim), saved as public/music/mood-<mood>-….mp3, and reused after that. A
 * mood keeps up to TRACKS_PER_MOOD tracks, so two reels of the same mood in a
 * row still differ.
 */

const TRACKS_PER_MOOD = 2;

const MOOD_PROMPTS: Record<MusicMood, string> = {
    tension: "low pulsing strings and taiko drums, rising tension, cinematic underscore",
    mystery: "sparse dark ambient pads, distant bells, slow mysterious underscore",
    triumph: "warm brass and strings, steady heroic build, restrained cinematic underscore",
    grief: "solo cello over soft drones, slow mournful underscore",
    march: "martial snare and low brass ostinato, marching rhythm, cinematic underscore",
    wonder: "shimmering harp and soft choir pads, sense of awe, gentle underscore",
};

/** Tracks that predate moods, and the mood each one fits. */
const LEGACY_MOODS: Record<string, MusicMood> = {
    "slow-cinematic-ambient-underscore-low-wa-mw5web9d": "mystery",
};

export function isMood(value: unknown): value is MusicMood {
    return typeof value === "string" && (MUSIC_MOODS as readonly string[]).includes(value);
}

export async function tracksForMood(mood: MusicMood): Promise<string[]> {
    const all = await listMusicTracks();
    return all.filter((t) => t.id.startsWith(`mood-${mood}-`) || LEGACY_MOODS[t.id] === mood).map((t) => t.id);
}

/**
 * Picks (or makes) a track for this mood, avoiding the ones recent reels used.
 * Returns null when nothing is on disk and generation fails: the caller keeps
 * whatever track the reel already had.
 */
export async function trackForMood(mood: MusicMood, recentTracks: string[]): Promise<string | null> {
    let tracks = await tracksForMood(mood);
    const unused = tracks.filter((t) => !recentTracks.slice(0, 3).includes(t));

    if (!unused.length && tracks.length < TRACKS_PER_MOOD) {
        try {
            const made = await generateMusic(`mood ${mood}, ${MOOD_PROMPTS[mood]}`);
            return made.id;
        } catch (error) {
            console.warn(`[music] could not make a ${mood} track:`, error instanceof Error ? error.message : error);
        }
        tracks = await tracksForMood(mood);
    }

    const pool = unused.length ? unused : tracks.filter((t) => t !== recentTracks[0]);
    const choice = pool.length ? pool : tracks;
    return choice.length ? choice[randomInt(choice.length)] : null;
}
