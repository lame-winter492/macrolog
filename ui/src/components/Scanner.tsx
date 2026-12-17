import type { IScannerControls } from '@zxing/browser';
import { useEffect, useRef, useState } from 'preact/hooks';
import { errorText } from '../util';

// Loaded on first use so the scanning library doesn't slow down app start-up.
const zxing = () => import('@zxing/browser');

/**
 * Reads a barcode or QR code from the camera, a photo, or typed in by hand.
 */
export function Scanner(props: { onCode: (code: string) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [camera, setCamera] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState('Starting camera…');
  const [typed, setTyped] = useState('');
  const done = useRef(false);

  const finish = (code: string) => {
    const c = code.trim();
    if (!c || done.current) return;
    done.current = true;
    props.onCode(c);
  };

  useEffect(() => {
    let controls: IScannerControls | undefined;
    let cancelled = false;
    (async () => {
      try {
        const { BrowserMultiFormatReader } = await zxing();
        const reader = new BrowserMultiFormatReader();
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t use a camera here.');
        controls = await reader.decodeFromVideoDevice(camera, video.current!, (result, _err, ctl) => {
          if (result) {
            ctl.stop();
            finish(result.getText());
          }
        });
        if (cancelled) return controls.stop();
        setStatus('Point the camera at a barcode or QR code.');
        if (!cameras.length) {
          const list = await BrowserMultiFormatReader.listVideoInputDevices();
          if (!cancelled) setCameras(list);
        }
      } catch (e) {
        if (cancelled) return;
        const msg = errorText(e);
        setStatus(
          /NotFound|Requested device not found/i.test(msg)
            ? 'No camera found. Use a photo or type the code instead.'
            : /NotAllowed|Permission/i.test(msg)
              ? 'Camera access was blocked. Allow it, or use a photo or type the code.'
              : `Camera unavailable: ${msg}`,
        );
      }
    })();
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [camera]);

  const fromPhoto = async (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setStatus('Reading photo…');
    try {
      const { BrowserMultiFormatReader } = await zxing();
      const result = await new BrowserMultiFormatReader().decodeFromImageUrl(url);
      finish(result.getText());
    } catch {
      setStatus('No code found in that photo. Try a sharper, closer shot.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div class="scanner">
      <div class="viewfinder">
        <video ref={video} muted playsInline />
        <div class="aim" aria-hidden="true" />
      </div>
      <p class="hint">{status}</p>
      {cameras.length > 1 && (
        <label class="field">
          <span>Camera</span>
          <select value={camera ?? ''} onChange={(e) => setCamera(e.currentTarget.value || undefined)}>
            <option value="">Default</option>
            {cameras.map((c, i) => (
              <option value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>
            ))}
          </select>
        </label>
      )}
      <form
        class="row"
        onSubmit={(e) => {
          e.preventDefault();
          finish(typed);
        }}
      >
        <input
          class="grow"
          placeholder="Or type the code"
          value={typed}
          onInput={(e) => setTyped(e.currentTarget.value)}
        />
        <button class="btn" type="submit" disabled={!typed.trim()}>
          Use code
        </button>
      </form>
      <div class="row between">
        <label class="btn ghost file-btn">
          From a photo…
          <input type="file" accept="image/*" onChange={(e) => fromPhoto(e.currentTarget.files?.[0])} />
        </label>
        <button class="btn ghost" type="button" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
