import React, { useMemo } from "../react.js";
import { Table } from "./bits.jsx";
import { REVIEW_BANDS, MIN_REVIEWS_TO_READ } from "../lib/srs.js";
import { cardsFor, MODULES } from "../lib/decks.js";
import { REGIONS } from "../lib/game.js";

const LABELS = {
  new: "first sight",
  relearning: "just missed",
  "1-3": "1–3 days",
  "4-9": "4–9 days",
  "10-29": "10–29 days",
  "30+": "30+ days",
};

/* Cards you keep missing are usually badly written rather than genuinely hard,
   so surfacing them points at content to fix. */
const LEECH_THRESHOLD = 3;

export function Diagnostics({ progress }) {
  const arena = progress.scores.mixed;
  return (
    <>
      <ScheduleDiagnostics progress={progress} />
      {arena?.total > 0 && (
        <div className="panel">
          <div className="card-k">La Arena · mixed practice</div>
          <div className="card-v">{arena.total} answered · {Math.round((100 * arena.right) / arena.total)}% correct</div>
        </div>
      )}
    </>
  );
}

function ScheduleDiagnostics({ progress }) {
  /* Prefer a stable label for a rule with multiple examples. Otherwise label
     by the prompt rather than the answer: "el" or "la" identifies nothing.
     Dictation has no visible prompt, so fall back to what is said. */
  const labelFor = useMemo(() => {
    const map = new Map();
    for (const card of cardsFor("mixed")) {
      if (map.has(card.id)) continue;
      /* Sentence prompts carry the blank glyph, which reads oddly out of the
         drill; show it as an ordinary gap. */
      const label = (card.diagnosticLabel || card.q || card.canon || card.a || "").replace(/⌷/g, "___");
      map.set(card.id, { label: label.trim(), wrap: !!card.diagnosticLabel });
    }
    return map;
  }, []);

  const reviews = progress.reviews || {};
  const bands = REVIEW_BANDS.map((band) => {
    const { right = 0, wrong = 0 } = reviews[band] || {};
    const total = right + wrong;
    return { band, right, total, rate: total ? Math.round((100 * right) / total) : null };
  }).filter((b) => b.total > 0);

  const hasBands = bands.length > 0;

  const modules = MODULES.flatMap((mod) => {
    const { total, right } = progress.scores[mod] || {};
    if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(right) || right < 0 || right > total) return [];
    return [{ mod, total, rate: Math.round((100 * right) / total) }];
  }).sort((a, b) => a.rate - b.rate);

  const leeches = Object.entries(progress.items || {})
    .filter(([id, item]) => labelFor.has(id) && (item.lapses || 0) >= LEECH_THRESHOLD)
    .sort((a, b) => (b[1].lapses || 0) - (a[1].lapses || 0))
    .slice(0, 12)
    .map(([id, item]) => {
      const { label, wrap } = labelFor.get(id);
      return { id, lapses: item.lapses, label: label || id, wrap };
    });

  return (
    <div className="panel">
      <div className="card-k">How the schedule is doing</div>
      {hasBands ? (
        <>
          <div className="card-v" style={{ maxWidth: "58ch" }}>
            Day ranges show the scheduled interval, not the time since the last review. They can include
            reviews you took early or late. First sight and just missed are separate groups.
            For reviews taken on schedule, 85–90% is a rough guide. Judge a row only once it has
            a few dozen answers.
          </div>

          <Table head={["Scheduled interval", "Answered", "Held"]}>
            {bands.map((b) => (
              <tr key={b.band}>
                <td className="key">{LABELS[b.band] || b.band}</td>
                <td className="dim">{b.total}</td>
                <td className="mono term" style={{
                  color: b.total < MIN_REVIEWS_TO_READ ? "var(--muted)"
                    : b.rate >= 85 ? "var(--good)"
                    : b.rate >= 70 ? "var(--primary)"
                    : "var(--bad)",
                }}>
                  {b.rate}%{b.total < MIN_REVIEWS_TO_READ ? " · too few" : ""}
                </td>
              </tr>
            ))}
          </Table>
        </>
      ) : (
        <div className="card-v" style={{ maxWidth: "58ch" }}>
          Nothing to report yet. Once you have finished a few rounds this will show how well each
          review interval is holding up, which is what decides whether the schedule needs changing.
        </div>
      )}

      {modules.length > 0 && (
        <>
          <div className="card-k" style={{ marginTop: 22 }}>Accuracy by topic</div>
          <div className="card-v" style={{ maxWidth: "58ch" }}>
            Weakest first. A topic well below the others is usually a sign the cards need work rather
            than that you do.
          </div>
          <Table head={["Topic", "Answered", "Correct"]}>
            {modules.map((m) => (
              <tr key={m.mod}>
                <td className="key">{REGIONS.find((r) => r.mod === m.mod)?.name ?? m.mod}</td>
                <td className="dim">{m.total}</td>
                <td className="mono term">{m.rate}%</td>
              </tr>
            ))}
          </Table>
        </>
      )}

      {leeches.length > 0 && (
        <>
          <div className="card-k" style={{ marginTop: 22 }}>Cards you keep missing</div>
          <div className="card-v" style={{ maxWidth: "58ch" }}>
            Missed {LEECH_THRESHOLD} times or more. A card that keeps coming back is usually written
            badly — an ambiguous prompt, or a wrong answer that is defensible — so treat this as a
            list of content to look at, not a list of your failings.
          </div>
          <div className="requeue">
            <div className="requeue-l">
              {leeches.map((l) => (
                <span key={l.id} className={l.wrap ? "diagnostic-label" : undefined}>{l.label} · {l.lapses}</span>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
