import React, { useState, useRef, useEffect, useLayoutEffect } from "../react.js";
import { Scroll } from "../components/Scroll.jsx";
import { entriesFor } from "../codex/entries.jsx";
import { hasSpeechSynthesis, useSpeech } from "../lib/speech.js";

function ChapterBody({ Body }) {
  // The keyed chapter owns its audio. Unmounting it stops only its active speech.
  const speak = useSpeech({ cancelOnUnmount: true });
  const audioAvailable = hasSpeechSynthesis();
  return (
    <>
      {!audioAvailable && <p className="lede">Audio playback is unavailable in this browser.</p>}
      <div className="codex-body">
        <Body speak={audioAvailable ? speak : null} />
      </div>
    </>
  );
}

/* The reference material for one region, one entry at a time.
 *
 * This is the half of the app that is read rather than answered, and keeping
 * it somewhere you go on purpose is the point: the old layout put a wall of
 * tables above every drill, which meant the material was always in the way and
 * never actually studied. Here it is a place, and the missions are next door.
 */
export function CodexScreen({ region, onExit }) {
  const entries = entriesFor(region.id);
  const [at, setAt] = useState(0);
  const [chapterStatus, setChapterStatus] = useState("");
  const entry = entries[at];
  const rail = useRef(null);
  const titleBox = useRef(null);
  const heading = useRef(null);
  const focusChapter = useRef(false);
  const [titleOverflows, setTitleOverflows] = useState(false);

  useLayoutEffect(() => {
    if (titleBox.current) titleBox.current.scrollTop = 0;
    if (!focusChapter.current) return;
    focusChapter.current = false;
    heading.current?.focus({ preventScroll: true });
  }, [at]);

  useEffect(() => {
    const box = titleBox.current;
    if (!box) return;
    const check = () => setTitleOverflows(box.scrollHeight > box.clientHeight);
    check();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", check);
      return () => window.removeEventListener("resize", check);
    }
    const observer = new ResizeObserver(check);
    observer.observe(box);
    observer.observe(heading.current);
    return () => observer.disconnect();
  }, [at]);

  /* Keep the chapter you are on in view. With names rather than dots the rail
     is wider than a phone, so the one that matters can be off the edge. */
  useEffect(() => {
    const strip = rail.current;
    if (!strip) return;
    const chip = strip.children[at];
    if (chip && chip.scrollIntoView) chip.scrollIntoView({ block: "nearest", inline: "center" });
  }, [at]);

  if (!entry) return null;
  const step = (delta, button) => {
    const next = Math.max(0, Math.min(entries.length - 1, at + delta));
    if (next === at) return;
    // When the focused button becomes disabled, its replacement focus announces the title.
    const hasFocus = button === document.activeElement;
    focusChapter.current = hasFocus && (next === 0 || next === entries.length - 1);
    const nextTitle = entries[next].title;
    setChapterStatus(hasFocus && !focusChapter.current && nextTitle !== entry.title ? nextTitle : "");
    setAt(next);
  };

  return (
    <div className="screen codex">
      <header className="screen-top">
        <button className="icon-btn small" onClick={onExit} aria-label="Back to the region">‹</button>
        <div
          className="screen-title"
          ref={titleBox}
          tabIndex={titleOverflows ? 0 : -1}
          role={titleOverflows ? "region" : undefined}
          aria-label={titleOverflows ? "Chapter heading" : undefined}
        >
          <span className="screen-eyebrow">{region.name} · codex</span>
          <h2 ref={heading} tabIndex={-1}>{entry.title}</h2>
        </div>
        <span className="entry-count" aria-hidden="true">{at + 1}/{entries.length}</span>
      </header>

      <div className="screen-body">
        <Scroll label={entry.title} key={entry.id}>
          <ChapterBody Body={entry.Body} />
        </Scroll>
      </div>

      {entries.length > 1 && (
        <>
          {/* Named, not dots. The chapters are the structure of the region, and
              a row of anonymous marks makes you press Next to find out what it
              is. */}
          <nav className="entry-rail" ref={rail} aria-label={`${region.name} chapters`}>
            {entries.map((e, i) => (
              <button
                key={e.id}
                className="rail-chip"
                data-on={i === at}
                onClick={() => {
                  setChapterStatus("");
                  setAt(i);
                }}
                aria-current={i === at ? "true" : undefined}
                title={e.title}
              >
                {e.short || e.title}
              </button>
            ))}
          </nav>
          <div className="codex-chapter-status" role="status" aria-live="polite" aria-atomic="true">{chapterStatus}</div>
          <footer className="screen-foot">
            <button className="btn ghost" onClick={(e) => step(-1, e.currentTarget)} disabled={at === 0}>‹ Back</button>
            <span className="entry-of">{at + 1} of {entries.length}</span>
            <button className="btn" onClick={(e) => step(1, e.currentTarget)} disabled={at === entries.length - 1}>
              Next ›
            </button>
          </footer>
        </>
      )}
    </div>
  );
}
