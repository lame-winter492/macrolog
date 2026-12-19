// Keep ownership of the stream with the scanner, even while permission or the
// decoder is still loading. ZXing only reads pixels from our canvas.
const decoder = async () => {
  const [{ BrowserMultiFormatReader, BarcodeFormat }, { DecodeHintType, NotFoundException, ChecksumException, FormatException }] =
    await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
  return { BrowserMultiFormatReader, BarcodeFormat, DecodeHintType, NotFoundException, ChecksumException, FormatException };
};

export type ScanCode = { code: string; format: string | null };

function stopTracks(stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop());
}

export type Facing = 'user' | 'environment';
export type CameraRequest = { facing: Facing; exact?: boolean; avoid?: string };

async function openCamera(request: CameraRequest, cancelled: () => boolean): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new DOMException('', window.isSecureContext ? 'NotFoundError' : 'NotAllowedError');
  }
  const video: MediaTrackConstraints = {
    facingMode: request.exact ? { exact: request.facing } : { ideal: request.facing },
    width: { ideal: 1280 },
    height: { ideal: 720 },
  };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video });
  } catch (e) {
    // Older engines may reject otherwise optional constraints. Keep permission
    // errors and explicit camera selections visible so the user can retry.
    if (cancelled() || request.exact || !(e instanceof Error) || !['NotFoundError', 'OverconstrainedError', 'NotSupportedError', 'TypeError'].includes(e.name)) throw e;
    return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
  }
}

/** Map the on-screen guide to the camera pixels, accounting for object-fit: cover. */
function captureGuide(video: HTMLVideoElement, guide: HTMLElement, canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, margin: number) {
  const preview = video.getBoundingClientRect();
  const target = guide.getBoundingClientRect();
  if (!preview.width || !preview.height || !target.width || !target.height || !video.videoWidth || !video.videoHeight) return false;
  const scale = Math.max(preview.width / video.videoWidth, preview.height / video.videoHeight);
  const left = preview.left + (preview.width - video.videoWidth * scale) / 2;
  const top = preview.top + (preview.height - video.videoHeight * scale) / 2;
  // Include a little of the surrounding quiet zone of a barcode.
  const x = Math.max(0, (target.left - target.width * margin - left) / scale);
  const y = Math.max(0, (target.top - target.height * margin - top) / scale);
  const right = Math.min(video.videoWidth, (target.right + target.width * margin - left) / scale);
  const bottom = Math.min(video.videoHeight, (target.bottom + target.height * margin - top) / scale);
  const width = right - x;
  const height = bottom - y;
  if (width < 1 || height < 1) return false;
  const shrink = Math.min(1, 960 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * shrink));
  const h = Math.max(1, Math.round(height * shrink));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  ctx.drawImage(video, x, y, width, height, 0, 0, w, h);
  return true;
}

/** Returns a synchronous, idempotent stop function, including during startup. */
export function startCamera(
  video: HTMLVideoElement,
  guide: HTMLElement,
  request: CameraRequest,
  events: {
    ready: (facing: Facing, id: string) => void;
    devices: (count: number) => void;
    result: (result: ScanCode) => void;
    error: (error: unknown) => void;
  },
) {
  let stopped = false;
  let stream: MediaStream | undefined;
  let timer = 0;
  let startupTimer = 0;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    clearTimeout(startupTimer);
    video.removeEventListener('error', interrupted);
    stream?.getTracks().forEach((track) => track.removeEventListener('ended', interrupted));
    if (video.srcObject === stream) {
      video.pause();
      video.srcObject = null;
    }
    if (stream) stopTracks(stream);
  };
  const fail = (error: unknown) => {
    if (stopped) return;
    stop();
    events.error(error);
  };
  const interrupted = () => fail(new DOMException('', 'NotReadableError'));

  void (async () => {
    try {
      const capture = openCamera(request, () => stopped).then(async (opened) => {
        if (stopped) {
          stopTracks(opened);
          return null;
        }
        stream = opened;
        const track = opened.getVideoTracks()[0];
        if (!track || track.readyState === 'ended') throw new DOMException('', 'NotReadableError');
        const settings = track.getSettings?.();
        if (request.exact && ((settings?.facingMode && settings.facingMode !== request.facing) ||
            (request.avoid && request.avoid === settings?.deviceId))) throw new DOMException('', 'OverconstrainedError');
        track.addEventListener('ended', interrupted);
        video.addEventListener('error', interrupted);
        // Let camera startup and decoder loading run in parallel.
        video.srcObject = opened;
        startupTimer = window.setTimeout(interrupted, 8000);
        await video.play();
        return track;
      });
      const [track, z] = await Promise.all([capture, decoder()]);
      if (stopped || !track) return;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas unavailable');
      const reader = new z.BrowserMultiFormatReader();
      const thorough = new z.BrowserMultiFormatReader(new Map([[z.DecodeHintType.TRY_HARDER, true]]));

      const settings = track.getSettings?.();
      void Promise.resolve().then(() => navigator.mediaDevices.enumerateDevices?.() ?? []).then((devices) => {
        if (!stopped) events.devices(devices.filter((d) => d.kind === 'videoinput').length);
      }).catch(() => {});

      let ready = false;
      let attempts = 0;
      let lastTime = -1;
      const scan = () => {
        if (stopped) return;
        try {
          const wider = (attempts + 1) % 4 === 0;
          if (video.readyState >= 2 && video.currentTime !== lastTime &&
              captureGuide(video, guide, canvas, ctx, wider ? .24 : .08)) {
            lastTime = video.currentTime;
            if (!ready) {
              ready = true;
              clearTimeout(startupTimer);
              events.ready(settings?.facingMode === 'user' || settings?.facingMode === 'environment' ? settings.facingMode : request.facing, settings?.deviceId ?? '');
            }
            // Look beyond the guide and try rotated barcodes periodically; keep early
            // scans on the lightweight crop so focus changes get another quick try.
            attempts++;
            const result = (wider ? thorough : reader).decodeFromCanvas(canvas);
            const code = result.getText().trim();
            if (code) {
              stop();
              events.result({ code, format: z.BarcodeFormat[result.getBarcodeFormat()] ?? null });
              return;
            }
          }
        } catch (e) {
          if (!(e instanceof z.NotFoundException || e instanceof z.ChecksumException || e instanceof z.FormatException)) {
            fail(e);
            return;
          }
        }
        timer = window.setTimeout(scan, attempts < 8 ? 95 : 140);
      };
      scan();
    } catch (e) {
      fail(e);
    }
  })();
  return stop;
}

/** A selected photo uses the full image and the slower, more thorough reader. */
export async function readPhoto(file: File, signal: AbortSignal): Promise<ScanCode> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  let abortLoad: (() => void) | undefined;
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Invalid image'));
      abortLoad = () => reject(new DOMException('', 'AbortError'));
      if (signal.aborted) return abortLoad();
      signal.addEventListener('abort', abortLoad, { once: true });
      image.src = url;
    });
    const [, z] = await Promise.all([loaded, decoder()]);
    if (signal.aborted) throw new DOMException('', 'AbortError');
    const reader = new z.BrowserMultiFormatReader(new Map([[z.DecodeHintType.TRY_HARDER, true]]));
    const result = reader.decode(image);
    return { code: result.getText().trim(), format: z.BarcodeFormat[result.getBarcodeFormat()] ?? null };
  } finally {
    if (abortLoad) signal.removeEventListener('abort', abortLoad);
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}
