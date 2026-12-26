import { useEffect, useRef, useState } from "react";
import type { AnkiSound, AnkiStudyCard } from "@halolesson/shared";
export function useAudio(card: AnkiStudyCard | null, reveal: boolean) {
  const stop = useRef(() => {});
  const [error, setError] = useState("");
  function play(sounds: AnkiSound[]) {
    stop.current();
    setError("");
    let stopped = false,
      audio: HTMLAudioElement | undefined,
      speech: SpeechSynthesisUtterance | undefined;
    stop.current = () => {
      stopped = true;
      audio?.pause();
      if (speech) window.speechSynthesis.cancel();
    };
    let index = 0;
    function next() {
      const sound = sounds[index++];
      if (stopped || !sound) return;
      const fail = () => {
        if (!stopped) setError("Audio unavailable. Tap Replay to try again.");
      };
      if (sound.kind === "file" && sound.name) {
        audio = new Audio("/api/anki/media/" + encodeURIComponent(sound.name));
        audio.onended = next;
        audio.onerror = fail;
        audio.play().catch(fail);
      } else if (sound.kind === "tts" && window.speechSynthesis) {
        speech = new SpeechSynthesisUtterance(sound.text);
        if (sound.lang) speech.lang = sound.lang;
        speech.onend = next;
        speech.onerror = fail;
        window.speechSynthesis.speak(speech);
      } else fail();
    }
    next();
  }
  const sounds = card?.sounds[reveal ? "answer" : "question"];
  useEffect(() => {
    setError("");
    if (card?.autoplay && sounds) play(sounds);
    return () => stop.current();
  }, [sounds, card?.autoplay, card?.cardId, card?.reps, reveal]);
  return {
    error,
    available: !!(sounds?.length || card?.sounds.question.length),
    replay: () => play(sounds?.length ? sounds : (card?.sounds.question ?? [])),
    single: (side: string, i: number) => {
      const s = card?.sounds[side.startsWith("q") ? "question" : "answer"][i];
      if (s) play([s]);
    },
  };
}
