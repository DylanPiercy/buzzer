type VibrationDevice = { vibrate?: (pattern: number | number[]) => boolean };

/** Best-effort tactile acknowledgement; never affects the result of a buzz. */
export function vibrateAcceptedBuzz(
  accepted: boolean,
  stillOnPlayerScreen: boolean,
  device: VibrationDevice | undefined = typeof navigator !== 'undefined' ? navigator : undefined,
): void {
  if (!accepted || !stillOnPlayerScreen) return;
  try {
    if (typeof device?.vibrate === 'function') device.vibrate(80);
  } catch {
    /* unsupported or restricted by the browser/device */
  }
}
