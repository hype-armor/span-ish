#!/usr/bin/env node
/* Content linter for content/*.js.
 *
 * The app reads these decks without validating them, and most mistakes are
 * silent rather than loud: a repeated key wipes out an earlier deck, a
 * duplicate identity field makes two cards share one scheduling slot, a typo
 * in `conf` quietly downgrades a drill's wrong answers. None of that throws.
 *
 * Run: node tools/check-content.js
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const CONTENT = path.join(ROOT, "content");

/* Load in the same order index.html does, so "later file wins" matches reality. */
const ORDER = ["glossary", "suffixes", "sound", "listening", "verbs", "preterite", "imperfect", "tenses", "subjunctive", "subjunctive-past", "gender", "mexicanismos", "connectors", "rules"];

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.jsx?$/.test(entry.name)) out.push(fs.readFileSync(full, "utf8"));
  }
  return out;
}

let failures = 0;
const fail = (where, msg) => { console.error(`  ✗ ${where}: ${msg}`); failures++; };

/* ---------- load, and catch keys that collide across files ---------- */

const shared = { window: {} };
vm.createContext(shared);
const owner = new Map();

for (const name of ORDER) {
  const file = path.join(CONTENT, name + ".js");
  if (!fs.existsSync(file)) { fail("content/" + name + ".js", "missing"); continue; }

  const solo = { window: {} };
  vm.createContext(solo);
  try {
    vm.runInContext(fs.readFileSync(file, "utf8"), solo);
  } catch (e) {
    fail("content/" + name + ".js", "does not evaluate: " + e.message);
    continue;
  }
  for (const key of Object.keys(solo.window.MX || {})) {
    if (owner.has(key)) {
      fail("content/" + name + ".js",
        `defines window.MX.${key}, already defined in content/${owner.get(key)}.js — ` +
        `the later file silently replaces the earlier deck`);
    } else {
      owner.set(key, name);
    }
  }
  vm.runInContext(fs.readFileSync(file, "utf8"), shared);
}

const MX = shared.window.MX || {};

/* ---------- helpers ---------- */

function deck(name) {
  const v = MX[name];
  if (!Array.isArray(v)) { fail(name, "missing, or not an array"); return null; }
  if (!v.length) { fail(name, "is empty"); return null; }
  return v;
}

/* Every entry must carry these fields, non-empty. */
function requireFields(name, fields, opts = {}) {
  const rows = deck(name);
  if (!rows) return;
  rows.forEach((row, i) => {
    for (const f of fields) {
      const v = row[f];
      if (v === undefined || v === null || v === "") fail(name, `entry ${i} is missing "${f}"`);
    }
  });
  if (opts.min && rows.length < opts.min) {
    fail(name, `has ${rows.length} entries; the drill needs at least ${opts.min} to build wrong answers`);
  }
}

/* Card ids are derived from these fields, so a repeat means two cards share
   one scheduling slot — you would answer one and both would advance. */
function requireUnique(name, label, keyFn) {
  const rows = MX[name];
  if (!Array.isArray(rows)) return;
  const seen = new Map();
  rows.forEach((row, i) => {
    const k = keyFn(row);
    if (seen.has(k)) fail(name, `entries ${seen.get(k)} and ${i} share ${label} "${k}", so they collide as one card`);
    else seen.set(k, i);
  });
}

function requireOneOf(name, label, values, valueFn) {
  const rows = MX[name];
  if (!Array.isArray(rows)) return;
  rows.forEach((row, i) => {
    const v = valueFn(row);
    if (!values.includes(v)) fail(name, `entry ${i} has ${label} "${v}"; expected one of ${values.join(", ")}`);
  });
}

/* `conf` names other entries to use as wrong answers. The app looks them up
   and silently falls back when a name does not resolve. */
