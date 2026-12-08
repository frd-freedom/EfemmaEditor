export type ServerCanvasFactory = (width: number, height: number) => HTMLCanvasElement;

let serverCanvasFactory: ServerCanvasFactory | null = null;

/**
 * Registers a Node/Skia canvas factory (e.g. `@napi-rs/canvas`) for server-side FFmpeg rendering.
 * Never called in browser bundles.
 */
export function setServerCanvasFactory(factory: ServerCanvasFactory | null) {
  serverCanvasFactory = factory;
}

/**
 * Creates a 2D canvas surface that works seamlessly in both browser DOM and Node/Skia server rendering.
 */
export function createCanvasSurface(width: number, height: number): HTMLCanvasElement | null {
  if (serverCanvasFactory) {
    return serverCanvasFactory(width, height);
  }
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }
  return null;
}

export function canCreateCanvasSurface(): boolean {
  return Boolean(serverCanvasFactory || typeof document !== 'undefined');
}
