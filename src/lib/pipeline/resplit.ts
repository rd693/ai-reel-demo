/**
 * Spreads an edited script back over the reel's existing scenes.
 *
 * A reviewer edits the script as one text, but the pipeline times and
 * illustrates it scene by scene. The edit keeps the number of scenes and each
 * scene's picture prompt, and hands out whole sentences in proportion to how
 * much each scene carried before, so a scene never starts mid-sentence.
 */
export function resplitScript<T extends { narrationText?: string }>(script: string, scenes: T[]): T[] {
    if (!scenes.length) return scenes;
    const sentences = script
        .split(/(?<=[।.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
    if (!sentences.length) return scenes;

    const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
    const oldCounts = scenes.map((s) => Math.max(1, words(s.narrationText ?? "")));
    const oldTotal = oldCounts.reduce((a, b) => a + b, 0);
    const newTotal = sentences.reduce((a, s) => a + words(s), 0);

    const out: string[][] = scenes.map(() => []);
    let scene = 0;
    let carried = 0;
    let boundary = (oldCounts[0] / oldTotal) * newTotal;

    sentences.forEach((sentence, i) => {
        const left = sentences.length - i;
        const scenesLeft = scenes.length - scene;
        // Move on once this scene has its share, but never leave a later
        // scene without a sentence.
        if (scene < scenes.length - 1 && out[scene].length && (carried >= boundary || left <= scenesLeft - 1)) {
            scene++;
            boundary += (oldCounts[scene] / oldTotal) * newTotal;
        }
        out[scene].push(sentence);
        carried += words(sentence);
    });

    return scenes.map((s, i) => ({ ...s, narrationText: out[i].join(" ") || s.narrationText }));
}