function checkConf(name, keyFn) {
  const rows = MX[name];
  if (!Array.isArray(rows)) return;
  const keys = new Set(rows.map(keyFn));
  rows.forEach((row, i) => {
    for (const c of row.conf || []) {
      if (!keys.has(c)) fail(name, `entry ${i} lists conf "${c}", which matches no entry — the drill will quietly pick a random distractor instead`);
      if (c === keyFn(row)) fail(name, `entry ${i} lists itself in conf`);
    }
  });
}

/* Blanks are what the learner fills in. */
function requireBlank(name, sentsFn) {
  const rows = MX[name];
  if (!Array.isArray(rows)) return;
  rows.forEach((row, i) => {
    const sents = sentsFn(row) || [];
    if (!sents.length) fail(name, `entry ${i} has no sentences`);
    sents.forEach((s, j) => {
      if (!String(s.s || "").includes("___")) fail(name, `entry ${i} sentence ${j} has no ___ blank`);
      if (!s.t) fail(name, `entry ${i} sentence ${j} has no translation`);
    });
  });
}

/* The blank is replaced by the answer to build the model sentence, the audio
   and the explanation, so "___ ," renders as "Si quieres , te acompaño" —
   a space Spanish never writes, shown to the learner as the correct answer. */
function checkBlankSpacing(name, sentencesFn) {
  const rows = MX[name];
  if (!Array.isArray(rows)) return;
  rows.forEach((row, i) => {
    for (const s of sentencesFn(row)) {
      if (/___\s+[,.;:?!]/.test(String(s || ""))) {
        fail(name, `entry ${i} leaves a space between the blank and the punctuation, which survives into the filled-in sentence: ${s}`);
      }
    }
  });
}

/* ---------- the decks ---------- */

