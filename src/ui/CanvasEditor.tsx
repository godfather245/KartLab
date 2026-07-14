import { useCallback, useEffect, useRef, useState } from "react";
import {
  drawScene,
  screenToImage,
  type SceneState,
  type ViewTransform,
} from "../render/trackRenderer";
import type { Vec2 } from "../track/types";

export interface CanvasEditorProps {
  scene: SceneState;
  /** click on the canvas (image coordinates); not fired after a drag */
  onClickImage?: (p: Vec2) => void;
  onDoubleClickImage?: (p: Vec2) => void;
  /** return a control-point index to start dragging it, or null */
  hitTestPoint?: (p: Vec2, tolerance: number) => number | null;
  onMovePoint?: (index: number, p: Vec2) => void;
  cursor?: string;
}

const MIN_SCALE = 0.02;
const MAX_SCALE = 50;

/**
 * Zoomable/pannable canvas. Left-drag on a control point moves it; left-drag
 * on empty space pans; wheel zooms around the cursor.
 */
export function CanvasEditor({
  scene,
  onClickImage,
  onDoubleClickImage,
  hitTestPoint,
  onMovePoint,
  cursor,
}: CanvasEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ViewTransform>({ scale: 1, x: 0, y: 0 });
  const fittedRef = useRef<unknown>(null);
  const dragRef = useRef<{
    pointIndex: number | null;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);

  const dpr = window.devicePixelRatio || 1;

  // fit the view when the content (image or loaded track) first appears.
  // The key must be stable across edits — keying on the centerline array
  // identity would re-fit (and yank the viewport) on every point drag.
  const fitKey: unknown =
    scene.image ?? (scene.centerline.length >= 3 || scene.manualPoints.length > 0 ? "content" : null);
  useEffect(() => {
    if (!fitKey || fittedRef.current === fitKey || !containerRef.current) return;
    fittedRef.current = fitKey;
    const cw = containerRef.current.clientWidth * dpr;
    const ch = containerRef.current.clientHeight * dpr;
    let minX = 0, minY = 0, maxX = 1, maxY = 1;
    if (scene.image) {
      maxX = scene.image.naturalWidth;
      maxY = scene.image.naturalHeight;
    } else {
      minX = Math.min(...scene.centerline.map((p) => p.x));
      minY = Math.min(...scene.centerline.map((p) => p.y));
      maxX = Math.max(...scene.centerline.map((p) => p.x));
      maxY = Math.max(...scene.centerline.map((p) => p.y));
      const pad = Math.max(maxX - minX, maxY - minY) * 0.15 + 1;
      minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    }
    const scale = Math.min(cw / (maxX - minX), ch / (maxY - minY)) * 0.92;
    setView({
      scale,
      x: (cw - (minX + maxX) * scale) / 2,
      y: (ch - (minY + maxY) * scale) / 2,
    });
  }, [fitKey, scene.image, scene.centerline, dpr]);

  // resize canvas buffer to container
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const resize = () => {
      canvas.width = container.clientWidth * dpr;
      canvas.height = container.clientHeight * dpr;
      drawScene(canvas, viewRef.current, sceneRef.current);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();
    return () => ro.disconnect();
  }, [dpr]);

  // keep refs current for event handlers / resize redraws
  const viewRef = useRef(view);
  viewRef.current = view;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) drawScene(canvas, view, scene);
  });

  const toBuffer = useCallback(
    (e: { clientX: number; clientY: number }): Vec2 => {
      const rect = canvasRef.current!.getBoundingClientRect();
      return { x: (e.clientX - rect.left) * dpr, y: (e.clientY - rect.top) * dpr };
    },
    [dpr]
  );

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const sp = toBuffer(e);
    const ip = screenToImage(view, sp);
    const tol = 10 * dpr / view.scale;
    const idx = hitTestPoint ? hitTestPoint(ip, tol) : null;
    dragRef.current = { pointIndex: idx, startX: sp.x, startY: sp.y, moved: false };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const sp = toBuffer(e);
    if (!drag.moved && Math.hypot(sp.x - drag.startX, sp.y - drag.startY) < 4 * dpr) return;
    drag.moved = true;
    if (drag.pointIndex !== null && onMovePoint) {
      onMovePoint(drag.pointIndex, screenToImage(view, sp));
    } else {
      setView((v) => ({ ...v, x: v.x + sp.x - drag.startX, y: v.y + sp.y - drag.startY }));
      drag.startX = sp.x;
      drag.startY = sp.y;
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag && !drag.moved && onClickImage) {
      onClickImage(screenToImage(view, toBuffer(e)));
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    const sp = toBuffer(e);
    setView((v) => {
      const factor = Math.exp(-e.deltaY * 0.0015);
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
      const k = scale / v.scale;
      return { scale, x: sp.x - (sp.x - v.x) * k, y: sp.y - (sp.y - v.y) * k };
    });
  };

  return (
    <div ref={containerRef} className="canvas-container">
      <canvas
        ref={canvasRef}
        style={{ cursor: cursor ?? "default", width: "100%", height: "100%" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        onDoubleClick={(e) =>
          onDoubleClickImage?.(screenToImage(view, toBuffer(e)))
        }
      />
    </div>
  );
}
