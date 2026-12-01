export interface CompressedPhotoResult {
  blob: Blob;
  contentType: 'image/jpeg';
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
  previewDataUrl: string;
}

const MAX_DIMENSION = 1280;
const JPEG_QUALITY = 0.72;

export async function compressOdometerPhoto(file: File): Promise<CompressedPhotoResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file for the odometer photo.');
  }

  const imageBitmap = await loadImageFromFile(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(imageBitmap.width, imageBitmap.height));
  const targetWidth = Math.max(1, Math.round(imageBitmap.width * scale));
  const targetHeight = Math.max(1, Math.round(imageBitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas is unavailable for compressing the photo.');
  }

  ctx.drawImage(imageBitmap, 0, 0, targetWidth, targetHeight);
  if ('close' in imageBitmap && typeof imageBitmap.close === 'function') {
    imageBitmap.close();
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (!result) {
          reject(new Error('Unable to compress odometer image.'));
          return;
        }
        resolve(result);
      },
      'image/jpeg',
      JPEG_QUALITY
    );
  });

  const previewDataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);

  return {
    blob,
    contentType: 'image/jpeg',
    originalBytes: file.size,
    compressedBytes: blob.size,
    width: targetWidth,
    height: targetHeight,
    previewDataUrl,
  };
}

async function loadImageFromFile(
  file: File
): Promise<{ width: number; height: number; close?: () => void } & CanvasImageSource> {
  if (typeof createImageBitmap === 'function') {
    return await createImageBitmap(file);
  }

  return await new Promise<HTMLImageElement>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read the selected image file.'));
    };
    img.src = objectUrl;
  });
}
