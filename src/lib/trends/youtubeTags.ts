import { viewsPerDay, youtubeKey } from "./youtubeTrends";

/**
 * Tags and hashtags that videos about this subject actually use, from YouTube.
 *
 * Upload copy used to be written by a model from the script alone, so its tags
 * were guesses at what people search for. Two real signals replace the guess:
 *
 *  - The Data API: search.list for the subject, then videos.list, whose
 *    snippet carries each video's own tags, plus the hashtags in its title and
 *    description. A tag counts only when two or more different channels use
 *    it, which filters out one channel's brand and keyword stuffing. Each use
 *    is weighted by that video's views per day, so tags on videos people are
 *    watching now rank above tags on dead ones.
 *  - YouTube search autocomplete: what viewers type into the YouTube search
 *    box for the subject. Not a Data API endpoint, but YouTube's own, and the
 *    most direct answer to "what do people search for".
 *
 * Quota: one search.list per query (100 units) and one videos.list (1 unit).
 * Two queries per reel is ~201 units of the default 10,000 a day.
 */

const SEARCH_URL = "https://www.googleapis.com/youtube/v3/search";
const VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";
const SUGGEST_URL = "https://suggestqueries.google.com/complete/search";

const MAX_QUERIES = 2;
const RESULTS_PER_QUERY = 25;

/** Tags that say nothing about the video and are on everything. */
const GENERIC = new Set([
    "shorts", "short", "youtube shorts", "ytshorts", "viral", "viral video", "viral shorts", "trending",
    "trending shorts", "trending video", "fyp", "foryou", "for you", "explore", "subscribe", "new video",
    "video", "youtube", "reels", "instagram", "facebook", "status", "whatsapp status",
]);

export type FoundTag = {
    tag: string;
    /** Distinct channels using it. */
    channels: number;
    /** Views-per-day weighted use. Higher is stronger. */
    score: number;
};

export type TagDiscovery = {
    queries: string[];
    videosSeen: number;
    tags: FoundTag[];
    hashtags: FoundTag[];
    /** YouTube search-box completions, in YouTube's order. */
    searches: string[];
    fetchedAt: string;
};