requireFields("glossary", ["term", "what"]);
requireUnique("glossary", "the term", (r) => r.term);
{
  /* Every term and alias is matched against prose, so two entries claiming the
     same word would make which definition opens arbitrary. */
  const claimed = new Map();
  (MX.glossary || []).forEach((r) => {
    for (const word of [r.term, ...(r.also || [])]) {
      const key = String(word).toLowerCase();
      if (claimed.has(key) && claimed.get(key) !== r.term) {
        fail("glossary", `"${word}" is claimed by both "${claimed.get(key)}" and "${r.term}"; matching would be arbitrary`);
      }
      claimed.set(key, r.term);
      if (word !== key) fail("glossary", `"${word}" should be lowercase; matching is case-insensitive and the text's own casing is kept`);
    }
  });

  /* A definition for a word the app never uses can never be opened.
     glossary.js is excluded from the corpus on purpose: every term appears in
     its own definition, so including it would make this check always pass. */
  const prose = [
    ...fs.readdirSync(CONTENT)
      .filter((f) => f !== "glossary.js")
      .map((f) => fs.readFileSync(path.join(CONTENT, f), "utf8")),
    ...walk(path.join(ROOT, "src")),
  ].join("\n").toLowerCase();
  (MX.glossary || []).forEach((r) => {
    const words = [r.term, ...(r.also || [])];
    const used = words.some((w) => new RegExp(`\\b${String(w).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(prose));
    if (!used) fail("glossary", `"${r.term}" never appears in any prose or card text, so it can never be clicked`);
  });
}

requireFields("suffixes", ["en", "es", "re", "tail", "ex", "note"]);
requireUnique("suffixes", "the English ending", (r) => r.en);
(MX.suffixes || []).forEach((r, i) => {
  if (!(r.re instanceof RegExp) && Object.prototype.toString.call(r.re) !== "[object RegExp]") {
    fail("suffixes", `entry ${i} ("${r.en}") has a non-regex "re"`);
  }
  (r.ex || []).forEach((pair, j) => {
    if (!Array.isArray(pair) || pair.length !== 2) fail("suffixes", `entry ${i} example ${j} is not an [english, spanish] pair`);
  });
});

/* A chip that matches no rule shows "no rule matches that ending". */
(MX.converterExamples || []).forEach((word) => {
  if (typeof word !== "string" || !word.trim()) { fail("converterExamples", `"${word}" is not a word`); return; }
  const hit = (MX.suffixes || []).some((s) => s.re && s.re.test(word));
  if (!hit) fail("converterExamples", `"${word}" matches no suffix rule, so the converter will reject it`);
});

requireFields("vowels", ["l", "s", "w", "g"]);
requireUnique("vowels", "the letter", (r) => r.l);
requireFields("consonants", ["l", "r", "w"]);
requireUnique("consonants", "the letter", (r) => r.l);
if (Array.isArray(MX.consonants)) {
  for (const { l, n, cue } of MX.consonants) {
    if (n !== undefined && (typeof n !== "string" || !n.trim())) fail("consonants", `"${l}" needs a non-empty note when specified`);
    if (cue !== undefined && (typeof cue !== "string" || !cue.trim())) fail("consonants", `"${l}" needs a non-empty cue when specified`);
  }
}
requireFields("xSounds", ["w", "s", "ex", "n"]);
requireUnique("xSounds", "the sound", (r) => r.s);
requireFields("stressRules", ["cond", "rule", "ex"], { min: 3 });
requireUnique("stressRules", "the condition", (r) => r.cond);
requireUnique("stressRules", "the card key", (r) => r.key ?? r.cond);
requireFields("dictation", ["w", "hint"]);
requireUnique("dictation", "the word", (r) => r.w);

requireFields("sentenceDictation", ["s", "t", "hint"]);
requireUnique("sentenceDictation", "the sentence", (r) => r.s);
(MX.sentenceDictation || []).forEach((r, i) => {
  /* These are heard and written back whole, so a blank would be unanswerable. */
  if (String(r.s).includes("___")) fail("sentenceDictation", `entry ${i} contains a ___ blank; these are written out in full`);
  if (!/\s/.test(String(r.s).trim())) fail("sentenceDictation", `entry ${i} ("${r.s}") is a single word; sound.js dictation covers those`);
});

requireFields("irregularVerbs", ["v", "m", "yo", "g", "f"]);
requireUnique("irregularVerbs", "the infinitive", (r) => r.v);
requireFields("verbSentences", ["v", "p", "a", "sents"]);
requireUnique("verbSentences", "the verb and answer", (r) => r.v + ":" + r.a);
requireBlank("verbSentences", (r) => r.sents);

requireFields("preteriteStems", ["v", "stem", "f", "n"]);
requireUnique("preteriteStems", "the verb", (r) => r.v);
(MX.preteriteStems || []).forEach((r, i) => {
  const forms = String(r.f).split(",").map((f) => f.trim());
  if (forms.length !== 5) fail("preteriteStems", `entry ${i} ("${r.v}") lists ${forms.length} forms; Mexico uses five (no vosotros)`);
  /* the whole point of the group is that none of them takes an accent */
  for (const form of forms) {
    if (/[áéíóú]/.test(form)) fail("preteriteStems", `"${form}" carries a written accent; strong preterites do not`);
  }
});
requireFields("preteriteSentences", ["v", "p", "a", "sents"]);
requireUnique("preteriteSentences", "the verb and answer", (r) => r.v + ":" + r.a);
requireBlank("preteriteSentences", (r) => r.sents);
/* every drilled answer has to be a form the stem table actually lists */
{
  const byVerb = new Map((MX.preteriteStems || []).map((r) => [r.v, String(r.f).split(",").map((f) => f.trim())]));
  (MX.preteriteSentences || []).forEach((r, i) => {
    const forms = byVerb.get(r.v);
    if (!forms) { fail("preteriteSentences", `entry ${i} drills "${r.v}", which has no row in preteriteStems`); return; }
    if (!forms.includes(r.a)) fail("preteriteSentences", `entry ${i} answers "${r.a}", which is not among ${r.v}'s forms (${forms.join(", ")})`);
  });
}

requireFields("imperfectEndings", ["kind", "e", "ex", "n"]);
requireUnique("imperfectEndings", "the verb class", (r) => r.kind);
requireFields("imperfectIrregular", ["v", "f", "n"]);
requireUnique("imperfectIrregular", "the verb", (r) => r.v);
(MX.imperfectIrregular || []).forEach((r, i) => {
  const forms = String(r.f).split(",").map((f) => f.trim());
  if (forms.length !== 5) fail("imperfectIrregular", `entry ${i} ("${r.v}") lists ${forms.length} forms; Mexico uses five (no vosotros)`);
});
requireFields("aspectCues", ["cue", "side", "n"]);
requireUnique("aspectCues", "the cue", (r) => r.cue);
requireOneOf("aspectCues", "side", ["pret", "imp", "either"], (r) => r.side);

requireFields("aspectContrasts", ["id", "cue", "mood", "sents"]);
requireUnique("aspectContrasts", "the id", (r) => r.id);
requireOneOf("aspectContrasts", "mood", ["pret", "imp"], (r) => r.mood);
(MX.aspectContrasts || []).forEach((r, i) => {
  const sents = r.sents || [];
  if (!sents.length) fail("aspectContrasts", `entry ${i} has no sentences`);
  sents.forEach((s, j) => {
    if (!String(s.s || "").includes("___")) fail("aspectContrasts", `entry ${i} sentence ${j} has no ___ blank`);
    if (!s.t) fail("aspectContrasts", `entry ${i} sentence ${j} has no translation`);
    if (!s.pret || !s.imp) fail("aspectContrasts", `entry ${i} sentence ${j} needs both a pret and an imp form`);
    /* the point of the drill is that the wrong answer is the other real form */
    if (s.pret === s.imp) fail("aspectContrasts", `entry ${i} sentence ${j} has identical forms, so the card has no answer`);
  });
});

requireFields("periphrasis", ["p", "m", "ex", "t", "note"], { min: 4 });
requireUnique("periphrasis", "the pattern", (r) => r.p);
checkConf("periphrasis", (r) => r.p);

requireFields("subjunctiveTriggers", ["p", "m"]);
requireUnique("subjunctiveTriggers", "the phrase", (r) => r.p);
if (Array.isArray(MX.subjunctiveTriggers)) MX.subjunctiveTriggers.forEach((r, i) => {
  if (typeof r.s !== "boolean" && r.s !== "either") fail("subjunctiveTriggers", `entry ${i} ("${r.p}") needs s: true, false, or "either"`);
  if (typeof r.note === "string" && r.note.trim()) return;
  if (r.s === "either") fail("subjunctiveTriggers", `entry ${i} ("${r.p}") needs a note explaining both moods`);
  else if (r.note !== undefined) fail("subjunctiveTriggers", `entry ${i} ("${r.p}") needs a non-empty note when specified`);
});
requireFields("subjunctiveSentences", ["id", "trig", "mood", "sents"]);
requireUnique("subjunctiveSentences", "the id", (r) => r.id);
requireOneOf("subjunctiveSentences", "mood", ["sub", "ind"], (r) => r.mood);
requireBlank("subjunctiveSentences", (r) => r.sents);
if (Array.isArray(MX.subjunctiveSentences)) MX.subjunctiveSentences.forEach((r, i) => {
  if (r.why !== undefined && (typeof r.why !== "string" || !r.why.trim())) {
    fail("subjunctiveSentences", `entry ${i} needs a non-empty explanation when specified`);
  }
  (r.sents || []).forEach((s, j) => {
    if (!s.ind || !s.sub) fail("subjunctiveSentences", `entry ${i} sentence ${j} needs both ind and sub forms`);
    if (s.ind === s.sub) fail("subjunctiveSentences", `entry ${i} sentence ${j} has identical ind and sub forms, so the card has no answer`);
    if (s.cue !== undefined && (typeof s.cue !== "string" || !s.cue.trim())) {
      fail("subjunctiveSentences", `entry ${i} sentence ${j} needs a non-empty cue when specified`);
    }
  });
});

requireFields("imperfectSubjunctiveEndings", ["set", "ex", "n"]);
requireUnique("imperfectSubjunctiveEndings", "the ending set", (r) => r.set);
requireFields("imperfectSubjunctiveRegular", ["v", "ellos", "a"]);
requireUnique("imperfectSubjunctiveRegular", "the verb", (r) => r.v);
requireFields("imperfectSubjunctiveUses", ["use", "ex", "t", "n"]);
requireUnique("imperfectSubjunctiveUses", "the situation", (r) => r.use);

/* The drill derives these forms by dropping -ron off the ellos preterite, so
   the derivation has to hold for every verb it is applied to. */
(MX.preteriteStems || []).forEach((r) => {
  const ellos = String(r.f).split(",")[4];
  if (!ellos || !/ron\s*$/.test(ellos)) {
    fail("preteriteStems", `${r.v}'s ellos form is "${(ellos || "").trim()}"; the imperfect subjunctive is built by dropping -ron, so it must end in -ron`);
  }
});
(MX.imperfectSubjunctiveRegular || []).forEach((r, i) => {
  if (!/ron$/.test(r.ellos)) fail("imperfectSubjunctiveRegular", `entry ${i} ("${r.v}") has ellos "${r.ellos}", which does not end in -ron`);
  else if (r.ellos.replace(/ron$/, "") + "ra" !== r.a) {
    fail("imperfectSubjunctiveRegular", `entry ${i} ("${r.v}") says ${r.a}, but ${r.ellos} minus -ron plus -ra is ${r.ellos.replace(/ron$/, "") + "ra"}`);
  }
});

requireFields("siClauses", ["id", "s", "sub", "cond", "t"]);
requireUnique("siClauses", "the id", (r) => r.id);
(MX.siClauses || []).forEach((r, i) => {
  if (!String(r.s).includes("___")) fail("siClauses", `entry ${i} has no ___ blank`);
  if (!/\bsi\b/i.test(String(r.s))) fail("siClauses", `entry ${i} has no "si" in it, so it is not a si clause`);
  if (r.sub === r.cond) fail("siClauses", `entry ${i} has identical options, so the card has no answer`);
});

requireFields("backshift", ["id", "trig", "s", "past", "present", "t"]);
requireUnique("backshift", "the id", (r) => r.id);
(MX.backshift || []).forEach((r, i) => {
  if (!String(r.s).includes("___")) fail("backshift", `entry ${i} has no ___ blank`);
  if (r.past === r.present) fail("backshift", `entry ${i} has identical options, so the card has no answer`);
  for (const field of ["cue", "why"]) {
    if (r[field] !== undefined && (typeof r[field] !== "string" || !r[field].trim())) {
      fail("backshift", `entry ${i} needs a non-empty ${field} when specified`);
    }
  }
});

requireFields("genderEndings", ["end", "g", "ex"]);
requireUnique("genderEndings", "the ending", (r) => r.end);
requireOneOf("genderEndings", "gender", ["f", "m"], (r) => r.g);
(MX.genderEndings || []).forEach((r, i) => {
  if (r.tendency !== undefined && typeof r.tendency !== "boolean") {
    fail("genderEndings", `entry ${i} needs a boolean tendency when specified`);
  }
});
(MX.genderNouns || []).forEach((row, i) => {
  if (!Array.isArray(row) || row.length !== 2) fail("genderNouns", `entry ${i} is not a [noun, article] pair`);
});
requireUnique("genderNouns", "the noun", (r) => r[0]);
requireOneOf("genderNouns", "the article", ["el", "la"], (r) => r[1]);
(MX.genderExceptionTable || []).forEach((row, i) => {
  if (!Array.isArray(row) || row.length !== 3) fail("genderExceptionTable", `entry ${i} is not a [word, article, why] row`);
});

const sentsOf = (r) => (r.sents || []).map((s) => s.s);
checkBlankSpacing("verbSentences", sentsOf);
checkBlankSpacing("preteriteSentences", sentsOf);
checkBlankSpacing("subjunctiveSentences", sentsOf);
checkBlankSpacing("aspectContrasts", sentsOf);
checkBlankSpacing("siClauses", (r) => [r.s]);
checkBlankSpacing("backshift", (r) => [r.s]);

requireFields("mexicanismos", ["mx", "sp", "en", "n"]);
requireUnique("mexicanismos", "the Mexican word", (r) => r.mx);
for (const { mx, alts } of MX.mexicanismos || []) {
  if (alts === undefined) continue;
  if (!Array.isArray(alts) || !alts.length ||
      alts.some((alt) => typeof alt !== "string" || !alt || alt !== alt.trim()) ||
      new Set([mx, ...alts]).size !== alts.length + 1) {
    fail("mexicanismos", `"${mx}" needs distinct, non-empty alternate spellings or forms`);
  }
}
requireFields("connectors", ["p", "m", "u"], { min: 4 });
requireUnique("connectors", "the phrase", (r) => r.p);
checkConf("connectors", (r) => r.p);
for (const { p, audioForms } of MX.connectors || []) {
  if (audioForms === undefined) continue;
  if (!Array.isArray(audioForms) || audioForms.length < 2 ||
      audioForms.some((form) => typeof form !== "string" || !form || form !== form.trim()) ||
      new Set(audioForms).size !== audioForms.length) {
    fail("connectors", `"${p}" needs at least two distinct, non-empty audio forms when audioForms is present`);
  }
}

/* Rules deck. The four-option drills need four distinct values to draw from. */
requireFields("ruleGenderExceptions", ["q", "a", "why"]);
requireUnique("ruleGenderExceptions", "the prompt", (r) => r.q);
requireOneOf("ruleGenderExceptions", "the article", ["el", "la"], (r) => r.a);
requireFields("ruleVerbForms", ["q", "a", "why"], { min: 4 });
requireUnique("ruleVerbForms", "the prompt", (r) => r.q);
requireFields("ruleVerbEndings", ["q", "a", "why"], { min: 4 });
requireUnique("ruleVerbEndings", "the prompt", (r) => r.q);
requireUnique("ruleVerbEndings", "the card key", (r) => String(r.key ?? r.q));
requireFields("ruleAccents", ["q", "a", "why"], { min: 4 });
requireUnique("ruleAccents", "the prompt", (r) => r.q);
requireFields("ruleSubjunctiveForms", ["v", "a", "why"]);
requireUnique("ruleSubjunctiveForms", "the verb", (r) => r.v);

/* These two supply their own options, so the answer has to be among them. */
requireUnique("rulePreterite", "the card key", (r) => r.key ?? r.q);
for (const name of ["ruleFacts", "ruleSubjunctive", "rulePreterite", "ruleImperfect", "ruleImperfectSubjunctive"]) {
  requireFields(name, ["q", "sub", "a", "opts", "why"]);
  requireUnique(name, "the prompt", (r) => r.q);
  (MX[name] || []).forEach((r, i) => {
    if (!Array.isArray(r.opts) || r.opts.length < 2) { fail(name, `entry ${i} needs at least two options`); return; }
    if (!r.opts.includes(r.a)) fail(name, `entry ${i} has answer "${r.a}", which is not among its options — the card is unanswerable`);
    if (new Set(r.opts).size !== r.opts.length) fail(name, `entry ${i} repeats an option`);
  });
}

/* ---------- report ---------- */

const counts = Object.entries(MX)
  .filter(([, v]) => Array.isArray(v))
  .map(([k, v]) => `${k} ${v.length}`);
console.log(`checked ${counts.length} decks across ${ORDER.length} files`);
console.log("  " + counts.join(" · "));

if (failures) {
  console.error(`\n${failures} problem${failures === 1 ? "" : "s"} found`);
  process.exit(1);
}
console.log("\ncontent OK");
