"use client";

import { useActionState, useRef, useState } from "react";
import { completeSignupPhotoAction, type ActionState } from "@/app/actions";
import { UserIcon } from "@/components/icons";
import { useActionToast } from "@/components/toast/use-action-toast";

const initial: ActionState = {};

/** Same in-browser downscale as the account-settings photo form — see that
 * file for why: Vercel's request-body cap is well under what a real phone
 * photo weighs, so this keeps the upload small regardless of camera output. */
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

export function SignupPhotoForm({
  fullName,
  initials,
  next,
}: {
  fullName: string;
  initials: string;
  next: string;
}) {
  const [state, formAction, pending] = useActionState(completeSignupPhotoAction, initial);
  useActionToast(state, { skipSuccess: true });
  const [preview, setPreview] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="next" value={next} />
      <div className="flex flex-col items-center text-center">
        {preview ? (
          <img
            src={preview}
            alt={fullName}
            className="h-24 w-24 shrink-0 rounded-full border-2 border-green object-cover"
          />
        ) : (
          <span className="grid h-24 w-24 shrink-0 place-items-center rounded-full border-2 border-green bg-green/10 text-[28px] font-extrabold">
            {initials}
          </span>
        )}

        <label
          htmlFor="photo"
          className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-full border border-glass-border bg-glass px-4 py-2 text-[13px] font-semibold transition hover:border-green/40"
        >
          <UserIcon size={14} className="text-ink-muted" />
          {preview ? "Choose a different photo" : "Choose a photo"}
          <input
            ref={inputRef}
            id="photo"
            name="photo"
            type="file"
            accept="image/*"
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
        <p className="mt-3 text-[12px] text-ink-muted">
          Helps other players recognise you on the pitch. You can always add this later.
        </p>
      </div>

      <button type="submit" disabled={pending || compressing} className="btn-t btn-green-t w-full">
        {pending ? "Saving…" : compressing ? "Preparing photo…" : preview ? "Save photo & continue" : "Skip for now"}
      </button>
    </form>
  );
}
