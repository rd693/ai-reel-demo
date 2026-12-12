/**
 * Checks the shot planner and the shot motion rules.
 *
 * Both are pure functions over synthetic input, so this needs no database, no
 * network and no API keys: `npm run check:motion`.
 *
 * It exists because two bugs in this area were invisible by inspection. The
 * transition rule treated anything under 2s as a fast shot and dissolved the
 * rest — but the planner makes 2.7s shots, so 22 of 30 boundaries dissolved and
 * the edit still looked like a slideshow. And the shot list has to tile the
 * audio exactly: a gap of one frame is a black flash in the finished video.
 */
import { planShots, summarizeShotPlan, stripCameraAngle } from "../src/lib/pipeline/shotPlan";
import { assignShotMedia } from "../src/lib/pipeline/format";
import { speakable, speakableDiff } from "../src/lib/audio/speakable";
import { spellHindiNumbers, spellHindiNumbersWithMap, restoreDisplayNumbers } from "../src/lib/audio/hindiNumbers";
import { imageSubject } from "../src/lib/ai/llm";
import { normalizeHashtags, fitTags, toPublishCopy, overusedHashtags, withSource } from "../src/lib/pipeline/publishCopy";
import { classifyTitle, hasNameHead, makeRng, overusedOpeners, pickLength, pickRecipe, recipeBrief, type RecentReel } from "../src/lib/pipeline/variety";
import { checkSimilarity, endsOnMoral } from "../src/lib/pipeline/similarity";
import { anchorTime, toFactCards } from "../src/lib/pipeline/factCards";
import { resplitScript } from "../src/lib/pipeline/resplit";
import { rankTags, titleHead, type TagDiscovery } from "../src/lib/trends/youtubeTags";
import { chooseTags } from "../src/lib/pipeline/publishCopy";
import { judge, titleSimilarity } from "../src/lib/trends/channelStats";
import { applyShotPrompts, cleanShotPrompt, type ShotBrief } from "../src/lib/pipeline/shotPrompts";
import { parseReview } from "../src/lib/visuals/reviewImage";
import { adultsOnly } from "../src/lib/visuals/adultsOnly";
import { pickJudged, type PlannedTopic } from "../src/lib/pipeline/planTopics";
import { rankByVelocity } from "../src/lib/trends/youtubeTrends";
import { isDue, isPausedError, PAUSED_NO_INTERNET, PAUSED_INTERRUPTED } from "../src/lib/scheduler/schedule";
import {
    kenBurns,
    transitionFor,
    transitionFrames,
    transitionStyle,
    hookScale,
} from "../src/compositions/shotMotion";

const FPS = 30;

