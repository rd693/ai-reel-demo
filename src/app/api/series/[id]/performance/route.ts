import { NextResponse } from "next/server";

import { prisma } from "@/lib/db/client";
import { channelPerformance, resolveChannelId, syncChannel } from "@/lib/trends/channelStats";

type Params = { params: Promise<{ id: string }> };

/** The series' YouTube numbers as last synced: median, winners, flops, per-video views. */
export async function GET(_req: Request, { params }: Params) {
    const { id } = await params;
    const series = await prisma.series.findUnique({ where: { id }, select: { youtubeChannelId: true } });
    if (!series) return NextResponse.json({ error: "Series not found" }, { status: 404 });
    return NextResponse.json({ channelId: series.youtubeChannelId, ...(await channelPerformance(id)) });
}

/**
 * Syncs view counts from YouTube now. With { channel } (an id, @handle or
 * channel URL) it first sets which channel this series uploads to.
 */
export async function POST(req: Request, { params }: Params) {
    const { id } = await params;
    try {
        const body = await req.json().catch(() => ({}));
        if (typeof body.channel === "string" && body.channel.trim()) {
            const channelId = await resolveChannelId(body.channel);
            if (!channelId) return NextResponse.json({ error: "No YouTube channel found for that" }, { status: 400 });
            await prisma.series.update({ where: { id }, data: { youtubeChannelId: channelId } });
        }
        const sync = await syncChannel(id);
        return NextResponse.json({ ...sync, ...(await channelPerformance(id)) });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[api/series/:id/performance] failed:", message);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
