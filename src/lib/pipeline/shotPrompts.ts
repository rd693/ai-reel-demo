import { callJsonLlm } from "../ai/jsonLlm";

/**
 * One picture per shot, written from what is being said during that shot.
 *
 * The script model writes a prompt per narration beat, and the shot planner
 * splits a beat into as many as four shots. Those shots used to share the beat's
 * prompt with only a framing phrase changed, so a 23-shot reel held about seven
 * pictures, each drawn up to four times. Worse, every prompt opened with the
 * reel's subject, so a shot of an empty courtyard still asked for the hero.
 *
 * Runs after the voiceover because that is when shots exist. One call covers the
 * whole reel, so the model can see what it has already shown and vary it.
 */

export type ShotBrief = {
    narrationText?: string;
    shotType?: string;
    visualPrompt?: string;
};

export type ShotPromptInput = {
    title: string;
    niche: string;
    script: string;
    shots: ShotBrief[];
    /** Series and per-reel look, added to every prompt. The art style itself is added by imageGen. */
    styleSuffix?: string;
};

/** The shot's own words: subject, action, framing. The cast sheet is added after. */
const MAX_PROMPT_CHARS = 350;

/** Characters a single shot may carry descriptions for; more crowds the prompt. */
const MAX_CAST_PER_SHOT = 3;

/** Longest a cast description may be, so three of them still fit a prompt. */
const MAX_LOOK_CHARS = 220;

/**
 * One recurring person or group, described once for the whole reel.
 *
 * The storyboard used to be asked to "describe them with the same words each
 * time", and it did not: across one reel the same Indian soldiers wore olive
 * turbans, then green berets, then a red turban. The description is now written
 * once and attached to each shot by code, so every shot gets identical wording.
 */
export type CastMember = {
    id: string;
    /** Who this is, for logs: "Indian commander", "Pakistani tank crew". */
    name: string;
    /** Exact appearance: age, build, face, uniform, headgear, colours, insignia. */
    look: string;
    /** How they carry themselves, so posture and manner stay the same too. */
    bearing: string;
};

const SYSTEM_PROMPT = `You are the storyboard artist for a short narrated video. You are given the script and the list of shots, each with the words spoken during it. Write one image prompt per shot, for an image model that reads English.

SHOW WHAT IS BEING SAID
Each picture illustrates that shot's words, not the video's topic in general. If the narrator mentions a letter, show the letter. If they mention a river crossing, show the river. Dates and numbers become something visible: a crowd, a map on a table, a season.

THE FIRST SHOT DECIDES WHETHER ANYONE WATCHES
Shot 0 is seen for about a second before the viewer swipes or stays. Show the most recognisable thing named in the title — the fort, the battlefield, the ruler — with the conflict or the strangeness already visible. Never open on generic scenery, an empty sea or a stock ship.

NO TWO SHOTS ALIKE
- Never repeat the same combination of subject, place and action. Treat the shots as a story moving forward.
- The main figure appears in at most four shots out of ten. The rest show other people, objects, places, weather, animals, documents, tools, aftermath.
- Vary setting, time of day and scale across the reel. Avoid the same stormy sky and dusty field in shot after shot.
- Use the suggested framing unless the moment clearly needs another.

CAST SHEET — ONE LOOK PER CHARACTER, FOR THE WHOLE VIDEO
Before writing shots, list every person or group who appears more than once, including groups such as "Indian infantry" or "Pakistani tank crew". For each, fix ONE look and keep it for the entire video:
- look: adult age, build, face and hair, exact uniform or clothing with colours, ONE headgear with its colour, insignia or weapon. Historically grounded for the period and region. Members of one unit dress identically: if Indian soldiers wear olive steel helmets, every Indian soldier in every shot wears an olive steel helmet. Never mix turbans, berets and caps within a group unless the script says so. Under 35 words.
- bearing: how they carry themselves, e.g. "upright, calm, deliberate gestures" or "hunched, exhausted, wary". Under 15 words.
Image models do not know names, so this sheet is the character's identity.

In each shot prompt, refer to cast members only by role ("the commander", "two Indian soldiers") and list their ids in that shot's "cast". Do NOT describe their clothing, headgear or face in the shot prompt: the sheet's exact wording is attached automatically, and a second description would contradict it. Describe only what they are doing, where, and which way they face.

PEOPLE ARE ADULTS
Every person is a grown adult unless the narration explicitly speaks of a child. Image models read rank and role words as age, so never write "junior", "young", "youth", "cadet" or "boy" for an adult; write the rank and an adult age instead ("a lower-ranking soldier in his late twenties"). Show a child only when the words spoken in that shot are about one.

PHYSICAL LOGIC
Image models get direction and anatomy wrong unless told exactly. Write every spatial relationship out:
- A rider sits astride, facing the same way the animal is walking. Say both: "seen from the side, elephant walking to the left, rider seated on its back also facing left". Show animals with riders from the side or three-quarter view, never head-on or from behind.
- Say which way people are facing, and what they are looking at.
- Show one clear action per picture, and no more than two or three figures in the foreground. Keep crowds distant and simple.
- Avoid hands gripping small objects, interlocked figures, and anything requiring lettering or readable text.

FORMAT
30 to 55 words per prompt, in plain descriptive sentences. Lead with the subject and action. State no art style, it is added separately. State only what should be in the picture, never what should be absent.

Return ONLY valid JSON.`;

