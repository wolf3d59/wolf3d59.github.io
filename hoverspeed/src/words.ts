// The question bank for the quiz road: sentence completions in the style of
// the SAT, written for this game (not copied from any test), built on words the
// test keeps coming back to. Extra questions can be dropped onto the menu as a
// text file in the same one-line format.
//
//   sentence with ___ | right answer = short meaning | wrong | wrong | wrong | wrong
//
// The meaning is optional, and so are the last two wrong answers.

import type { BankQuestion } from "./bank.js";
import { MORE } from "./words2.js";

export interface Question {
  /** Stable id, so that what was missed can be asked again another day. */
  key: string;
  text: string;
  /** choices[0] is the right one, and they are shuffled when asked, unless `fixed`. */
  choices: string[];
  gloss: string;
  /** From a question bank: the choices stay in their printed order and `right` is the one. */
  fixed?: boolean;
  right?: number;
  /** Why each choice is right or wrong, shown after a miss. */
  why?: string[];
}

const BANK = `
The instructions were so ___ that half the class built the model one way and half built it another. | ambiguous = able to be understood in more than one way | concise | meticulous | benign | frugal
The ___ scientist checked every measurement three times before writing it down. | meticulous = extremely careful about details | impetuous | indolent | gregarious | cursory
Rather than waste words, the coach gave a ___ reply: "Run faster." | terse = brief and to the point, almost rude | verbose | eloquent | jubilant | ambivalent
The mayor's ___ speech went on for two hours and could have been said in ten minutes. | verbose = using more words than needed | concise | candid | timid | lucid
Because the medicine only ___ the pain and did not cure the illness, she still needed surgery. | alleviated = made less severe | exacerbated | fabricated | venerated | squandered
Scratching the rash only ___ it, turning a small itch into a painful sore. | exacerbated = made worse | alleviated | pacified | emulated | commended
The hermit was so ___ that he had not spoken to a neighbor in ten years. | reclusive = avoiding other people | gregarious | garrulous | benevolent | ostentatious
A ___ child, Mia loved parties and made friends within minutes of arriving anywhere. | gregarious = sociable; fond of company | reclusive | sullen | frugal | skeptical
Despite months of ___, including a flood and a failed harvest, the family refused to leave the farm. | adversity = hardship or misfortune | prosperity | levity | apathy | brevity
The detective was too ___ to accept the suspect's story without checking the facts. | skeptical = doubting; not easily convinced | credulous | apathetic | jubilant | naive
Only a ___ person would believe an email from a stranger promising a million dollars. | credulous = too ready to believe things | skeptical | shrewd | wary | pragmatic
The fashion for those shoes proved ___; by spring nobody wore them anymore. | ephemeral = lasting a very short time | perpetual | prodigious | notorious | arduous
Smartphones are now so ___ that it is hard to find a street without someone staring at a screen. | ubiquitous = found everywhere | obsolete | scarce | clandestine | dubious
Once the telephone arrived, the telegraph quickly became ___ and its offices closed. | obsolete = no longer used; out of date | ubiquitous | novel | lucrative | resilient
Purely ___, the doctor worked for free in the clinic and refused all praise. | altruistic = unselfishly concerned for others | mercenary | haughty | capricious | indolent
The king's ___ decisions, made on a whim and reversed the next day, kept the court in confusion. | capricious = changing suddenly without good reason | steadfast | judicious | benign | prudent
A ___ shopper, Grandpa compared prices in four stores to save fifty cents. | frugal = careful with money; thrifty | lavish | reckless | gullible | lethargic
The ___ mansion had gold faucets, marble floors, and a chandelier in every room. | opulent = richly luxurious | austere | modest | dilapidated | mundane
The monk's cell was ___: a bed, a chair, and bare stone walls. | austere = severely plain; without comfort | opulent | ornate | whimsical | cluttered
The ___ duke refused to speak to anyone he considered beneath him. | haughty = arrogantly proud | humble | affable | diffident | frugal
Too ___ to raise his hand, Sam knew the answer but stayed silent. | diffident = shy; lacking self-confidence | audacious | arrogant | belligerent | verbose
It was ___ of the climber to attempt the peak alone, in winter, without a rope. | audacious = recklessly bold | timid | prudent | tedious | benevolent
A ___ investor, she never put money into anything she had not studied carefully. | prudent = wise and careful about the future | reckless | hasty | gullible | flippant
He regretted his ___ decision to quit, made in a moment of anger without any plan. | impetuous = acting quickly without thought | deliberate | prudent | meticulous | tentative
The teacher ___ the students for running in the hall but did not punish them. | admonished = warned or scolded gently | extolled | emulated | exonerated | bolstered
Critics ___ the film as the finest of the decade and urged everyone to see it. | extolled = praised highly | derided | censured | disparaged | mitigated
The other children ___ his odd hat, laughing and pointing until he took it off. | derided = mocked; ridiculed | extolled | venerated | emulated | consoled
New evidence ___ the prisoner, proving he had been a hundred miles away that night. | exonerated = cleared of blame | incriminated | admonished | deterred | inundated
Fingerprints on the glass ___ the witness's claim that the suspect had been in the room. | corroborated = supported with evidence; confirmed | refuted | undermined | concealed | embellished
The experiment ___ the old theory, showing that its central prediction was simply wrong. | refuted = proved false | corroborated | substantiated | extolled | emulated
The fisherman ___ his story each time he told it, until the fish was the size of a boat. | embellished = added made-up details to | abridged | refuted | relinquished | scrutinized
Customs officers ___ every page of the passport, looking for signs of forgery. | scrutinized = examined very closely | neglected | squandered | lamented | embellished
Heavy rain ___ the rescue, slowing the trucks to a crawl on the mountain road. | impeded = got in the way of; slowed | expedited | bolstered | vindicated | extolled
To ___ the delivery, the company sent the package by air instead of by sea. | expedite = speed up | impede | deter | embellish | lament
High fences did little to ___ the deer, which simply jumped over them. | deter = discourage; prevent | entice | emulate | placate | corroborate
A good night's sleep ___ her confidence, and she walked into the exam smiling. | bolstered = strengthened; supported | undermined | depleted | censured | rebuked
Constant criticism ___ his confidence until he no longer trusted his own work. | undermined = weakened gradually | bolstered | fortified | extolled | expedited
He ___ his fortune on fast cars and parties, and was penniless by thirty. | squandered = wasted | hoarded | amassed | scrutinized | venerated
She tried to ___ the crying baby with a song and a warm bottle. | pacify = calm; soothe | provoke | vex | deride | rebuke
How the ancient builders moved such huge stones remains an ___ that no one has solved. | enigma = a mystery; a puzzle | anachronism | axiom | accolade | antidote
A wristwatch on a Roman soldier in the film was an obvious ___. | anachronism = something placed in the wrong time period | enigma | euphemism | accolade | antagonist
The cold snap in July was an ___; the rest of the summer was as hot as usual. | aberration = a departure from what is normal | affirmation | epitome | incentive | ovation
The professor's ___ lecture was packed with rare facts from a lifetime of reading. | erudite = showing great learning | ignorant | frivolous | terse | lethargic
The book's ___ subject, the grammar of a nearly extinct language, interests only a handful of specialists. | esoteric = understood by only a small group | popular | mundane | ubiquitous | conventional
His writing is so ___ that even difficult ideas seem simple and clear. | lucid = clear and easy to understand | opaque | abstruse | cryptic | convoluted
The note was ___: just three strange symbols and a number. | cryptic = mysterious; hard to understand | lucid | candid | verbose | explicit
She gave an ___ answer, neither yes nor no, so that she could not be blamed later. | equivocal = deliberately unclear; open to two meanings | emphatic | explicit | exact | absolute
I want your ___ opinion, even if the truth hurts my feelings. | candid = honest and direct | evasive | flattering | equivocal | guarded
Unable to choose, he ___ between the two colleges for weeks. | vacillated = wavered between choices | persevered | acquiesced | gloated | flourished
Though she disliked the plan, she ___ rather than start another argument. | acquiesced = gave in quietly | objected | retaliated | gloated | persisted
The mule was so ___ that no amount of pulling or coaxing could make it move. | obstinate = stubborn | docile | malleable | amiable | fickle
Gold is so ___ that it can be hammered into sheets thinner than paper. | malleable = easily shaped | brittle | rigid | volatile | opaque
The ___ student finished calculus at twelve and entered university at fourteen. | precocious = unusually advanced for one's age | mediocre | indolent | obstinate | belated
The ___ writer published forty novels and hundreds of short stories. | prolific = producing a great deal | idle | reticent | sporadic | frugal
Rain was ___ that month: a shower here and there, with long dry days between. | sporadic = happening at irregular intervals | incessant | perpetual | copious | torrential
The ___ barking kept the whole street awake; the dog did not stop once all night. | incessant = never stopping | sporadic | fleeting | subdued | intermittent
After the long illness he felt ___, barely able to get out of his chair. | lethargic = sluggish; without energy | vigorous | jubilant | zealous | agile
The team was ___ after the victory, cheering and dancing in the locker room. | jubilant = joyful; triumphant | despondent | apathetic | somber | lethargic
He was ___ after failing the exam a third time and wondered whether to give up entirely. | despondent = in low spirits; hopeless | jubilant | complacent | nonchalant | serene
Voters were ___ about the election; fewer than one in five bothered to vote. | apathetic = showing no interest | fervent | zealous | anxious | partisan
Success made the champion ___; she stopped training hard and lost the next match. | complacent = too pleased with oneself to keep trying | diligent | vigilant | humble | tenacious
A ___ fan, he had not missed a home game in thirty years. | zealous = passionately devoted | listless | fickle | tepid | reluctant
The bridge looked ___, swaying on frayed ropes above the gorge. | precarious = dangerously unstable | sturdy | serene | robust | mundane
Dark clouds and a sudden silence among the birds seemed ___ signs. | ominous = threatening; hinting that something bad is coming | auspicious | benign | trivial | jovial
The doctor was relieved to find the lump was ___ and needed no treatment. | benign = harmless | malignant | lethal | ominous | chronic
The remark seemed ___ enough, yet it started a quarrel that lasted years. | innocuous = harmless; unlikely to offend | malicious | scathing | provocative | ominous
Smoking has a ___ effect on the lungs, damaging them a little more each year. | deleterious = harmful | beneficial | negligible | soothing | fleeting
To be ___, a judge must listen to both sides without favoring either. | impartial = fair; not taking sides | partisan | biased | capricious | dogmatic
The rule seemed ___: no one could explain why hats were banned but scarves were allowed. | arbitrary = based on whim rather than reason | logical | judicious | essential | lenient
Scientists prefer ___ evidence, gathered by observation and experiment, to mere opinion. | empirical = based on observation or experiment | anecdotal | hypothetical | spurious | intuitive
The quotation turned out to be ___; the president had never said anything of the kind. | spurious = false; not genuine | authentic | verbatim | eloquent | candid
Her claim to have met the queen was ___, since she had never left her village. | dubious = doubtful; hard to believe | credible | plausible | indisputable | modest
The plan was not ___: it would have cost ten times the town's whole budget. | feasible = possible to do | futile | frugal | arduous | tentative
Bailing the boat with a teacup was ___; water poured in faster than they could remove it. | futile = pointless; having no effect | feasible | fruitful | prudent | pivotal
The climb was ___, taking nine hours over loose rock and ice. | arduous = very difficult and tiring | effortless | cursory | leisurely | trivial
He gave the report only a ___ glance, missing the error on the first page. | cursory = hasty; not thorough | meticulous | prolonged | rigorous | wary
She was ___ enough to notice at once that the two news reports contradicted each other. | astute = sharp; quick to notice and understand | oblivious | gullible | lax | obtuse
Her ___ handling of the complaint left both the customer and the waiter satisfied. | tactful = careful not to offend | blunt | callous | abrasive | haughty
Usually ___, Mr. Ito surprised us all by talking for an hour about his childhood. | reticent = unwilling to speak freely | garrulous | candid | effusive | boisterous
My ___ uncle can turn a simple hello into a twenty-minute conversation. | garrulous = very talkative | reticent | taciturn | laconic | aloof
The ___ cowboy answered every question with a single word. | laconic = using very few words | garrulous | verbose | effusive | eloquent
The lawyer's ___ closing speech moved several members of the jury to tears. | eloquent = fluent and persuasive in speech | inarticulate | terse | insipid | monotonous
The soup was ___: watery, unsalted, and without any flavor at all. | insipid = bland; lacking flavor or interest | savory | pungent | piquant | robust
The phrase "busy as a bee" is so ___ that it no longer makes readers picture anything. | hackneyed = overused; stale | novel | cryptic | vivid | eccentric
Her ___ design, unlike anything built before, won the architecture prize. | innovative = new and original | conventional | hackneyed | derivative | obsolete
He lived a ___ life, wearing a suit to the same office every day for forty years. | conventional = following what is usual | eccentric | whimsical | audacious | erratic
Our ___ neighbor keeps forty clocks, each set to a different time, in his front garden. | eccentric = odd; unconventional | conventional | mundane | austere | prudent
Her taste in music is ___, ranging from opera to hip-hop to Mongolian folk songs. | eclectic = drawn from many different sources | narrow | uniform | dogmatic | mundane
After a week of adventures, washing dishes seemed painfully ___. | mundane = ordinary; dull | exotic | thrilling | perilous | novel
The scholars treat the ancient text with ___, handling it only with gloves and in silence. | reverence = deep respect | contempt | levity | indifference | rancor
She looked at the cheater with ___, as though he were something stuck to her shoe. | contempt = scorn; the feeling that someone is worthless | reverence | empathy | admiration | nostalgia
Old songs filled him with ___ for the summers of his childhood. | nostalgia = a longing for the past | contempt | apathy | trepidation | rancor
Years after the lawsuit, there was still ___ between the two families, who refused to speak. | rancor = bitter, lasting resentment | camaraderie | harmony | reverence | levity
He felt deep ___ for breaking the window and offered to pay for it. | remorse = regret for doing wrong | rancor | elation | apathy | disdain
The village will ___ the loss of its only school, which closes in June. | lament = mourn; express sorrow over | celebrate | expedite | emulate | condone
The school does not ___ cheating; any student caught is suspended. | condone = overlook or accept (bad behavior) | condemn | censure | deter | lament
Young players try to ___ their heroes, copying every move they see on television. | emulate = imitate in order to equal | deride | disparage | deter | admonish
He was quick to ___ his rivals, calling their work lazy and worthless. | disparage = speak of as unimportant or bad | extol | emulate | venerate | bolster
Many cultures ___ their elders, seeking their advice on every important matter. | venerate = regard with great respect | deride | disparage | shun | rebuke
A helmet can ___ the damage of a fall, though it cannot prevent every injury. | mitigate = make less severe | exacerbate | embellish | instigate | corroborate
The new park did much to ___ life in the crowded district, giving children a place to play. | ameliorate = make better | exacerbate | impede | squander | undermine
The notes she took were ___, filling three notebooks in a single week. | copious = abundant; plentiful | meager | cursory | sparse | terse
After the storm, the office was ___ with calls from people who had lost power. | inundated = flooded; overwhelmed | starved | pacified | exonerated | emulated
The disease is ___ in the tropics but almost unknown in colder countries. | prevalent = widespread; common | obsolete | scarce | benign | novel
Kangaroos are ___ to Australia; they are found wild nowhere else. | indigenous = native to a place | foreign | hostile | immune | oblivious
Some fears, like a baby's fear of falling, appear to be ___ rather than learned. | innate = inborn; natural | acquired | feigned | obsolete | arbitrary
The laws of physics are ___; no vote or wish can alter them. | immutable = unchangeable | malleable | arbitrary | transient | volatile
The ___ gas could explode at the slightest spark. | volatile = unstable; liable to change suddenly | inert | stable | benign | stagnant
With no fresh water flowing in, the pond grew ___ and covered with green scum. | stagnant = not moving or flowing; stale | turbulent | pristine | volatile | lucid
The town's population is ___: workers arrive for the harvest and leave when it ends. | transient = staying only a short time | permanent | indigenous | stagnant | prolific
The team's play was ___: brilliant one week and hopeless the next. | erratic = unpredictable; inconsistent | steadfast | consistent | mundane | rigorous
Through fire, flood, and famine she remained ___ in her loyalty to the town. | steadfast = firm and unwavering | fickle | erratic | tentative | ambivalent
The ___ reporter kept asking the same question until the minister finally answered. | tenacious = persistent; not giving up | diffident | lethargic | complacent | fickle
The town proved ___, rebuilding within a year of the earthquake. | resilient = able to recover quickly | fragile | stagnant | despondent | obsolete
The ___ explorer crossed the desert alone, untroubled by danger. | intrepid = fearless | timid | wary | diffident | lethargic
Be ___ of offers that seem too good to be true. | wary = cautious; on guard | envious | fond | heedless | proud
I feel ___ about moving: excited by the new city but sad to leave my friends. | ambivalent = having mixed feelings | adamant | indifferent | jubilant | complacent
She was ___ that she would not sell the house, whatever price was offered. | adamant = refusing to change one's mind | ambivalent | tentative | dubious | nonchalant
The plans are still ___; nothing will be final until the committee meets. | tentative = not certain or fixed | definitive | immutable | adamant | conspicuous
He seemed ___ about the exam, shrugging and yawning while everyone else panicked. | nonchalant = calm and unconcerned | frantic | fervent | meticulous | despondent
In her bright orange coat she was ___ among the gray suits. | conspicuous = easily seen; standing out | obscure | hidden | mundane | reticent
The spies held ___ meetings in a basement, always after midnight. | clandestine = secret | public | conspicuous | candid | jubilant
With a ___ glance at the teacher, he slipped the note under his desk. | surreptitious = stealthy; done in secret | brazen | vacant | jubilant | haughty
The differences between the twins are ___; only their mother can tell them apart. | subtle = slight; hard to notice | blatant | conspicuous | drastic | copious
The last paragraph is ___; it only repeats what the essay has already said. | superfluous = unnecessary; more than is needed | essential | concise | pivotal | cogent
Don't waste time on ___ details like the color of the folder. | trivial = of little importance | crucial | pivotal | ominous | arduous
Her ___ argument, built step by step from solid evidence, convinced even her opponents. | cogent = clear, logical and convincing | spurious | tenuous | incoherent | frivolous
The judge dismissed the ___ lawsuit, in which a man sued a cloud for raining on his picnic. | frivolous = not serious; silly | cogent | grave | legitimate | prudent
A ___ leader, she cared less about theories than about what would actually work. | pragmatic = practical; concerned with results | dogmatic | whimsical | naive | sentimental
He was too ___ to consider any view but his own, however strong the evidence. | dogmatic = stubbornly sure one's own beliefs are right | open-minded | pragmatic | diffident | impartial
The film has a ___ charm, full of talking teapots and dancing umbrellas. | whimsical = playful; fanciful | somber | austere | pragmatic | ominous
The ___ old man complained about the soup, the chairs, the weather, and the waiter. | querulous = complaining; whining | amiable | stoic | jubilant | reticent
She remained ___ through the operation, never once crying out. | stoic = enduring pain without complaint | querulous | hysterical | fickle | petulant
The lake was ___ at dawn, without a ripple on its surface. | serene = calm; peaceful | turbulent | volatile | ominous | erratic
Our host was ___, greeting every guest warmly by name. | amiable = friendly | aloof | haughty | surly | querulous
`;

