/** Reject invisible ink on a white PDF, including fully transparent images. */
export function hasVisibleInk(pixels: Uint8ClampedArray) {
  for (let i = 0; i < pixels.length; i += 4) {
    const darkest = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
    if ((255 - darkest) * pixels[i + 3] > 35 * 255) return true;
  }
  return false;
}

/** Keep existing PNG/JPEG marks lossless. Convert other decodable uploads to PNG
 * so both the settings preview and the PDF use an image the renderer supports. */
export async function signatureImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Cannot read this signature. Upload a PNG or JPEG, or draw your signature.");
  });
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / bitmap.width, 800 / bitmap.height);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not check your signature. Try another browser.");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (!hasVisibleInk(ctx.getImageData(0, 0, canvas.width, canvas.height).data)) {
      throw new Error("This signature appears blank. Draw or upload a darker signature on a light background.");
    }
    const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (header[0] === 137 && header[1] === 80 && header[2] === 78 && header[3] === 71) return file;
    if (header[0] === 255 && header[1] === 216 && header[2] === 255) return file;
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(image => image ? resolve(image) : reject(new Error("Save the signature as a PNG and try again.")), "image/png"));
  } finally {
    bitmap.close();
  }
}
