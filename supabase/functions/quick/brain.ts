/* Homebase voice brain: turns one spoken sentence into one intent. Pure functions, no database,
 * so it can be tested on its own (node brain.test.mjs). The quick function carries out the intent.
 *
 * Intents: pet, note, like, grocery, got (grocery bought), done, paid, idea, ask, undo, help, add, unknown.
 */
export type Person = { id: string; first: string; me?: boolean };
/** pet: this home's pet. Leave it out for the original home (the owner's dog); null means no pet. */
export type Pet = { name: string; kind: string };
export type Ctx = { today: string; people: Person[]; parseQuick: (text: string, ctx: unknown) => any; grocerySection?: (name: string) => string; pet?: Pet | null };
export type Intent =
  | { kind: "pet"; walk: boolean; fed: boolean; pee?: boolean; poop?: boolean; by?: string }
  | { kind: "note"; text: string }
  | { kind: "like" }
  | { kind: "grocery"; items: string[] }
  | { kind: "got"; items: string[]; query: string }
  | { kind: "done"; query: string }
  | { kind: "paid"; query: string }
  | { kind: "idea"; title: string }
  | { kind: "ask"; topic: string; day: string | null; week: boolean; person: string | null; query: string }
  | { kind: "undo" }
  | { kind: "help" }
  | { kind: "thanks" }
  | { kind: "add"; parsed: any; maybeDone: string | null }
  | { kind: "unknown" };

