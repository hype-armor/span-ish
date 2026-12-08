import { useCallback, useEffect, useRef } from "../react.js";

// The browser queue is shared. Cleanup must only stop its own utterance.
let latestUtterance = null;

/* Asks the browser for a Mexican voice, then any Latin American one, then any
   Spanish at all. Silently does nothing where speech synthesis is missing. */
export function useSpeech({ cancelOnUnmount = false } = {}) {
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  const ownUtterance = useRef(null);

  useEffect(() => {
    if (!cancelOnUnmount) return;
    return () => {
      if (!latestUtterance || latestUtterance !== ownUtterance.current) return;
      latestUtterance = null;
      window.speechSynthesis.cancel();
    };
  }, [cancelOnUnmount]);

  return useCallback(
    (text) => {
      if (!supported || !text) return;
      window.speechSynthesis.cancel();

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "es-MX";
      utterance.rate = 0.85;

      const voices = window.speechSynthesis.getVoices();
      const voice =
        voices.find((v) => v.lang === "es-MX") ||
        voices.find((v) => v.lang === "es-US" || v.lang === "es-419") ||
        voices.find((v) => v.lang.startsWith("es"));
      if (voice) utterance.voice = voice;

      ownUtterance.current = latestUtterance = utterance;
      utterance.onend = utterance.onerror = () => {
        if (latestUtterance === utterance) latestUtterance = null;
      };
      window.speechSynthesis.speak(utterance);
    },
    [supported],
  );
}