function buildUserPrompt(input: ShotPromptInput): string {
    const shots = input.shots
        .map((shot, i) => `${i}. [${shot.shotType ?? "medium"}] ${shot.narrationText ?? ""}`)
        .join("\n");

    return `VIDEO
Title: ${input.title}
Niche: ${input.niche}

FULL SCRIPT
${input.script}

SHOTS (index, suggested framing, words spoken)
${shots}

Return the cast sheet, then one prompt for each of the ${input.shots.length} shots:
{
  "cast": [ { "id": "commander", "name": "Indian commander", "look": "...", "bearing": "..." } ],
  "shots": [ { "index": 0, "prompt": "...", "cast": ["commander"] } ]
}`;
}

/** Keeps only what an image model can use, or null if nothing usable is left. */
export function cleanShotPrompt(raw: unknown, styleSuffix?: string): string | null {
    if (typeof raw !== "string") return null;
    const text = raw
        // Devanagari reaches the generator as noise, not as an instruction.
        .replace(/[ऀ-ॿ]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (text.length < 20) return null;

    const capped = text.length > MAX_PROMPT_CHARS ? text.slice(0, text.lastIndexOf(" ", MAX_PROMPT_CHARS)) : text;
    return styleSuffix ? `${capped}, ${styleSuffix}` : capped;
}

/** The cast sheet from a model's answer, with anything unusable dropped. */
export function parseCast(raw: unknown): CastMember[] {
    const rows = (raw as { cast?: unknown[] })?.cast;
    if (!Array.isArray(rows)) return [];

    const cast: CastMember[] = [];
    const ids = new Set<string>();
    for (const row of rows) {
        const r = (row ?? {}) as Record<string, unknown>;
        const id = String(r.id ?? "").trim();
        const look = cleanText(r.look);
        if (!id || !look || ids.has(id)) continue;
        ids.add(id);
        cast.push({
            id,
            name: String(r.name ?? id).trim(),
            look: look.slice(0, MAX_LOOK_CHARS),
            bearing: cleanText(r.bearing).slice(0, 100),
        });
    }
    return cast;
}

function cleanText(value: unknown): string {
    return typeof value === "string"
        ? value
              .replace(/[ऀ-ॿ]+/g, " ")
              .replace(/\s+/g, " ")
              .trim()
              .replace(/[.,;\s]+$/, "")
        : "";
}

/** The exact words that describe these cast members, the same in every shot. */
export function castClause(members: CastMember[]): string {
    return members.map((m) => `${m.name}: ${m.look}${m.bearing ? `; ${m.bearing}` : ""}`).join(". ");
}

/**
 * Applies a model's answer to the shot list. A shot the model skipped, garbled
 * or duplicated keeps the prompt it had, so one bad row costs one weaker picture
 * rather than the reel.
 */
export function applyShotPrompts<T extends ShotBrief>(shots: T[], raw: unknown, styleSuffix?: string): T[] {
    const rows = (raw as { shots?: unknown[] })?.shots;
    if (!Array.isArray(rows)) throw new Error("Storyboard answer had no shots array");

    const byIndex = new Map<number, unknown>();
    for (const row of rows) {
        const { index, prompt } = (row ?? {}) as { index?: unknown; prompt?: unknown };
        if (typeof index === "number") byIndex.set(index, prompt);
    }

    const cast = parseCast(raw);
    const castById = new Map(cast.map((m) => [m.id, m]));
    const castFor = new Map<number, CastMember[]>();
    for (const row of rows) {
        const { index, cast: ids } = (row ?? {}) as { index?: unknown; cast?: unknown };
        if (typeof index !== "number" || !Array.isArray(ids)) continue;
        const members = [...new Set(ids.map(String))]
            .map((id) => castById.get(id))
            .filter((m): m is CastMember => !!m)
            .slice(0, MAX_CAST_PER_SHOT);
        castFor.set(index, members);
    }

    const seen = new Set<string>();
    return shots.map((shot, i) => {
        const own = cleanShotPrompt(byIndex.get(i));
        if (!own || seen.has(own)) return shot;
        seen.add(own);
        const members = castFor.get(i) ?? [];
        const prompt = [
            members.length ? own.replace(/[.\s]+$/, "") : own,
            members.length ? castClause(members) : "",
            styleSuffix ?? "",
        ]
            .filter(Boolean)
            .join(members.length ? ". " : ", ");
        return { ...shot, visualPrompt: prompt };
    });
}

export async function writeShotPrompts<T extends ShotBrief>(input: ShotPromptInput & { shots: T[] }): Promise<T[]> {
    const { data } = await callJsonLlm<unknown>({
        system: SYSTEM_PROMPT,
        user: buildUserPrompt(input),
        temperature: 0.8,
        label: "shot prompts",
    });
    const cast = parseCast(data);
    if (cast.length) {
        console.log(`[storyboard] cast: ${cast.map((m) => `${m.name} (${m.look.slice(0, 60)}…)`).join("; ")}`);
    }
    return applyShotPrompts(input.shots, data, input.styleSuffix);
}
