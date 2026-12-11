import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from "../react.js";
import { poolFor } from "../lib/decks.js";
import { convert } from "../lib/suffix.js";
import { matches } from "../lib/text.js";
import { buildRound, bossRound, previewInterval, isDue } from "../lib/srs.js";
import { MODES, TIMED_MODES, comboMultiplier } from "../lib/game.js";
import { sfx } from "../lib/juice.js";
import { hasSpeechSynthesis, useSpeech } from "../lib/speech.js";
import { MissionResult } from "./Results.jsx";
import { Glossed, useGlossary } from "./Glossary.jsx";

const ACCENTS = ["á", "é", "í", "ó", "ú", "ñ", "¿", "¡"];
const BLANK = "⌷";

/* How long a choice card gets before it counts as a miss, per mode. A timer
 * only ever runs on cards you answer by choosing: putting a clock on a typed
 * retrieval buys drama at the cost of the retrieval, which is the thing the
 * app is actually for. Typed and dictation cards ignore this entirely. */
const LIMIT = { rapid: 11000, ambush: 7000 };

const BOSS_HP_PER_CARD = 10;
const BOSS_HEAL = 7;
const HEARTS = { boss: 3, sudden: 1 };

/* The Forge shows the rule being applied rather than just asking for a word.
 *
 * A suffix card is an English word whose ending decides the Spanish one, and
 * the whole argument of that region is that the swap is mechanical. Rendering
 * it as an ordinary typed prompt hides exactly the thing being taught, so the
 * ending is split off and coloured on both sides of the answer.
 *
 * Returns null when the word is not one the converter has a rule for, and the
 * card falls back to the ordinary layout. */
function forgeParts(card) {
  const english = String(card.q || "");
  const result = convert(english);
  if (!result || !result.ok) return null;

  /* The ending the rule's own regex matched, not the one its name advertises:
     the -ize rule also covers analy|ze, and a rule covering two endings
     ("-able / -ible") only ever matched one of them here. */
  const enTail = result.matched;

  const answer = card.canon || (Array.isArray(card.a) ? card.a[0] : card.a);
  const esTail = String(answer).slice(-result.tail.length);
  /* Only split the answer where its ending really is the rule's ending —
     otherwise colour nothing rather than colour the wrong letters. */
  const split = fold(esTail) === fold(result.tail)
    ? { stem: String(answer).slice(0, -result.tail.length), tail: esTail }
    : { stem: String(answer), tail: "" };

  return {
    enStem: english.slice(0, english.length - enTail.length),
    enTail,
    rule: result.rule,
    ...split,
  };
}

const fold = (t) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// Compare spelling without forgiving missing accents or letters.
const writtenSpelling = (s) => s.trim().toLowerCase().normalize("NFC");

/* For cards with multiple accepted answers, show a spelling hint only for
   an accent difference. Give the spelling of the variant the learner typed. */
function variantSpellingCue(typed, variants) {
  const withoutAcute = (s) => s.normalize("NFD").replace(/\u0301/g, "");
  const answer = writtenSpelling(typed);
  if (variants.some((s) => writtenSpelling(s) === answer)) return null;
  const plain = withoutAcute(answer);
  return variants.find((s) => withoutAcute(writtenSpelling(s)) === plain);
}

/* Dictation is unanswerable without a voice, and silently playing nothing
   looks like a broken button rather than a missing feature. */
const VOICE = typeof window !== "undefined" && "speechSynthesis" in window;

/* One mission.
 *
 * The loop underneath is the same one the drill has always run — ask, take a
 * commitment, show the answer and the reason immediately, move on — because
 * that is the part with evidence behind it (docs/learning-design.md). The
 * modes change what is at stake around it, never that.
 *
 * A missed card is not shown again inside the mission. When the round is
 * recorded, a miss becomes due for review. It can be drawn again without
 * waiting, but the next round does not have to include it.
 */
