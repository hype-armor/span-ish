/* The imperfect, and choosing between it and the preterite

   Forming the imperfect is the easiest thing in Spanish: two sets of endings
   and three irregular patterns. Choosing between it and the preterite is
   the hard part, and it is not about how long ago something happened — it is
   about whether you are reporting a finished event or describing the state of
   the world around one.

   `contrasts` drive the choice drill. Each sentence carries both real forms
   and `mood` says which one fits, so the wrong answer is always the other
   genuine form. Forms are listed yo, tú, él/ella, nosotros, ellos. */

window.MX = window.MX || {};

window.MX.imperfectEndings = [
  {
    kind: "-ar verbs", e: "-aba, -abas, -aba, -ábamos, -aban",
    ex: "hablaba, hablabas, hablaba, hablábamos, hablaban",
    n: "The nosotros form is the only one with a written accent.",
  },
  {
    kind: "-er and -ir verbs", e: "-ía, -ías, -ía, -íamos, -ían",
    ex: "comía, comías, comía, comíamos, comían",
    n: "One set for both, and every form carries its accent.",
  },
];

/* The three verbs that show the irregular patterns. */
window.MX.imperfectIrregular = [
  { v: "ser", f: "era, eras, era, éramos, eran", n: "Era mi maestro. The most used verb in the tense." },
  { v: "ir", f: "iba, ibas, iba, íbamos, iban", n: "Iba al mercado cada sábado." },
  { v: "ver", f: "veía, veías, veía, veíamos, veían", n: "Barely irregular — it just keeps the e of ver." },
];

/* Common tense cues. The context determines which tense fits. */
window.MX.aspectCues = [
  { cue: "ayer · anoche · la semana pasada", side: "pret", n: "A finished window of time. The event is over and bounded." },
  { cue: "de repente · en ese momento", side: "either", n: "Use the preterite to report an event that happened then: En ese momento sonó el teléfono. Use the imperfect to describe a state already true at that moment: En ese momento no sabía qué hacer." },
  { cue: "dos veces · una vez · tres días", side: "pret", n: "A counted number of times means a countable, finished event." },
  { cue: "siempre · todos los días · cada verano", side: "imp", n: "Use the imperfect to describe a routine: Iba al mercado todos los sábados. Use the preterite to present the series as finished: Durante tres años, fui al mercado todos los sábados." },
  { cue: "mientras", side: "imp", n: "Sets the scene something else happens inside." },
  { cue: "cuando era niño · de joven", side: "imp", n: "Describes a stretch of life rather than an event in it." },
  { cue: "generalmente · normalmente", side: "imp", n: "Explicitly says this was the usual state of affairs." },
];

window.MX.aspectContrasts = [
  {
    id: "ayer", cue: "ayer", mood: "pret",
    sents: [{ s: "Ayer ___ a mi abuela.", pret: "visité", imp: "visitaba", t: "Yesterday I visited my grandmother." }],
  },
  {
    id: "siempre-bici", cue: "siempre", mood: "imp",
    why: "Iba uses the imperfect to describe a childhood routine: riding to school by bike.",
    sents: [{ s: "De niño siempre ___ en bicicleta a la escuela.", pret: "fui", imp: "iba", t: "As a kid I always rode my bike to school." }],
  },
  {
    id: "derepente", cue: "de repente", mood: "pret",
    sents: [{ s: "Caminaba por el centro cuando de repente ___ un ruido.", pret: "escuché", imp: "escuchaba", t: "I was walking downtown when suddenly I heard a noise." }],
  },
  {
    id: "mientras", cue: "mientras", mood: "imp",
    sents: [{ s: "Mientras ___ la cena, sonó el teléfono.", pret: "preparé", imp: "preparaba", t: "While I was making dinner, the phone rang." }],
  },
  {
    id: "cuando-nino", cue: "the fear was already there when the puppy arrived", mood: "imp",
    resultsLabel: "tenía miedo",
    sents: [{ s: "De niño, ya ___ mucho miedo a los perros cuando llegó el cachorro.", pret: "tuve", imp: "tenía", t: "As a kid, I was already very afraid of dogs when the puppy arrived." }],
  },
  {
    id: "dos-veces", cue: "dos veces", mood: "pret",
    sents: [{ s: "___ a Oaxaca dos veces el año pasado.", pret: "fui", imp: "iba", t: "I went to Oaxaca twice last year." }],
  },
  {
    id: "todos-los-dias", cue: "todos los días", mood: "imp",
    why: "Leía uses the imperfect to describe a past routine: reading the newspaper every day.",
    sents: [{ s: "Mi abuelo ___ el periódico todos los días.", pret: "leyó", imp: "leía", t: "My grandfather read the newspaper every day." }],
  },
  {
    id: "anoche", cue: "anoche", mood: "pret",
    sents: [{ s: "Anoche ___ tarde a la casa.", pret: "llegué", imp: "llegaba", t: "Last night I got home late." }],
  },
  {
    id: "la-hora", cue: "telling the time", mood: "imp",
    sents: [{ s: "___ las tres de la tarde cuando salimos.", pret: "fueron", imp: "eran", t: "It was three in the afternoon when we left." }],
  },
  {
    id: "interrupcion", cue: "the interruption", mood: "pret",
    sents: [{ s: "Mientras yo cocinaba, alguien ___ la puerta una sola vez y se fue.", pret: "tocó", imp: "tocaba", t: "While I was cooking, someone knocked on the door just once and left." }],
  },
  {
    id: "la-edad", cue: "age in the past", mood: "imp",
    resultsLabel: "tenía 20 años",
    sents: [{ s: "___ veinte años cuando se casó.", pret: "tuvo", imp: "tenía", t: "She was twenty when she got married." }],
  },
  {
    id: "una-vez", cue: "una vez", mood: "pret",
    sents: [{ s: "Una vez ___ al volcán.", pret: "subimos", imp: "subíamos", t: "Once we climbed the volcano." }],
  },
  {
    id: "empezo", cue: "a clear starting point", mood: "pret",
    sub: "Actual start, not the scheduled time. Preterite or imperfect?",
    why: "Use the preterite because the sentence reports when the movie actually began. If it described the schedule, empezaba could fit.",
    sents: [{ s: "La película ___ a las ocho.", pret: "empezó", imp: "empezaba", t: "The movie started at eight." }],
  },
  {
    id: "generalmente", cue: "generalmente", mood: "imp",
    why: "Comprábamos uses the imperfect to describe a past routine: usually shopping at the market.",
    sents: [{ s: "Generalmente ___ en el mercado.", pret: "compramos", imp: "comprábamos", t: "We generally shopped at the market." }],
  },
];