export function tagKey(tag: string): string {
    return tag
        .toLowerCase()
        .replace(/^#+/, "")
        .replace(/[\s_]+/g, " ")
        .trim();
}

type VideoRow = {
    channel: string;
    tags: string[];
    hashtags: string[];
    weight: number;
};

/** Counts tags across videos, keeping those used by at least two channels. */
export function rankTags(videos: VideoRow[], pick: (v: VideoRow) => string[], minChannels = 2): FoundTag[] {
    const channelNames = new Set(videos.map((v) => tagKey(v.channel)));
    const byKey = new Map<string, { tag: string; channels: Set<string>; score: number }>();

    for (const video of videos) {
        const seen = new Set<string>();
        for (const raw of pick(video)) {
            const key = tagKey(raw);
            if (!key || key.length > 60 || seen.has(key) || GENERIC.has(key) || channelNames.has(key)) continue;
            seen.add(key);
            const entry = byKey.get(key) ?? { tag: raw.trim(), channels: new Set<string>(), score: 0 };
            entry.channels.add(video.channel);
            entry.score += video.weight;
            byKey.set(key, entry);
        }
    }

    return [...byKey.values()]
        .filter((e) => e.channels.size >= minChannels)
        .map((e) => ({ tag: e.tag, channels: e.channels.size, score: Number(e.score.toFixed(2)) }))
        .sort((a, b) => b.score - a.score);
}

function hashtagsIn(text: string): string[] {
    return text.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? [];
}

async function searchIds(query: string, key: string, language?: string): Promise<string[]> {
    const params = new URLSearchParams({
        part: "snippet",
        type: "video",
        // Relevance, not view count: these are videos about this subject,
        // whatever their age, and the weighting below handles popularity.
        order: "relevance",
        q: query,
        maxResults: String(RESULTS_PER_QUERY),
        key,
    });
    if (language) params.set("relevanceLanguage", language);
    const res = await fetch(`${SEARCH_URL}?${params}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
        console.warn(`[tags] YouTube search failed (${res.status}): ${(await res.text().catch(() => "")).slice(0, 160)}`);
        return [];
    }
    const data = await res.json();
    return (data.items ?? [])
        .map((item: { id?: { videoId?: string } }) => item.id?.videoId)
        .filter((id: unknown): id is string => typeof id === "string");
}

async function videoRows(ids: string[], key: string): Promise<VideoRow[]> {
    if (!ids.length) return [];
    const params = new URLSearchParams({ part: "snippet,statistics", id: ids.slice(0, 50).join(","), key });
    const res = await fetch(`${VIDEOS_URL}?${params}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
        console.warn(`[tags] YouTube videos.list failed (${res.status})`);
        return [];
    }
    const data = await res.json();
    type Row = {
        snippet?: { title?: string; description?: string; channelTitle?: string; publishedAt?: string; tags?: string[] };
        statistics?: { viewCount?: string };
    };
    return (data.items ?? []).map((row: Row) => {
        const s = row.snippet ?? {};
        const perDay = viewsPerDay({ views: Number(row.statistics?.viewCount ?? 0), publishedAt: s.publishedAt ?? "" });
        return {
            channel: s.channelTitle ?? "",
            tags: s.tags ?? [],
            hashtags: hashtagsIn(`${s.title ?? ""} ${s.description ?? ""}`),
            weight: 1 + Math.log10(1 + perDay),
        };
    });
}

/** YouTube search-box completions for a phrase. Empty on any failure. */
export async function youtubeSearchSuggestions(query: string, language?: string): Promise<string[]> {
    try {
        const params = new URLSearchParams({ client: "firefox", ds: "yt", q: query });
        if (language) params.set("hl", language);
        const res = await fetch(`${SUGGEST_URL}?${params}`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
        if (!res.ok) return [];
        const data = JSON.parse(await res.text());
        return Array.isArray(data?.[1]) ? data[1].filter((s: unknown): s is string => typeof s === "string") : [];
    } catch {
        return [];
    }
}

/**
 * Real tags for a subject. Returns null without an API key or when YouTube
 * gives nothing back, so the caller can say the tags were not checked.
 */
export async function discoverTags(input: { queries: string[]; language?: string }): Promise<TagDiscovery | null> {
    const queries = [...new Set(input.queries.map((q) => q.trim()).filter(Boolean))].slice(0, MAX_QUERIES);
    if (!queries.length) return null;

    const searches = [...new Set((await Promise.all(queries.map((q) => youtubeSearchSuggestions(q, input.language)))).flat())];

    const key = youtubeKey();
    let videos: VideoRow[] = [];
    if (key) {
        try {
            const ids = [...new Set((await Promise.all(queries.map((q) => searchIds(q, key, input.language)))).flat())];
            videos = await videoRows(ids, key);
        } catch (error) {
            console.warn("[tags] YouTube lookup failed:", error instanceof Error ? error.message : error);
        }
    } else {
        console.log("[tags] No YOUTUBE_API_KEY; only search suggestions are used");
    }

    if (!videos.length && !searches.length) return null;

    const discovery: TagDiscovery = {
        queries,
        videosSeen: videos.length,
        tags: rankTags(videos, (v) => v.tags).slice(0, 40),
        hashtags: rankTags(videos, (v) => v.hashtags).slice(0, 15),
        searches: searches.slice(0, 20),
        fetchedAt: new Date().toISOString(),
    };
    console.log(
        `[tags] ${queries.join(" / ")}: ${videos.length} videos → ${discovery.tags.length} shared tags, ` +
            `${discovery.hashtags.length} hashtags, ${discovery.searches.length} search phrases (~${queries.length * 100 + 1} units)`,
    );
    return discovery;
}

/** Postpositions that end a Hindi title's opening name: "मुरुड जंजीरा के …" → "मुरुड जंजीरा". */
const HINDI_BREAK = /\s(के|की|का|में|ने|से|पर|को|और|—|-|:)\s/;

/** The searchable head of a title: the name it opens with. */
export function titleHead(title: string): string {
    const head = title.split(HINDI_BREAK)[0] ?? title;
    return head.replace(/[?!।.,:—–-]+$/g, "").trim().split(/\s+/).slice(0, 5).join(" ");
}