export function Mission({ region, stage, focusQuestion, progress, onFinish, onExit, onResultsExit, motion, canvasRef }) {
  const mode = stage.mode;
  const { active: glossOpen } = useGlossary();

  const freshRound = () => {
    const now = Date.now();
    const pool = poolFor(region.mod, mode);
    return mode === "boss"
      ? bossRound(pool, stage.size, progress.items, now)
      : buildRound(pool, stage.size, progress.items, now);
  };

  const [round, setRound] = useState(freshRound);
  const [index, setIndex] = useState(0);
  const firstRound = useRef(round);
  const entryQuestion = focusQuestion && index === 0 && round === firstRound.current;
  const [verdict, setVerdict] = useState("open"); // open | right | wrong
  const [gaveUp, setGaveUp] = useState(false);
  const [typed, setTyped] = useState("");
  const [chosen, setChosen] = useState(null);
  const [results, setResults] = useState([]);
  const [combo, setCombo] = useState(0);
  const [hp, setHp] = useState(stage.size * BOSS_HP_PER_CARD);
  const [hearts, setHearts] = useState(HEARTS[mode] || 0);
  const [flash, setFlash] = useState(null); // a damage number, briefly
  const [outcome, setOutcome] = useState(null);
  const speak = useSpeech({ cancelOnUnmount: true, cancelWhen: !!outcome });

  const inputRef = useRef(null);
  const pendingCaret = useRef(null);
  const bodyRef = useRef(null);
  const questionRef = useRef(null);
  const feedbackRef = useRef(null);
  const finished = useRef(false);
  const settled = useRef(false);

  const card = round[index];
  const answered = verdict !== "open";
  const history = card ? progress.items[card.id] : null;
  const rightSoFar = results.filter((r) => r.right).length;

  const maxHp = stage.size * BOSS_HP_PER_CARD;
  const timed = TIMED_MODES.has(mode) && card && card.kind === "mc";

  /* ---------- ending ---------- */

  const end = useCallback(
    (answers, won) => {
      if (finished.current) return;
      finished.current = true;
      const value =
        mode === "boss" ? Math.max(0, maxHp - hp)
        : mode === "sudden" ? answers.filter((a) => a.right).length
        : answers.length ? Math.round((100 * answers.filter((a) => a.right).length) / answers.length) : 0;

      const report = onFinish({
        answers: answers.map((a) => ({ id: a.id, right: a.right, wasDue: a.wasDue })),
        mode,
        region: region.id,
        stage: stage.id,
        score: { won, value },
      });
      setOutcome({ ...report, results: answers, won, value });
      if (won === false) sfx.fail();
      else sfx.clear();
    },
    [mode, hp, maxHp, onFinish, region.id, stage.id],
  );

  /* ---------- answering ---------- */

  const settle = useCallback(
    (right, given) => {
      if (finished.current || settled.current) return false;
      settled.current = true;
      const wasDue = !history || isDue(history, Date.now());
      const nextCombo = right ? combo + 1 : 0;

      setVerdict(right ? "right" : "wrong");
      setCombo(nextCombo);
      setResults((prev) => [...prev, { id: card.id, right, wasDue, label: labelFor(card), given }]);

      if (right) {
        sfx.right(nextCombo);
        if (mode === "boss") {
          const damage = BOSS_HP_PER_CARD + Math.round(BOSS_HP_PER_CARD * (comboMultiplier(nextCombo - 1) - 1) * 0.5);
          setHp((h) => Math.max(0, h - damage));
          setFlash({ index, text: "−" + damage, kind: "hit" });
          sfx.hit();
        }
      } else {
        sfx.wrong();
        if (mode === "boss") {
          const nextHp = Math.min(maxHp, hp + BOSS_HEAL);
          const restored = nextHp - hp;
          setHp(nextHp);
          setFlash(restored > 0 ? { index, text: "+" + restored, kind: "heal" } : null);
        }
        if (HEARTS[mode]) setHearts((n) => Math.max(0, n - 1));
      }
      return true;
    },
    [card, combo, history, mode, hp, maxHp, index],
  );

  const checkTyped = () => {
    if (answered || !typed.trim()) return;
    settle(matches(typed, card.a, card.strict), typed);
  };
  const giveUp = () => {
    if (!answered && settle(false, null)) setGaveUp(true);
  };
  // The give-up button disappears. Start Tab navigation before the feedback controls.
  useLayoutEffect(() => {
    if (gaveUp) feedbackRef.current?.focus();
  }, [gaveUp]);
  const choose = (option) => {
    if (answered) return;
    if (settle(option === card.a, option)) setChosen(option);
  };

  /* The damage number, which is on screen for as long as it takes to read.
     (The clock is a component of its own — see Clock, below.) */
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 700);
    return () => clearTimeout(t);
  }, [flash]);

  /* ---------- moving on ---------- */

  const advance = useCallback(() => {
    const dead = HEARTS[mode] && hearts <= 0;
    const slain = mode === "boss" && hp <= 0;
    const last = index + 1 >= round.length;

    if (slain) return end(results, true);
    if (dead) return end(results, false);
    if (last) return end(results, mode === "boss" ? false : true);

    settled.current = false;
    setIndex(index + 1);
    setVerdict("open");
    setGaveUp(false);
    setTyped("");
    setChosen(null);
  }, [index, round.length, results, mode, hearts, hp, end]);

  const restart = () => {
    finished.current = false;
    settled.current = false;
    setRound(freshRound());
    setIndex(0);
    setVerdict("open");
    setGaveUp(false);
    setTyped("");
    setChosen(null);
    setResults([]);
    setCombo(0);
    setHp(stage.size * BOSS_HP_PER_CARD);
    setHearts(HEARTS[mode] || 0);
    setFlash(null);
    setOutcome(null);
  };

  /* Never autoplay or focus the answer field when a mission first opens.
     On non-pointer Recon entry, hand focus to the question instead. */
  const started = useRef(false);
  useEffect(() => {
    if (!card || outcome) return;
    if (!started.current) {
      started.current = true;
      if (focusQuestion) questionRef.current?.focus({ preventScroll: true });
      return;
    }
    if (card.listen) speak(card.audio);
    if (card.kind === "type" && inputRef.current) {
      inputRef.current.focus({ preventScroll: true });
    } else if (bodyRef.current) {
      /* Advancing removes the button that had focus, and where focus goes next
         is up to the engine: Chromium drops it on <body>, iOS hands it to the
         next focusable element — the first option of the card that just
         appeared, which then draws a focus ring and reads as already chosen.
         Park it somewhere harmless instead, which also points a screen reader
         at the new question rather than leaving it stranded. */
      bodyRef.current.focus({ preventScroll: true });
    }
  }, [index, card, speak, outcome, focusQuestion]);

  /* Number keys pick an option; Enter or Space moves on. Ignored while the
     caret is in a field, and while a button already has focus so that Enter
     does not both activate the button and advance. */
  useEffect(() => {
    if (outcome) return;
    const onKey = (e) => {
      if (!card) return;
      if (glossOpen) return; // a definition is on top; Escape and Space are its
      const tag = e.target && e.target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.target && e.target.isContentEditable) return;

      if (answered && (e.key === "Enter" || e.key === " ")) {
        if (e.repeat) return;
        /* Keep Shift+Space available for native backward scrolling. */
        if (e.key === " " && e.shiftKey) return;
        /* Space scrolls the focused feedback region when it overflows. */
        if (e.key === " " && e.target === bodyRef.current && bodyRef.current.scrollHeight > bodyRef.current.clientHeight) return;
        if (document.activeElement && document.activeElement.tagName === "BUTTON") return;
        e.preventDefault();
        advance();
        return;
      }
      if (!answered && card.kind === "mc" && /^[1-9]$/.test(e.key)) {
        // Some keyboard layouts use Shift to type a digit.
        if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
        const i = Number(e.key) - 1;
        if (i < card.opts.length) { e.preventDefault(); choose(card.opts[i]); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card, answered, outcome, advance, glossOpen]);

  /* Ambush is two forms and a thumb. A flick left or right answers it without
     looking away from the sentence, which is the whole point of the mode —
     tapping the buttons still works, and is what a mouse does. */
  const flick = useRef(null);
  const onAmbushDown = (e) => {
    if (answered || e.pointerType === "mouse") return;
    flick.current = { x: e.clientX, y: e.clientY };
  };
  const onAmbushUp = (e) => {
    const from = flick.current;
    flick.current = null;
    if (!from || answered) return;
    const dx = e.clientX - from.x;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(e.clientY - from.y)) return;
    choose(card.opts[dx < 0 ? 0 : 1]);
  };

  /* Restore the caret as soon as React commits the inserted character. */
  useLayoutEffect(() => {
    if (pendingCaret.current === null || !inputRef.current) return;
    const position = pendingCaret.current;
    pendingCaret.current = null;
    inputRef.current.setSelectionRange(position, position);
  }, [typed]);

  /* Accent buttons insert at the caret rather than appending. */
  const insert = (ch) => {
    const el = inputRef.current;
    if (!el) { setTyped(typed + ch); return; }
    const from = el.selectionStart ?? typed.length;
    const to = el.selectionEnd ?? typed.length;
    const next = typed.slice(0, from) + ch + typed.slice(to);
    el.focus();
    if (next === typed) el.setSelectionRange(from + 1, from + 1);
    else {
      pendingCaret.current = from + 1;
      setTyped(next);
    }
  };

  if (outcome) {
    return (
      <MissionResult
        region={region}
        stage={stage}
        outcome={outcome}
        onRestart={restart}
        onExit={onResultsExit}
        motion={motion}
        canvasRef={canvasRef}
      />
    );
  }
  if (!card) return null;

  const nextIn = answered ? previewInterval(history, verdict === "right") : 0;
  let spellingCue = null;
  if (verdict === "right" && card.canon && typed) {
    if (Array.isArray(card.a)) spellingCue = variantSpellingCue(typed, card.a);
    else if (writtenSpelling(typed) !== writtenSpelling(card.canon)) spellingCue = card.canon;
  }
  const feedbackExample = verdict === "right" && typed
    ? card.feedbackExamples?.find(({ forms }) => matches(typed, forms, card.strict))?.word
    : undefined;
  const feedbackAudio = feedbackExample ?? card.audio;
  const hasBlank = card.q && card.q.indexOf(BLANK) >= 0;
  const ambush = mode === "ambush" && card.kind === "mc" && card.opts.length === 2;
  const forge = mode === "forge" ? forgeParts(card) : null;
  const multiplier = comboMultiplier(combo);
  const bossHealth = mode === "boss" ? (100 * hp) / maxHp : 0;

  return (
    <div className={"mission mode-" + mode} data-answered={answered}>
      <header className="mission-top">
        <div className="mission-line">
          <button className="icon-btn small" onClick={onExit} aria-label="Leave this mission">‹</button>
          <div className="mission-id">
            <span className="mission-mode">{MODES[mode].name}</span>
            <span className="mission-where">{region.name}</span>
          </div>
          <div className="mission-count">
            {Math.min(index + 1, round.length)}<span>/{round.length}</span>
          </div>
        </div>

        {mode === "boss" ? (
          <div className="bossbar">
            <div className="bosshp" role="meter" aria-label="Boss health" aria-valuemin={0} aria-valuemax={100} aria-valuenow={bossHealth}>
              <i style={{ width: bossHealth + "%" }} />
            </div>
            {/* A slot that is always there, so a damage number appearing does
                not shove the hearts along — and so it cannot land on top of
                the card counter, which is where it used to go. */}
            <span className="flash-slot" aria-hidden="true">
              {flash && <span key={flash.index} className={"flash flash-" + flash.kind}>{flash.text}</span>}
            </span>
            <div className="hearts" aria-label={`${hearts} lives left`}>
              {Array.from({ length: HEARTS.boss }, (_, i) => (
                <span key={i} className="heart" data-on={i < hearts} aria-hidden="true">{i < hearts ? "♥" : "♡"}</span>
              ))}
            </div>
          </div>
        ) : (
          <div className="runbar">
            <div className="bar"><i style={{ width: (100 * index) / round.length + "%" }} /></div>
            {timed && !answered && (
              <Clock key={index} limit={LIMIT[mode]} paused={!!glossOpen} onExpire={() => settle(false, null)} />
            )}
          </div>
        )}

        <div className="mission-stats">
          <span className="stat-chip" data-hot={combo >= 3}>
            {combo > 0 ? `${combo} in a row` : "combo"}
            {multiplier > 1 && <b> ×{multiplier}</b>}
          </span>
          <span className="stat-chip quiet">{rightSoFar} right</span>
          {mode === "sudden" && (
            <span className="stat-chip" data-warn={true}>{hearts > 0 ? "one life" : "over"}</span>
          )}
        </div>
      </header>

      <div className="mission-body" key={index} ref={bodyRef} tabIndex={answered ? 0 : -1} role={answered ? "region" : undefined} aria-label={answered ? "Question and feedback" : undefined}>
          <div className="qwrap">
            <div className="tags">{statusPill(card, history)}</div>

            {card.listen ? (
              <div className="listen" ref={questionRef} tabIndex={entryQuestion ? -1 : undefined}
                role={entryQuestion ? "group" : undefined} aria-labelledby={entryQuestion ? "mission-prompt-sub" : undefined}>
                <button
                  className={"speak speak-xl" + (answered ? "" : " pulsing")}
                  onClick={() => speak(card.audio)}
                  aria-label="Play dictation"
                >▶</button>
                {!VOICE && (
                  <p className="no-voice">
                    This browser has no speech synthesis. Dictation cards need it to play the prompt.
                  </p>
                )}
              </div>
            ) : forge ? (
              <div className="forge">
                <div className="forge-in mono">
                  {forge.enStem}<b>{forge.enTail}</b>
                </div>
                <div className="forge-rule">
                  {forge.rule.en} <span aria-hidden="true">→</span> {forge.rule.es}
                </div>
                <div className="forge-out mono" aria-hidden={!answered}>
                  {answered
                    ? <>{forge.stem}<b key={forge.tail}>{forge.tail}</b></>
                    : <span className="forge-blank" />}
                </div>
              </div>
            ) : (
              <div className={"prompt" + (hasBlank ? " mono" : "")} ref={questionRef} tabIndex={entryQuestion ? -1 : undefined}>
                {hasBlank
                  ? card.q.split(BLANK).map((part, i, all) => (
                      <React.Fragment key={i}>
                        {part}
                        {i < all.length - 1 && <span className="blank" />}
                      </React.Fragment>
                    ))
                  : card.q}
              </div>
            )}

            <p className="prompt-sub" id={card.listen && entryQuestion ? "mission-prompt-sub" : undefined} style={card.listen ? { textAlign: "center" } : undefined}>
              <Glossed>{card.sub}</Glossed>
            </p>

            {card.kind === "mc" ? (
              <div
                className={ambush ? "ambush" : "opts"}
                onPointerDown={ambush ? onAmbushDown : undefined}
                onPointerUp={ambush ? onAmbushUp : undefined}
              >
                {card.opts.map((option, i) => {
                  const state = !answered ? undefined
                    : option === card.a ? "right"
                    : option === chosen ? "wrong"
                    : undefined;
                  return (
                    <button
                      key={i}
                      className={(ambush ? "ambush-opt" : "opt") + (answered && !state ? " faded" : "")}
                      disabled={answered}
                      data-s={state}
                      onClick={() => choose(option)}
                    >
                      {!ambush && <kbd>{i + 1}</kbd>}
                      {option}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="answer-row">
                <input
                  ref={inputRef}
                  className="answer-input"
                  data-s={answered ? verdict : undefined}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    // Some browsers report the IME commit as 229 after composition ends.
                    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                    e.preventDefault();
                    if (e.repeat) return;
                    if (answered) advance(); else checkTyped();
                  }}
                  disabled={answered}
                  placeholder="Type your answer…"
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck="false"
                  aria-label="Your answer"
                />
                {!answered && (
                  <button className="btn" onClick={checkTyped} disabled={!typed.trim()}>Check</button>
                )}
              </div>
            )}

            {answered && (
              <div className="feedback">
                <div
                  className={"verdict " + (verdict === "right" ? "verdict-good" : "verdict-bad")}
                  role="status"
                  aria-live="polite"
                >
                  <span className="verdict-icon" aria-hidden="true">{verdict === "right" ? "✓" : "✕"}</span>
                  <span className="verdict-text" ref={feedbackRef} tabIndex={gaveUp ? -1 : undefined}>
                    {verdict === "right" ? "Correct" : "The answer is "}
                    {verdict === "right" ? (
                      spellingCue ? (
                        <> — spelled <span className="mono">{spellingCue}</span></>
                      ) : null
                    ) : (
                      <span className="mono">{card.canon || card.a}</span>
                    )}
                  </span>
                  {feedbackAudio && (hasSpeechSynthesis() ? (
                    <button className="speak" onClick={() => speak(feedbackAudio)} aria-label="Hear it">▶</button>
                  ) : (
                    <span className="feedback-audio-note">Audio unavailable.</span>
                  ))}
                </div>

                <div className="why">
                  <Glossed>{card.why}</Glossed>
                  {feedbackExample && <> Example: <span className="mono">{feedbackExample}</span>.</>}
                </div>

                <div className="sched">
                  {verdict === "right"
                    ? `Scheduled again in ${nextIn}${nextIn === 1 ? " day" : " days"}`
                    : "Due for review when you finish this round"}
                </div>
              </div>
            )}
          </div>
      </div>

      <footer className="mission-foot">
        {!answered && card.kind === "type" && (
          <>
            <div className="accentbar">
              {ACCENTS.map((ch) => (
                <button key={ch} onClick={() => insert(ch)} aria-label={"Insert " + ch}>{ch}</button>
              ))}
            </div>
            <button className="btn quiet" onClick={giveUp}>I don't know</button>
          </>
        )}
        {answered && (
          <button className="btn wide" onClick={advance}>
            {hp <= 0 && mode === "boss" ? "Finish it"
              : HEARTS[mode] && hearts <= 0 ? "See how it ended"
              : index + 1 >= round.length ? "See results"
              : "Next"}
          </button>
        )}
      </footer>
    </div>
  );
}

/* The bar that runs out.
 *
 * Keyed on the card, so it restarts by being replaced rather than by an effect
 * noticing something changed. The callback goes through a ref so that a parent
 * re-render cannot reset the clock mid-card. */
function Clock({ limit, paused, onExpire }) {
  const [left, setLeft] = useState(1);
  const expire = useRef(onExpire);
  const elapsed = useRef(0);
  const warned = useRef(false);
  expire.current = onExpire;

  useEffect(() => {
    if (paused) return;
    const start = performance.now();
    const remainingMs = Math.max(0, limit - elapsed.current);
    /* Check the deadline on resume. A short resume must not buy another full
       interval before the clock can expire. */
    const timeout = setTimeout(() => expire.current(), remainingMs);
    const id = setInterval(() => {
      const remaining = Math.max(0, 1 - (elapsed.current + performance.now() - start) / limit);
      setLeft(remaining);
      if (remaining < 0.28 && !warned.current) { warned.current = true; sfx.tick(); }
    }, 90);
    return () => {
      clearTimeout(timeout);
      clearInterval(id);
      elapsed.current += performance.now() - start;
    };
  }, [limit, paused]);

  const limitSeconds = limit / 1000;
  const seconds = Math.ceil(left * limitSeconds);
  // Chromium does not expose aria-valuetext on a meter. Describe the units explicitly.
  return (
    <div
      className="clock"
      data-low={left < 0.28}
      role="meter"
      aria-label="Mission countdown"
      aria-valuemin={0}
      aria-valuemax={limitSeconds}
      aria-valuenow={seconds}
      aria-description={`${seconds} of ${limitSeconds} seconds remaining`}
    >
      <i style={{ width: left * 100 + "%" }} />
    </div>
  );
}

/* How a card is named on the results screen.
 *
 * The answer on its own is often not an identity: a gender card's answer is
 * "el" or "la", and a list of those tells you nothing about which nouns you
 * missed. Where the prompt is short enough to fit on a chip, it goes in front
 * of the answer. For a long prompt, use the answer unless the card has a
 * short explicit label that distinguishes it from another question. */
function labelFor(card) {
  if (card.resultsLabel) return card.resultsLabel;
  const answer = card.canon || (Array.isArray(card.a) ? card.a[0] : card.a);
  const prompt = String(card.q || "").replace(/⌷/g, "___").trim();
  if (card.kind === "mc" && prompt && prompt.length <= 20) return `${prompt} → ${answer}`;
  return answer;
}

/* What this card is to you, said before you answer it. Knowing an item is one
   you have missed before is part of the retrieval, not a spoiler. */
function statusPill(card, history) {
  if (!history) return <span className="pill pill-good">New</span>;
  if (history.streak === 0 && history.wrong > 0) return <span className="pill pill-bad">Missed before</span>;
  if (isDue(history, Date.now())) return <span className="pill pill-pri">Due for review</span>;
  return <span className="pill pill-pri">Early review</span>;
}
