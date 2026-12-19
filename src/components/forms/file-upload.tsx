"use client";

import { Camera, CheckCircle2, FileText, Loader2, Upload } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { shrinkImage } from "@/lib/images";
import { createClient } from "@/lib/supabase/client";
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_TYPES,
  uploadPath,
  type UploadBucket,
} from "@/lib/uploads";
import { cn } from "@/lib/utils";

/** The file the form will send, and what's shown for it. */
type Kept = {
  path: string;
  previewUrl: string | null;
  fileName: string | null;
};

export type ExistingFile = {
  path: string;
  /** A short-lived link, when the worker is allowed to see the file again. */
  previewUrl?: string | null;
};

/**
 * Picks a photo or PDF, shrinks photos in the browser, and uploads straight
 * to private storage. The stored path goes in a hidden input called `name`.
 * What's shown is always what the form sends: if a new file doesn't upload,
 * the earlier one stays, and the message says so (audit 03).
 */
export function FileUpload({
  id,
  name,
  label,
  hint,
  error,
  bucket,
  folder,
  prefix,
  accept = "image",
  capture,
  maxDimension = 1600,
  cleanOnly = false,
  existing,
  onBusyChange,
}: {
  id: string;
  name: string;
  label: string;
  hint?: React.ReactNode;
  error?: string[];
  bucket: UploadBucket;
  /** The worker's id (or the business's, for job photos): files go in their folder. */
  folder: string;
  prefix: string;
  accept?: "image" | "document";
  /** Opens the camera directly on phones ("user" for selfies). */
  capture?: "user" | "environment";
  maxDimension?: number;
  /**
   * Upload only a redrawn copy, without the photo's metadata (worker photos,
   * which businesses see): a photo this browser can't redraw is refused
   * rather than sent as it is (Codex focused re-check).
   */
  cleanOnly?: boolean;
  existing?: ExistingFile | null;
  onBusyChange?: (busy: boolean) => void;
}) {
  const hintId = useId();
  const errorId = useId();
  const [kept, setKept] = useState<Kept | null>(
    existing
      ? {
          path: existing.path,
          previewUrl: existing.previewUrl ?? null,
          fileName: null,
        }
      : null,
  );
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isImage = accept === "image";

  /** Says why the new file wasn't taken, and that an earlier one stays. */
  function fail(reason: string) {
    setProblem(
      kept
        ? `${reason} We've kept your earlier ${isImage ? "photo" : "file"}: save to keep it, or choose another.`
        : reason,
    );
  }

  // Object URLs for local previews are released when replaced or unmounted.
  const localPreview = kept?.previewUrl?.startsWith("blob:")
    ? kept.previewUrl
    : null;
  useEffect(() => {
    return () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    };
  }, [localPreview]);

  async function onChange(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;

    const allowed: readonly string[] = UPLOAD_TYPES[accept];
    if (picked.type && !allowed.includes(picked.type)) {
      fail(
        isImage
          ? "Choose a photo (JPEG, PNG or HEIC)."
          : "Choose a photo or a PDF.",
      );
      return;
    }

    setProblem(null);
    setWorking(true);
    onBusyChange?.(true);
    try {
      const clean = await shrinkImage(picked, maxDimension);
      if (!clean && cleanOnly) {
        fail(
          "We couldn't read that photo on this device. Choose a different photo, or take a new one.",
        );
        return;
      }
      const file = clean ?? picked;
      if (file.size > MAX_UPLOAD_BYTES) {
        fail("That file is bigger than 10 MB. Try a smaller photo.");
        return;
      }
      const contentType = file.type || picked.type || "image/jpeg";
      const newPath = uploadPath(
        folder,
        prefix,
        contentType,
        crypto.randomUUID(),
      );
      const { error: uploadError } = await createClient()
        .storage.from(bucket)
        .upload(newPath, file, { contentType, upsert: false });
      if (uploadError) {
        fail("The upload didn't work. Check your connection and try again.");
        return;
      }
      setKept({
        path: newPath,
        previewUrl: contentType.startsWith("image/")
          ? URL.createObjectURL(file)
          : null,
        fileName: picked.name,
      });
    } catch {
      fail("The upload didn't work. Check your connection and try again.");
    } finally {
      setWorking(false);
      onBusyChange?.(false);
    }
  }

  const message = problem ?? error?.[0] ?? null;
  const describedBy =
    [message ? errorId : null, hint ? hintId : null]
      .filter(Boolean)
      .join(" ") || undefined;
  const Icon = capture ? Camera : Upload;
  const actionText = kept
    ? isImage
      ? "Change photo"
      : "Change file"
    : capture
      ? "Take a photo"
      : isImage
        ? "Choose a photo"
        : "Choose a photo or PDF";

  return (
    <div className="space-y-2">
      <p className="text-sm leading-none font-medium" id={`${id}-label`}>
        {label}
      </p>
      {hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}

      <div
        className={cn(
          "flex items-center gap-4 rounded-lg border p-3",
          !kept && !working && "border-dashed",
          message && "border-destructive",
        )}
      >
        {kept && !working ? (
          kept.previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- local or signed private URL
            <img
              src={kept.previewUrl}
              alt=""
              className="size-16 shrink-0 rounded-md object-cover"
            />
          ) : (
            <span className="flex size-16 shrink-0 items-center justify-center rounded-md bg-muted">
              <FileText className="size-7 text-muted-foreground" aria-hidden />
            </span>
          )
        ) : null}

        <div className="min-w-0 flex-1 space-y-1" aria-live="polite">
          {working ? (
            <p className="flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Uploading…
            </p>
          ) : kept ? (
            <p className="flex items-center gap-2 text-sm font-medium">
              <CheckCircle2 className="size-4 text-success" aria-hidden />
              <span className="truncate">
                {kept.fileName ? `Uploaded ${kept.fileName}` : "Uploaded"}
              </span>
            </p>
          ) : null}
          <input
            id={id}
            type="file"
            className="peer sr-only"
            accept={UPLOAD_TYPES[accept].join(",")}
            capture={capture}
            aria-labelledby={`${id}-label`}
            aria-describedby={describedBy}
            aria-invalid={message ? true : undefined}
            disabled={working}
            onChange={onChange}
          />
          <label
            htmlFor={id}
            className={cn(
              "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md text-sm font-medium text-primary underline-offset-4 peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50 hover:underline",
              !kept && !working && "w-full justify-center py-3 text-base",
              working && "pointer-events-none opacity-50",
            )}
          >
            <Icon className="size-5" aria-hidden />
            {actionText}
          </label>
        </div>
      </div>
      {message ? (
        <p id={errorId} className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <input type="hidden" name={name} value={kept?.path ?? ""} />
    </div>
  );
}
