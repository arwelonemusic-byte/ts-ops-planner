"use client";

import { useMemo } from "react";
import { Polyline } from "react-leaflet";
import { useNearSymbol } from "@/components/opfor/useNearSymbol";
import type { OpforContact, OpforGroup } from "@/lib/opforState";

/** Dark edge under the blue: the map has water and forest of every shade. */
const EDGE = { color: "#202427", weight: 6, opacity: 0.55, dashArray: "9 8", interactive: false };
const LINE = { color: "#3aa0ff", weight: 3, opacity: 1, dashArray: "9 8", interactive: false };

type Place = { x: number; z: number };

/** From a group to the contact it reported. */
export function ContactLine({ from, to }: { from: Place; to: Place }) {
  const ends: [number, number][] = [[from.z, from.x], [to.z, to.x]];
  return (
    <>
      <Polyline positions={ends} pathOptions={EDGE} />
      <Polyline positions={ends} pathOptions={LINE} />
    </>
  );
}

/**
 * While the pointer is on a contact: dashed lines to every group that has
 * reported it, to where that group last said it was.
 */
export function OpforContactLines({ contacts, byId }: { contacts: OpforContact[]; byId: Map<number, OpforGroup> }) {
  const symbols = useMemo(() => contacts.map(({ key, x, z }) => ({ key, x, z })), [contacts]);
  const near = useNearSymbol(symbols);
  const contact = contacts.find((c) => c.key === near);
  if (!contact) return null;
  return [contact.gid, ...contact.others].map((gid) => {
    const g = byId.get(gid);
    return g?.pos && !g.gone ? <ContactLine key={gid} from={g.pos} to={contact} /> : null;
  });
}
