"use client";

import { useActionState } from "react";
import { setUserSuspendedAction, setUserRoleAction, type ActionState } from "@/app/actions";
import { Select } from "@/components/ui/select";
import { useActionToast } from "@/components/toast/use-action-toast";
import type { PlayerProfile, UserRole } from "@/lib/types";

export const ROLES: UserRole[] = ["player", "host", "venue_owner", "admin"];

const initial: ActionState = {};

export function UserRoleActions({ profile }: { profile: PlayerProfile }) {
  const [roleState, roleAction, rolePending] = useActionState(setUserRoleAction, initial);
  const [suspendState, suspendAction, suspendPending] = useActionState(setUserSuspendedAction, initial);
  useActionToast(roleState);
  useActionToast(suspendState);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={roleAction} className="flex items-center gap-1.5">
        <input type="hidden" name="userId" value={profile.id} />
        <Select
          name="role"
          defaultValue={profile.role}
          disabled={rolePending}
          options={ROLES.map((r) => ({ value: r, label: r }))}
          className="w-44"
        />
        <button type="submit" disabled={rolePending} className="btn-t btn-ghost-t !px-3 !py-2 !text-[12px]">
          Save
        </button>
      </form>

      <form action={suspendAction}>
        <input type="hidden" name="userId" value={profile.id} />
        <input type="hidden" name="suspended" value={profile.suspended ? "false" : "true"} />
        <button
          type="submit"
          disabled={suspendPending}
          className={`btn-t !px-3 !py-2 !text-[12px] ${profile.suspended ? "btn-green-t" : "btn-ghost-t"}`}
        >
          {suspendPending ? "Working…" : profile.suspended ? "Unsuspend" : "Suspend"}
        </button>
      </form>
    </div>
  );
}
