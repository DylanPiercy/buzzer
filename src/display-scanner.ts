// Only pairing links for this Buzzer origin (or the opaque token itself) are accepted.
export function displayPairToken(input: string, origin: string): string | undefined {
  const value = input.trim();
  if (/^[a-f0-9]{32}$/i.test(value)) return value.toLowerCase();
  try {
    const url = new URL(value);
    if (url.origin !== origin || url.username || url.password || url.search || url.hash) return undefined;
    return /^\/pair\/([a-f0-9]{32})\/?$/.exec(url.pathname)?.[1];
  } catch { return undefined; }
}

export function startDisplayScanner(
  video: HTMLVideoElement,
  onResult: (value: string) => void,
  onStatus: (message: string, preview: boolean) => void
): () => void {
  let stopped = false, stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    stream?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
  };
  const unavailable = (message: string) => {
    if (stopped) return;
    stop();
    onStatus(message, false);
  };
  void (async () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      unavailable('Camera scanning requires HTTPS and a supported browser. Paste a pairing link or use the game code on the TV.');
      return;
    }
    try {
      onStatus('Starting camera…', false);
      const { default: decode } = await import('jsqr');
      if (stopped) return;
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      if (stopped) { camera.getTracks().forEach(track => track.stop()); return; }
      stream = camera;
      video.srcObject = stream;
      await video.play();
      if (stopped) return;
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Camera frame processing is unavailable.');
      onStatus('Point the camera at the QR code on your TV.', true);
      const scan = () => {
        if (stopped) return;
        try {
          if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
            const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
            const width = Math.max(1, Math.round(video.videoWidth * scale));
            const height = Math.max(1, Math.round(video.videoHeight * scale));
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width; canvas.height = height;
            }
            context.drawImage(video, 0, 0, width, height);
            const pixels = context.getImageData(0, 0, width, height);
            const result = decode(pixels.data, width, height, { inversionAttempts: 'dontInvert' });
            if (result) onResult(result.data);
          }
          if (!stopped) timer = setTimeout(scan, 160);
        } catch {
          unavailable('The camera could not read QR codes. Paste a pairing link or use the game code on the TV.');
        }
      };
      scan();
    } catch {
      unavailable('Camera unavailable or permission denied. Paste a pairing link or use the game code on the TV.');
    }
  })();
  return stop;
}
