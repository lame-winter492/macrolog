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

// A permission dialog can outlive a React effect (hide/show, close and
// immediately reopen). Reuse only THAT unresolved request, never a live
// camera. The latest owner stops late tracks unless its scanner is still open.
type CameraLease = { cancelled: () => boolean };
type PendingCapture = { key: string; lease: CameraLease; stream: Promise<MediaStream> };
let pendingCapture: PendingCapture | undefined;
async function acquireCamera(request: CameraRequest, cancelled: () => boolean) {
  const key = JSON.stringify([request.facing, !!request.exact, request.avoid ?? '']);
  const lease = { cancelled };
  let pending = pendingCapture;
  if (pending && pending.key === key && pending.lease.cancelled()) {
    pending.lease = lease;
  } else {
    const entry: PendingCapture = { key, lease, stream: openCamera(request, () => entry.lease.cancelled()) };
    pendingCapture = pending = entry;
  }
  try {
    const stream = await pending.stream;
    if (pending.lease !== lease) return null;
    if (cancelled()) { stopTracks(stream); return null; }
    return stream;
  } finally {
    if (pendingCapture === pending && pending.lease === lease) pendingCapture = undefined;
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
  const side = Math.max(target.width, target.height) * (1 + 2 * margin);
  const cx = (target.left + target.right) / 2, cy = (target.top + target.bottom) / 2;
  const x = Math.max(0, (cx - side / 2 - left) / scale);
  const y = Math.max(0, (cy - side / 2 - top) / scale);
  const right = Math.min(video.videoWidth, (cx + side / 2 - left) / scale);
  const bottom = Math.min(video.videoHeight, (cy + side / 2 - top) / scale);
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

// ZXing's retail reader samples horizontal rows. Its TRY_HARDER quarter-turn
// path alone doesn't cover diagonals, especially short bars on bottle labels.
// A probe takes three directions, plus their reverses. Each is squeezed into
// a five-row band: it samples across the crop rather than just the centreline.
// Preserve sharp edges and cap live crop resolution to limit the cost per frame.
const probes = [[90, 45, -45], [0, 15, -15], [75, -75, 30], [-30, 60, -60],
  [82.5, -82.5, 37.5], [-37.5, 7.5, -7.5], [67.5, -67.5, 22.5], [-22.5, 52.5, -52.5]];
function retailProbeReader(z: Awaited<ReturnType<typeof decoder>>) {
  const hints = new Map([[z.DecodeHintType.POSSIBLE_FORMATS,
    [z.BarcodeFormat.EAN_13, z.BarcodeFormat.EAN_8, z.BarcodeFormat.UPC_A, z.BarcodeFormat.UPC_E]]]);
  const reader = new z.BrowserMultiFormatReader(hints);
  const strip = document.createElement('canvas');
  const ctx = strip.getContext('2d', { willReadFrequently: true });
  const keep = 5, samples = 49;
  strip.height = keep * probes[0].length;
  return (source: HTMLCanvasElement, batch: number) => {
    if (!ctx) throw new Error('Canvas unavailable');
    const sourceContext = source.getContext('2d');
    if (!sourceContext) throw new Error('Canvas unavailable');
    const { width: w, height: h } = source;
    const pixels = sourceContext.getImageData(0, 0, w, h).data;
    const span = Math.ceil(Math.hypot(w, h));
    const width = 2 * span; // Sub-pixel sampling avoids stair-step errors on a diagonal bar.
    if (strip.width !== width) strip.width = width;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,width,strip.height);
    let row = 0;
    for (const degrees of probes[batch]) {
      const rad = degrees * Math.PI / 180;
      const dx = Math.cos(rad), dy = Math.sin(rad);
      const offsets: {offset: number; score: number}[] = [];
      const reach = Math.min(w, h) / samples;
      // Find rows with repeated light/dark transitions first. This also helps
      // when the user aims slightly above or below a short product label.
      for (let k = 0; k < samples; k++) {
        const offset = (k - (samples - 1) / 2) * reach;
        let x = w / 2 - dx * span / 2 - dy * offset, y = h / 2 - dy * span / 2 + dx * offset;
        let last = 0, sign = 0, score = 0;
        for (let n = 0; n < span; n += 2, x += 2 * dx, y += 2 * dy) {
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const light = pixels[4 * (Math.floor(y) * w + Math.floor(x)) + 1];
          const delta = light - last;
          if (Math.abs(delta) > 18) {
            const next = delta < 0 ? -1 : 1;
            if (sign !== next) { sign = next; score++; }
          }
          last = light;
        }
        offsets.push({offset,score});
      }
      offsets.sort((a,b) => b.score - a.score || Math.abs(a.offset) - Math.abs(b.offset));
      for (const {offset} of offsets.slice(0,keep)) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0,row,width,1);
        ctx.clip();
        ctx.translate(width / 2,row + .5);
        ctx.scale(2,1);
        ctx.rotate(-rad);
        ctx.drawImage(source,-w / 2 + dy * offset,-h / 2 - dx * offset);
        ctx.restore();
        row++;
      }
    }
    return reader.decodeFromCanvas(strip);
  };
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
      const capture = acquireCamera(request, () => stopped).then(async (opened) => {
        if (!opened) return null;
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
      const probe = retailProbeReader(z);
      let batch = 0;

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
            // One decode per new video frame. Keep normal full-image scans for
            // QR/custom codes, interleaved with inexpensive tilted retail probes.
            const regular = attempts++ % 3 === 0;
            const result = regular ? (wider ? thorough : reader).decodeFromCanvas(canvas) : probe(canvas, batch++ % probes.length);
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
    let result;
    try {
      result = reader.decode(image);
    } catch (original) {
      if (!(original instanceof z.NotFoundException || original instanceof z.ChecksumException || original instanceof z.FormatException)) throw original;
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw original;
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const probe = retailProbeReader(z);
      for (let b = 0; b < probes.length; b++) {
        await new Promise<void>((done) => window.setTimeout(done, 0));
        if (signal.aborted) throw new DOMException('', 'AbortError');
        try { result = probe(canvas, b); break; }
        catch (e) {
          if (!(e instanceof z.NotFoundException || e instanceof z.ChecksumException || e instanceof z.FormatException)) throw e;
        }
      }
      if (!result) throw original;
    }
    return { code: result.getText().trim(), format: z.BarcodeFormat[result.getBarcodeFormat()] ?? null };
  } finally {
    if (abortLoad) signal.removeEventListener('abort', abortLoad);
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}
