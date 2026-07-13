/**
 * Lazy loader for OpenCV.js (~10MB wasm-inlined). Imported dynamically so the
 * app shell loads fast; the module is only fetched when extraction runs.
 * Handles both export styles of @techstark/opencv-js (plain module with
 * onRuntimeInitialized, or a thenable that resolves when ready).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;

let cvPromise: Promise<CV> | null = null;

export function loadCv(): Promise<CV> {
  if (!cvPromise) {
    cvPromise = (async () => {
      const mod = (await import("@techstark/opencv-js")) as { default: CV };
      const cv: CV = await Promise.resolve(mod.default ?? mod);
      if (cv && typeof cv.Mat === "function") return cv;
      await new Promise<void>((resolve) => {
        cv.onRuntimeInitialized = resolve;
      });
      return cv;
    })();
  }
  return cvPromise;
}
