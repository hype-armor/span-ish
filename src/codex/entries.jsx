import React, { useState, useMemo, useEffect, useRef } from "../react.js";
import { Table, Speak, Lede, Cards, Card } from "../components/bits.jsx";
import { convert } from "../lib/suffix.js";
import {
  suffixes, converterExamples, genderEndings, genderExceptionTable,
  ruleVerbForms, ruleVerbEndings, ruleSubjunctiveForms, ruleAccents,
  vowels, consonants, xSounds, stressRules,
  irregularVerbs, preteriteStems, imperfectEndings, imperfectIrregular, aspectCues,
  periphrasis, subjunctiveTriggers, imperfectSubjunctiveEndings,
  imperfectSubjunctiveUses, imperfectSubjunctiveRegular,
  mexicanismos, diminutives, connectors,
} from "../lib/content.js";

/* The codex: everything the old tabs explained, with nothing dropped.
 *
 * Each region's reference material is broken into entries, and an entry taller
 * than the screen scrolls. This is the half of the app that is read rather
 * than answered, and reading is what scrolling is for.
 *
 * These exist to be read once. Nothing here is a retrieval attempt and nothing
 * here is scheduled; the missions are where the learning happens. Keeping the
 * two apart is the whole reason the reference is a place you visit rather than
 * something that scrolls past above a drill.
 */

/* The imperfect subjunctive is derived rather than restated, so the strong
   stems can never drift out of step with content/preterite.js. */
const derived = () =>
  preteriteStems.map((v) => {
    const ellos = v.f.split(",")[4].trim();
    return { v: v.v, ellos, a: ellos.replace(/ron$/, "") + "ra" };
  });

/* ---------- La Fragua's live converter ---------- */

const converterEmptyMessage = (result) => result
  ? "No rule matches that ending — try one below."
  : "Waiting for a word.";

function Converter() {
  const [word, setWord] = useState("information");
  const [status, setStatus] = useState("");
  const result = useMemo(() => convert(word), [word]);
  const timer = useRef(null);
  const composing = useRef(false);

  useEffect(() => () => clearTimeout(timer.current), []);

  const updateWord = (next, immediate = false) => {
    setWord(next);
    clearTimeout(timer.current);
    if (composing.current && !immediate) return;
    const announce = () => {
      const current = convert(next);
      setStatus(current?.ok ? `Suffix rule guess: ${current.stem}${current.tail}` : converterEmptyMessage(current));
    };
    // Keep the visible result live. Announce typed input only after a pause.
    if (immediate) announce();
    else timer.current = setTimeout(announce, 400);
  };

  return (
    <div className="machine">
      <p className="machine-label">Suffix rule guess</p>
      <input
        value={word}
        onChange={(e) => updateWord(e.target.value)}
        onCompositionStart={() => {
          composing.current = true;
          clearTimeout(timer.current);
        }}
        onCompositionEnd={(e) => {
          composing.current = false;
          updateWord(e.currentTarget.value);
        }}
        spellCheck="false"
        autoComplete="off"
        aria-label="English word to convert"
        placeholder="Type an English word…"
      />
      <div className="out">
        {result && result.ok ? (
          <>
            <span className="stem">{result.stem}</span>
            {/* keyed on the text so the tail re-animates when it changes */}
            <span className="tail" key={result.tail + result.stem}>{result.tail}</span>
          </>
        ) : (
          <span className="out-empty">
            {converterEmptyMessage(result)}
          </span>
        )}
      </div>
      <div className="machine-status" role="status" aria-atomic="true">{status}</div>
      {result && result.ok && (
        <p className="machine-note">
          <strong>A matching ending does not guarantee a valid translation.</strong>{" "}
          <b>{result.rule.en} → {result.rule.es}</b> · {result.rule.note} The result can also be missing a written accent.
        </p>
      )}
      <div className="chips">
        {converterExamples.map((example) => (
          <button key={example} className="chip chip-d" onClick={() => updateWord(example, true)}>{example}</button>
        ))}
      </div>
    </div>
  );
}

/* ---------- El Subjuntivo's trigger list, filtered ---------- */

const FILTERS = [
  ["all", "Everything"],
  ["sub", "Forces subjunctive"],
  ["ind", "Stays indicative"],
];

