/**
 * Keeps people in generated pictures adult unless a child was asked for.
 *
 * The storyboard writer describes rank and role in words an image model reads
 * as age: "two junior soldiers" came back from FLUX as a uniformed boy beside
 * an officer. Nothing in the script asked for a child, and a child in a war
 * scene is the kind of mistake that makes a viewer leave. FLUX has no negative
 * prompt, so the guard has to be said positively and the ambiguous words have
 * to go before the model sees them.
 */

/** Words that genuinely ask for a child. When present, the prompt is left alone. */
const CHILD_WORDS =
    /\b(child|children|childhood|kid|kids|boy|boys|girl|girls|infant|infants|baby|babies|toddler|toddlers|teen|teens|teenage|teenager|teenagers|youngster|youngsters|schoolchild|schoolchildren|orphan|orphans|newborn|young prince|young princess)\b/i;

/** Nouns that put a person in the picture, so the adult clause is worth adding. */
const PEOPLE_WORDS =
    /\b(man|men|woman|women|person|people|figure|figures|soldier|soldiers|officer|officers|commander|commanders|general|warrior|warriors|king|kings|queen|queens|emperor|empress|ruler|sultan|nawab|maharaja|raja|rani|minister|priest|monk|sage|merchant|merchants|villager|villagers|farmer|farmers|crowd|crew|troops|army|guard|guards|rider|riders|horseman|horsemen|archer|archers|sailor|sailors|worker|workers|engineer|engineers|scholar|messenger|spy|spies|prisoner|prisoners|jawan|jawans|cavalry|infantry|tank crew|pilot|pilots|he|she|his|her)\b/i;

/** "junior" and "young" describe age to an image model, whatever the writer meant. */
const AGE_AMBIGUOUS: Array<[RegExp, string]> = [
    [/\bjunior\b/gi, "lower-ranking adult"],
    [/\byouthful\b/gi, "adult"],
    [/\b(young)\s+(soldiers?|officers?|men|man|warriors?|recruits?|guards?|cadets?|troops|jawans?|sailors?|pilots?)\b/gi, "$2 in their twenties"],
    [/\bcadets?\b/gi, "adult trainee officers"],
    [/\b(recruits)\b/gi, "adult recruits"],
];

const ADULT_CLAUSE = "every person shown is a grown adult";

export function asksForChild(text: string | undefined | null): boolean {
    return !!text && CHILD_WORDS.test(text);
}

export function showsPeople(text: string | undefined | null): boolean {
    return !!text && PEOPLE_WORDS.test(text);
}

/**
 * Rewrites age-ambiguous wording and states that everyone is an adult.
 * A prompt that asks for a child, or shows no one, is returned unchanged.
 */
export function adultsOnly(prompt: string): string {
    if (!prompt || asksForChild(prompt) || !showsPeople(prompt)) return prompt;

    let out = prompt;
    for (const [pattern, replacement] of AGE_AMBIGUOUS) out = out.replace(pattern, replacement);
    return out.includes(ADULT_CLAUSE) ? out : `${out.replace(/[\s,.]+$/, "")}, ${ADULT_CLAUSE}`;
}
