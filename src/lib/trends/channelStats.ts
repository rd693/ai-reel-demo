import { prisma } from "../db/client";
import { youtubeKey } from "./youtubeTrends";

/**
 * How the series' own videos are actually doing on YouTube.
 *
 * Before this, the planner's "winners" were whichever reels someone had
 * clicked "Find similar" on — a click, not a result. A test click on the Wootz
 * steel reel (1,886 views) made it a "proven winner", and its batch of ideas
 * went on to some of the channel's weakest numbers while the forts that drew
 * 5,000 to 35,000 views were never named as winners at all.
 *
 * Public numbers only: views, likes and comments from the Data API with an API
 * key. Retention and swipe-away need YouTube Analytics and the owner's OAuth.
 *
 * Quota: channels.list 1 unit, playlistItems.list 1 per 50 videos, videos.list
 * 1 per 50 videos. A 50-video channel syncs for 3 units.
 */

const API = "https://www.googleapis.com/youtube/v3";

/** Videos newer than this are still being tested by YouTube and are not judged. */
export const MIN_AGE_DAYS = 3;
/** Only the recent past says what the channel's audience wants now. */
export const WINDOW_DAYS = 120;
/** Re-sync when the last one is older than this. */
const STALE_MS = 12 * 60 * 60 * 1000;

