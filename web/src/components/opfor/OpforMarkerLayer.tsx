"use client";

import { memo, useEffect, useMemo, useRef, type RefObject } from "react";
import { Pane, useMap } from "react-leaflet";
import { MarkerActions, PlanMarker, RotationHandle, type PlanCallbacks } from "@/components/MapClient";
import type { PlacedMarker } from "@/lib/placedMarkers";
import { markerRenderable } from "@/lib/planRender";
import type { LabelColor } from "@/lib/useOpforMarkers";

// The PL's own markers, drawn like the planner's. They have a pane below the
// one of squads and contacts, so a click on a squad always gets the squad.

const PANE = "opfor-own";

export interface OwnMarkerProps {
  markers: PlacedMarker[];
  selected: PlacedMarker | null;
  labelColor: LabelColor;
  onClick: (id: string) => void;
  onDrag: (id: string, p: { worldX: number; worldY: number }) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onRotate: (deg: number) => void;
}

export function OpforMarkerLayer({
  markers,
  selected,
  labelColor,
  onClick,
  onDrag,
  onDuplicate,
  onDelete,
  onRotate,
  interactive,
}: OwnMarkerProps & { interactive: boolean }) {
  const map = useMap();
  const cbRef = useRef<PlanCallbacks>({ onMarkerClick: onClick, onMarkerDrag: onDrag, onLineClick: () => {} });
  useEffect(() => {
    cbRef.current = { onMarkerClick: onClick, onMarkerDrag: onDrag, onLineClick: () => {} };
  });
  // While the clicks belong to an order or a measurement they go straight through.
  // Done on the pane: Leaflet can't change a marker that is already on the map.
  useEffect(() => {
    map.getPane(PANE)?.classList.toggle("opfor-inert", !interactive);
  }, [map, interactive]);

  return (
    <>
      <Pane name={PANE} style={{ zIndex: 590 }}>
        {markers.map((m) => (
          <OwnMarker key={m.id} m={m} selected={m === selected} labelColor={labelColor} cbRef={cbRef} />
        ))}
      </Pane>
      {selected && interactive && (
        // Keeps the buttons under the panels: on their own they'd lie over them.
        <div className="opfor-marker-tools absolute inset-0 z-[1000] pointer-events-none *:pointer-events-auto">
          <MarkerActions worldX={selected.worldX} worldY={selected.worldY} onDuplicate={onDuplicate} onDelete={onDelete} />
          <RotationHandle
            worldX={selected.worldX}
            worldY={selected.worldY}
            rotation={selected.rotation}
            onRotate={onRotate}
          />
        </div>
      )}
    </>
  );
}

/** Only a marker that changed is drawn anew, not all of them with every report. */
const OwnMarker = memo(function OwnMarker({
  m,
  selected,
  labelColor,
  cbRef,
}: {
  m: PlacedMarker;
  selected: boolean;
  labelColor: LabelColor;
  cbRef: RefObject<PlanCallbacks>;
}) {
  const shown = useMemo(() => markerRenderable(m, false, selected), [m, selected]);
  return <PlanMarker m={shown} interactive labelColor={labelColor} opacity={1} cbRef={cbRef} />;
});
