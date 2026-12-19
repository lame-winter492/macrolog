import { useEffect, useRef, useState } from 'preact/hooks';
import { nativeMobile } from '../native-mobile';

type RecognitionEvent = { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> };
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

/** Native mobile can use the keyboard's dictation; browsers may also offer Web Speech. */
export function useDictation(append: (text: string) => void) {
  const w = window as SpeechWindow;
  const Constructor = nativeMobile ? undefined : w.SpeechRecognition ?? w.webkitSpeechRecognition;
  const recognition = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => {
    const r = recognition.current;
    if (!r) return;
    r.onend = r.onerror = r.onresult = null;
    r.abort();
    recognition.current = null;
  }, []);

  const start = () => {
    if (!Constructor || recognition.current) return;
    setFailed(false);
    try {
      const r = new Constructor();
      recognition.current = r;
      r.lang = document.documentElement.lang === 'de' ? 'de-DE' : 'en-US';
      r.interimResults = false;
      r.continuous = true;
      r.onresult = (event) => {
        const parts = [];
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) parts.push(event.results[i][0].transcript.trim());
        }
        if (parts.length) append(parts.join(' '));
      };
      r.onerror = () => setFailed(true);
      r.onend = () => {
        recognition.current = null;
        setListening(false);
      };
      r.start();
      setListening(true);
    } catch {
      recognition.current = null;
      setFailed(true);
      setListening(false);
    }
  };
  const stop = () => recognition.current?.stop();
  return { available: !!Constructor, listening, failed, start, stop };
}