function Triggers() {
  const [filter, setFilter] = useState("all");
  const shown = subjunctiveTriggers.filter((t) =>
    filter === "all" || t.s === (filter === "sub"),
  );

  return (
    <>
      <div className="chips" role="group" aria-label="Filter triggers by mood" style={{ marginBottom: 14 }}>
        {FILTERS.map(([id, label]) => (
          <button key={id} className={"chip" + (filter === id ? " on" : "")} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label}
          </button>
        ))}
      </div>
      <Table head={["Trigger", "Means", "What follows"]}>
        {shown.map((t) => (
          <tr key={t.p}>
            <td className="key">{t.p}</td>
            <td className="dim">{t.m}</td>
            <td>
              {t.s === "either" ? (
                <>
                  <span className="pill pill-pri">Either mood</span>
                  <span className="gloss-t">{t.note}</span>
                </>
              ) : (
                <span className={"pill " + (t.s ? "pill-acc" : "pill-good")}>
                  {t.s ? "Subjunctive" : "Indicative"}
                </span>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

/* ---------- the entries ---------- */

export const CODEX = {
  rules: [
    {
      id: "why",
      short: "Why rules first",
      title: "Why the rules come first",
      Body: () => (
        <Lede>
          Every other region asks you to produce Spanish, which means recalling a rule and applying
          it in the same breath. This one drills the rules by themselves — the ending maps, the
          gender table, the verb paradigms, the subjunctive recipe — so that by the time you are
          filling in a sentence, the rule is already free and your attention can go to the sentence.
          The four chapters after this one are those tables. Read them once; the missions are where
          they get learned.
        </Lede>
      ),
    },
    {
      id: "suffixes",
      short: "Suffix map",
      title: "The suffix map, ending to ending",
      Body: () => (
        <>
          <Lede>
            Fifteen endings, each one a fixed swap. La Fragua is where they get applied to real
            words; this is the map itself.
          </Lede>
          <Table head={["English", "Spanish", "Example"]}>
            {suffixes.map((r) => (
              <tr key={r.en}>
                <td className="mono term">{r.en}</td>
                <td className="key">{r.es}</td>
                <td className="dim">{r.ex[0][1]}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "gender",
      short: "Gender",
      title: "Gender, settled by the ending",
      Body: () => (
        <>
          <Lede>
            Eight endings decide the article for the overwhelming majority of nouns. El o La argues
            the case and drills the exceptions; this is the rule to have cold.
          </Lede>
          <Table head={["Ending", "Article", "Example"]}>
          {genderEndings.map((r) => (
            <tr key={r.end}>
              <td className="mono term">{r.end}</td>
              <td className="key">{r.tendency && "usually "}{r.g === "f" ? "la" : "el"}</td>
              <td className="dim">{r.ex}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "endings",
      short: "Verb endings",
      title: "The verb endings worth knowing cold",
      Body: () => (
        <>
          <Lede>
            Three regular paradigms and the handful of tense endings that sit on top of them. Every
            other region assumes these, so they are the cheapest thing in the app to learn.
          </Lede>
          <Table head={["Form", "Endings"]}>
            {[...ruleVerbForms, ...ruleVerbEndings].map((r) => (
              <tr key={r.q}>
                <td className="term">{r.q}</td>
                <td className="key mono">{r.a}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "subjunctive",
      short: "Subjunctive recipe",
      title: "Building the present subjunctive",
      Body: ({ speak }) => (
        <>
          <Lede>
            A useful starting point: take the present yo form, drop the -o, and flip the vowel — -ar
            verbs take e, -er and -ir verbs take a. For example, tengo → teng- → tenga. Do not copy
            every stem change into every form: poder gives yo pueda but nosotros podamos.
            Memorize the six irregular verbs below.
          </Lede>
          <Table head={["Verb", "Subjunctive", "Why"]}>
            {ruleSubjunctiveForms.map((r) => (
              <tr key={r.v}>
                <td className="mono term">{r.v}</td>
                <td className="key">
                  <span className="row-flex">{r.a}<Speak text={r.a} speak={speak} /></span>
                </td>
                <td className="dim">{r.irr ? "Irregular — memorize. " : ""}{r.why}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "accents",
      short: "Written accents",
      title: "When the accent gets written",
      Body: () => (
        <>
          <Table head={["Words", "Why the accent"]}>
            {ruleAccents.map((r) => (
              <tr key={r.q}>
                <td className="key">{r.q}</td>
                <td className="dim">{r.a}. {r.why}</td>
              </tr>
            ))}
          </Table>
          <Lede style={{ marginTop: 18 }}>
            The stress rules in El Oído tell you where a word is stressed. These tell you when that
            stress has to be written down — the accent is never decoration, it is always correcting a
            default.
          </Lede>
        </>
      ),
    },
  ],

  suffix: [
    {
      id: "machine",
      short: "The converter",
      title: "Cognates, and the machine that makes them",
      Body: () => (
        <>
          <Lede>
            Both languages pulled the same words out of Latin, so thousands of them are cognates.
            These fifteen ending swaps can help you guess a Spanish cognate. Try an example or type an English word.
          </Lede>
          <Converter />
        </>
      ),
    },
    {
      id: "table",
      short: "The full table",
      title: "The full table",
      Body: () => (
        <Table head={["English", "Spanish", "Example", "Watch for"]}>
          {suffixes.map((r) => (
            <tr key={r.en}>
              <td className="mono term">{r.en}</td>
              <td className="key">{r.es}</td>
              <td className="dim">{r.ex[0][0]} → {r.ex[0][1]}</td>
              <td className="dim">{r.note}</td>
            </tr>
          ))}
        </Table>
      ),
    },
    {
      id: "false",
      short: "False friends",
      title: "The handful that lie",
      Body: () => (
        <Lede>
          A handful of these cognates lie. <em>Embarazada</em> is pregnant, not embarrassed;
          <em> éxito</em> is success, not exit; <em>constipado</em> means you have a head cold. And in
          Mexico, <em>molestar</em> only ever means to bother.
        </Lede>
      ),
    },
  ],

  sound: [
    {
      id: "vowels",
      short: "Five vowels",
      title: "The five vowel sounds",
      Body: ({ speak }) => (
        <>
          <Lede>
            Spanish has five basic vowel sounds. In some Mexican speech, unstressed vowels can sound
            shorter or weaker. Spanish does not routinely replace unstressed vowels with a schwa, like the first sound in English <em>about</em>.
            Use the examples below for clear pronunciation. The drills cover letter sounds and dictation.
          </Lede>
          <Cards cols={3}>
            {vowels.map((v) => (
              <Card className="lift" key={v.l}>
                <div className="row-flex" style={{ justifyContent: "space-between" }}>
                  <span className="row-flex" style={{ gap: 10 }}>
                    <span className="mono vowel-letter">{v.l}</span>
                    <span className="pill pill-acc">{v.s}</span>
                  </span>
                  <Speak text={v.w} speak={speak} label={"Play " + v.w} />
                </div>
                <div className="card-v">{v.g}</div>
                <div className="card-x mono">{v.w}</div>
              </Card>
            ))}
          </Cards>
        </>
      ),
    },
    {
      id: "consonants",
      short: "Consonants",
      title: "The consonants that differ",
      Body: ({ speak }) => (
        <Table head={["Letter", "Sound in Mexico", "Hear it"]}>
          {consonants.map((c) => (
            <tr key={c.l}>
              <td className="key" style={{ fontSize: 15 }}>{c.l}</td>
              <td>{c.r}{c.n && `. ${c.n}`}</td>
              <td className="dim">
                <span className="row-flex">{c.w}<Speak text={c.w} speak={speak} label={`Play ${c.l} examples`} /></span>
              </td>
            </tr>
          ))}
        </Table>
      ),
    },
    {
      id: "x",
      short: "The letter x",
      title: "The letter x, which has four values",
      Body: ({ speak }) => (
        <>
          <Lede>
            Old Spanish spelled a sh sound with x. In most words that sound later hardened into the j
            rasp, but the spelling never caught up — hence México. Indigenous place names went their
            own way, some keeping the sh and some softening to s.
          </Lede>
          <Cards cols={2}>
            {xSounds.map((x) => (
              <Card className="lift" key={x.s}>
                <div className="row-flex" style={{ justifyContent: "space-between" }}>
                  <span className="card-k mono" style={{ fontSize: 14 }}>{x.w}</span>
                  <span className="row-flex">
                    <span className="pill pill-acc x-sound-label">{x.s}</span>
                    <Speak text={x.ex} speak={speak} label={"Play " + x.ex} />
                  </span>
                </div>
                <div className="card-v">{x.n}</div>
              </Card>
            ))}
          </Cards>
        </>
      ),
    },
    {
      id: "stress",
      short: "Stress",
      title: "Stress is three lines",
      Body: () => (
        <Cards cols={3}>
          {stressRules.map((r) => (
            <Card className="lift" key={r.cond}>
              <div className="card-k" style={{ fontSize: 13.5 }}>{r.cond}</div>
              <div className="card-v">{r.rule}</div>
              <div className="card-x mono">{r.ex}</div>
            </Card>
          ))}
        </Cards>
      ),
    },
  ],

  verbs: [
    {
      id: "groups",
      short: "Three groups",
      title: "Three groups and four rogues",
      Body: () => (
        <>
          <Lede>
            Three ending tables cover every regular verb, and the irregulars are a closed set about
            this size. Nothing new joins it — verbs entering Spanish today are always regular -ar:
            googlear, tuitear, chatear.
          </Lede>
          <Cards cols={3}>
            <Card className="lift">
              <div className="card-k">yo-go group</div>
              <div className="card-v">
                When you conjugate these verbs in the present, the yo form ends in -go: tener → tengo,
                poner → pongo, salir → salgo. Some also change the stem in other present forms:
                tú tienes, but nosotros tenemos.
              </div>
            </Card>
            <Card className="lift">
              <div className="card-k">boot changers</div>
              <div className="card-v">
                The stem vowel shifts in every form except nosotros. Draw the grid and the shaded
                cells look like a boot.
              </div>
            </Card>
            <Card className="lift">
              <div className="card-k">the untameable four</div>
              <div className="card-v">
                ser, estar, ir, haber. No pattern at all — and the four you will use most, so
                memorize them outright.
              </div>
            </Card>
          </Cards>
        </>
      ),
    },
    {
      id: "ustedes",
      short: "No vosotros",
      title: "Mexico deletes a column",
      Body: () => (
        <>
          <Lede>
            Vosotros does not exist here. The plural "you" is always <em>ustedes</em>, formal or not,
            and it conjugates like ellos.
          </Lede>
          <Cards cols={2}>
            <Card className="lift">
              <div className="card-k">Five forms, not six</div>
              <div className="card-v">
                Every paradigm in this app has five slots. A textbook printed for Spain has six, and
                the one you can ignore is always the second-person plural.
              </div>
            </Card>
            <Card className="lift">
              <div className="card-k">It costs you nothing</div>
              <div className="card-v">
                Ustedes conjugates exactly like ellos, so dropping the column removes a whole set of
                endings rather than adding one.
              </div>
            </Card>
          </Cards>
        </>
      ),
    },
    {
      id: "closed",
      short: "The closed set",
      title: "The closed set of irregulars",
      Body: ({ speak }) => (
        <Table head={["Verb", "Meaning", "Yo", "Pattern"]}>
          {irregularVerbs.map((v) => (
            <tr key={v.v}>
              <td className="key">
                <span className="row-flex">{v.v}<Speak text={v.f} speak={speak} label={"Play " + v.v} /></span>
              </td>
              <td className="dim">{v.m}</td>
              <td className="mono term accent">{v.yo}</td>
              <td className="dim">{v.g}</td>
            </tr>
          ))}
        </Table>
      ),
    },
  ],

  past: [
    {
      id: "preterite",
      short: "One past tense",
      title: "One past does most of the work",
      Body: () => (
        <>
          <Lede>
            Mexico reaches for the simple past where Spain would use the present perfect — <em>ya
            comí</em>, not <em>ya he comido</em> — so this is the past tense you actually hear.
            Regular verbs follow the two ending tables in Los Cimientos. The irregulars are a closed
            set of about fifteen, and they are irregular together rather than each in its own way.
          </Lede>
          <Cards cols={3}>
            <Card className="lift">
              <div className="card-k">the usual endings</div>
              <div className="card-v">-e, -iste, -o, -imos, -ieron. With a stem ending in j, use -eron instead of -ieron in the third-person plural.</div>
            </Card>
            <Card className="lift">
              <div className="card-k">no written accents</div>
              <div className="card-v">
                tuve and tuvo, against regular hablé and habló. The stress moves back a syllable, so
                the accent has nothing to correct.
              </div>
            </Card>
            <Card className="lift">
              <div className="card-k">compare the stems</div>
              <div className="card-v">tuv- → tuvieron, pus- → pusieron, dij- → dijeron.</div>
            </Card>
          </Cards>
        </>
      ),
    },
    {
      id: "strong",
      short: "Strong preterites",
      title: "The strong preterites",
      Body: ({ speak }) => (
        <>
          {/* The two wrinkles are facts *about this table*, so they sit above it
              rather than closing the chapter before it. */}
          <Card className="edge">
            <div className="card-k">Two wrinkles worth knowing</div>
            <div className="card-v">
              A stem ending in <b>j</b> swallows the i in the ellos form: <b>dijeron</b>, not
              dijieron. And <b>ser</b> and <b>ir</b> share one set of forms outright — <em>fue un buen
              día</em> and <em>fue al mercado</em> are the same word doing two jobs.
            </div>
          </Card>
          <Table head={["Verb", "Stem", "Forms", "Note"]}>
          {preteriteStems.map((v) => (
            <tr key={v.v}>
              <td className="key">
                <span className="row-flex">{v.v}<Speak text={v.f} speak={speak} label={"Play " + v.v} /></span>
              </td>
              <td className="mono term accent">{v.stem}</td>
              <td className="dim mono small">{v.f}</td>
                <td className="dim">{v.n}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "imperfect",
      short: "The imperfect",
      title: "The other past tense",
      Body: () => (
        <>
          <Lede>
            The imperfect is the easiest tense in the language to form: two sets of endings and
            three irregular patterns. Choosing between it and the preterite is the part worth
            practising, and it has nothing to do with how long ago something happened.
          </Lede>
          <Table head={["Verbs", "Endings", "Example"]}>
            {imperfectEndings.map((e) => (
              <tr key={e.kind}>
                <td className="term">{e.kind}</td>
                <td className="key mono">{e.e}</td>
                <td className="dim mono small">{e.ex}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "imperfect-irregular",
      short: "Irregular patterns",
      title: "Three irregular imperfect patterns",
      Body: () => (
        <>
          <Lede>
            Ser, ir, and ver show the three irregular patterns in the imperfect. Other verbs can
            follow the same patterns: prever → preveía follows ver → veía.
          </Lede>
          <Cards cols={3}>
            {imperfectIrregular.map((v) => (
              <Card className="lift" key={v.v}>
                <div className="card-k mono primary">{v.v}</div>
                <div className="card-x mono">{v.f}</div>
                <div className="card-v">{v.n}</div>
              </Card>
            ))}
          </Cards>
        </>
      ),
    },
    {
      id: "choosing",
      short: "Which one, and why",
      title: "Which one, and why",
      Body: () => (
        <>
          <Lede>
            The preterite reports an event: it happened, it finished, you can count it. The imperfect
            describes the world the event happened in — what was going on, what used to be true, what
            time it was. Most sentences with both are the same shape: the imperfect sets the scene and
            the preterite interrupts it. <em>Cocinaba cuando alguien tocó la puerta.</em> These cues
            suggest a tense, but the context determines the choice.
          </Lede>
          <Table head={["Cue", "Common choice", "Because"]}>
            {aspectCues.map((c) => (
              <tr key={c.cue}>
                <td className="key">{c.cue}</td>
                <td>
                  {c.side === "either" ? "Either tense" : (
                    <span className={"pill " + (c.side === "pret" ? "pill-acc" : "pill-good")}>
                      {c.side === "pret" ? "Preterite" : "Imperfect"}
                    </span>
                  )}
                </td>
                <td className="dim">{c.n}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "meaning",
      short: "Four that change",
      title: "Four verbs change meaning, not just tense",
      Body: () => (
        <>
          <Lede>
            For most verbs the choice is aspect: the same event, reported or described. With these
            four verbs, the tense can also change how you understand the sentence.
          </Lede>
          <Table head={["Verb", "Preterite", "Imperfect"]}>
            <tr>
              <td className="key">saber</td>
              <td><b>supe</b> — {preteriteStems.find((v) => v.v === "saber")?.n}</td>
              <td className="dim">sabía — knew</td>
            </tr>
            <tr>
              <td className="key">conocer</td>
              <td><b>Conocí</b> a Ana en 2019. — I met Ana in 2019.</td>
              <td className="dim"><b>Conocía</b> bien a Ana. — I knew Ana well.</td>
            </tr>
            <tr>
              <td className="key">querer</td>
              <td><b>quiso</b> — wanted; the context can suggest an attempt · <b>no quiso</b> — didn’t want to; can mean refused</td>
              <td className="dim">quería — wanted</td>
            </tr>
            <tr>
              <td className="key">poder</td>
              <td><b>pude</b> — managed to</td>
              <td className="dim">podía — was able</td>
            </tr>
          </Table>
        </>
      ),
    },
  ],

  periphrasis: [
    {
      id: "patterns",
      short: "Ten patterns",
      title: "Ten useful verb patterns",
      Body: ({ speak }) => (
        <>
          <Lede>
            These helper-verb patterns are common in everyday Mexican Spanish. Many use an infinitive,
            such as <em>comer</em>, to talk about plans, recent actions, or habits. A bonus: Mexico prefers
            the simple past over the present perfect, so <em>ya comí</em> covers what Spain would say
            with <em>ya he comido</em>.
          </Lede>
          <Table head={["Pattern", "Means", "Example", "Note"]}>
            {periphrasis.map((p) => (
              <tr key={p.p}>
                <td className="key">{p.p}</td>
                <td className="dim">{p.m}</td>
                <td>
                  <span className="row-flex">
                    <span className="mono small">{p.ex}</span>
                    <Speak text={p.ex} speak={speak} />
                  </span>
                  <span className="gloss-t">{p.t}</span>
                </td>
                <td className="dim">{p.note}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
  ],

  subjunctive: [
    {
      id: "triggers",
      short: "The triggers",
      title: "Match the phrase, not the feeling",
      Body: () => (
        <>
          <Lede>
            Use this table to see when common phrases take the subjunctive or indicative.
            Some phrases allow both moods: after <em>después de que</em>, either can describe a past event.
          </Lede>
          <Triggers />
        </>
      ),
    },
    {
      id: "logic",
      short: "The logic",
      title: "The logic underneath",
      Body: () => (
        <Lede>
          When you state what you believe, you typically use the indicative: <em>creo que viene</em>.
          When you deny that belief, you typically use the subjunctive: <em>no creo que venga</em>.
          Time clauses work differently: after <em>después de que</em>, either mood can describe a past event.
        </Lede>
      ),
    },
    {
      id: "past",
      short: "In the past",
      title: "Once the sentence is in the past",
      Body: () => (
        <>
          <Lede>
            If a trigger already calls for the subjunctive and the clause is viewed from a past
            time, the imperfect subjunctive is common: <em>quiero que vengas</em> becomes <em>quería que vinieras</em>.
            A past main verb alone does not change the mood.
          </Lede>
          <Card className="edge">
            <div className="card-k">You already know how to build it</div>
            <div className="card-v">
              The present subjunctive comes from the yo present. This one comes from the <b>ellos
              preterite</b>: drop <b>-ron</b>, add <b>-ra</b>. Every irregularity carries over for
              free, so the fifteen strong preterites in El Pasado are the fifteen imperfect
              subjunctives — there is no second list to learn.
            </div>
          </Card>
          <Table head={["Endings", "Example", "Note"]}>
            {imperfectSubjunctiveEndings.map((e) => (
              <tr key={e.set}>
                <td className="mono term">{e.set}</td>
                <td className="dim mono small">{e.ex}</td>
                <td className="dim">{e.n}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "recipe",
      short: "The recipe",
      title: "The recipe, worked through",
      Body: ({ speak }) => (
        <Table head={["Verb", "Ellos preterite", "Imperfect subjunctive"]}>
          {[...imperfectSubjunctiveRegular, ...derived()].map((v) => (
            <tr key={v.v}>
              <td className="key">{v.v}</td>
              <td className="dim mono">{v.ellos}</td>
              <td className="mono term accent">
                <span className="row-flex">{v.a}<Speak text={v.a} speak={speak} /></span>
              </td>
            </tr>
          ))}
        </Table>
      ),
    },
    {
      id: "uses",
      short: "Where it turns up",
      title: "Where it turns up",
      Body: ({ speak }) => (
        <>
          <Table head={["Situation", "Example", "Why"]}>
            {imperfectSubjunctiveUses.map((u) => (
              <tr key={u.use}>
                <td className="key">{u.use}</td>
                <td>
                  <span className="row-flex">
                    <span className="mono small">{u.ex}</span>
                    <Speak text={u.ex} speak={speak} />
                  </span>
                  <span className="gloss-t">{u.t}</span>
                </td>
                <td className="dim">{u.n}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "si",
      short: "Hypothetical si",
      title: "If I had money, I would travel",
      Body: () => (
        <>
          <Lede>
            For a hypothetical situation like the one below, use the imperfect subjunctive after
            <em> si</em> and the conditional for the result. An open condition can use the indicative:
            <em> Si quieres, te acompaño.</em> If you want, I’ll go with you.
          </Lede>
          <Cards cols={2}>
            <Card className="lift">
              <div className="row-flex" style={{ justifyContent: "space-between" }}>
                <span className="card-k mono">si tuviera dinero, viajaría</span>
                <span className="pill pill-good">right</span>
              </div>
              <div className="card-v">If I had money, I would travel. <em>Tuviera</em> sets up the hypothetical condition; <em>viajaría</em> gives the result.</div>
            </Card>
            <Card className="lift">
              <div className="row-flex" style={{ justifyContent: "space-between" }}>
                <span className="card-k mono">si tendría dinero…</span>
                <span className="pill pill-bad">wrong here</span>
              </div>
              <div className="card-v">Use <em>tuviera</em>, not <em>tendría</em>, for this hypothetical condition.</div>
            </Card>
          </Cards>
        </>
      ),
    },
  ],

  gender: [
    {
      id: "endings",
      short: "The endings",
      title: "The ending tells you, nearly every time",
      Body: () => (
        <>
          <Lede>
            Gender gets taught as arbitrary and memorized word by word. It is not. Eight endings
            settle the overwhelming majority of nouns, and the leftovers are a short famous list worth
            learning as a group.
          </Lede>
          <Cards cols={2}>
            {genderEndings.map((e) => (
              <Card className="lift" key={e.end}>
                <div className="row-flex" style={{ justifyContent: "space-between" }}>
                  <span className="card-k mono" style={{ fontSize: 14 }}>{e.end}</span>
                  <span className={"pill " + (e.g === "f" ? "pill-acc" : "pill-pri")}>
                    {e.tendency && "usually "}{e.g === "f" ? "la" : "el"}
                  </span>
                </div>
                <div className="card-x mono">{e.ex}</div>
              </Card>
            ))}
          </Cards>
        </>
      ),
    },
    {
      id: "exceptions",
      short: "The exceptions",
      title: "The exceptions, learned as a group",
      Body: ({ speak }) => (
        <Table head={["Word", "Article", "Why it surprises"]}>
          {genderExceptionTable.map(([word, article, why]) => (
            <tr key={word}>
              <td className="key">
                <span className="row-flex">{word}<Speak text={word} speak={speak} /></span>
              </td>
              <td className="mono term">{article}</td>
              <td className="dim">{why}</td>
            </tr>
          ))}
        </Table>
      ),
    },
  ],

  mexicanismos: [
    {
      id: "swaps",
      short: "The swaps",
      title: "The swaps that matter",
      Body: ({ speak }) => (
        <>
          <Lede>
            Most Spanish courses are written for Peninsular Spanish, so they teach vocabulary that
            marks you instantly in Mexico City. You will be understood either way, but these are the
            swaps that matter — and one or two that avoid real embarrassment.
          </Lede>
          <Table head={["Mexico", "Spain", "English", "Note"]}>
            {mexicanismos.map((w) => (
              <tr key={w.mx}>
                <td className="key">
                  <span className="row-flex">{w.mx}<Speak text={w.mx} speak={speak} /></span>
                </td>
                <td className="dim">{w.sp}</td>
                <td className="dim">{w.en}</td>
                <td className="dim">{w.n}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
    {
      id: "diminutives",
      short: "Diminutives",
      title: "The diminutive is politeness",
      Body: ({ speak }) => (
        <>
          <Lede>
            Mexican Spanish attaches -ito and -ita constantly, and it almost never means small. It
            softens a request, hedges a commitment, or warms up a sentence. Picking up the habit is
            one of the fastest ways to stop sounding blunt.
          </Lede>
          <Cards cols={2}>
            {diminutives.map(([word, gloss]) => (
              <Card className="lift" key={word}>
                <div className="row-flex" style={{ justifyContent: "space-between" }}>
                  <span className="card-k mono primary" style={{ fontSize: 14 }}>{word}</span>
                  <Speak text={word} speak={speak} label={"Play " + word} />
                </div>
                <div className="card-v">{gloss}</div>
              </Card>
            ))}
          </Cards>
        </>
      ),
    },
    {
      id: "register",
      short: "Register",
      title: "Register, safest to riskiest",
      Body: () => (
        <Cards cols={3}>
          <Card className="lift">
            <div className="row-flex" style={{ justifyContent: "space-between" }}>
              <span className="card-k">usted</span>
              <span className="pill pill-good">safe</span>
            </div>
            <div className="card-v">
              Mexico is markedly more usted-forward than Spain. Use it with anyone older, any
              stranger, and anyone serving you. Nobody has ever been offended by it.
            </div>
          </Card>
          <Card className="lift">
            <div className="row-flex" style={{ justifyContent: "space-between" }}>
              <span className="card-k">tú</span>
              <span className="pill pill-pri">once invited</span>
            </div>
            <div className="card-v">
              Peers and colleagues you know, or anyone who tutears you first. Let the other person
              drop to tú before you do.
            </div>
          </Card>
          <Card className="lift">
            <div className="row-flex" style={{ justifyContent: "space-between" }}>
              <span className="card-k">güey / wey</span>
              <span className="pill pill-bad">not yet</span>
            </div>
            <div className="card-v">
              Dude. Constant among friends under forty and completely wrong from a stranger.
              Understand it, do not use it.
            </div>
          </Card>
        </Cards>
      ),
    },
  ],

  connectors: [
    {
      id: "phrases",
      short: "The connectors",
      title: "Fluency is mostly stalling, well executed",
      Body: ({ speak }) => (
        <>
          <Lede>
            Native speakers do not compose whole sentences before they start either. They open with a
            connector and assemble the rest while it is leaving their mouth. This is the Mexican set
            specifically — Spain's <em>vale</em> and <em>en plan</em> would mark you as having learned
            somewhere else.
          </Lede>
          <Table head={["Phrase", "Means", "When to use it"]}>
            {connectors.map((c) => (
              <tr key={c.p}>
                <td className="key">
                  {c.audioForms ? (
                    <span className="connector-forms">
                      {c.audioForms.map((form) => (
                        <span className="row-flex" key={form}>{form}<Speak text={form} speak={speak} /></span>
                      ))}
                    </span>
                  ) : (
                    <span className="row-flex">{c.p}<Speak text={c.p} speak={speak} /></span>
                  )}
                </td>
                <td className="dim">{c.m}</td>
                <td className="dim">{c.u}</td>
              </tr>
            ))}
          </Table>
        </>
      ),
    },
  ],

  arena: [
    {
      id: "why",
      short: "Why interleave",
      title: "Why everything at once",
      Body: () => (
        <>
          <Lede>
            A single-topic mission tells you which rule applies before you start — real Spanish does
            not. The Arena mixes cards from all ten regions. Each card keeps its own review
            schedule: cards you miss come back sooner, and cards you keep getting right come back
            at longer intervals.
          </Lede>
          <Cards cols={2}>
            <Card className="lift">
              <div className="card-k">Interleaving, not variety</div>
              <div className="card-v">
                Mixing decks helps because it puts confusable forms next to each other and makes you
                tell them apart. That is why every wrong answer here is a real competing form.
              </div>
            </Card>
            <Card className="lift">
              <div className="card-k">A weighted draw, not a fixed order</div>
              <div className="card-v">
                Regular Arena rounds draw cards at random. Due dates and review history affect a
                card’s chance of appearing, but do not set the order. New cards and cards that are
                not due yet can also appear.
              </div>
            </Card>
          </Cards>
        </>
      ),
    },
  ],
};

export const entriesFor = (regionId) => CODEX[regionId] || [];
