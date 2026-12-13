"use client";

import { useState } from "react";
import { CheckIcon } from "@/components/icons";

export function InviteLinkButton({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      onClick={() => {
        const site = window.location.origin;
        navigator.clipboard?.writeText(`${site}/games/${slug}`);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="btn-t btn-ghost-t mt-2.5 w-full !py-3 !text-[14px]"
    >
      {copied ? (
        <>
          <CheckIcon size={16} />
          Link copied
        </>
      ) : (
        "Invite — copy link"
      )}
    </button>
  );
}