const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };

/** One question per line; lines that do not fit the format are skipped. */
export function parseQuestions(text: string): Question[] {
  const out: Question[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.split("|").map((p) => p.trim());
    if (parts.length < 3 || parts.length > 6 || parts.some((p) => !p)) continue;
    const sentence = parts[0].replace(/_{2,}/g, "___").slice(0, 400);
    if (!sentence.includes("___")) continue;
    const eq = parts[1].indexOf("="), right = (eq < 0 ? parts[1] : parts[1].slice(0, eq)).trim();
    const choices = [right, ...parts.slice(2)].map((c) => c.slice(0, 60));
    if (!right || new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) continue;
    out.push({ key: hash(sentence), text: sentence, choices, gloss: eq < 0 ? "" : parts[1].slice(eq + 1).trim().slice(0, 120) });
  }
  return out;
}

const EXTRA_KEY = "hoverspeed.questions", STATE_KEY = "hoverspeed.words";
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

const builtin = parseQuestions(BANK + MORE);
let extra = parseQuestions(get(EXTRA_KEY) || "");

// ---- a question bank read from the player's own file: while there is one, it is what
// gets asked, two vocabulary questions for every one of another kind. It is too big
// for localStorage, so it lives in IndexedDB and is read into memory at the start.
const fromBank = (b: BankQuestion): Question => ({ key: "b" + b.id, text: b.text, choices: b.choices, gloss: "", fixed: true, right: b.right, why: b.why });
const usable = (b: any) => b && typeof b.id === "string" && typeof b.text === "string" && Array.isArray(b.choices) && Array.isArray(b.why) && b.right >= 0 && b.right < b.choices.length;
let vocab: Question[] = [], other: Question[] = [], kept: BankQuestion[] = [];
function setBank(all: BankQuestion[]) {
  kept = all.filter(usable);
  vocab = kept.filter((b) => b.vocab !== false).map(fromBank);
  other = kept.filter((b) => b.vocab === false).map(fromBank);
}
const VOCAB_SHARE = 2 / 3;

