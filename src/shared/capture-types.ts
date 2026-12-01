/** A rectangle of the window's page, in CSS pixels (as returned by getBoundingClientRect). */
export interface CapturePageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A PNG data URL of the captured area, or null when the area is empty or off-screen. */
export interface CapturePageResult {
  dataUrl: string | null;
}
