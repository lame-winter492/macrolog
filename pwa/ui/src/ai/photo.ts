/** Resize and re-encode locally; original file metadata is never part of a provider request. */
export async function preparePhoto(file: File): Promise<string> {
  const raster = /^image\/(?:jpeg|png|webp|heic|heif|avif)$/i;
  if (file.size > 20 * 1024 * 1024 || !raster.test(file.type)) throw new Error();
  const source = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error());
      img.src = source;
    });
    const { naturalWidth, naturalHeight } = img;
    if (!naturalWidth || !naturalHeight || naturalWidth * naturalHeight > 60_000_000) throw new Error();
    const scale = Math.min(1, 1600 / Math.max(naturalWidth, naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error();
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL('image/jpeg', 0.85);
    if (!jpeg.startsWith('data:image/jpeg;base64,') || jpeg.length > 4_000_000) throw new Error();
    return jpeg;
  } finally {
    URL.revokeObjectURL(source);
  }
}