function db(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open("hoverspeed", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
async function kv(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<any> {
  const d = await db();
  return new Promise((ok, fail) => {
    const t = d.transaction("kv", mode), r = f(t.objectStore("kv"));
    t.oncomplete = () => { d.close(); ok(r.result); };
    t.onerror = t.onabort = () => { d.close(); fail(t.error); };
  });
}
/** Resolves once any bank kept from an earlier visit is in memory. */
export const bankReady: Promise<void> = kv("readonly", (s) => s.get("bank")).then((a) => { if (Array.isArray(a)) setBank(a); }, () => {});
try { localStorage.removeItem("hoverspeed.bank"); } catch { /* ignore */ } // where a smaller one used to be kept

export const bankCount = () => ({ vocab: vocab.length, other: other.length });
/** Keep these questions (adding to any already kept). False if the browser will not store them. */
export async function addBank(qs: BankQuestion[]): Promise<boolean> {
  const have = new Set(kept.map((b) => b.id)), all = [...kept, ...qs.filter((b) => !have.has(b.id))];
  try { await kv("readwrite", (s) => s.put(all, "bank")); } catch { return false; }
  setBank(all);
  return true;
}
export async function clearBank() { setBank([]); try { await kv("readwrite", (s) => s.delete("bank")); } catch { /* ignore */ } }
/** What to draw the next question from. */
function everything(): Question[] {
  if (!vocab.length && !other.length) return [...builtin, ...extra];
  if (!other.length || (vocab.length && Math.random() < VOCAB_SHARE)) return vocab;
  return other;
}

export const extraCount = () => extra.length;
/** Add questions from a dropped file; returns how many of its lines were usable. */
export function addExtra(text: string): number {
  const fresh = parseQuestions(text), have = new Set([...builtin, ...extra].map((q) => q.key));
  const lines = (get(EXTRA_KEY) || "").split("\n").filter(Boolean);
  let n = 0;
  for (const q of fresh) {
    if (have.has(q.key)) continue;
    have.add(q.key); n++;
    lines.push([q.text, q.gloss ? `${q.choices[0]} = ${q.gloss}` : q.choices[0], ...q.choices.slice(1)].join(" | "));
  }
  set(EXTRA_KEY, lines.join("\n"));
  extra = parseQuestions(lines.join("\n"));
  return n;
}
export function clearExtra() { set(EXTRA_KEY, ""); extra = []; }

// ---- which to ask: everything once before anything twice, and what was missed comes back

interface State { seen: string[]; missed: string[] }
function load(): State {
  try {
    const s = JSON.parse(get(STATE_KEY) || "null");
    if (s && Array.isArray(s.seen) && Array.isArray(s.missed)) return { seen: s.seen.map(String), missed: s.missed.map(String) };
  } catch { /* start again */ }
  return { seen: [], missed: [] };
}
const state = load();
const any = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

/** The next question, never one of `not` (those already asked in this run). */
export function pickQuestion(not: Set<string>): Question {
  const from = everything(), all = from.filter((q) => !not.has(q.key));
  const pool = all.length ? all : from;
  const again = pool.filter((q) => state.missed.includes(q.key));
  if (again.length && Math.random() < 0.3) return any(again);
  let unseen = pool.filter((q) => !state.seen.includes(q.key));
  if (!unseen.length) { state.seen = []; unseen = pool; }
  return any(unseen);
}

export function recordAnswer(key: string, right: boolean) {
  if (!state.seen.includes(key)) state.seen.push(key);
  state.missed = state.missed.filter((k) => k !== key);
  if (!right) state.missed.push(key);
  set(STATE_KEY, JSON.stringify({ seen: state.seen.slice(-2000), missed: state.missed.slice(-200) }));
}
