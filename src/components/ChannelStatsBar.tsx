"use client";

import { useState } from "react";
import { BarChart3, Loader2, RefreshCw } from "lucide-react";
import type { ChannelPerformance, VideoPerformance } from "@/lib/trends/channelStats";

export type Performance = ChannelPerformance & { channelId: string | null };

function ago(iso: string | null): string {
    if (!iso) return "never";
    const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (mins < 60) return `${mins} min ago`;
    if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
    return `${Math.round(mins / 1440)} days ago`;
}

/**
 * The series' real YouTube numbers: which channel, the median, how many
 * winners and flops, and a sync button. Without a channel it asks for one,
 * since winners are judged from it.
 */
export function ChannelStatsBar({
    seriesId,
    performance,
    onChange,
}: {
    seriesId: string;
    performance: Performance | null;
    onChange: (p: Performance) => void;
}) {
    const [channel, setChannel] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const sync = async (withChannel?: string) => {
        setBusy(true);
        setError(null);
        try {
            const res = await fetch(`/api/series/${seriesId}/performance`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(withChannel ? { channel: withChannel } : {}),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Sync failed");
            const fresh = await fetch(`/api/series/${seriesId}/performance`).then((r) => r.json());
            onChange(fresh);
        } catch (e) {
            setError(e instanceof Error ? e.message : "Sync failed");
        } finally {
            setBusy(false);
        }
    };

    if (!performance) return null;

    return (
        <div className="rounded-2xl border border-slate-100 bg-white px-6 py-4 shadow-sm flex flex-wrap items-center gap-4 text-sm">
            <BarChart3 size={18} className="text-indigo-600 shrink-0" />
            {performance.channelId ? (
                <>
                    <span className="font-bold text-slate-700">
                        Median {performance.median.toLocaleString("en-IN")} views
                    </span>
                    <span className="text-emerald-700 font-bold">{performance.winners.length} winners (2× or more)</span>
                    <span className="text-rose-600 font-bold">{performance.flops.length} flops (0.4× or less)</span>
                    <span className="text-slate-400 font-medium">
                        last {120} days, {performance.judged} judged · synced {ago(performance.syncedAt)}
                    </span>
                    <button
                        onClick={() => sync()}
                        disabled={busy}
                        className="ml-auto px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center gap-2 disabled:opacity-50"
                    >
                        {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                        Sync views
                    </button>
                </>
            ) : (
                <>
                    <span className="font-bold text-slate-700">Connect the YouTube channel to judge reels by real views:</span>
                    <input
                        value={channel}
                        onChange={(e) => setChannel(e.target.value)}
                        placeholder="@handle, channel URL or UC… id"
                        className="flex-1 min-w-[200px] bg-slate-50 border-2 border-slate-100 rounded-xl px-3 py-1.5 text-sm"
                    />
                    <button
                        onClick={() => sync(channel)}
                        disabled={busy || !channel.trim()}
                        className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-2 disabled:opacity-50"
                    >
                        {busy && <Loader2 size={12} className="animate-spin" />}
                        Connect
                    </button>
                </>
            )}
            {error && <p className="w-full text-xs font-bold text-red-500">{error}</p>}
        </div>
    );
}

/** The views chip on a reel card. */
export function ViewsChip({ video }: { video: VideoPerformance | undefined }) {
    if (!video) return null;
    const tone =
        video.verdict === "winner"
            ? "bg-emerald-50 text-emerald-700"
            : video.verdict === "flop"
              ? "bg-rose-50 text-rose-600"
              : "bg-slate-100 text-slate-600";
    const label =
        video.verdict === "winner"
            ? `Winner · ${video.vsMedian}×`
            : video.verdict === "flop"
              ? `Flop · ${video.vsMedian}×`
              : video.verdict === "too-new"
                ? `${Math.floor(video.ageDays)}d old`
                : `${video.vsMedian}×`;
    return (
        <span className={`px-2 py-0.5 rounded-lg font-bold ${tone}`} title={video.title}>
            {video.views.toLocaleString("en-IN")} views · {label}
        </span>
    );
}
