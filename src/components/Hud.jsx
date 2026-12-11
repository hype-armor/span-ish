import React from "../react.js";
import { levelProgress, titleFor, streakStatus, DAILY_GOAL } from "../lib/game.js";

/* The permanent strip along the top: where you are, what today has left, and
 * whether the streak survives the night. Four numbers, no more — a heads-up
 * display that needs reading is a second screen. */
export function Hud({ game, points, summary }) {
  const level = levelProgress(points);
  const levelPoints = level.points - level.floor;
  const levelGoal = level.ceiling - level.floor;
  const streak = streakStatus(game, Date.now());
  const day = game.today;
  const goalCount = Math.max(0, Math.min(day.due, DAILY_GOAL));
  const goal = goalCount / DAILY_GOAL;

  return (
    <header className="hud">
      <div className="hud-level" title={titleFor(level.level)}>
        <span className="hud-lv" aria-hidden="true">{level.level}</span>
        <span
          className="hud-lv-bar"
          role="progressbar"
          aria-label={`Level ${level.level}: mastery points toward level ${level.level + 1}`}
          aria-valuemin={0}
          aria-valuemax={levelGoal}
          aria-valuenow={levelPoints}
          aria-valuetext={`${levelPoints} of ${levelGoal} mastery points`}
        ><i style={{ width: level.fraction * 100 + "%" }} /></span>
      </div>

      <div
        className="hud-goal"
        role="progressbar"
        aria-label="Daily goal: correct answers on new or due cards"
        aria-valuemin={0}
        aria-valuemax={DAILY_GOAL}
        aria-valuenow={goalCount}
        aria-valuetext={`${goalCount} of ${DAILY_GOAL}`}
      >
        <span className="hud-goal-bar" data-met={day.goalMet}><i style={{ width: goal * 100 + "%" }} /></span>
        <span className="hud-goal-n" aria-hidden="true">{goalCount}/{DAILY_GOAL}</span>
      </div>

      <div className="hud-right">
        {summary.due > 0 && (
          <span className="hud-chip due" aria-label={`${summary.due} items due`}>{summary.due} due</span>
        )}
        <span
          className="hud-chip streak"
          data-alive={streak.alive}
          data-risk={streak.atRisk}
          aria-label={`${streak.count} day streak`}
        >
          🔥 {streak.count}
        </span>
      </div>
    </header>
  );
}
