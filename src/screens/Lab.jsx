import React from "../react.js";
import { Scroll } from "../components/Scroll.jsx";
import { Diagnostics } from "../components/Diagnostics.jsx";
import { ProgressPanel } from "../components/ProgressPanel.jsx";

/* The honest numbers, and the switches.
 *
 * Everything else in the app is dressed up. This is not, and that is on
 * purpose: a game layer needs somewhere its own scoring cannot reach, where
 * the schedule reports how it is actually doing and the whole history can be
 * carried off the device. */
export function LabScreen({ progress, persist, themePreference, onTheme, settings, onSettings }) {
  const toggle = (key) => onSettings({ [key]: !settings[key] });
  const vibrationAvailable = typeof navigator.vibrate === "function";

  return (
    <div className="screen lab-screen">
      <header className="screen-top">
        <div className="screen-title wide">
          <span className="screen-eyebrow">El Laboratorio</span>
          <h2>The numbers behind it</h2>
        </div>
      </header>

      <div className="screen-body">
        <Scroll label="the lab">
          <Diagnostics progress={progress} />

          <div className="panel">
            <div className="card-k">How it feels</div>
            <div className="card-v">
              Motion, game sounds and haptics do not affect questions or scheduling. <span id="motion-override">Your device’s reduced-motion setting takes priority over the Motion setting.</span>
            </div>
            <div className="switches">
              <button className="switch" data-on={settings.motion === "full"} aria-pressed={settings.motion === "full"} aria-describedby="motion-override"
                onClick={() => onSettings({ motion: settings.motion === "full" ? "reduced" : "full" })}>
                <span>Motion</span><i />
              </button>
              <button className="switch" data-on={settings.sound} aria-pressed={settings.sound} aria-describedby="game-sounds-help" onClick={() => toggle("sound")}>
                <span>Game sounds</span><i />
              </button>
              <button className="switch" data-on={settings.haptics} aria-pressed={settings.haptics}
                aria-describedby={vibrationAvailable ? undefined : "haptics-help"} onClick={() => toggle("haptics")}>
                <span>Haptics</span><i />
              </button>
              <label className="theme-choice">
                <span>Theme</span>
                <select value={themePreference} onChange={(event) => onTheme(event.target.value)}>
                  <option value="system">System</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </label>
            </div>
            <p className="card-v" id="game-sounds-help">This setting only controls game sound effects. Lesson audio can still play automatically during dictation.</p>
            {!vibrationAvailable && <p className="card-v" id="haptics-help">Vibration feedback is unavailable in this browser. You can still change your Haptics preference.</p>}
          </div>

          <ProgressPanel progress={progress} persist={persist} />

          <p className="foot">
            Progress is stored in this browser on this device — export it before you switch devices.
            Typed answers forgive accents (nacion counts for nación), but dictation requires the ñ,
            since spelling is the whole point there. Audio asks your browser for a Mexican voice first.
          </p>
        </Scroll>
      </div>
    </div>
  );
}
