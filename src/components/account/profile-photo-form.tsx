"use client";

import { useActionState, useRef, useState } from "react";
import { updateProfilePhotoAction, type ActionState } from "@/app/actions";
import { UserIcon } from "@/components/icons";
import { useActionToast } from "@/components/toast/use-action-toast";

const initial: ActionState = {};

/** Vercel's serverless functions cap the whole request body at a few MB,
 * well under what this form's own "up to 6MB" copy promises — a real phone
 * camera photo (often 4-10MB) hits that platform ceiling before our code
 * ever runs, and the browser shows a bare "This page couldn't load" instead
 * of our toast, since no response ever comes back to render it. Downscaling
 * in-browser first means the actual upload is reliably small regardless of
 * what the camera produced, so this never gets anywhere near that limit. */
async function compressImage(file: File, maxDimension = 1024, quality = 0.85): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return file;

  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob || blob.size >= file.size) return file;

  const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
  return new File([blob], name, { type: "image/jpeg" });
}

export function ProfilePhotoForm({
  fullName,
  initials,
  avatarUrl,
}: {
  fullName: string;
  initials: string;
  avatarUrl: string | null;
}) {
  const [state, formAction, pending] = useActionState(updateProfilePhotoAction, initial);
  useActionToast(state, { skipSuccess: true });
  const [preview, setPreview] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const shown = preview ?? avatarUrl;

  return (
    <form action={formAction} className="card-t p-6">
      <div className="flex flex-col items-center text-center">
        {shown ? (
          <img
            src={shown}
            alt={fullName}
            className="h-24 w-24 shrink-0 rounded-full border-2 border-green object-cover"
          />
        ) : (
          <span className="grid h-24 w-24 shrink-0 place-items-center rounded-full border-2 border-green bg-green/10 text-[28px] font-extrabold">
            {initials}
          </span>
        )}
        <div className="mt-3 text-[16px] font-bold">{fullName}</div>

        <label
          htmlFor="photo"
          className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-full border border-glass-border bg-glass px-4 py-2 text-[13px] font-semibold transition hover:border-green/40"
        >
          <UserIcon size={14} className="text-ink-muted" />
          Choose a photo
          <input
            ref={inputRef}
            id="photo"
            name="photo"
            type="file"
            accept="image/*"
            required
            className="sr-only"
            onChange={async (e) => {
              const input = e.target;
              const file = input.files?.[0];
              if (!file) {
                setPreview(null);
                return;
              }
              setCompressing(true);
              try {
                const compressed = await compressImage(file);
                const transfer = new DataTransfer();
                transfer.items.add(compressed);
                input.files = transfer.files;
                setPreview(URL.createObjectURL(compressed));
              } catch {
                setPreview(URL.createObjectURL(file));
              } finally {
                setCompressing(false);
              }
            }}
          />
        </label>
      </div>

      {state.ok && (
        <p className="mt-4 rounded-lg border border-green/30 bg-green/10 px-4 py-3 text-[13.5px] text-green">
          {state.message}
        </p>
      )}

      <button
        type="submit"
        disabled={pending || compressing || !preview}
        className="btn-t btn-green-t mt-5 w-full"
      >
        {pending ? "Uploading…" : compressing ? "Preparing photo…" : "Save photo"}
      </button>

      <p className="mt-3 text-center text-[12px] text-ink-muted">
        JPG, PNG or WEBP. Shown on your public player profile.
      </p>
    </form>
  );
}
