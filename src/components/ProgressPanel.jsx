import React, { useState, useEffect, useRef } from "../react.js";
import { blank } from "../lib/srs.js";
import { mergeProgress } from "../lib/merge.js";
import { normaliseGame } from "../lib/game.js";

const DEFAULT_EASE = blank().ease;

/* Export, restore and reset. Review history is the part of this app that
   cannot be regenerated, so restoring is deliberately hard to do by accident
   and resetting takes two taps. */
export function ProgressPanel({ progress, persist }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [status, setStatus] = useState(null);
  const [armed, setArmed] = useState(false);
  const [replacement, setReplacement] = useState(null);
  const opener = useRef(null);
  const copyRequest = useRef(0);
  const replaceButton = useRef(null);
  const cancelButton = useRef(null);

  useEffect(() => { setReplacement(null); setArmed(false); }, [progress]);
  useEffect(() => { if (replacement) cancelButton.current?.focus(); }, [replacement]);
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key === null || event.key === "mx-pwa:mx:progress") {
        if (replacement) {
          setStatus({ ok: false, msg: "Progress changed in another tab. Reload before reviewing or exporting the saved data." });
          requestAnimationFrame(() => replaceButton.current?.focus());
        }
        setReplacement(null);
        setArmed(false);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [replacement]);

  const copy = async (event) => {
    const request = ++copyRequest.current;
    opener.current = event.currentTarget;
    setReplacement(null);
    setArmed(false);
    const dump = JSON.stringify(progress);
    setText(dump);
    setOpen(true);
    let msg;
    try {
      await navigator.clipboard.writeText(dump);
      msg = "Copied to clipboard.";
    } catch {
      msg = "Clipboard blocked — select the text below and copy it manually.";
    }
    // Only the current Copy action can update the status.
    if (request === copyRequest.current) setStatus({ ok: true, msg });
  };

  const openPaste = (event) => {
    copyRequest.current++;
    opener.current = event.currentTarget;
    setReplacement(null);
    setArmed(false);
    setText("");
    setOpen(true);
    setStatus(null);
  };

  const close = () => {
    setReplacement(null);
    setArmed(false);
    setOpen(false);
    opener.current?.focus();
    opener.current = null;
  };

  /* Anything pasted in was written by some other device, possibly an older
     version, so every field is re-derived rather than trusted. */
  const parsePasted = () => {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || !parsed.items || typeof parsed.items !== "object" || Array.isArray(parsed.items)) throw new Error("shape");

    const items = {};
    for (const [id, raw] of Object.entries(parsed.items)) {
      items[id] = {
        right: Number(raw.right) || 0,
        wrong: Number(raw.wrong) || 0,
        streak: Number(raw.streak) || 0,
        ease: typeof raw.ease === "number" ? raw.ease : DEFAULT_EASE,
        interval: Number(raw.interval) || 0,
        due: typeof raw.due === "number" ? raw.due : 0,
        last: Number(raw.last) || 0,
        lapses: Number(raw.lapses) || 0,
      };
    }
    const reviews = {};
    for (const [band, raw] of Object.entries(parsed.reviews || {})) {
      reviews[band] = { right: Number(raw.right) || 0, wrong: Number(raw.wrong) || 0 };
    }
    /* The game layer rides along untouched: it is re-derived on the way in by
       normalise(), and an export written before it existed simply has none. */
    return { scores: parsed.scores || {}, items, reviews, game: normaliseGame(parsed.game, Date.now()) };
  };

  const badPaste = () =>
    setStatus({ ok: false, msg: "That doesn't parse as saved progress. Paste the whole exported string." });

  const merge = () => {
    setReplacement(null);
    setArmed(false);
    try {
      const incoming = parsePasted();
      const { progress: merged, added, updated } = mergeProgress(progress, incoming);
      persist(merged);
      setStatus({
        ok: true,
        msg: `Merged: ${added} new item${added === 1 ? "" : "s"}, ${updated} already here kept whichever review was more recent.`,
      });
    } catch {
      badPaste();
    }
  };

  const prepareReplace = () => {
    setReplacement(null);
    setArmed(false);
    try {
      setReplacement(parsePasted());
      setStatus(null);
    } catch {
      badPaste();
    }
  };

  const confirmReplace = () => {
    if (!replacement) return;
    persist(replacement);
    setStatus({ ok: true, msg: `Replaced with ${Object.keys(replacement.items).length} items.` });
    setReplacement(null);
    requestAnimationFrame(() => replaceButton.current?.focus());
  };

  const cancelReplace = () => {
    setReplacement(null);
    requestAnimationFrame(() => replaceButton.current?.focus());
  };

  const reset = () => {
    setReplacement(null);
    if (!armed) { setArmed(true); setStatus(null); return; }
    persist({ scores: {}, items: {}, reviews: {}, game: null });
    setArmed(false);
    setText("");
    setStatus({ ok: true, msg: "Cleared. Every item counts as unmet again, and the map closes back up." });
  };

  return (
    <div className="panel">
      <div className="card-k">Back up or move your progress</div>
      <div className="card-v" style={{ maxWidth: "58ch" }}>
        Scheduling lives in this browser on this device. Export before you switch devices or clear
        site data — months of review history is worth more than the drills themselves. Using the app
        on a phone and a laptop gives you two separate histories; merging folds one into the other
        instead of picking a winner.
      </div>

      <div className="actions">
        <button className="btn ghost" onClick={copy}>Copy progress</button>
        <button className="btn quiet" onClick={openPaste}>
          Paste to restore
        </button>
        <button className="btn danger" onClick={reset}>
          {armed ? "Tap again to confirm" : "Reset all"}
        </button>
      </div>

      {open && (
        <>
          <textarea
            value={text}
            onChange={(e) => { setText(e.target.value); setReplacement(null); setArmed(false); }}
            spellCheck="false"
            aria-label="Progress data"
            placeholder="Paste exported progress here, then merge or replace."
          />
          <div className="actions">
            <button className="btn ghost" onClick={merge} disabled={!text.trim()}>
              Merge into this device
            </button>
            {!replacement && (
              <button ref={replaceButton} className="btn quiet" onClick={prepareReplace} disabled={!text.trim()}>
                Replace everything
              </button>
            )}
            <button className="btn quiet" onClick={close}>Close</button>
          </div>
          {replacement && (
            <div className="status" role="alert">
              <p id="replace-warning">This will replace all progress on this device with {Object.keys(replacement.items).length} imported items. This cannot be undone.</p>
              <div className="actions">
                <button ref={cancelButton} className="btn quiet" aria-describedby="replace-warning" onClick={cancelReplace}>Cancel</button>
                <button className="btn danger" onClick={confirmReplace}>Confirm replacement</button>
              </div>
            </div>
          )}
        </>
      )}

      <div className={status ? "status" : undefined} role="status" aria-live="polite" style={status ? { color: status.ok ? "var(--good)" : "var(--bad)" } : undefined}>{status ? status.msg : ""}</div>
    </div>
  );
}