let failures = 0;
function check(label: string, ok: boolean, detail = "") {
    if (ok) console.log(`  ok   ${label}${detail ? ` — ${detail}` : ""}`);
    else { failures++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`); }
}

/** A 60s narration in ten beats, the shape the writer actually returns. */
function syntheticBeats() {
    const beats = [];
    let t = 0;
    for (let i = 0; i < 10; i++) {
        const length = 5000 + (i % 4) * 1200; // 5.0s - 8.6s
        beats.push({
            id: `beat-${i}`,
            narrationText: `beat ${i} ${"word ".repeat(14)}`.trim(),
            headline: `Beat ${i}`,
            visualPrompt: `a subject in a place, scene ${i}`,
            startMs: t,
            endMs: t + length,
        });
        t += length;
    }
    return beats;
}

console.log("shot plan");
const beats = syntheticBeats();
const shots = planShots(beats, undefined);
console.log(`  ${summarizeShotPlan(shots)}`);

check("more shots than beats", shots.length > beats.length, `${beats.length} -> ${shots.length}`);
check(
    "no shot outstays the maximum",
    shots.every((s) => s.durationInSeconds <= 3.6),
    `longest ${Math.max(...shots.map((s) => s.durationInSeconds)).toFixed(2)}s`,
);
check("no shot under the minimum", shots.every((s) => s.durationInSeconds >= 1.39));
check(
    "shots tile the beats with no gap or overlap",
    shots.every((s, i) => i === 0 || s.startMs === shots[i - 1].endMs) &&
        shots[0].startMs === beats[0].startMs &&
        shots[shots.length - 1].endMs === beats[beats.length - 1].endMs,
);
check("every shot has a frame type", shots.every((s) => !!s.shotType));

console.log("\nformat");
const hybrid = assignShotMedia(shots, "hybrid");
check("hybrid animates the hook", hybrid[0].backgroundType === "video");
check(
    "every motion shot carries a motion prompt",
    hybrid.every((s) => s.backgroundType !== "video" || !!s.motionPrompt),
);
check(
    "no still carries a motion prompt",
    hybrid.every((s) => s.backgroundType !== "image" || !s.motionPrompt),
);
check("stills format animates nothing", assignShotMedia(shots, "slideshow").every((s) => s.backgroundType === "image"));

console.log("\ntransitions");
const frames = shots.map((s) => Math.round(s.durationInSeconds * FPS));
const kinds = shots.map((_, i) => transitionFor(i, frames[i]));
const tally = kinds.reduce<Record<string, number>>((acc, k) => ({ ...acc, [k]: (acc[k] ?? 0) + 1 }), {});
console.log(`  mix: ${JSON.stringify(tally)}`);

check("cuts are the majority", (tally.cut ?? 0) > shots.length / 2, `${tally.cut ?? 0}/${shots.length}`);
check("a cut is opaque on its first frame", transitionStyle("cut", 0).opacity === 1);
check("a dissolve ramps up", transitionStyle("dissolve", 0).opacity === 0 && transitionStyle("dissolve", 6).opacity === 1);
check("a push enters offscreen and settles", transitionStyle("push", 0).offsetPercent === 100 && transitionStyle("push", 8).offsetPercent === 0);

console.log("\ncamera");
check(
    "the move completes inside the shot",
    kenBurns("wide", 1, 0).scale > kenBurns("wide", 0, 0).scale,
);
check(
    "a close-up moves far less than a detail insert",
    kenBurns("close", 1, 0).scale - kenBurns("close", 0, 0).scale <
        (kenBurns("detail", 1, 0).scale - kenBurns("detail", 0, 0).scale) / 2,
);
check("consecutive shots drift opposite ways", kenBurns("wide", 1, 0).x * kenBurns("wide", 1, 1).x < 0);
check("the hook punch settles to neutral", hookScale(0) > 1.05 && hookScale(20) === 1);

console.log("\nimage subject");
{
    // Exactly what was typed for the Eklavya reel, after Hindi is stripped.
    check("a possessed noun reduces to its owner", imageSubject("— Eklavya's thumb.") === "Eklavya", imageSubject("— Eklavya's thumb."));
    check("a leading dash is dropped", !imageSubject("— Maharana Pratap").startsWith("—"));
    check("a title clause is cut at the dash", imageSubject("Samudra Manthan — the churning of the ocean") === "Samudra Manthan");
    check("a plain name is left alone", imageSubject("Chhatrapati Shivaji") === "Chhatrapati Shivaji");
    check("a curly apostrophe works too", imageSubject("Karna\u2019s armour") === "Karna");
    check("empty input is safe", imageSubject("") === "");
}

console.log("\nshot framing");
{
    // What llm.ts actually produces: the writer's angle already baked in.
    const written = "Eklavya's thumb., Extreme close-up on hands, cinematic 3D render, ultra detailed, no text";
    const stripped = stripCameraAngle(written);
    check("an angle the writer supplied is removed", !/extreme close-up/i.test(stripped), stripped.slice(0, 46));
    check("the rest of the prompt survives", /cinematic 3D render/.test(stripped) && /Eklavya/.test(stripped));

    const split = planShots(
        [{ id: "b", narrationText: "a ".repeat(30), visualPrompt: written, startMs: 0, endMs: 9000 }],
        undefined,
    );
    check("a split beat carries exactly one camera direction", split.every(sh => {
        const hits = (sh.visualPrompt!.toLowerCase().match(/close-up|wide shot|medium shot|establishing|aerial/g) ?? []).length;
        return hits === 1;
    }), split.map(sh => (sh.visualPrompt ?? "").split(",")[0]).join(" | ").slice(0, 78));
    check("a prompt that is only an angle is not emptied", stripCameraAngle("wide establishing shot").length > 0);
}

console.log("\nnarration for speech");
{
    // The shape a model drifts back to: ellipses as dramatic pauses, which a
    // synthesiser reads as long dead stops.
    const staccato = "क्षीरसागर उबल रहा था... और आकाश काँप उठा। एक ओर देवता — दूसरी ओर असुर... और बीच में लालच।";
    const spoken = speakable(staccato);
    const strip = (t: string) => t.replace(/[।.!?,;:\s—–…]/g, "");

    check("hard pauses are removed", speakableDiff(spoken).pauses === 0, `${speakableDiff(staccato).pauses} -> 0`);
    check("no ellipsis survives", !/\.{3,}|…/.test(spoken));
    check("words are never changed, only punctuation", strip(staccato) === strip(spoken));
    check("no doubled commas", !/,\s*,/.test(spoken));
    check("no comma after a full stop", !/[।.!?]\s*,/.test(spoken));
    check("an ellipsis after a danda becomes nothing, not a comma", !/।\s*,/.test(speakable("वह गया।... फिर लौटा।")));
    check("empty input is safe", speakable("") === "");
}

console.log("\ncoverage");
const starts = shots.map((s) => Math.round((s.startMs / 1000) * FPS));
const ends = shots.map((s) => Math.round((s.endMs / 1000) * FPS));
const total = ends[ends.length - 1];
let uncovered = 0;
for (let f = 0; f < total; f++) {
    const covered = shots.some((_, i) => {
        const nextStart = starts[i + 1] ?? ends[i] + 200;
        const nextSpan = i + 1 < shots.length ? transitionFrames(transitionFor(i + 1, frames[i + 1])) : 0;
        return f >= starts[i] && f <= nextStart + nextSpan;
    });
    if (!covered) uncovered++;
}
check("no frame of the reel is uncovered", uncovered === 0, `${uncovered}/${total}`);

console.log("\nupload copy");
{
    const tags = normalizeHashtags(["#history", "History", "#Malik Ambar", "#shorts", "#a", "#b", "#c", "#d"]);
    check("#Shorts is no longer forced first", tags[0] === "#history");
    check("an overused hashtag is dropped", !normalizeHashtags(["#Itihas", "#Shivaji"], ["#itihas"]).includes("#Itihas"));
    check(
        "a tag in 3 of the last 5 uploads counts as overused, #Shorts never does",
        JSON.stringify(overusedHashtags([["#Shorts", "#Itihas"], ["#Shorts", "#Itihas"], ["#shorts", "#itihas", "#X"], ["#Y"]])) === JSON.stringify(["#Itihas"]),
    );
    check("hashtags are one word and deduplicated", tags.every((t) => !/\s/.test(t)) && tags.length === new Set(tags.map((t) => t.toLowerCase())).size);
    check("at most five hashtags", tags.length <= 5);

    const many = Array.from({ length: 80 }, (_, i) => `search phrase number ${i}`);
    const fitted = fitTags(many);
    const cost = fitted.reduce((n, t, i) => n + t.length + (t.includes(" ") ? 2 : 0) + (i ? 1 : 0), 0);
    check("tags fit YouTube's 500-character budget", cost <= 500, `${cost} chars, ${fitted.length} tags`);

    const copy = toPublishCopy(
        {
            title: "x ".repeat(80) + "#Shorts",
            description: "Hook <b>line</b>\n\n\n\nBody #tag inside",
            hashtags: ["#Itihas"],
            tags: ["a", "a", "b,c"],
            category: "Not a category",
        },
        { title: "fallback", script: "s", niche: "history", language: "hindi", artStyle: "realism" },
        "test",
    );
    check("title is at most 100 characters, with no hashtags", copy.title.length <= 100 && !copy.title.includes("#"), `${copy.title.length}`);
    check("description has no < or >", !/[<>]/.test(copy.description));
    check("description ends with the hashtag line, once", copy.description.endsWith("#Itihas") && !copy.description.includes("#tag"));
    check("an unknown category falls back to Education", copy.settings.category === "Education" && copy.settings.categoryId === "27");
    check("hindi maps to hi", copy.settings.language === "hi");
    check("photoreal styles are flagged for disclosure", copy.settings.alteredContent === true);
}

console.log("\nshot prompts");
{
    const long = "An old stone courtyard at dawn with a tall iron pillar standing in the middle, seen from far away.";
    const briefs = [{ visualPrompt: "a" }, { visualPrompt: "b" }, { visualPrompt: "c" }, { visualPrompt: "d" }];
    const out = applyShotPrompts(
        briefs,
        { shots: [{ index: 0, prompt: long }, { index: 1, prompt: long }, { index: 2, prompt: "short" }] },
        "soft light",
    );
    check("a good prompt is used, with the series look", out[0].visualPrompt === `${long}, soft light`);
    check("a duplicate keeps the shot's own prompt", out[1].visualPrompt === "b");
    check("an unusable prompt keeps the shot's own prompt", out[2].visualPrompt === "c");
    check("a skipped shot keeps its own prompt", out[3].visualPrompt === "d");
    check("devanagari is removed", !/[\u0900-\u097F]/.test(cleanShotPrompt(`${long} दिल्ली का स्तंभ`) ?? "x"));
    check("prompts are capped", (cleanShotPrompt("word ".repeat(200)) ?? "").length <= 350);

    const look = "adult Indian infantryman, olive drab uniform, olive steel helmet, rifle";
    const cast = {
        cast: [
            { id: "jawan", name: "Indian soldiers", look, bearing: "alert, disciplined" },
            { id: "jawan", name: "duplicate id", look: "red turban" },
            { id: "ghost", name: "no look" },
        ],
        shots: [
            { index: 0, prompt: `${long} Two Indian soldiers dig a trench.`, cast: ["jawan", "nobody"] },
            { index: 1, prompt: `${long} Indian soldiers wade through water.`, cast: ["jawan"] },
            { index: 2, prompt: `${long} An empty field at dawn.` },
        ],
    };
    const withCast = applyShotPrompts([{}, {}, {}] as ShotBrief[], cast, "soft light");
    check("every shot with a cast member gets the same look", withCast[0].visualPrompt!.includes(look) && withCast[1].visualPrompt!.includes(look));
    check("a duplicate cast id does not override the first look", !withCast.some((s) => s.visualPrompt?.includes("red turban")));
    check("a shot with no cast gets no costume", !withCast[2].visualPrompt!.includes(look) && withCast[2].visualPrompt!.endsWith("soft light"));
    check("bearing is attached too", withCast[0].visualPrompt!.includes("alert, disciplined"));
    check("no doubled full stop where the look joins", !withCast[0].visualPrompt!.includes(".."));
}

console.log("\nimage review");
check("a rejection is read", parseReview('{"ok":false,"problems":["rider backwards"],"fix":"rider faces forward"}')?.ok === false);
check("a garbled answer means not checked, not rejected", parseReview("not json") === null);
check("an answer with no verdict means not checked", parseReview('{"problems":[]}') === null);

console.log("\npaused reels");
check("no internet is retryable", isPausedError(PAUSED_NO_INTERNET));
check("an interrupted run is retryable", isPausedError(PAUSED_INTERRUPTED));
check("a real failure is not", !isPausedError("3 of 20 scenes have no image. Retry to generate just those."));
check("no error is not", !isPausedError(null));
check(
    "a paused reel does not hold up its series",
    isDue({ frequency: "daily", status: "active", hasInFlightReel: false }).due,
);

console.log("\nhindi numbers");
check("a year reads as a year", spellHindiNumbers("1757 में") === "सत्रह सौ सत्तावन में");
check("lakh grouping is a lakh, not a thousand", spellHindiNumbers("1,00,000 सैनिक") === "एक लाख सैनिक");
check("western grouping works too", spellHindiNumbers("80,000 सेना") === "अस्सी हज़ार सेना");
check("a short range borrows the century", spellHindiNumbers("1757-64") === "सत्रह सौ सत्तावन से सत्रह सौ चौंसठ");
check("percent and decimals", spellHindiNumbers("2.5%") === "दो दशमलव पाँच प्रतिशत");
check("devanagari digits", spellHindiNumbers("२३ जून") === "तेईस जून");
check("crore", spellHindiNumbers("1,25,50,000") === "एक करोड़ पच्चीस लाख पचास हज़ार");
check("years from 2000 read as numbers", spellHindiNumbers("2024") === "दो हज़ार चौबीस");
{
    const { text, numbers } = spellHindiNumbersWithMap("23 जून 1757 को, 3,000 सैनिक।");
    const timed = text.split(" ").map((word, i) => ({ word, start: i, end: i + 0.5 }));
    const shown = restoreDisplayNumbers(timed, numbers);
    check("captions show the digits", shown.map((w) => w.word).join(" ") === "23 जून 1757 को, 3,000 सैनिक।", shown.map((w) => w.word).join(" "));
    const year = shown.find((w) => w.word === "1757");
    check("a number's caption spans all its spoken words", year?.start === 2 && year?.end === 4.5);
    const missing = restoreDisplayNumbers(timed.filter((w) => w.word !== "तेईस"), numbers);
    check("a number the voice skipped does not swallow the rest", missing.some((w) => w.word === "1757"));
}

console.log("\ntopic discovery");
{
    const t = (title: string, score: number): PlannedTopic => ({
        title, subject: title, angle: "", rationale: "planner", trendSource: "evergreen", score,
    });
    const candidates = [t("a", 90), t("b", 40), t("c", 70)];
    const kept = pickJudged(candidates, [{ index: 1, score: 88, title: "b, sharper", why: "fresh" }, { index: 1, score: 10 }, { index: 7 }, { index: 2, score: 60 }], 2);
    check("the editor's order and scores win", kept?.[0].title === "b, sharper" && kept?.[0].score === 88);
    check("a repeated or unknown index is ignored", kept?.length === 2 && kept?.[1].title === "c");
    check("the editor's reason is kept", !!kept?.[0].rationale.includes("Editor: fresh"));
    check("unusable verdicts fall back", pickJudged(candidates, undefined, 2) === null && pickJudged(candidates, [{ index: 9 }], 2) === null);

    const day = 86_400_000;
    const ago = (d: number) => new Date(Date.now() - d * day).toISOString();
    const ranked = rankByVelocity([
        { title: "old hit", views: 1_000_000, publishedAt: ago(100) },
        { title: "new riser", views: 200_000, publishedAt: ago(5) },
    ]);
    check("a fast new video outranks a slow old one", ranked[0].title === "new riser");
}

console.log("\nadults only");
{
    const jeep = adultsOnly("An Indian commander stands beside a jeep. Two junior soldiers stand beside him.");
    check("'junior' is not drawn as a child", !/junior/i.test(jeep) && jeep.includes("lower-ranking adult soldiers"), jeep);
    check("people get the adult clause", jeep.endsWith("every person shown is a grown adult"));
    check("young soldiers get an adult age", adultsOnly("Three young soldiers dig a trench").includes("soldiers in their twenties"));
    check("a child that was asked for stays", adultsOnly("A boy carries water to the soldiers") === "A boy carries water to the soldiers");
    check("a landscape gets no people added", adultsOnly("Floodwater spreads across dark fields at night") === "Floodwater spreads across dark fields at night");
    check("the clause is added once", adultsOnly(adultsOnly("A king on a throne")) === adultsOnly("A king on a throne"));
}

console.log("\nvariety");
{
    check("how-titles are recognised in Hindi", classifyTitle("उंबरखिंड में मुग़ल सेना कैसे फंसी?") === "how");
    check("why-titles are recognised", classifyTitle("राजेंद्र चोल ने हमला क्यों किया?") === "why");
    check("a statement is a statement", classifyTitle("शेरशाह सूरी अपनी ही तोप से मरा") === "statement");
    check("the hook after the name is what gets classified", classifyTitle("दौलताबाद किला: मुग़ल सेना कैसे फंसी?") === "how" && classifyTitle("कालिंजर — जहाँ शेरशाह की जीत हार बनी") === "statement");
    check("a known-name head is recognised", hasNameHead("रणथंभौर का दर्रा: खिलजी की सेना पत्थरों का शिकार बनी") && !hasNameHead("जमशेदजी वाडिया के सागौन ने तोप के गोले निगल लिए"));

    const kings = (n: number): RecentReel[] =>
        Array.from({ length: n }, (_, i) => ({
            title: `जगह ${i} में सेना कैसे फंसी?`,
            script: `जब सेना ${i} घाटी में घुसी, तब सब बदल गया। अंत में यही साबित हुआ कि रणनीति सर्वोपरि है।`,
            durationMs: 70_000,
            recipe: null,
        }));
    const recent = kings(6);
    const recipe = pickRecipe(recent, { seriesTarget: 60, rng: makeRng(7) });
    check("after a run of how-titles, the next title is not a question", !["how", "why"].includes(recipe.titleShape), recipe.titleShape);
    check("length moves away from the last reels' 70s", Math.abs(recipe.targetSeconds - 70) >= 9, `${recipe.targetSeconds}`);
    check("lengths stay between 30 and 90s", [1, 2, 3, 4, 5, 6, 7, 8].every((seed) => { const l = pickLength(60, [], makeRng(seed)); return l >= 30 && l <= 90; }));
    check("an opener used twice lately is banned", overusedOpeners(recent).includes("जब"));
    const brief = recipeBrief(recipe, recent);
    check("the brief bans the habitual first word and the moral ending", brief.includes('"जब"') && brief.includes("Never close on a moral"));

    const used = pickRecipe([{ title: "a", script: "x", recipe: { opening: "climax", ending: "irony", captionLook: "gold-pop-box", motion: "calm" } }], { seriesTarget: 60, rng: makeRng(3) });
    check("the last reel's opening, ending, captions and motion are not reused", used.opening !== "climax" && used.ending !== "irony" && used.captionLook !== "gold-pop-box" && used.motion !== "calm");
}

console.log("\nsimilarity");
{
    const recent: RecentReel[] = [
        { title: "उंबरखिंड में मुग़ल सेना कैसे फंसी?", script: "जब कारतलब ख़ान भारी सेना लेकर उतरा, तो उसे लगा कि जीत तय है। सह्याद्रि के दुर्गम भूगोल में संख्या बल नहीं बल्कि रणनीति सर्वोपरि होती है।" },
        { title: "असल उत्तर में पैटन टैंक कैसे फंसे?", script: "जब पैटन टैंक पंजाब की सीमा पार कर आगे बढ़े, तब भारतीय सेना ने खेतों में पानी छोड़ दिया। वह मैदान पैटन नगर कहलाया।" },
    ];
    const copy = checkSimilarity({ title: "रणथंभौर में खिलजी की सेना कैसे पिसी?", script: "जब कारतलब ख़ान भारी सेना लेकर उतरा, तो उसे लगा कि जीत तय है। अंत में रणनीति सर्वोपरि होती है।" }, recent);
    check("a copied opening is caught", copy.issues.some((i) => i.includes("opening line")), copy.issues.join(" | "));
    check("a moral ending is caught", copy.issues.some((i) => i.includes("moral")));
    check("a third how-title in a row is caught", copy.issues.some((i) => i.includes("titles are also")));
    const fresh = checkSimilarity({ title: "शेरशाह सूरी अपनी ही तोप से मरा", script: "कालिंजर की दीवार के नीचे बारूद का एक ढेर रखा था। एक चिंगारी उड़ी, और सुल्तान का तंबू आग में घिर गया। उसकी आख़िरी आज्ञा थी कि हमला न रुके।" }, recent);
    check("a different story passes", fresh.issues.length === 0, fresh.issues.join(" | "));
    check("an irony ending is not a moral", !endsOnMoral("उसकी आख़िरी आज्ञा थी कि हमला न रुके।"));
}

console.log("\nfact cards and review");
{
    const words = "उस रात किले की दीवार पर सिर्फ चार सौ सैनिक थे और सामने पूरी सेना".split(" ").map((w, i) => ({ word: w, start: i * 1.5, end: i * 1.5 + 1 }));
    check("the fact appears when its anchor is spoken", anchorTime("चार सौ सैनिक", words, 60_000) === 10_500);
    check("an anchor not in the script falls mid-reel", anchorTime("नहीं है", words, 60_000) === 27_000);
    const cards = toFactCards({ place: { name: "कालिंजर", region: "उत्तर प्रदेश", lat: 25.01, lon: 999 }, when: "1545", fact: "null", source: "", mood: "sad" }, words, 60_000, "test");
    check("bad coordinates, empty strings and unknown moods are dropped", cards.place?.lon === undefined && cards.place?.lat === 25.01 && !cards.fact && !cards.source && !cards.mood);

    const scenes = [{ narrationText: "एक दो तीन चार।" }, { narrationText: "पाँच छह।" }, { narrationText: "सात आठ नौ दस।" }];
    const split = resplitScript("पहला वाक्य। दूसरा वाक्य। तीसरा वाक्य। चौथा वाक्य।", scenes);
    check("an edited script keeps every scene, in whole sentences", split.every((s) => s.narrationText && /।$/.test(s.narrationText)) && split.map((s) => s.narrationText).join(" ") === "पहला वाक्य। दूसरा वाक्य। तीसरा वाक्य। चौथा वाक्य।");

    const base = toPublishCopy({ title: "t", description: "Body", hashtags: ["#Kalinjar"] }, { title: "t", script: "s", niche: "h", language: "hindi" }, "test");
    const sourced = withSource(base, "Jadunath Sarkar, Shivaji and His Times", "hindi");
    check("the source goes above the hashtag line", sourced.description.endsWith("#Kalinjar") && sourced.description.includes("स्रोत: Jadunath Sarkar"));
}

console.log("\ntags from youtube");
{
    const videos = [
        { channel: "History Express", tags: ["murud janjira fort history", "Shorts", "History Express"], hashtags: [], weight: 3 },
        { channel: "Traveller Rishabh", tags: ["Murud Janjira Fort History", "alibaug tourist places"], hashtags: [], weight: 1 },
        { channel: "Kile", tags: ["murud janjira fort history", "my channel tag"], hashtags: [], weight: 1 },
        { channel: "Kile", tags: ["my channel tag"], hashtags: [], weight: 1 },
    ];
    const ranked = rankTags(videos, (v) => v.tags);
    check("a tag counts only when two channels use it", ranked.length === 1 && ranked[0].channels === 3, JSON.stringify(ranked));
    check("generic tags and channel names are dropped", !ranked.some((t) => /shorts|history express/i.test(t.tag)));
    check("the opening name of a Hindi title is the search head", titleHead("मुरुड जंजीरा के खारे समंदर में मीठा पानी कहाँ से आया?") === "मुरुड जंजीरा");

    const d: TagDiscovery = {
        queries: ["q"], videosSeen: 4, fetchedAt: "",
        tags: [{ tag: "murud janjira fort history", channels: 3, score: 5 }, { tag: "janjira killa", channels: 2, score: 2 }],
        hashtags: [], searches: ["murud janjira history"],
    };
    const chosen = chooseTags(["invented phrase", "Murud Janjira History", "janjira killa"], d);
    check("found tags come before invented ones", chosen.tags[0] === "Murud Janjira History" && chosen.tags[chosen.tags.length - 1] === "invented phrase", chosen.tags.join(" | "));
    check("a short list is topped up from what most channels use", chosen.tags.includes("murud janjira fort history") && chosen.fromYouTube === 3);
    const enough = chooseTags(["a b", "c d", "e f", "g h", "i j", "k l"].map((t, i) => (i === 0 ? "murud janjira history" : t)), {
        ...d,
        searches: ["murud janjira history", "c d", "e f", "g h", "i j", "k l"],
    });
    check("a full list from the model gets nothing added", !enough.tags.includes("murud janjira fort history"));
}

console.log("\nchannel performance");
{
    const now = Date.parse("2026-12-12T00:00:00Z");
    const v = (id: string, views: number, daysAgo: number) => ({
        videoId: id, title: id, views, likes: 0, comments: 0, reelId: null,
        publishedAt: new Date(now - daysAgo * 86_400_000),
    });
    const perf = judge([v("daulatabad", 34814, 25), v("a", 1400, 20), v("b", 1300, 18), v("c", 1500, 15), v("teak", 400, 10), v("new", 50, 1), v("old", 99999, 200)], now);
    check("the median is the channel's own, from judged recent videos", perf.median === 1400, `${perf.median}`);
    check("2× the median is a winner", perf.winners.map((w) => w.videoId).join() === "daulatabad");
    check("0.4× or less is a flop", perf.flops.map((w) => w.videoId).join() === "teak");
    check("a video under 3 days old is not judged", perf.videos.find((x) => x.videoId === "new")?.verdict === "too-new");
    check("videos older than the window are left out", !perf.videos.some((x) => x.videoId === "old"));
    check(
        "an upload matches its reel despite hashtags and emoji",
        titleSimilarity("मुरुड जंजीरा : समुद्र के बीच मीठा कुआँ? मुरुद जंजीरा का राज़! 😱💧 #Mystery #Forts #Shorts", "मुरुड जंजीरा: खारे समंदर के बीच मीठा पानी कहाँ से आया?") >= 0.2 &&
            titleSimilarity("जमशेदजी वाडिया के सागौन ने तोप के गोले निगल लिए #Shorts #JamsetjeeWadia", "जमशेदजी वाडिया के सागौन ने तोप के गोले निगल लिए") > 0.9,
    );
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
