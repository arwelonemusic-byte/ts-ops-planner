import { useEffect, useState } from "react";
import { useMap } from "react-leaflet";

/** Half a symbol: the pointer is on it. */
const REACH_PX = 18;

/**
 * Key of the symbol under the pointer, null = none. Goes by the distance to
 * the symbol, not by its mouse events: markers are drawn anew with every
 * report and don't take the mouse while an order is put together, which is
 * just when the PL wants to know. `symbols` has to be memoized.
 */
export function useNearSymbol<K extends string | number>(symbols: { key: K; x: number; z: number }[]): K | null {
  const map = useMap();
  const [near, setNear] = useState<K | null>(null);

  useEffect(() => {
    const box = map.getContainer();
    const move = (e: PointerEvent) => {
      const r = box.getBoundingClientRect();
      let best: K | null = null;
      let closest = REACH_PX;
      for (const s of symbols) {
        const p = map.latLngToContainerPoint([s.z, s.x]);
        const d = Math.hypot(p.x - (e.clientX - r.left), p.y - (e.clientY - r.top));
        if (d > closest) continue;
        best = s.key;
        closest = d;
      }
      setNear(best);
    };
    const leave = () => setNear(null);
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerleave", leave);
    return () => {
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerleave", leave);
    };
  }, [map, symbols]);

  return near;
}
