import { notFound } from "next/navigation";
import { getTournament } from "@/lib/tournaments/repo";
import { TournamentBoard } from "@/components/tournaments/board";
export const dynamic = "force-dynamic";
export default async function TournamentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-f0-9-]{36}$/i.test(id)) notFound();
  const data = await getTournament(id);
  if (!data) notFound();
  return <TournamentBoard {...data} />;
}