// ---------- small date helpers (same rules as the app) ----------
const pad = (n: number) => String(n).padStart(2, "0");
const dn = (s: string) => { const [y, m, d] = s.split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
const fromDn = (n: number) => { const t = new Date(n * 864e5); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const addDays = (s: string, n: number) => fromDn(dn(s) + n);
const wday = (s: string) => (((dn(s) + 4) % 7) + 7) % 7;
const WDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// ---------- words ----------
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Siri often mishears the original home's dog name as one of these.
const DOG = "dog|doggy|doggo|doggie|pup|puppy|pupper|mallie|mally|malley|mallee|molly|mollie|mali|marley|mattie|maddie|the girl|her|she";
const PET_WORDS = "dog|doggy|doggo|doggie|pup|puppy|pupper|the girl|the boy|her|she|him";
/** Words that mean the pet in this home, or null when it has none. */
function petWords(ctx: Ctx): string | null {
  const p = ctx.pet;
  if (p === null) return null;
  if (!p || /^(mallie|mally|malley|mallee|molly|mollie)$/i.test(p.name)) return DOG;
  const name = p.name ? "|" + esc(p.name.toLowerCase().trim()) : "";
  const kind = p.kind === "cat" ? "|cat|kitty|kitten|kitty cat" : p.kind === "dog" ? "" : "|pet";
  return PET_WORDS + kind + name;
}
const PARTNER_WORDS = "my wife|my husband|my partner|my girlfriend|my boyfriend|my fiance|my fiancee|wife|husband|babe|baby|hon|honey|her|him";

function whoRe(ctx: Ctx) {
  const names = ctx.people.filter((p) => p.first).map((p) => esc(p.first.toLowerCase()));
  return `(?:${[...names, PARTNER_WORDS].join("|")})`;
}
const partnerOf = (ctx: Ctx) => ctx.people.find((p) => !p.me) ?? null;
const meOf = (ctx: Ctx) => ctx.people.find((p) => p.me) ?? null;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Strips "Hey Siri", "Update Homebase with", "please", "can you" and end punctuation. */
export function clean(raw: string) {
  let o = String(raw || "").replace(/[“”"]/g, "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i++) {
    const before = o;
    o = o.replace(/^(?:hey\s+|hi\s+)?siri[,\s]+/i, "")
      .replace(/^(?:(?:please\s+)?(?:update|tell|ask|log (?:to|in|on)|add to|put in|in)\s+)?(?:home\s?base|homebass|home bass|home face)\b\s*(?:with|that|to say|to|and)?\s*[:,.-]?\s*/i, "")
      .replace(/^(?:ok(?:ay)?|so|um+|uh+|yeah|yes|hey|alright|all right)[,\s]+/i, "")
      .replace(/^(?:please|can you|could you|would you|will you|i want to|i'd like to|i would like to|go ahead and|just)\s+/i, "")
      .replace(/[,\s]+please$/i, "");
    if (o === before) break;
  }
  return o.replace(/[.!]+$/, "").trim();
}

// ---------- fuzzy matching for "mark ... done", "paid the ... bill" ----------
const STOP = new Set(["the", "a", "an", "to", "my", "our", "of", "for", "and", "with", "on", "in", "at", "up", "out", "off", "is", "was",
  "it", "i", "we", "me", "did", "do", "done", "task", "bill", "just", "already", "finally", "all", "some", "this", "that", "today", "now"]);
const IRREG: Record<string, string> = {
  took: "take", taken: "take", did: "do", made: "make", paid: "pay", bought: "buy", got: "get", gotten: "get", went: "go", ate: "eat",
  ran: "run", swept: "sweep", threw: "throw", thrown: "throw", brought: "bring", gave: "give", wrote: "write", sent: "send", fed: "feed",
  drove: "drive", hung: "hang", hanged: "hang", spoke: "speak", washed: "wash", dried: "dry", folded: "fold", emptied: "empty",
  garbage: "trash", rubbish: "trash", bins: "trash", groceries: "grocery", vacuumed: "vacuum", mopped: "mop", mowed: "mow",
};
function stem(w: string) {
  w = IRREG[w] ?? w;
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ied")) w = w.slice(0, -3) + "y";
  else if (w.length > 3 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 4 && /(ch|sh|x|s)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  if (w.length > 3 && /(.)\1$/.test(w)) w = w.slice(0, -1);   // "mopped" -> "mopp" -> "mop"
  return w;
}
export const tokens = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/)
  .map((w) => w.replace(/'s$/, "").replace(/'/g, "")).filter((w) => w && !STOP.has(w)).map(stem).filter((w) => w && !STOP.has(w));
/** How well a spoken phrase matches an item's title: share of the title's words that were said (0-1),
 *  and share of the said words found in the title. */
export function matchScore(said: string, title: string) {
  const q = tokens(said), t = tokens(title);
  if (!q.length || !t.length) return { title: 0, said: 0 };
  const hit = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
  const tHit = t.filter((w) => q.some((x) => hit(x, w))).length;
  const qHit = q.filter((w) => t.some((x) => hit(x, w))).length;
  return { title: tHit / t.length, said: qHit / q.length };
}
export function bestMatch<T>(said: string, items: T[], titleOf: (x: T) => string, min = 0.5) {
  let best: T | null = null, score = 0;
  for (const it of items) {
    const s = matchScore(said, titleOf(it)); const v = s.title * 0.65 + s.said * 0.35;
    if (s.title >= min && s.said >= 0.34 && v > score) { best = it; score = v; }
  }
  return best ? { item: best, score } : null;
}
const splitItems = (s: string) => s.split(/\s*(?:,|\band\b|\bplus\b|&|\n)\s*/i).map((x) => x.replace(/^(?:some|a|an|the)\s+/i, "").trim()).filter(Boolean).slice(0, 25);

// ---------- the dog ----------
function petIntent(t: string, ctx: Ctx): Intent | null {
  const PW = petWords(ctx);
  if (!PW) return null;
  const dog = new RegExp(`\\b(${PW})\\b`).test(t);
  const words = t.split(" ").length;
  const future = /\b(tomorrow|tonight at|later|at \d|\d\s*(am|pm)|next|every|remind|need to|needs to|should|gotta|has to|have to|will)\b/.test(t);
  const pastWalk = /\b(walked|walkies|took (?:her|him|the dog|the pup|\w+) (?:out|outside|for a walk|on a walk)|went (?:on a walk|for a walk|out|outside)|let (?:her|the dog|\w+) out)\b/.test(t);
  const walkWord = /\b(walk|walks|walking|potty break)\b/.test(t) && (dog || words <= 3);
  const peeYes = /\b(peed|pee|pees|peeing|pee'd|wee|weed|wee'd|piss|pissed|tinkle|tinkled|number one|went potty|pottied|did her business|did his business)\b/.test(t);
  const poopYes = /\b(pooped|poop|poops|pooping|poo|pooed|poo'd|pood|dump|dumped|number two|did (?:a|her|his) (?:poop|number two)|crapped|shat|went poop)\b/.test(t);
  const noPee = /\b(no|didn'?t|did not|without|never|not)\s+(?:\w+\s+){0,2}(pee|peed|peeing|wee|pee'd)\b/.test(t);
  const noPoop = /\b(no|didn'?t|did not|without|never|not)\s+(?:\w+\s+){0,2}(poop|pooped|pooping|poo|number two)\b/.test(t);
  const fedStrong = /\b(fed|feed|feeding|fead|fet)\b/.test(t);
  const fedWeak = dog && /\b(ate|eaten|eat|breakfast|dinner|supper|food|kibble|meal|her bowl|fed her)\b/.test(t) && !/^(?:add|buy|get|pick up|grab|order)\b/.test(t);
  const walk = pastWalk || walkWord;
  const fed = fedStrong || fedWeak;
  const pee = noPee ? false : peeYes ? true : undefined;
  const poop = noPoop ? false : poopYes ? true : undefined;
  if (!walk && !fed && pee === undefined && poop === undefined) return null;
  // "walk the dog at 6" or "remind me to feed the dog" is a to-do, not a log
  if (future && !/\b(walked|fed|peed|pooped|ate)\b/.test(t)) return null;
  // whose walk: "Jordan walked her" logs it for Jordan
  let by: string | undefined;
  for (const p of ctx.people) if (p.first && new RegExp(`\\b${esc(p.first.toLowerCase())}\\b`).test(t)) { by = p.id; break; }
  if (!by && /^(?:my wife|my husband|wife|husband|she|he)\s/.test(t) && !dog) by = partnerOf(ctx)?.id;
  return { kind: "pet", walk: walk || pee !== undefined || poop !== undefined, fed, pee, poop, by };
}

// ---------- questions ----------
const ASK_START = /^(?:what|what's|whats|what is|what are|when|when's|whens|when is|where|who|who's|how|is|are|has|have|had|did|does|was|were|any|anything|tell me|show me|read me|read|give me|list|check if|check whether|remind me what|do (?:i|we|you|they|she|he|\w+) (?:have|need|work|owe|got)|am i|are we)\b/;
function askIntent(t: string, o: string, ctx: Ctx): Intent | null {
  const PW = petWords(ctx);
  const dogSaid = !!PW && new RegExp(`\\b(${PW})\\b`).test(t);
  const isQ = /\?\s*$/.test(o) || (ASK_START.test(t) && !/^(?:have to|has to|had to)\b/.test(t) && !(/^did (?:the|my|our)\b/.test(t) && !dogSaid) && !/^(?:read|list)\s+(?!me\b|out\b|the\b|my\b|our\b|what)/.test(t));
  if (!isQ) return null;
  const T = ctx.today;
  let day: string | null = null, week = false;
  if (/\btomorrow\b/.test(t)) day = addDays(T, 1);
  else if (/\b(this week|the week|next 7 days|next few days|coming up|upcoming|this weekend|weekend)\b/.test(t)) week = true;
  else if (/\b(today|tonight|now|right now)\b/.test(t)) day = T;
  else { const m = t.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/); if (m) { const i = WDAYS.indexOf(m[1]); day = addDays(T, (i - wday(T) + 7) % 7); } }
  let person: string | null = null;
  for (const p of ctx.people) if (p.first && new RegExp(`\\b${esc(p.first.toLowerCase())}('s)?\\b`).test(t)) { person = p.id; break; }
  if (!person && /\b(i|me|my|am i)\b/.test(t)) person = meOf(ctx)?.id ?? null;
  else if (!person && new RegExp(`\\b(${PARTNER_WORDS}|she|he|she's|he's)\\b`).test(t)) person = partnerOf(ctx)?.id ?? null;
  const topic =
    /\b(weather|rain|raining|rainy|snow|snowing|cold|hot|warm|temperature|degrees|forecast|umbrella|jacket|sunny|storm|stormy|windy)\b/.test(t) ? "weather" :
    /\b(grocer|groceries|grocery|shopping|store|costco|target|walmart|need from|to buy|buy)\b/.test(t) || /\bdo we (?:need|have)\b/.test(t) && !/\b(plans?|anything|going on)\b/.test(t) ? "grocery" :
    /\b(bills?|owe|payments?|pay|paid|rent|mortgage|due)\b/.test(t) && !/\bdue today\b.*\b(tasks?|to ?dos?)\b/.test(t) ? "bills" :
    /\b(notes?|messages?|left me|say|said|wrote)\b/.test(t) ? "notes" :
    /\b(ideas?|idea jar)\b/.test(t) ? "ideas" :
    /\bdate( night)?s?\b/.test(t) && !/\b(up ?date)\b/.test(t) ? "date" :
    /\b(birthday|birthdays|bday|anniversary|anniversaries|big days?)\b/.test(t) ? "big" :
    !!PW && new RegExp(`\\b(${PW}|walk|walked|walks|fed|feed|eat|ate|pee|peed|poop|pooped)\\b`).test(t) && !/\b(she|her)\b.*\b(work|working|shift)\b/.test(t) ? "pet" :
    /\b(work|working|works|shift|shifts|off|off work|schedule for work)\b/.test(t) ? "work" :
    /\b(to ?do|to-do|todos|tasks?|chores?|need to do|have to do|left to do|late|overdue)\b/.test(t) ? "todo" :
    "agenda";
  return { kind: "ask", topic, day, week, person, query: t };
}

// ---------- notes ----------
function noteIntent(t: string, o: string, ctx: Ctx): Intent | null {
  const W = whoRe(ctx);
  const pats = [
    new RegExp(`^(?:send|leave|write|post|drop|give|shoot|put)\\s+(?:${W}\\s+)?(?:(?:a|an|the|another)\\s+)?(?:quick\\s+|little\\s+|short\\s+|new\\s+)?(?:note|message|msg|text|reminder note)\\b\\s*(?:(?:to|for)\\s+${W}\\b)?\\s*(?:on homebase|in homebase)?\\s*(?:saying|that says|which says|that reads|reading|that|says|say|with|telling (?:her|him) (?:that)?|:|,|-)?\\s*`),
    new RegExp(`^(?:note|message|msg|post)\\b\\s*(?:(?:to|for)\\s+${W}\\b)?\\s*(?:saying|that says|that|says|:|,|-)?\\s*`),
    new RegExp(`^(?:tell|text|message|let|remind)\\s+${W}\\s+(?:know\\s+)?(?:that\\s+)?(?=\\S)(?!to\\s)`),
    new RegExp(`^(?:say|send)\\s+(?=.+\\s+to\\s+${W}$)`),
  ];
  for (let i = 0; i < pats.length; i++) {
    const m = t.match(pats[i]); if (!m) continue;
    let body = o.slice(m[0].length).trim();
    if (i === 3) body = body.replace(new RegExp(`\\s+to\\s+${W}$`, "i"), "");
    body = body.replace(/^(?:that|saying)\s+/i, "").trim();
    if (!body) continue;
    return { kind: "note", text: cap(body) };
  }
  return null;
}

// ---------- the main entry ----------
export function interpret(raw: string, ctx: Ctx): Intent {
  const o = clean(raw);
  const t = o.toLowerCase().replace(/\?+$/, "").trim();
  if (!t) return { kind: "help" };
  const W = whoRe(ctx);
  // the same words as said, with their original capitals
  const orig = (mm: RegExpMatchArray, i = 1) => { const start = (mm.index ?? 0) + mm[0].lastIndexOf(mm[i]); return o.substr(start, mm[i].length); };

  if (/^(?:undo(?: that| it| the last(?: one| thing)?)?|never ?mind|cancel that|take that back|oops|scratch that|delete that|remove that|that was wrong|that's wrong|wrong|go back)$/.test(t)) return { kind: "undo" };
  if (/^(?:thanks|thank you|thank u|thx|ty|cool|awesome|perfect|great|nice|ok|okay)(?: homebase| siri)?$/.test(t)) return { kind: "thanks" };
  if (/^(?:i love you|love you|i miss you|miss you|good ?night|good ?morning|have a good day|have a great day|xoxo|i'm home|im home|i'm on my way|on my way|omw|leaving now|heading home)(?: babe| baby| honey| hon)?$/.test(t.replace(new RegExp(`\\s+${W}$`), ""))) return { kind: "note", text: cap(o) };
  if (/^(?:help|what can (?:i|you) (?:say|do|ask)|what do you do|options|commands|how does this work|what can homebase do)$/.test(t)) return { kind: "help" };

  // liking a note
  if (new RegExp(`^(?:like|heart|love|thumbs up|acknowledge|ack)\\s+(?:${W}'?s?\\s+|the\\s+|that\\s+|last\\s+|latest\\s+|new\\s+|newest\\s+|recent\\s+)*(?:note|message|msg)s?$`).test(t) ||
      /^(?:like it|heart it|like that|heart that|got it|seen|saw it|i saw (?:it|the note|her note|his note))$/.test(t)) return { kind: "like" };

  const note = noteIntent(t, o, ctx); if (note) return note;
  const ask = askIntent(t, o, ctx); if (ask) return ask;

  // date ideas
  let m = t.match(/^(?:add\s+(?:a\s+|an\s+)?)?(?:new\s+)?(?:date\s+idea|idea for (?:a )?date(?: night)?|date night idea)s?\b\s*(?:[:,-]|of|for|to)?\s*(.+)$/) ||
    t.match(/^(?:add|put|save)\s+(.+?)\s+(?:to|in|on)\s+(?:the\s+|our\s+)?(?:idea jar|date ideas|ideas|ideas list|date jar)$/) ||
    t.match(/^idea\s*[:,-]\s*(.+)$/) || t.match(/^(?:we should|let's|lets)\s+(?:go|try|do)\s+(.+?)\s+(?:sometime|some time|one day|someday|for a date)$/);
  if (m) return { kind: "idea", title: cap(orig(m).trim()) };

  // bills paid: "paid the water bill", "water bill is paid", "mark rent paid"
  m = t.match(/^(?:i\s+|we\s+|just\s+)?(?:paid|have paid|already paid|payed)\s+(?:off\s+)?(?:the\s+|our\s+|my\s+)?(.+?)(?:\s+bill)?(?:\s+(?:today|already|just now))?$/) ||
    t.match(/^(?:the\s+|our\s+|my\s+)?(.+?)(?:\s+bill)?\s+(?:is|was|got|has been|is all|been)\s+paid(?:\s+off)?$/) ||
    t.match(/^(?:mark|set)\s+(?:the\s+)?(.+?)(?:\s+bill)?\s+(?:as\s+)?paid$/);
  if (m && !/\$|\bdollars?\b/.test(t)) return { kind: "paid", query: orig(m) };

  // the dog
  const pet = petIntent(t, ctx); if (pet) return pet;

  // groceries bought: "got milk and eggs", "bought bread"
  m = t.match(/^(?:i\s+|we\s+|just\s+)?(?:got|bought|picked up|grabbed|have|found)\s+(?:the\s+)?(.+?)(?:\s+(?:from|at)\s+(?:the\s+)?(?:store|grocery store|costco|target|walmart|\w+))?$/);
  if (m && !/\b(to|tomorrow|today at|at \d|appointment|for (?:a|the) )\b/.test(m[1])) return { kind: "got", items: splitItems(orig(m)), query: m[1] };

  // check things off: "mark laundry done", "done with the dishes", "trash is done", "finished vacuuming"
  m = t.match(/^(?:mark|check off|check|cross off|cross out|tick off|tick|complete|completed|finish|finished|done with|done|i finished|we finished|i did|we did|i've done|i've finished|i completed|we completed)\s+(?:the\s+|my\s+|our\s+)?(.+?)(?:\s+(?:as\s+)?(?:done|complete|completed|finished|off|off the list|off my list))?$/) ||
    t.match(/^(?:the\s+|my\s+|our\s+)?(.+?)\s+(?:is|are|was|were|has been|have been|got|is all|are all)\s+(?:done|finished|completed|complete|taken care of|handled|cleaned|sorted)$/);
  if (m && m[1] && !/^(it|that|this)$/.test(m[1])) return { kind: "done", query: orig(m) };

  // "remind Jordan to ..." / "ask Jordan to ..." becomes a to-do for Jordan
  let s = o;
  m = t.match(new RegExp(`^(?:remind|ask|have|get)\\s+(${W})\\s+to\\s+`));
  if (m) {
    const who = m[1], person = ctx.people.find((p) => p.first && p.first.toLowerCase() === who);
    const name = person ? person.first : (new RegExp(`^(?:${PARTNER_WORDS})$`).test(who) ? partnerOf(ctx)?.first : null);
    const rest = o.slice(m[0].length);
    const g = ctx.parseQuick(rest, { today: ctx.today, people: ctx.people });
    if (g && g.type === "grocery") return { kind: "grocery", items: g.items };
    const gi = rest.replace(/^(?:grab|get|buy|pick up)\s+(?:some\s+)?/i, "");
    if (/^(?:grab|get|buy|pick up)\s+/i.test(rest) && g && !g.date && !g.time && ctx.grocerySection && splitItems(gi).some((x) => ctx.grocerySection!(x) !== "other")) return { kind: "grocery", items: splitItems(rest.replace(/^(?:grab|get|buy|pick up)\s+(?:some\s+)?/i, "")) };
    s = rest + (name ? ` for ${name}` : "");
  }

  // explicit grocery phrasing
  m = t.match(/^(?:we(?:'re| are)\s+(?:out of|low on|running low on|almost out of)|out of|low on|running low on|almost out of|we need|need more|we need more|grab|pick up some|need|i need|get some|buy some)\s+(?!to\b)(.+)$/) ||
    t.match(/^(?:add|put)\s+(.+?)\s+(?:to|on|in)\s+(?:the\s+|my\s+|our\s+)?(?:grocery|groceries|shopping|store)(?:\s+list)?$/) ||
    t.match(/^(?:groceries|grocery|grocery list|shopping list|shopping)\s*[:,-]?\s*(.+)$/);
  if (m && !/\b(tomorrow|today|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|at \d|\d\s*(am|pm))\b/.test(m[1])) {
    const items = splitItems(orig(m)); if (items.length) return { kind: "grocery", items };
  }

  // everything else goes through the same quick add as the app
  s = s.replace(/^(?:add|put|create|schedule|put down|make)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:(?:task|to ?do|to-do|reminder|event|appointment)\s+(?:to|for|that)?\s*)?/i, (x) => /^make\s+(?!a\s+(?:task|to ?do|reminder|event))/i.test(x) ? x : "");
  const parsed = ctx.parseQuick(s, { today: ctx.today, people: ctx.people });
  if (!parsed) return { kind: "unknown" };
  // "remind me to call the vet tomorrow" is a to-do, even though "vet" sounds like an appointment
  if (/^(?:remind me to|don't forget to|dont forget to|remember to|i need to|i have to|we need to|need to)\b/i.test(o) && parsed.type === "event" && !parsed.time && parsed.kind === "event") parsed.type = "task";
  if (parsed.type === "grocery") return { kind: "grocery", items: parsed.items };
  // "I took out the trash" sounds like a finished to-do: check that first, else add it
  const past = /\b(\w+ed|took|did|made|paid|bought|got|went|ran|swept|threw|brought|gave|wrote|sent|fed|drove|hung|done)\b/.test(t) && !parsed.date && !parsed.time;
  return { kind: "add", parsed, maybeDone: past ? s : null };
}
