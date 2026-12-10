import React from "../react.js";
import { Scroll } from "../components/Scroll.jsx";
import {
  DAILY_GOAL, questsFor, questProgress, streakStatus, levelProgress,
  titleFor, BADGES, masteryPoints, rankOf, REGIONS, unlockedRegions,
} from "../lib/game.js";
import { ALL_IDS, idsForMod } from "../lib/decks.js";
import { dueCount } from "../lib/srs.js";

/* What today is asking for.
 *
 * Every number on this screen is a fact about the review schedule wearing a
 * game's clothes. The goal is new or due cards answered right — not minutes,
 * lessons opened, or cards seen. A streak you can keep by replaying things you
 * already know is a streak that measures attendance, and attendance is not the
 * thing worth protecting. */
export function TodayScreen({ game, progress, summary, now, onRegion }) {
  const day = game.today;
  const streak = streakStatus(game, now);
  const points = masteryPoints(progress.items, ALL_IDS);
  const level = levelProgress(points);
  const quests = questsFor(day.key).map((q) => questProgress(game, q));
  const held = new Set(game.badges);

  const goalPct = Math.min(100, Math.round((day.due / DAILY_GOAL) * 100));
  const dueNote = summary.due === 0
    ? "No cards are due."
    : `${summary.due} ${summary.due === 1 ? "card is" : "cards are"} due.`;

  const ranks = { unseen: 0, shaky: 0, learning: 0, solid: 0, mature: 0, burnished: 0 };
  for (const id of ALL_IDS) ranks[rankOf(progress.items[id])]++;
  const matureCount = ranks.mature + ranks.burnished;

  /* Where the button at the bottom actually goes. The Arena is the right
     answer once it is open, since it interleaves; before that, send them to
     whichever open region owes the most — and name it, rather than promising
     the Arena and delivering somewhere else. */
  const open = unlockedRegions(game);
  const target = open.has("arena")
    ? { region: REGIONS.find((r) => r.id === "arena"), due: summary.due }
    : REGIONS.filter((r) => open.has(r.id) && !r.endless)
        .map((r) => ({ region: r, due: dueCount(progress.items, idsForMod(r.mod), now) }))
        .sort((a, b) => b.due - a.due)[0];

  return (
    <div className="screen today-screen">
      <header className="screen-top">
        <div className="screen-title wide">
          <span className="screen-eyebrow">Hoy</span>
          <h2>{day.goalMet ? "Today is done" : "Today"}</h2>
        </div>
      </header>

      <div className="screen-body">
        <Scroll label="today">
          <div className="tile-row">
            <div className="tile">
              <div className="tile-n">{level.level}</div>
              <div className="tile-l">level · {titleFor(level.level)}</div>
              <div className="tile-bar"><i style={{ width: level.fraction * 100 + "%" }} /></div>
              <div className="tile-x">{points} mastery point{points === 1 ? "" : "s"} · {matureCount} mature item{matureCount === 1 ? "" : "s"}</div>
            </div>
            <div className="tile" data-warn={streak.atRisk}>
              <div className="tile-n">{streak.count}<span className="tile-u">🔥</span></div>
              <div className="tile-l">day streak</div>
              <div className="tile-x">
                {streak.count === 0
                  ? "Clear the goal today to start one."
                  : streak.thawing
                    ? "Meet today’s goal to use a grace day and keep your streak."
                    : streak.atRisk
                      ? "Not cleared yet today."
                      : "Cleared today."}
                {game.streak.freezes > 0 && ` · ${game.streak.freezes} grace day${game.streak.freezes === 1 ? "" : "s"} banked`}
              </div>
            </div>
          </div>

          <div className="goal" data-met={day.goalMet}>
            <div className="goal-head">
              <b>Daily goal</b>
              <span>{Math.min(day.due, DAILY_GOAL)} / {DAILY_GOAL} correct</span>
            </div>
            <div className="tile-bar big"><i style={{ width: goalPct + "%" }} /></div>
            <p className="goal-note">
              {day.goalMet
                ? "Done. The streak is safe, and anything else today is free practice."
                : `${dueNote} Correct answers on new or due cards count. Early reviews do not.`}
            </p>
          </div>

          <h3 className="section-h">Quests</h3>
          <div className="quests">
            {quests.map((q) => (
              <div className="quest" key={q.id} data-done={q.done}>
                <span className="quest-mark" aria-hidden="true">{q.done ? "✓" : "◦"}</span>
                <span className="quest-text">
                  <b>{q.text}</b>
                  <span className="tile-bar thin"><i style={{ width: q.fraction * 100 + "%" }} /></span>
                </span>
                <span className="quest-n">{Math.min(q.have, q.target)}/{q.target}</span>
              </div>
            ))}
          </div>

          <h3 className="section-h">The shape of what you know</h3>
          <div className="ranks">
            {[
              ["burnished", "burnished", "60+ days"],
              ["mature", "mature", "21+ days"],
              ["solid", "solid", "8+ days"],
              ["learning", "learning", "under a week"],
              ["shaky", "shaky", "no correct streak"],
              ["unseen", "unmet", "never asked"],
            ].map(([key, label, note]) => (
              <div className="rank-row" key={key}>
                <span className={"rank-key rank-" + key}>{label}</span>
                <span className="rank-bar">
                  <i className={"rank-" + key} style={{ width: (100 * ranks[key]) / ALL_IDS.length + "%" }} />
                </span>
                <span className="rank-n">{ranks[key]}</span>
                <span className="rank-note">{note}</span>
              </div>
            ))}
          </div>

          <h3 className="section-h">Badges</h3>
          <div className="badges">
            {BADGES.map((b) => {
              const earned = held.has(b.id);
              return (
                <span key={b.id} className="badge" data-on={earned}>
                  <b aria-hidden="true">{earned ? "🏅" : "◦"}</b> {b.text}
                  <span className="badge-status">{earned ? ", earned" : ", not yet earned"}</span>
                </span>
              );
            })}
          </div>

          {BADGES.filter((b) => b.requirement).map((b) => (
            <p className="badge-note" key={b.id}>To earn <b>{b.text}</b>, {b.requirement}</p>
          ))}

          {target && target.due > 0 && (
            <button className="btn wide spaced" onClick={() => onRegion(target.region.id)}>
              Take {target.due} due item{target.due === 1 ? "" : "s"} into {target.region.name}
            </button>
          )}
        </Scroll>
      </div>
    </div>
  );
}
