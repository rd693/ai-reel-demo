import { randomInt } from "crypto";

import { callJsonLlm } from "../ai/jsonLlm";
import type { PublishCopy } from "../../types/series";
import { TITLE_FORM, titleShapeInstruction } from "./variety";
import { discoverTags, tagKey, titleHead, type TagDiscovery } from "../trends/youtubeTags";

/**
 * The words that go around the video: title, description, hashtags, tags.
 *
 * The pipeline used to stop at an MP4, so every upload meant writing these by
 * hand — and the reel title alone is not a YouTube title. It is written to be
 * spoken into the first second, carries no search keywords, and the upload form
 * also wants a description, hashtags, tags and a category.
 *
 * One model call writes the copy; everything YouTube enforces is then enforced
 * here, in code, rather than requested in the prompt. A title over 100
 * characters is rejected by the upload form, and so is a description containing
 * "<" or ">", whatever the model was asked.
 */

export type PublishCopyInput = {
    /** The reel title, from the topic queue or the script model. */
    title: string;
    script: string;
    niche: string;
    language: string;
    artStyle?: string;
    seriesContext?: string | null;
    angle?: string | null;
    /** What recent uploads looked like, so this one does not look the same. */
    variety?: {
        titleShape?: string;
        /** The channel's best titles by real views, as examples of the form. */
        winningTitles?: string[];
        recentTitles?: string[];
        recentHashtags?: string[][];
    };
    /** What the video depicts, in English — the search query for tag discovery. */
    subject?: string | null;
    /**
     * Tags already discovered on YouTube for this reel. Passed on a rewrite so
     * the same lookup is not paid for twice; null means "do not look up".
     */
    discovered?: TagDiscovery | null;
    /** Fixes the description layout, for tests. Picked at random otherwise. */
    layout?: number;
};

/**
 * Description layouts, rotated. One fixed order — hook, summary, names,
 * question, hashtags — on every upload is the kind of sameness a reviewer
 * scrolling a channel notices.
 */
export const DESCRIPTION_LAYOUTS = [
    "1. One hook line under 100 characters (it shows before \"more\").\n2. Two to four sentences on what the video covers, naming its people, places and dates.\n3. The key names once more in English/Roman spelling, on one line.\n4. One question inviting viewers to answer in the comments.",
    "1. Open with the question for the comments.\n2. A short paragraph telling the story's setup without giving away the ending.\n3. One line: \"Names in this video:\" followed by the key names in English/Roman spelling.",
    "1. A single striking fact from the video as the first line.\n2. Three short lines, each one beat of the story (a place, a moment, a turn), no bullets or emoji.\n3. The key names in English/Roman spelling, on one line.\n4. A one-line invitation to share what they knew before watching.",
    "1. Two or three sentences of context a viewer would want after watching: what came before or after the story.\n2. The key names in English/Roman spelling, on one line.\n3. A question that asks the viewer's opinion, not a fact.",
];

/** YouTube's own limits. */
const MAX_TITLE = 100;
const MAX_DESCRIPTION = 5000;
const MAX_TAGS_TOTAL = 500;
const MAX_HASHTAGS = 5;

/**
 * Categories a faceless channel plausibly belongs in, with their API ids.
 * The model picks a name; the id comes from here, never from the model.
 */
const CATEGORIES: Record<string, string> = {
    Education: "27",
    Entertainment: "24",
    "People & Blogs": "22",
    "Film & Animation": "1",
    "Science & Technology": "28",
    "Howto & Style": "26",
    "News & Politics": "25",
    "Travel & Events": "19",
};

const LANGUAGE_CODES: Record<string, string> = {
    english: "en",
    hindi: "hi",
    spanish: "es",
    french: "fr",
    german: "de",
};

/**
 * Styles that can pass for real footage. YouTube asks creators to disclose
 * generated media only when a viewer could mistake it for something real; a
 * watercolour or a LEGO figure does not need it, a photoreal battle does.
 */
const REALISTIC_STYLES = new Set(["realism", "polaroid", "cinematic_3d"]);

