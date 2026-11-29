import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { CreateTournamentForm } from "@/components/tournaments/create-form";
export default async function NewTournamentPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/tournaments/new");
  return <main className="container-t max-w-3xl py-12"><h1 className="text-3xl font-bold">Host a tournament</h1>
    {!user.identityVerified ? <div className="card-t mt-6 p-6"><p>Verify your identity before hosting. Players only need a Tempo account.</p><Link href="/verify-identity" className="btn-t btn-green-t mt-4">Verify identity</Link></div> : <CreateTournamentForm />}
  </main>;
}
