import type { Metadata } from "next";
import OpforView from "@/components/opfor/OpforView";

export const metadata: Metadata = { title: "Opfor PL · TS Ops Planner" };

// A view of its own, not a mode of app/page.tsx: that page loads the players'
// plan, which the Opfor PL must never see.
export default async function OpforPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ k?: string | string[] }>;
}) {
  const { code } = await params;
  const { k } = await searchParams;
  return <OpforView code={code.toUpperCase()} token={typeof k === "string" && k ? k : null} />;
}
