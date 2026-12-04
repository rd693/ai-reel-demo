import { callJsonLlm } from "../ai/jsonLlm";
import { classifyTitle, titleShapeInstruction } from "./variety";

/**
 * Rewrites a planned title into another shape, keeping what it promises.
 *
 * The topic planner writes good titles, but they converge: nearly every kings
 * title came out as "<place> में <enemy> कैसे …?". Changing the planner alone
 * would not touch the dozens already queued, so the shape is fixed here, once
 * the script exists and the title can be checked against what it delivers.
 */
export async function retitle(input: {
    title: string;
    script: string;
    language: string;
    shape: string;
    avoid: string[];
}): Promise<string | null> {
    const { data } = await callJsonLlm<{ title?: unknown }>({
        system: `You retitle short videos. Keep exactly what the title promises and keep it true to the script, but write it in the requested SHAPE. Same language and script as the original. 6 to 12 words. No emoji, no ALL CAPS, no hashtags, no clickbait the script does not pay off. It must not read like any of the recent titles you are shown. Return ONLY valid JSON.`,
        user: `Original title: ${input.title}
Language: ${input.language}
SHAPE: ${titleShapeInstruction(input.shape)}

Recent titles on the channel — do not echo their wording or structure:
${input.avoid.slice(0, 8).map((t) => `- ${t}`).join("\n") || "- (none)"}

Script:
${input.script.slice(0, 2000)}

Return: { "title": "" }`,
        temperature: 0.7,
        label: "retitle",
    });

    const title = typeof data?.title === "string" ? data.title.replace(/\s+/g, " ").replace(/#\S+/g, "").trim() : "";
    if (!title || title.length > 160) return null;
    // A rewrite that came back in the same shape has not done its job.
    return classifyTitle(title) === classifyTitle(input.title) && input.shape !== classifyTitle(input.title)
        ? null
        : title;
}
