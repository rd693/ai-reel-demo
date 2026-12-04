"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Fingerprint, Loader2, MapPin, RefreshCw, Save, ThumbsUp, Trash2 } from "lucide-react";
import type { FacelessReel } from "@/types/series";
import type { FactCards } from "@/lib/pipeline/factCards";
import { describeRecipe } from "@/lib/pipeline/variety";

async function post(url: string, body?: unknown, method: "POST" | "PATCH" = "POST"): Promise<FacelessReel> {
    const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
}

/**
 * What keeps this reel from looking like the channel's other reels, and the
 * human step on top of it: approve or rewrite a held script, see what was
 * varied and whether the similarity check flagged anything, and correct the
 * on-screen fact cards before export.
 */
export function OriginalityPanel({ reel, onChange }: { reel: FacelessReel; onChange: (reel: FacelessReel) => void }) {
    const inReview = reel.generationStatus === "review";
    const [title, setTitle] = useState(reel.businessName);
    const [script, setScript] = useState(reel.script);
    const [cards, setCards] = useState<FactCards | undefined>(reel.factCards);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setTitle(reel.businessName);
        setScript(reel.script);
    }, [reel.businessName, reel.script]);
    useEffect(() => setCards(reel.factCards), [reel.factCards]);

    const run = async (label: string, fn: () => Promise<FacelessReel>) => {
        setBusy(label);
        setError(null);
        try {
            onChange(await fn());
        } catch (e) {
            setError(e instanceof Error ? e.message : "Something went wrong");
        } finally {
            setBusy(null);
        }
    };

    const recipe = reel.recipe;
    const issues = recipe?.similarity?.issues ?? [];
    const canCards = !!reel.captionWords?.length && !inReview;
    const cardsDirty = JSON.stringify(cards ?? null) !== JSON.stringify(reel.factCards ?? null);
    const setCard = (patch: Partial<FactCards>) =>
        setCards({ ...(cards ?? { generatedAt: new Date().toISOString(), provider: "edited" }), ...patch });

    const input = "w-full bg-slate-50 border-2 border-slate-100 rounded-xl px-3 py-2 text-sm font-medium text-slate-800";

    return (
        <div className="bg-white p-10 rounded-[3rem] border border-slate-100 shadow-sm space-y-6">
            <h2 className="text-xl font-black text-slate-900 flex items-center gap-3">
                <Fingerprint size={20} className="text-emerald-600" />
                Originality
            </h2>

            {error && <p className="text-sm font-bold text-red-500">{error}</p>}

            {inReview && (
                <div className="space-y-4 rounded-[2rem] border-2 border-amber-200 bg-amber-50 p-6">
                    <p className="text-sm font-black text-amber-800">
                        Waiting for your review. Nothing has been spent on voice or images yet. Edit anything, then approve.
                    </p>
                    <input className={input} value={title} onChange={(e) => setTitle(e.target.value)} />
                    <textarea className={`${input} min-h-[220px] leading-relaxed`} value={script} onChange={(e) => setScript(e.target.value)} />
                    <div className="flex flex-wrap gap-3">
                        <button
                            disabled={!!busy}
                            onClick={() => run("approve", () => post(`/api/reels/${reel.id}/approve`, { title, script }))}
                            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm flex items-center gap-2 disabled:opacity-50"
                        >
                            {busy === "approve" ? <Loader2 size={14} className="animate-spin" /> : <ThumbsUp size={14} />}
                            Approve and make the reel
                        </button>
                        <button
                            disabled={!!busy}
                            onClick={() => run("rewrite", () => post(`/api/reels/${reel.id}/rewrite-script`))}
                            className="px-4 py-2.5 rounded-xl bg-white border-2 border-slate-200 hover:border-slate-300 text-slate-700 font-bold text-sm flex items-center gap-2 disabled:opacity-50"
                        >
                            {busy === "rewrite" ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                            Write a new script
                        </button>
                    </div>
                </div>
            )}

            {recipe ? (
                <div className="space-y-3">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-400">This reel&apos;s recipe</p>
                    <div className="flex flex-wrap gap-2">
                        {describeRecipe(recipe)
                            .split(" · ")
                            .map((part) => (
                                <span key={part} className="bg-slate-100 text-slate-600 text-xs font-bold px-3 py-1 rounded-lg">
                                    {part}
                                </span>
                            ))}
                    </div>
                    {recipe.originalTitle && (
                        <p className="text-xs text-slate-500 font-medium">
                            Title reshaped from: <span className="italic">{recipe.originalTitle}</span>
                        </p>
                    )}
                    {recipe.similarity &&
                        (issues.length ? (
                            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-1">
                                <p className="text-sm font-black text-amber-800 flex items-center gap-2">
                                    <AlertTriangle size={14} /> Still close to recent reels
                                    {recipe.similarity.rewritten ? " after one rewrite" : ""}
                                </p>
                                {issues.map((i) => (
                                    <p key={i} className="text-xs text-amber-900 font-medium">
                                        {i}
                                    </p>
                                ))}
                            </div>
                        ) : (
                            <p className="text-sm font-bold text-emerald-700 flex items-center gap-2">
                                <CheckCircle2 size={14} /> No close repeats of the last {10} reels
                                {recipe.similarity.rewritten ? " (after one rewrite)" : ""}
                            </p>
                        ))}
                </div>
            ) : (
                <p className="text-sm text-slate-500 font-medium">
                    Made before reels were varied. New reels get their own opening, shape, ending, title style, length and look.
                </p>
            )}

            <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                    <p className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
                        <MapPin size={12} /> On-screen fact cards
                    </p>
                    {canCards && (
                        <button
                            disabled={!!busy}
                            onClick={() => run("cards", () => post(`/api/reels/${reel.id}/fact-cards`))}
                            className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center gap-2 disabled:opacity-50"
                        >
                            {busy === "cards" ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                            {reel.factCards ? "Write again" : "Write fact cards"}
                        </button>
                    )}
                </div>

                {cards ? (
                    <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1">
                            <span className="text-[11px] font-bold text-slate-500">Place</span>
                            <input className={input} value={cards.place?.name ?? ""} onChange={(e) => setCard({ place: e.target.value ? { ...cards.place, name: e.target.value } : undefined })} />
                        </label>
                        <label className="space-y-1">
                            <span className="text-[11px] font-bold text-slate-500">Region</span>
                            <input className={input} value={cards.place?.region ?? ""} disabled={!cards.place} onChange={(e) => cards.place && setCard({ place: { ...cards.place, region: e.target.value || undefined } })} />
                        </label>
                        <label className="space-y-1">
                            <span className="text-[11px] font-bold text-slate-500">When</span>
                            <input className={input} value={cards.when ?? ""} onChange={(e) => setCard({ when: e.target.value || undefined })} />
                        </label>
                        <label className="space-y-1">
                            <span className="text-[11px] font-bold text-slate-500">Fact (shown mid-reel)</span>
                            <input className={input} value={cards.fact?.text ?? ""} onChange={(e) => setCard({ fact: e.target.value ? { atMs: cards.fact?.atMs ?? Math.round((reel.actualDuration ?? 60000) * 0.45), text: e.target.value } : undefined })} />
                        </label>
                        <label className="space-y-1 col-span-2">
                            <span className="text-[11px] font-bold text-slate-500">Source (check it is real before you publish)</span>
                            <input className={input} value={cards.source ?? ""} onChange={(e) => setCard({ source: e.target.value || undefined })} />
                        </label>
                        <div className="col-span-2 flex gap-3">
                            <button
                                disabled={!cardsDirty || !!busy}
                                onClick={() => run("save", () => post(`/api/reels/${reel.id}`, { factCards: cards }, "PATCH"))}
                                className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-2 disabled:opacity-40"
                            >
                                {busy === "save" ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                                Save cards
                            </button>
                            <button
                                disabled={!!busy}
                                onClick={() => run("remove", () => post(`/api/reels/${reel.id}`, { factCards: null }, "PATCH"))}
                                className="px-3 py-2 rounded-xl bg-white border-2 border-slate-200 text-slate-600 font-bold text-xs flex items-center gap-2 disabled:opacity-40"
                            >
                                <Trash2 size={12} /> Remove all
                            </button>
                        </div>
                    </div>
                ) : (
                    <p className="text-sm text-slate-500 font-medium">
                        {canCards ? "No fact cards on this reel yet." : "Fact cards are written once the voiceover exists."}
                    </p>
                )}
            </div>
        </div>
    );
}