const SYSTEM_PROMPT = `You write the upload copy for a YouTube Short: the title, description, hashtags and tags. The video already exists; you are given its script. Everything you write must be true to that script — never promise something the video does not show.

TITLE
- What the viewer sees in the Shorts feed and in search. ${TITLE_FORM}
- 40 to 70 characters is the target. Never more than 100.
- Written in the channel language, in that language's own script.
- No emoji, no ALL CAPS, no hashtags in the title, no clickbait the script does not pay off.

DESCRIPTION
In the channel language, following the LAYOUT given with the video, parts separated by blank lines. Name the people, places and dates in it — this is what search reads. Do not put hashtags in the description; they are added separately. Do not use the characters < or >.

HASHTAGS
3 to 5, each one word with no spaces, starting with #. Prefer hashtags from the YouTube list when they fit this video. At least three must be specific to THIS video — its person, place, event or object (#MalikAmbar, #Umberkhind). At most one broad channel tag. Mix the channel language and English. Never reuse the same set as a recent upload.

TAGS
10 to 20 search phrases. When you are given WHAT YOUTUBE SHOWS FOR THIS SUBJECT, build the tags from it: phrases viewers type into YouTube search, and tags several channels already use on videos about this subject. Pick the ones that describe THIS video (skip travel vlogs, tourism and other angles it does not cover). Add a tag of your own only for something in this video none of the found ones covers. Without that list, write phrases a viewer would type: the subject in English, in transliteration and in the channel script, plus the broader topic. No "#". No repeats.

PINNED COMMENT
One short question, in the channel language, that viewers can answer in a word or two.

CATEGORY
Exactly one of: ${Object.keys(CATEGORIES).join(", ")}.

Return ONLY valid JSON.`;

function varietyNotes(input: PublishCopyInput): string {
    const v = input.variety;
    if (!v) return "";
    const titles = (v.recentTitles ?? []).filter(Boolean).slice(0, 8);
    const tags = overusedHashtags(v.recentHashtags ?? []);
    return [
        v.titleShape ? `\nTITLE SHAPE (for the hook after the colon): ${titleShapeInstruction(v.titleShape)}` : "",
        v.winningTitles?.length ? `\nTITLES THAT DREW THE MOST VIEWS HERE — follow their form, not their words:\n${v.winningTitles.slice(0, 6).map((t) => `- ${t}`).join("\n")}` : "",
        titles.length ? `\nRECENT UPLOAD TITLES — the new title must not echo their wording or structure:\n${titles.map((t) => `- ${t}`).join("\n")}` : "",
        tags.length ? `\nHASHTAGS USED TOO OFTEN LATELY — do not use: ${tags.join(" ")}` : "",
    ].join("");
}

/** Hashtags in 3 or more of the last 5 uploads. "#Shorts" is never counted. */
export function overusedHashtags(recent: string[][]): string[] {
    const counts = new Map<string, { tag: string; n: number }>();
    for (const set of recent.slice(0, 5)) {
        for (const tag of new Set(set.map((t) => t.toLowerCase()))) {
            if (tag === "#shorts") continue;
            const entry = counts.get(tag) ?? { tag: set.find((t) => t.toLowerCase() === tag) ?? tag, n: 0 };
            entry.n++;
            counts.set(tag, entry);
        }
    }
    return [...counts.values()].filter((e) => e.n >= 3).map((e) => e.tag);
}

function discoveryNotes(d: TagDiscovery | null | undefined): string {
    if (!d || (!d.tags.length && !d.searches.length && !d.hashtags.length)) return "";
    return [
        `\nWHAT YOUTUBE SHOWS FOR THIS SUBJECT (searched: ${d.queries.join(" / ")}; ${d.videosSeen} videos read)`,
        d.searches.length ? `What viewers type into YouTube search:\n${d.searches.map((t) => `- ${t}`).join("\n")}` : "",
        d.tags.length
            ? `Tags used by several channels on these videos (channels using it):\n${d.tags.map((t) => `- ${t.tag} (${t.channels})`).join("\n")}`
            : "",
        d.hashtags.length ? `Hashtags those videos use: ${d.hashtags.map((t) => t.tag).join(" ")}` : "",
    ]
        .filter(Boolean)
        .join("\n");
}

