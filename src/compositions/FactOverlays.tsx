import { AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { FactCards } from "../lib/pipeline/factCards";

/**
 * The on-screen cards that make a reel more than a voice over pictures:
 * where and when (with a small globe locating the place), one fact at the
 * moment it fits, and the source at the end.
 *
 * Kept in the top half of the frame, where the captions never go.
 */

const PLACE_FROM_MS = 1000;
const PLACE_FOR_MS = 4200;
const FACT_FOR_MS = 4000;
const SOURCE_FOR_MS = 4000;

const ink = "#F5F0E1";
const gold = "#FFD27A";

function useEnterExit(durationInFrames: number) {
    const frame = useCurrentFrame();
    const { fps } = useVideoConfig();
    const enter = spring({ frame, fps, config: { damping: 18, stiffness: 140 } });
    const exit = interpolate(frame, [durationInFrames - 10, durationInFrames], [1, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
    });
    return { frame, enter, opacity: Math.min(enter, exit) };
}

/**
 * A wireframe globe turned to face the place, with a pin on it.
 * Orthographic projection, worked out by hand: no map data is bundled, so the
 * globe shows the graticule and the equator rather than coastlines.
 */
function Globe({ lat, lon, size, frame }: { lat: number; lon: number; size: number; frame: number }) {
    const r = size / 2 - 4;
    const rad = Math.PI / 180;
    // Turns into place over the first second, so the card arrives with motion.
    const lon0 = lon - interpolate(frame, [0, 30], [35, 0], { extrapolateRight: "clamp" });
    const lat0 = lat * 0.55;

    const project = (la: number, lo: number) => {
        const phi = la * rad;
        const lam = (lo - lon0) * rad;
        const phi0 = lat0 * rad;
        const visible = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(lam) > 0;
        return {
            x: r + 4 + r * Math.cos(phi) * Math.sin(lam),
            y: r + 4 - r * (Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(lam)),
            visible,
        };
    };

    const path = (points: { x: number; y: number; visible: boolean }[]) => {
        let d = "";
        let pen = false;
        for (const p of points) {
            if (!p.visible) {
                pen = false;
                continue;
            }
            d += `${pen ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
            pen = true;
        }
        return d;
    };

    const lines: { d: string; strong: boolean }[] = [];
    for (let la = -75; la <= 75; la += 15) {
        const pts = [];
        for (let lo = -180; lo <= 180; lo += 5) pts.push(project(la, lo));
        lines.push({ d: path(pts), strong: la === 0 });
    }
    for (let lo = -180; lo < 180; lo += 15) {
        const pts = [];
        for (let la = -90; la <= 90; la += 5) pts.push(project(la, lo));
        lines.push({ d: path(pts), strong: false });
    }

    const pin = project(lat, lon);
    const pulse = 1 + 0.5 * ((frame % 30) / 30);

    return (
        <svg width={size} height={size}>
            <circle cx={r + 4} cy={r + 4} r={r} fill="rgba(10,14,22,0.85)" stroke={ink} strokeOpacity={0.5} strokeWidth={2} />
            {lines.map((l, i) => (
                <path
                    key={i}
                    d={l.d}
                    fill="none"
                    stroke={l.strong ? gold : ink}
                    strokeOpacity={l.strong ? 0.6 : 0.22}
                    strokeWidth={l.strong ? 2 : 1.2}
                />
            ))}
            {pin.visible && (
                <>
                    <circle cx={pin.x} cy={pin.y} r={9 * pulse} fill="none" stroke={gold} strokeOpacity={1.5 - pulse} strokeWidth={3} />
                    <circle cx={pin.x} cy={pin.y} r={8} fill={gold} />
                </>
            )}
        </svg>
    );
}

function formatCoord(lat: number, lon: number): string {
    return `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? "N" : "S"}  ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? "E" : "W"}`;
}

const cardStyle: React.CSSProperties = {
    background: "rgba(8,10,16,0.78)",
    borderRadius: 28,
    border: "2px solid rgba(245,240,225,0.18)",
    boxShadow: "0 20px 60px rgba(0,0,0,0.5)",
    color: ink,
    fontFamily: "Inter, sans-serif",
};

function PlaceCard({ cards, durationInFrames }: { cards: FactCards; durationInFrames: number }) {
    const { frame, enter, opacity } = useEnterExit(durationInFrames);
    const place = cards.place;
    const hasGlobe = typeof place?.lat === "number" && typeof place?.lon === "number";

    return (
        <AbsoluteFill style={{ alignItems: "center", paddingTop: 200, zIndex: 900 }}>
            <div
                style={{
                    ...cardStyle,
                    opacity,
                    transform: `translateY(${interpolate(enter, [0, 1], [-40, 0])}px)`,
                    display: "flex",
                    alignItems: "center",
                    gap: 32,
                    padding: "26px 40px 26px 26px",
                    maxWidth: 920,
                }}
            >
                {hasGlobe && <Globe lat={place!.lat!} lon={place!.lon!} size={190} frame={frame} />}
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {place?.name && <div style={{ fontSize: 58, fontWeight: 800, lineHeight: 1.1 }}>{place.name}</div>}
                    {place?.region && <div style={{ fontSize: 34, opacity: 0.8 }}>{place.region}</div>}
                    <div style={{ display: "flex", gap: 18, alignItems: "center", marginTop: 6 }}>
                        {cards.when && (
                            <div
                                style={{
                                    fontSize: 36,
                                    fontWeight: 800,
                                    color: "#111",
                                    background: gold,
                                    borderRadius: 12,
                                    padding: "4px 16px",
                                }}
                            >
                                {cards.when}
                            </div>
                        )}
                        {hasGlobe && (
                            <div style={{ fontSize: 26, opacity: 0.6, letterSpacing: "0.04em" }}>
                                {formatCoord(place!.lat!, place!.lon!)}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </AbsoluteFill>
    );
}

function FactCard({ text, label, durationInFrames }: { text: string; label: string; durationInFrames: number }) {
    const { enter, opacity } = useEnterExit(durationInFrames);
    return (
        <AbsoluteFill style={{ alignItems: "center", paddingTop: 260, zIndex: 900 }}>
            <div
                style={{
                    ...cardStyle,
                    opacity,
                    transform: `translateX(${interpolate(enter, [0, 1], [60, 0])}px)`,
                    borderLeft: `12px solid ${gold}`,
                    padding: "24px 36px",
                    maxWidth: 900,
                }}
            >
                <div style={{ fontSize: 26, fontWeight: 800, color: gold, letterSpacing: "0.12em", marginBottom: 8 }}>
                    {label}
                </div>
                <div style={{ fontSize: 46, fontWeight: 700, lineHeight: 1.2 }}>{text}</div>
            </div>
        </AbsoluteFill>
    );
}

function SourceLine({ text, label, durationInFrames }: { text: string; label: string; durationInFrames: number }) {
    const { opacity } = useEnterExit(durationInFrames);
    return (
        <AbsoluteFill style={{ alignItems: "center", paddingTop: 170, zIndex: 900 }}>
            <div
                style={{
                    ...cardStyle,
                    opacity,
                    fontSize: 30,
                    padding: "14px 28px",
                    maxWidth: 920,
                    textAlign: "center",
                }}
            >
                <span style={{ color: gold, fontWeight: 800 }}>{label}: </span>
                {text}
            </div>
        </AbsoluteFill>
    );
}

export function FactOverlays({ cards, totalMs, language }: { cards: FactCards; totalMs: number; language?: string }) {
    const { fps } = useVideoConfig();
    if (!totalMs) return null;
    const hindi = (language ?? "").toLowerCase() === "hindi";
    const frames = (ms: number) => Math.max(1, Math.round((ms / 1000) * fps));

    const sourceFrom = Math.max(0, totalMs - SOURCE_FOR_MS - 300);
    const factAt = cards.fact?.atMs ?? 0;
    // The fact never overlaps the opening card or the closing source.
    const factFits = factAt > PLACE_FROM_MS + PLACE_FOR_MS && factAt + FACT_FOR_MS < sourceFrom;

    return (
        <>
            {(cards.place || cards.when) && totalMs > PLACE_FROM_MS + PLACE_FOR_MS && (
                <Sequence from={frames(PLACE_FROM_MS)} durationInFrames={frames(PLACE_FOR_MS)}>
                    <PlaceCard cards={cards} durationInFrames={frames(PLACE_FOR_MS)} />
                </Sequence>
            )}
            {cards.fact && factFits && (
                <Sequence from={frames(factAt)} durationInFrames={frames(FACT_FOR_MS)}>
                    <FactCard text={cards.fact.text} label={hindi ? "तथ्य" : "FACT"} durationInFrames={frames(FACT_FOR_MS)} />
                </Sequence>
            )}
            {cards.source && (
                <Sequence from={frames(sourceFrom)} durationInFrames={frames(SOURCE_FOR_MS)}>
                    <SourceLine text={cards.source} label={hindi ? "स्रोत" : "Source"} durationInFrames={frames(SOURCE_FOR_MS)} />
                </Sequence>
            )}
        </>
    );
}
