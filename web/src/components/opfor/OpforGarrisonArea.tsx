"use client";

import { useMemo } from "react";
import { ImageOverlay } from "react-leaflet";
import type { LatLngBoundsExpression } from "leaflet";
import { useNearSymbol } from "@/components/opfor/useNearSymbol";
import type { OpforGroup } from "@/lib/opforState";

/** Metres a single soldier's patch reaches, as the sigma of a bell curve. */
const SPREAD = 38;
const MARGIN = SPREAD * 3;
const METRES_PER_PIXEL = 4;
const RED = [229, 40, 28];

/** Opacity at a place: 1 man about a third, 5 men in one house most of it, never opaque. */
const strength = (men: number) => 0.85 * (1 - Math.exp(-0.5 * men));

/** The area as a picture: soft patches that add up where many men are. */
function draw(area: number[]): { url: string; bounds: LatLngBoundsExpression } | null {
  const xs = area.filter((_, i) => i % 3 === 0);
  const zs = area.filter((_, i) => i % 3 === 1);
  const [x0, x1] = [Math.min(...xs) - MARGIN, Math.max(...xs) + MARGIN];
  const [z0, z1] = [Math.min(...zs) - MARGIN, Math.max(...zs) + MARGIN];
  const w = Math.ceil((x1 - x0) / METRES_PER_PIXEL);
  const h = Math.ceil((z1 - z0) / METRES_PER_PIXEL);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(w, h);
  for (let row = 0; row < h; row++) {
    const z = z1 - (row + 0.5) * METRES_PER_PIXEL; // the first row is the north
    for (let col = 0; col < w; col++) {
      const x = x0 + (col + 0.5) * METRES_PER_PIXEL;
      let men = 0;
      for (let i = 0; i < area.length; i += 3) {
        const d2 = (area[i] - x) ** 2 + (area[i + 1] - z) ** 2;
        if (d2 < MARGIN * MARGIN) men += area[i + 2] * Math.exp(-d2 / (2 * SPREAD * SPREAD));
      }
      const at = (row * w + col) * 4;
      image.data.set(RED, at);
      image.data[at + 3] = Math.round(255 * strength(men));
    }
  }
  ctx.putImageData(image, 0, 0);
  return { url: canvas.toDataURL(), bounds: [[z1 - h * METRES_PER_PIXEL, x0], [z1, x0 + w * METRES_PER_PIXEL]] };
}

/**
 * Where the men of a garrison were at its first report, while the pointer is on
 * its symbol; gone once the PL marks the garrison as lost.
 */
export function OpforGarrisonArea({ groups }: { groups: OpforGroup[] }) {
  const symbols = useMemo(
    () => groups.flatMap((g) => (g.area && g.pos && !g.gone && !g.lost ? [{ key: g.gid, x: g.pos.x, z: g.pos.z }] : [])),
    [groups],
  );
  const gid = useNearSymbol(symbols);
  const area = groups.find((g) => g.gid === gid && !g.lost && !g.gone)?.area ?? null;

  const picture = useMemo(() => (area ? draw(area) : null), [area]);
  return picture && <ImageOverlay key={picture.url} url={picture.url} bounds={picture.bounds} interactive={false} zIndex={5} />;
}