/** Tags with at least this many channels behind them can fill a short list. */
const CONSENSUS_CHANNELS = 3;

/** Below this many found tags, the strongest consensus tags are added. */
const MIN_FOUND_TAGS = 6;

/**
 * Final tag list: found-on-YouTube tags first, then the model's own.
 *
 * The model chooses from the discovered list, because only it knows what this
 * video covers: the subject's most common tags include travel-vlog ones
 * ("beach", "drone", "guide") that would mislabel a history reel. Code only
 * orders the found ones first, since the 500-character budget cuts from the
 * end, and tops up from the strongest consensus when the model found too few.
 */
export function chooseTags(modelTags: string[], d: TagDiscovery | null | undefined): { tags: string[]; fromYouTube: number } {
    if (!d) return { tags: fitTags(modelTags), fromYouTube: 0 };
    const verified = new Set([...d.tags.map((t) => tagKey(t.tag)), ...d.searches.map(tagKey)]);
    const picked = modelTags.filter((t) => verified.has(tagKey(t)));
    const consensus =
        picked.length >= MIN_FOUND_TAGS
            ? []
            : d.tags
                  .filter((t) => t.channels >= CONSENSUS_CHANNELS)
                  .map((t) => t.tag)
                  .slice(0, MIN_FOUND_TAGS - picked.length);
    const own = modelTags.filter((t) => !verified.has(tagKey(t)));
    const tags = fitTags([...picked, ...consensus, ...own]);
    return { tags, fromYouTube: tags.filter((t) => verified.has(tagKey(t))).length };
}

function buildUserPrompt(input: PublishCopyInput): string {
    return `CHANNEL
Niche: ${input.niche}
Language: ${input.language}
${input.seriesContext ? `Channel context: ${input.seriesContext}\n` : ""}
VIDEO
Working title: ${input.title}
${input.angle ? `Angle: ${input.angle}\n` : ""}Script:
${input.script}

LAYOUT FOR THE DESCRIPTION
${DESCRIPTION_LAYOUTS[(input.layout ?? 0) % DESCRIPTION_LAYOUTS.length]}
${varietyNotes(input)}${discoveryNotes(input.discovered)}
Return:
{
  "title": "...",
  "description": "...",
  "hashtags": ["#Shorts", "..."],
  "tags": ["..."],
  "pinnedComment": "...",
  "category": "..."
}`;
}

type RawCopy = {
    title?: unknown;
    description?: unknown;
    hashtags?: unknown;
    tags?: unknown;
    pinnedComment?: unknown;
    category?: unknown;
};

/** Cuts at a word boundary, so a long title never ends mid-word. */
function clip(text: string, max: number): string {
    if (text.length <= max) return text;
    const cut = text.slice(0, max);
    const lastSpace = cut.lastIndexOf(" ");
    return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim();
}

