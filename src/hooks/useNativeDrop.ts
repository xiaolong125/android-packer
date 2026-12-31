import { useEffect } from "react";
import { create } from "zustand";
import { getCurrentWebview } from "@tauri-apps/api/webview";

type DropHandler = (paths: string[]) => void | Promise<void>;

interface RegisteredZone {
  id: string;
  handler: DropHandler;
  priority: number;
  fallback?: boolean;
}

const zoneRegistry = new Map<string, RegisteredZone>();

interface NativeDropState {
  isDragging: boolean;
  hoveredZoneId: string | null;
  setDragState: (isDragging: boolean, hoveredZoneId: string | null) => void;
}

export const useNativeDropState = create<NativeDropState>((set) => ({
  isDragging: false,
  hoveredZoneId: null,
  setDragState: (isDragging, hoveredZoneId) => set({ isDragging, hoveredZoneId }),
}));

function findZoneAtPosition(pos?: { x: number; y: number }): string | null {
  if (!pos) return null;
  const dpr = window.devicePixelRatio || 1;
  const candidates: [number, number][] = [
    [pos.x / dpr, pos.y / dpr],
    [pos.x, pos.y],
  ];

  for (const [cx, cy] of candidates) {
    if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) {
      continue;
    }
    const el = document.elementFromPoint(cx, cy);
    const zoneEl = el?.closest<HTMLElement>("[data-drop-zone]");
    const id = zoneEl?.dataset.dropZone;
    if (id && zoneRegistry.has(id)) {
      return id;
    }
  }
  return null;
}

function findBestFallbackZone(): RegisteredZone | null {
  let best: RegisteredZone | null = null;
  for (const zone of zoneRegistry.values()) {
    if (!zone.fallback) continue;
    if (!best || zone.priority > best.priority) {
      best = zone;
    }
  }
  return best;
}

export function useNativeDropListener() {
  const setDragState = useNativeDropState((s) => s.setDragState);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let active = true;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (!active) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          const hit = findZoneAtPosition(payload.position);
          const fallback = hit ? null : findBestFallbackZone();
          setDragState(true, hit ?? fallback?.id ?? null);
        } else if (payload.type === "leave") {
          setDragState(false, null);
        } else if (payload.type === "drop") {
          const hit = findZoneAtPosition(payload.position);
          setDragState(false, null);

          if (!payload.paths || payload.paths.length === 0) return;
          const targetZone = (hit ? zoneRegistry.get(hit) : null) ?? findBestFallbackZone();
          if (targetZone) {
            void targetZone.handler(payload.paths);
          }
        }
      })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {
        // Ignore when running outside Tauri webview
      });

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [setDragState]);
}

export function useDropZone(
  id: string,
  handler: DropHandler,
  options: { enabled?: boolean; priority?: number; fallback?: boolean } = {},
) {
  const { enabled = true, priority = 0, fallback = false } = options;
  const isDragging = useNativeDropState((s) => s.isDragging);
  const hoveredZoneId = useNativeDropState((s) => s.hoveredZoneId);

  useEffect(() => {
    if (!enabled) {
      zoneRegistry.delete(id);
      return;
    }
    zoneRegistry.set(id, { id, handler, priority, fallback });
    return () => {
      zoneRegistry.delete(id);
    };
  }, [id, handler, enabled, priority, fallback]);

  return {
    isDragging,
    isOver: isDragging && hoveredZoneId === id,
    dropZoneProps: { "data-drop-zone": id } as const,
  };
}