/* Rule-level cards for the Rules deck. */
window.MX.ruleImperfect = [
  {
    q: "-ar verbs in the imperfect",
    sub: "Which endings?",
    a: "-aba, -abas, -aba, -ábamos, -aban",
    opts: [
      "-aba, -abas, -aba, -ábamos, -aban",
      "-ía, -ías, -ía, -íamos, -ían",
      "-é, -aste, -ó, -amos, -aron",
      "-o, -as, -a, -amos, -an",
    ],
    why: "hablaba, hablabas, hablaba, hablábamos, hablaban. Only nosotros takes an accent.",
  },
  {
    q: "-er and -ir verbs in the imperfect",
    sub: "Which endings?",
    a: "-ía, -ías, -ía, -íamos, -ían",
    opts: [
      "-ía, -ías, -ía, -íamos, -ían",
      "-aba, -abas, -aba, -ábamos, -aban",
      "-í, -iste, -ió, -imos, -ieron",
      "-o, -es, -e, -emos, -en",
    ],
    why: "comía and vivía take the same set, and every form keeps its accent.",
  },
  {
    q: "Irregular verbs in the imperfect",
    sub: "Which verbs show the irregular patterns?",
    a: "Three: ser, ir, ver",
    opts: ["Three: ser, ir, ver", "The same fifteen as the preterite", "None at all", "Around thirty"],
    why: "Ser, ir, and ver show the three patterns: era, iba, veía. Prever follows ver: prever → preveía.",
  },
  {
    q: "A habit: every day, always, as a child",
    sub: "Which tense describes it as a routine, without focusing on its end?",
    a: "Imperfect",
    opts: ["Imperfect", "Preterite"],
    why: "The imperfect describes the routine here. The preterite can present repeated actions as one finished series.",
  },
  {
    q: "One finished event: yesterday, twice, at eight",
    sub: "Preterite or imperfect?",
    a: "Preterite",
    opts: ["Preterite", "Imperfect"],
    why: "Bounded and over. Counting the times something happened is the giveaway.",
  },
  {
    q: "Eran las tres cuando salimos",
    sub: "Why is the first verb imperfect?",
    a: "It gives the background time for our departure",
    opts: [
      "It gives the background time for our departure",
      "Because ser is irregular in the preterite",
      "Because the sentence has two verbs",
      "Because it happened long ago",
    ],
    why: "Eran las tres sets the scene for salimos. In La reunión fue a las tres, the preterite places the meeting itself at three.",
  },
  {
    q: "Yo cocinaba cuando alguien tocó la puerta",
    sub: "Which verb is the interruption?",
    a: "tocó — the preterite one",
    opts: ["tocó — the preterite one", "cocinaba — the imperfect one", "Both equally", "Neither"],
    why: "The imperfect sets the scene and the preterite breaks into it. That pairing is the most common shape in the language.",
  },
];
