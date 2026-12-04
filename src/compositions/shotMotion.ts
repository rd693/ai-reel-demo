/**
 * How a shot moves, and how it arrives.
 *
 * Both were previously one setting applied to everything: every shot scaled
 * 1.05 -> 1.3 while drifting, and every boundary was a 15-frame crossfade.
 * Dissolving every cut is the clearest tell of an automated edit — real cutting
 * is mostly hard cuts, and a dissolve means something when it is not the
 * default. The single Ken Burns had the same problem in the other direction: a
 * 25% push is right for an insert and wrong for a face.
 */

export type ShotType = "wide" | "medium" | "close" | "detail";
export type TransitionKind = "cut" | "dissolve" | "push";

/** The opening, where a slightly stronger move is worth it. */
export const HOOK_FRAMES = 20;

type Move = { fromScale: number; toScale: number; drift: number; rise: number };

/**
 * Camera move per shot type.
 *
 * A wide can breathe; a close-up cannot. Pushing hard on a face exaggerates
 * every flaw in a generated image and reads as a zoom rather than a camera.
 */
const MOVES: Record<ShotType, Move> = {
    wide: { fromScale: 1.02, toScale: 1.16, drift: 8, rise: 10 },
    medium: { fromScale: 1.04, toScale: 1.17, drift: 14, rise: 12 },
    close: { fromScale: 1.06, toScale: 1.13, drift: 6, rise: 6 },
    detail: { fromScale: 1.1, toScale: 1.3, drift: 10, rise: 14 },
};

/**
 * The Ken Burns transform for a shot, as a fraction of its own length.
 *
 * `progress` is 0 at the shot's first frame and 1 at its last, so the move
 * completes exactly within the shot however long it turns out to be. The old
 * version interpolated over [0, 1.5] and so never finished the move it started.
 */
export function kenBurns(
    shotType: ShotType | undefined,
    progress: number,
    index: number,
    profile: MotionProfile = "standard",
): { scale: number; x: number; y: number } {
    const move = MOVES[shotType ?? "medium"];
    const t = Math.min(1, Math.max(0, progress));
    const amp = PROFILE_AMPLITUDE[profile] ?? 1;

    // Alternate direction so two shots in a row never drift the same way. A
    // calm reel also pulls out now and then instead of always pushing in.
    const direction = index % 2 === 0 ? 1 : -1;
    const pullOut = profile === "calm" && index % 3 === 2;
    const from = 1 + (move.fromScale - 1) * amp;
    const to = 1 + (move.toScale - 1) * amp;

    return {
        scale: pullOut ? to + (from - to) * t : from + (to - from) * t,
        x: direction * move.drift * amp * (t - 0.5) * 2,
        y: -move.rise * amp * t,
    };
}

/**
 * How a reel moves overall, picked per reel (see variety.ts) so the channel
 * does not share one camera. Calm: slower, smaller moves, more dissolves.
 * Brisk: bigger moves and more pushes.
 */
export type MotionProfile = "calm" | "standard" | "brisk";

const PROFILE_AMPLITUDE: Record<MotionProfile, number> = { calm: 0.6, standard: 1, brisk: 1.35 };

/** Frames a transition occupies. A cut occupies none, which is the point. */
export function transitionFrames(kind: TransitionKind): number {
    return kind === "cut" ? 0 : kind === "push" ? 8 : 6;
}

/**
 * How a shot arrives. The default is a cut.
 *
 * The first version of this treated anything under 2s as "fast" and dissolved
 * the rest — but the shot planner *makes* 2.7s shots, so 22 of 30 boundaries
 * came out as dissolves and the edit still read as a slideshow. The threshold
 * was calibrated against a distribution that no longer exists.
 *
 * So: cut, unless there is a reason. Every sixth boundary pushes, which is
 * enough variety to feel edited without becoming a motif, and only genuinely
 * long shots dissolve, where it reads as a breath rather than a smear.
 */
const LONG_SHOT_FRAMES = 100; // ~3.3s at 30fps

export function transitionFor(index: number, shotFrames: number, profile: MotionProfile = "standard"): TransitionKind {
    if (index === 0) return "cut";
    const pushEvery = profile === "brisk" ? 4 : profile === "calm" ? 0 : 6;
    if (pushEvery && index % pushEvery === 0) return "push";
    const dissolveFrom = profile === "calm" ? 75 : profile === "brisk" ? 140 : LONG_SHOT_FRAMES;
    if (shotFrames >= dissolveFrom) return "dissolve";
    return "cut";
}

/**
 * Opacity and entry offset for a shot, `framesIn` frames after its start.
 *
 * A cut is fully opaque on its first frame — no ramp, no gap.
 */
export function transitionStyle(
    kind: TransitionKind,
    framesIn: number,
): { opacity: number; offsetPercent: number } {
    const span = transitionFrames(kind);
    if (span === 0 || framesIn >= span) return { opacity: 1, offsetPercent: 0 };

    const t = Math.min(1, Math.max(0, framesIn / span));

    if (kind === "push") {
        // Ease-out so the shot settles rather than stopping dead.
        const eased = 1 - Math.pow(1 - t, 3);
        return { opacity: 1, offsetPercent: (1 - eased) * 100 };
    }

    return { opacity: t, offsetPercent: 0 };
}

/**
 * Extra scale on the opening frames.
 *
 * The first shot settles out of a slight push-in. It costs nothing, and it is
 * the difference between a reel that starts and one that just appears.
 */
export function hookScale(frame: number): number {
    if (frame >= HOOK_FRAMES) return 1;
    const t = frame / HOOK_FRAMES;
    return 1.08 - 0.08 * (1 - Math.pow(1 - t, 3));
}
