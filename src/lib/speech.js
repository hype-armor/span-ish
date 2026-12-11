import { useCallback, useEffect, useRef } from "../react.js";

// The browser queue is shared. Cleanup must only stop its own utterance.
let latestUtterance = null;

export function hasSpeechSynthesis() {
  if (typeof window === "undefined") return false;
  const synth = window.speechSynthesis;
  return typeof window.SpeechSynthesisUtterance === "function" &&
    typeof synth?.speak === "function" && typeof synth?.cancel === "function" && typeof synth?.getVoices === "function";
}

/* Asks the browser for a Mexican voice, then any Latin American one, then any
   Spanish at all. Silently does nothing where speech synthesis is missing. */
export function useSpeech({ cancelOnUnmount = false, cancelWhen = false } = {}) {
  const supported = hasSpeechSynthesis();
  const ownUtterance = useRef(null);

  const cancelOwned = useCallback(() => {
    if (!latestUtterance || latestUtterance !== ownUtterance.current) return;
    latestUtterance = null;
    window.speechSynthesis.cancel();
  }, []);

  useEffect(() => {
    if (cancelOnUnmount) return cancelOwned;
  }, [cancelOnUnmount, cancelOwned]);

  useEffect(() => {
    if (cancelWhen) cancelOwned();
  }, [cancelWhen, cancelOwned]);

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