async function get<T>(path: string, params: Record<string, string>): Promise<T> {
    const key = youtubeKey();
    if (!key) throw new Error("YOUTUBE_API_KEY is not set");
    const res = await fetch(`${API}/${path}?${new URLSearchParams({ ...params, key })}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`YouTube ${path} failed (${res.status}): ${(await res.text()).slice(0, 160)}`);
    return res.json() as Promise<T>;
}

/** Accepts a channel id (UC…), a handle (@name) or a channel URL. */
export async function resolveChannelId(input: string): Promise<string | null> {
    const text = input.trim();
    const id = text.match(/(UC[\w-]{22})/)?.[1];
    if (id) return id;
    const handle = text.match(/@([\w.-]+)/)?.[1] ?? (/^[\w.-]+$/.test(text) ? text : null);
    if (!handle) return null;
    const data = await get<{ items?: { id: string }[] }>("channels", { part: "id", forHandle: `@${handle}` });
    return data.items?.[0]?.id ?? null;
}

function parseDuration(iso: string | undefined): number {
    const m = iso?.match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
    if (!m) return 0;
    return Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0);
}

/** Title without hashtags, emoji and punctuation, for matching uploads to reels. */
export function titleCore(title: string): string {
    return title
        .replace(/#[\p{L}\p{M}\p{N}_]+/gu, " ")
        .replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

function grams(text: string): Set<string> {
    const s = titleCore(text).replace(/\s/g, "_");
    const out = new Set<string>();
    for (let i = 0; i + 3 <= s.length; i++) out.add(s.slice(i, i + 3));
    return out;
}

export function titleSimilarity(a: string, b: string): number {
    const x = grams(a);
    const y = grams(b);
    if (!x.size || !y.size) return 0;
    let shared = 0;
    for (const g of x) if (y.has(g)) shared++;
    return shared / (x.size + y.size - shared);
}

/**
 * Below this a video and a reel are not the same thing. Unrelated titles on
 * this channel score about 0.02; a title rewritten at upload ("मुरुड जंजीरा :
 * समुद्र के बीच मीठा कुआँ? …" for the reel's "मुरुड जंजीरा: खारे समंदर …")
 * still scores about 0.33, so an upload soon after the reel was made needs less.
 */
const MATCH_THRESHOLD = 0.45;
const SOON_MATCH_THRESHOLD = 0.25;
const SOON_MS = 5 * 86_400_000;

export type SyncResult = { channelId: string; videos: number; matched: number };

/** Pulls every upload's numbers and links each to the reel it came from. */
export async function syncChannel(seriesId: string): Promise<SyncResult> {
    const series = await prisma.series.findUnique({ where: { id: seriesId } });
    if (!series?.youtubeChannelId) throw new Error("Set this series' YouTube channel first");
    const channelId = series.youtubeChannelId;

    const channel = await get<{ items?: { contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] }>(
        "channels",
        { part: "contentDetails", id: channelId },
    );
    const uploads = channel.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) throw new Error(`YouTube has no channel ${channelId}`);

    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
        const page = await get<{ items?: { contentDetails: { videoId: string } }[]; nextPageToken?: string }>(
            "playlistItems",
            { part: "contentDetails", playlistId: uploads, maxResults: "50", ...(pageToken ? { pageToken } : {}) },
        );
        ids.push(...(page.items ?? []).map((i) => i.contentDetails.videoId));
        pageToken = page.nextPageToken;
    } while (pageToken && ids.length < 500);

    type Video = {
        id: string;
        snippet: { title: string; publishedAt: string };
        statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
        contentDetails?: { duration?: string };
    };
    const videos: Video[] = [];
    for (let i = 0; i < ids.length; i += 50) {
        const page = await get<{ items?: Video[] }>("videos", {
            part: "snippet,statistics,contentDetails",
            id: ids.slice(i, i + 50).join(","),
        });
        videos.push(...(page.items ?? []));
    }

    // Each reel is matched to at most one upload: the most similar title
    // published after the reel was made.
    const reels = await prisma.reel.findMany({
        where: { seriesId },
        select: { id: true, title: true, publishCopy: true, createdAt: true },
    });
    const reelTitles = reels.map((r) => {
        let copyTitle = "";
        try {
            copyTitle = r.publishCopy ? (JSON.parse(r.publishCopy).title ?? "") : "";
        } catch {
            // Unreadable copy: match on the reel title alone.
        }
        return { id: r.id, createdAt: r.createdAt, titles: [r.title, copyTitle].filter(Boolean) };
    });

    const pairs: { videoId: string; reelId: string; score: number }[] = [];
    for (const v of videos) {
        const published = Date.parse(v.snippet.publishedAt);
        for (const r of reelTitles) {
            if (published < r.createdAt.getTime() - 86_400_000) continue;
            const score = Math.max(...r.titles.map((t) => titleSimilarity(t, v.snippet.title)));
            const soon = published - r.createdAt.getTime() <= SOON_MS;
            if (score >= (soon ? SOON_MATCH_THRESHOLD : MATCH_THRESHOLD)) pairs.push({ videoId: v.id, reelId: r.id, score });
        }
    }
    pairs.sort((a, b) => b.score - a.score);
    const reelFor = new Map<string, string>();
    const usedReels = new Set<string>();
    for (const p of pairs) {
        if (reelFor.has(p.videoId) || usedReels.has(p.reelId)) continue;
        reelFor.set(p.videoId, p.reelId);
        usedReels.add(p.reelId);
    }

    const now = new Date();
    await prisma.$transaction(
        videos.map((v) => {
            const data = {
                title: v.snippet.title,
                publishedAt: new Date(v.snippet.publishedAt),
                durationSec: parseDuration(v.contentDetails?.duration),
                views: Number(v.statistics?.viewCount ?? 0),
                likes: Number(v.statistics?.likeCount ?? 0),
                comments: Number(v.statistics?.commentCount ?? 0),
                reelId: reelFor.get(v.id) ?? null,
                fetchedAt: now,
            };
            return prisma.channelVideo.upsert({
                where: { seriesId_videoId: { seriesId, videoId: v.id } },
                create: { seriesId, videoId: v.id, ...data },
                update: data,
            });
        }),
    );
    await prisma.series.update({ where: { id: seriesId }, data: { statsSyncedAt: now } });

    console.log(`[stats] ${series.name}: ${videos.length} videos, ${reelFor.size} matched to reels`);
    return { channelId, videos: videos.length, matched: reelFor.size };
}

/** Syncs when a channel is set and the last sync is stale. Never throws. */
export async function syncIfStale(seriesId: string): Promise<void> {
    const series = await prisma.series.findUnique({
        where: { id: seriesId },
        select: { youtubeChannelId: true, statsSyncedAt: true },
    });
    if (!series?.youtubeChannelId || !youtubeKey()) return;
    if (series.statsSyncedAt && Date.now() - series.statsSyncedAt.getTime() < STALE_MS) return;
    await syncChannel(seriesId).catch((error) =>
        console.warn("[stats] sync failed:", error instanceof Error ? error.message : error),
    );
}

export type VideoPerformance = {
    videoId: string;
    title: string;
    views: number;
    likes: number;
    comments: number;
    publishedAt: string;
    ageDays: number;
    reelId: string | null;
    /** views ÷ the channel's median over the window. Null while too young to judge. */
    vsMedian: number | null;
    verdict: "winner" | "flop" | "average" | "too-new";
};

export type ChannelPerformance = {
    median: number;
    judged: number;
    videos: VideoPerformance[];
    winners: VideoPerformance[];
    flops: VideoPerformance[];
    syncedAt: string | null;
};

export const WINNER_RATIO = 2;
export const FLOP_RATIO = 0.4;

function median(values: number[]): number {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Winners and flops, judged against the channel itself.
 *
 * A Short does most of its growing in its first week or two, so raw views of
 * videos older than MIN_AGE_DAYS compare fairly enough; younger ones are shown
 * but not judged. The bar is the channel's own median over WINDOW_DAYS: two
 * times it is a winner, under 0.4 times a flop.
 */
export function judge(
    rows: { videoId: string; title: string; views: number; likes: number; comments: number; publishedAt: Date; reelId: string | null }[],
    now = Date.now(),
): Omit<ChannelPerformance, "syncedAt"> {
    const inWindow = rows.filter((r) => now - r.publishedAt.getTime() <= WINDOW_DAYS * 86_400_000);
    const ageOf = (r: (typeof rows)[number]) => (now - r.publishedAt.getTime()) / 86_400_000;
    const mature = inWindow.filter((r) => ageOf(r) >= MIN_AGE_DAYS);
    const med = median(mature.map((r) => r.views));

    const videos: VideoPerformance[] = inWindow
        .map((r) => {
            const ageDays = Math.round(ageOf(r) * 10) / 10;
            const vsMedian = ageDays >= MIN_AGE_DAYS && med > 0 ? Math.round((r.views / med) * 100) / 100 : null;
            const verdict: VideoPerformance["verdict"] =
                vsMedian === null ? "too-new" : vsMedian >= WINNER_RATIO ? "winner" : vsMedian <= FLOP_RATIO ? "flop" : "average";
            return {
                videoId: r.videoId,
                title: r.title,
                views: r.views,
                likes: r.likes,
                comments: r.comments,
                publishedAt: r.publishedAt.toISOString(),
                ageDays,
                reelId: r.reelId,
                vsMedian,
                verdict,
            };
        })
        .sort((a, b) => b.views - a.views);

    return {
        median: Math.round(med),
        judged: mature.length,
        videos,
        winners: videos.filter((v) => v.verdict === "winner"),
        flops: videos.filter((v) => v.verdict === "flop").reverse(),
    };
}

export async function channelPerformance(seriesId: string): Promise<ChannelPerformance> {
    const [rows, series] = await Promise.all([
        prisma.channelVideo.findMany({ where: { seriesId } }),
        prisma.series.findUnique({ where: { id: seriesId }, select: { statsSyncedAt: true } }),
    ]);
    return { ...judge(rows), syncedAt: series?.statsSyncedAt?.toISOString() ?? null };
}

/** "दौलताबाद किला: … (34,814 views, 8.4× the channel median)" — for prompts. */
export function describeForPrompt(v: VideoPerformance): string {
    const title = v.title.replace(/#[\p{L}\p{M}\p{N}_]+/gu, "").replace(/\s+/g, " ").trim();
    return `${title} — ${v.views.toLocaleString("en-IN")} views${v.vsMedian !== null ? `, ${v.vsMedian}× the channel median` : ""}`;
}

/**
 * Winners and flops, as the planner reads them. Syncs first if stale. Empty
 * when no channel is set: no data is better than treating clicks as results.
 */
export async function performanceSignals(seriesId: string): Promise<{ winners: string[]; flops: string[] }> {
    await syncIfStale(seriesId);
    const perf = await channelPerformance(seriesId);
    return {
        winners: perf.winners.slice(0, 8).map(describeForPrompt),
        flops: perf.flops.slice(0, 6).map(describeForPrompt),
    };
}
