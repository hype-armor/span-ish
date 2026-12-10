import React from "../react.js";
import { Glossed } from "./Glossary.jsx";

/* The little ▶ next to a word in a reference table. */
export function Speak({ text, speak, label }) {
  if (!speak) return null;
  return (
    <button className="speak" onClick={() => speak(text)} aria-label={label || `Play ${text}`}>▶</button>
  );
}

/* Every reference table in the app. A table longer than the screen scrolls
   inside the screen's body — see Scroll.jsx. */
export function Table({ head, children }) {
  return (
    <div className="tablewrap">
      <table>
        <thead>
          <tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/* Every explanatory paragraph in the app. Routing them through one component
   means a grammar word is clickable wherever it appears, rather than only where
   someone remembered to mark it up. */
export function Lede({ children, style }) {
  return (
    <p className="lede" style={style}>
      <Glossed>{children}</Glossed>
    </p>
  );
}

/* The small stat/reference cards, in a grid that reflows down to one column. */
export function Cards({ cols = 3, children }) {
  return <div className={"grid g" + cols}>{children}</div>;
}

export function Card({ children, className = "", style }) {
  return (
    <div className={"card " + className} style={style}>
      {children}
    </div>
  );
}
