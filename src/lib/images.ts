/**
 * Browser-only: a clean copy of a photo to upload. Smaller files upload
 * quickly on a phone, and redrawing the photo drops its metadata (including
 * the GPS location phones embed in photos). Returns null when the browser
 * can't redraw it (HEIC outside Safari, or a file with no type that isn't a
 * photo it can read); anything else that isn't a photo (a PDF) comes back
 * unchanged.
 */
export async function shrinkImage(
  file: File,
  maxDimension: number,
): Promise<File | null> {
  if (file.type && !file.type.startsWith("image/")) return file;

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const scale = Math.min(
      1,
      maxDimension / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    // Transparent areas would otherwise turn black in a JPEG.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob) return null;
    const name = file.name.replace(/\.[^.]+$/, "") || "photo";
    return new File([blob], `${name}.jpg`, { type: "image/jpeg" });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
