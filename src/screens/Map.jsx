import React, { useRef } from "../react.js";
import { REGIONS, STAGES_TO_ADVANCE, unlockedRegions, stagesFor, regionMastery, stagesCleared } from "../lib/game.js";
import { idsForMod } from "../lib/decks.js";
import { dueCount } from "../lib/srs.js";

/* The road, which is what replaced the row of tabs.
 *
 * Eleven regions on a serpentine path, laid out on a grid that is exactly as
 * tall as the space it is given — no scrolling, no panning, no zoom. The whole
 * course is visible at once on purpose: what you have done, what is next, and
 * how much is still dark.
 *
 * A region opens when the one before it has had two missions cleared. That is
 * deliberately a low bar. Gating on mastery would be truer to the material and
 * would also leave a learner staring at the same region for a fortnight; the
 * scheduler already drags old material forward into everything that follows.
 */

/* Serpentine: left to right, then right to left, three to a row. */
const COLUMNS = 3;
function cellFor(index) {
  const row = Math.floor(index / COLUMNS);
  const within = index % COLUMNS;
  const column = row % 2 === 0 ? within : COLUMNS - 1 - within;
  return { row, column };
}

const RADIUS = 15.9155; // a circle with a circumference of 100, so dasharray is a percentage

export function MapScreen({ game, progress, now, focusRegion, onRegion }) {
  const open = unlockedRegions(game);
  const arenaLocked = !open.has("arena");
  const ordinary = REGIONS.filter((region) => !region.endless);
  const nextIndex = ordinary.findIndex((region, index) => index > 0 && !open.has(region.id));
  const next = ordinary[nextIndex];
  const previous = ordinary[nextIndex - 1];
  const hasHelp = !!next || arenaLocked;
  const help = useRef(null);
  const helpHeading = useRef(null);
  const openHelp = () => {
    const dialog = help.current;
    dialog.showModal();
    if (next) {
      // The combined dialog can scroll. Read from the top before Tab reaches Close.
      helpHeading.current.focus({ preventScroll: true });
      dialog.scrollTop = 0;
    }
  };
  const helpTitle = next ? "Unlock help" : "Unlock La Arena";
  const helpDetails = [next && "route-unlock-hint", arenaLocked && "arena-unlock-hint"].filter(Boolean).join(" ");

  const cells = REGIONS.map((region, i) => ({ region, ...cellFor(i) }));
  // Use the empty cell next to La Arena without adding a row to the current map.
  const hintCell = cellFor(cells.length);
  const rows = Math.ceil((cells.length + Number(hasHelp)) / COLUMNS);

  /* The path runs through the middle of each cell. The viewBox is the grid
     itself, stretched rather than scaled, so the line lands on the nodes at
     any aspect ratio. */
  const points = cells.map((c) => `${c.column + 0.5},${c.row + 0.5}`).join(" ");

  return (
    <div className="screen map-screen">
      <div className="map-wrap">
        <svg
          className="map-path"
          viewBox={`0 0 ${COLUMNS} ${rows}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polyline points={points} />
        </svg>

        <div className="map-grid" style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
          {cells.map(({ region, row, column }) => {
            const unlocked = open.has(region.id);
            const ids = idsForMod(region.mod);
            const mastery = regionMastery(progress.items, ids);
            const due = unlocked ? dueCount(progress.items, ids, now) : 0;
            const done = stagesCleared(game, region.id);
            const total = stagesFor(region).length;
            const percent = Math.round(mastery.fraction * 100);

            return (
              <div
                className="map-cell"
                key={region.id}
                style={{ gridRow: row + 1, gridColumn: column + 1 }}
              >
                <button
                  className="node"
                  data-open={unlocked}
                  data-done={done >= total}
                  data-endless={!!region.endless}
                  disabled={!unlocked}
                  autoFocus={unlocked && region.id === focusRegion}
                  onClick={() => onRegion(region)}
                  aria-describedby={region.id === next?.id ? "route-unlock-hint" :
                    region.id === "arena" && arenaLocked ? "arena-unlock-hint" : undefined}
                  aria-label={
                    unlocked
                      ? `${region.name}, ${region.en}. ${percent} per cent held, ${done} of ${total} missions cleared${due ? `, ${due} due` : ""}`
                      : `${region.name} is locked`
                  }
                >
                  <span className="node-disc" aria-hidden="true">
                    <svg className="node-ring" viewBox="0 0 36 36">
                      <circle className="node-track" cx="18" cy="18" r={RADIUS} />
                      {/* A round cap paints a dot even on a dash of length zero. */}
                      <circle
                        className="node-fill"
                        cx="18"
                        cy="18"
                        r={RADIUS}
                        visibility={percent === 0 ? "hidden" : undefined}
                        strokeDasharray={`${percent} 100`}
                      />
                    </svg>
                    <span className="node-glyph">{unlocked ? region.glyph : "🔒"}</span>
                    {due > 0 && <span className="node-pip">{due}</span>}
                    <span className="node-stages">
                      {Array.from({ length: total }, (_, i) => (
                        <i key={i} data-on={i < done} />
                      ))}
                    </span>
                  </span>
                  <span className="node-label">{region.name}</span>
                </button>
              </div>
            );
          })}
          {hasHelp && (
            <div className="map-cell" style={{ gridRow: hintCell.row + 1, gridColumn: hintCell.column + 1 }}>
              <button className="map-unlock-help" aria-haspopup="dialog" onClick={openHelp}>
                {next ? "Unlock help" : "Arena help"}
              </button>
              <dialog ref={help} className="map-unlock-dialog" aria-labelledby="map-unlock-title" aria-describedby={helpDetails}>
                <h2 id="map-unlock-title" ref={helpHeading} tabIndex={next ? -1 : undefined}>{helpTitle}</h2>
                {next && (
                  <p id="route-unlock-hint">To unlock {next.name}, clear {STAGES_TO_ADVANCE} missions in {previous.name}.</p>
                )}
                {arenaLocked && (
                  <p>{next && <strong>La Arena: </strong>}<span id="arena-unlock-hint">Clear {STAGES_TO_ADVANCE} missions in each of any 4 regions.</span></p>
                )}
                <form method="dialog">
                  <button className="btn ghost" autoFocus>Close</button>
                </form>
              </dialog>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