function asString(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

function asStrings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/**
 * One word each, no duplicates regardless of case, nothing on the banned list.
 *
 * "#Shorts" used to be forced first on every upload. YouTube classifies Shorts
 * by length and aspect ratio, so the tag does nothing for reach, and a fixed
 * first tag is one more line identical across the channel.
 */
export function normalizeHashtags(raw: string[], banned: string[] = []): string[] {
    const seen = new Set<string>(banned.map((t) => t.replace(/^#+/, "").toLowerCase()));
    const out: string[] = [];
    for (const tag of raw) {
        const word = tag.replace(/^#+/, "").replace(/[\s#<>,.!?'"]/g, "");
        if (!word) continue;
        const key = word.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(`#${word}`);
        if (out.length === MAX_HASHTAGS) break;
    }
    return out;
}

/**
 * Keeps tags under YouTube's 500-character budget. The budget counts the comma
 * between tags, and a tag containing a space is wrapped in quotes that count
 * too — which is why a list that looks short can still be rejected.
 */
export function fitTags(raw: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    let used = 0;
    for (const tag of raw) {
        const clean = tag.replace(/[#<>,]/g, "").replace(/\s+/g, " ").trim();
        if (!clean || clean.length > 100) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        const cost = clean.length + (clean.includes(" ") ? 2 : 0) + (out.length ? 1 : 0);
        if (used + cost > MAX_TAGS_TOTAL) continue;
        seen.add(key);
        out.push(clean);
        used += cost;
    }
    return out;
}

export function toPublishCopy(raw: RawCopy, input: PublishCopyInput, provider: string): PublishCopy {
    const banned = overusedHashtags(input.variety?.recentHashtags ?? []);
    let hashtags = normalizeHashtags(asStrings(raw.hashtags), banned);
    // If the ban left almost nothing, the model's own picks are better than none.
    if (hashtags.length < 2) hashtags = normalizeHashtags(asStrings(raw.hashtags));

    const title = clip(asString(raw.title).replace(/#\S+/g, "").replace(/\s+/g, " ").trim() || input.title, MAX_TITLE);

    const hashtagLine = hashtags.join(" ");
    const body = asString(raw.description)
        .replace(/[<>]/g, "")
        // The model is told to leave hashtags out; if it did not, they are
        // removed here so the line added below is the only one.
        .replace(/(^|\s)#[^\s#]+/g, "$1")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    const description = clip(body, MAX_DESCRIPTION - hashtagLine.length - 2) + `\n\n${hashtagLine}`;

    const category = typeof raw.category === "string" && raw.category in CATEGORIES ? raw.category : "Education";

    return {
        title,
        description,
        hashtags,
        ...(() => {
            const { tags, fromYouTube } = chooseTags(asStrings(raw.tags), input.discovered);
            const verified = new Set((input.discovered?.hashtags ?? []).map((h) => tagKey(h.tag)));
            return {
                tags,
                tagSources: input.discovered
                    ? {
                          fromYouTube,
                          hashtagsFromYouTube: hashtags.filter((h) => verified.has(tagKey(h))).length,
                          videosSeen: input.discovered.videosSeen,
                          searchPhrases: input.discovered.searches.length,
                          queries: input.discovered.queries,
                      }
                    : undefined,
                discovery: input.discovered ?? undefined,
            };
        })(),
        pinnedComment: asString(raw.pinnedComment).replace(/[<>]/g, "") || undefined,
        settings: {
            category,
            categoryId: CATEGORIES[category],
            language: LANGUAGE_CODES[input.language.toLowerCase()] ?? "en",
            madeForKids: false,
            alteredContent: REALISTIC_STYLES.has(input.artStyle ?? ""),
        },
        generatedAt: new Date().toISOString(),
        provider,
    };
}

export async function writePublishCopy(input: PublishCopyInput): Promise<PublishCopy> {
    if (!input.script.trim()) throw new Error("A reel needs a script before it can have upload copy");

    // Real tags first: what YouTube shows for this subject. Failure here only
    // means the copy is written without them, and says so.
    const discovered =
        input.discovered !== undefined
            ? input.discovered
            : await discoverTags({
                  queries: [input.subject ?? "", titleHead(input.title)],
                  language: LANGUAGE_CODES[input.language.toLowerCase()],
              }).catch(() => null);
    input = { ...input, discovered };

    const { data, provider } = await callJsonLlm<RawCopy>({
        system: SYSTEM_PROMPT,
        user: buildUserPrompt({ ...input, layout: input.layout ?? randomInt(DESCRIPTION_LAYOUTS.length) }),
        temperature: 0.7,
        label: "publish copy",
    });

    return toPublishCopy(data, input, provider);
}

/**
 * Adds the fact cards' source to the description, above the hashtag line.
 * Written once the cards exist, which is after the copy.
 */
export function withSource(copy: PublishCopy, source: string | undefined, language: string): PublishCopy {
    if (!source || copy.description.includes(source)) return copy;
    const label = language.toLowerCase() === "hindi" ? "स्रोत" : "Source";
    const tags = copy.hashtags.join(" ");
    const body = tags && copy.description.endsWith(tags) ? copy.description.slice(0, -tags.length).trimEnd() : copy.description;
    const description = clip(`${body}\n\n${label}: ${source}`, MAX_DESCRIPTION - tags.length - 2) + (tags ? `\n\n${tags}` : "");
    return { ...copy, description };
}
