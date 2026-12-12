import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { SignupPhotoForm } from "@/components/auth/signup-photo-form";
import { TempoMark } from "@/components/icons";
import { safeNext } from "@/lib/url";

export const metadata: Metadata = {
  title: "Add a profile photo",
  description: "Add a profile photo so other players recognise you on the pitch.",
  robots: { index: false, follow: false },
};

export default async function SignupPhotoPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const safeDestination = safeNext(next || "/dashboard");

  // This step only makes sense right after verifying — if the session from
  // that step is gone (expired, or the link was opened cold), there's
  // nothing to upload against. Send them to log in instead of erroring.
  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?verified=1&next=${encodeURIComponent(safeDestination)}`);
  }

  return (
    <div className="grid min-h-[calc(100vh-71px)] place-items-center px-6 py-14">
      <div className="w-full max-w-lg">
        <div className="card-t relative overflow-hidden p-8">
          <span className="spokes-t" />

          <div className="relative text-center">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-[#00e676] to-[#00c853]">
              <TempoMark size={30} className="text-[#06210f]" />
            </span>
            <h1 className="mt-4 text-[26px] font-extrabold">Add a profile photo</h1>
            <p className="mt-1.5 text-[14.5px] text-ink-soft">
              One last step — show other players who they&apos;re playing with.
            </p>
          </div>

          <div className="relative mt-7">
            <SignupPhotoForm fullName={user.fullName} initials={user.initials} next={safeDestination} />
          </div>
        </div>
      </div>
    </div>
  );
}
