import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { uploadPrivateProofViaBackend } from './adminAuthClient';
import { storage } from './firebase';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_RAW_FILE_BYTES = 10 * 1024 * 1024; // 10 MB raw upload ceiling
const MAX_STORED_DATA_URL_CHARS = 380_000; // Fits safely inside Firestore 1MB doc & 450KB rules ceiling

export function isStorageProofUri(url: string | undefined | null): boolean {
  if (!url || typeof url !== 'string') return false;
  if (url.includes('..')) return false;
  return /^storage:\/\/deliveryProofs\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(url);
}

export function isSafeImageUrl(url: string | undefined | null): boolean {
  if (!url || typeof url !== 'string') return false;
  if (url.startsWith('https://')) return true;
  if (isStorageProofUri(url)) return true;
  return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
}

export function validateImageFile(file: File): string | null {
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return 'Only JPEG, PNG, or WebP photographs are allowed for delivery proof.';
  }
  if (file.size <= 0) {
    return 'Selected image file is empty.';
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    return 'Image file exceeds the 10 MB upload limit.';
  }
  return null;
}

async function compressImageToJpeg(file: File): Promise<{ blob: Blob; dataUrl: string }> {
  const imageBitmap = await new Promise<HTMLImageElement>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode image file.'));
    };
    img.src = objectUrl;
  });

  const maxDim = 1024;
  const scale = Math.min(1, maxDim / Math.max(imageBitmap.width, imageBitmap.height));
  const width = Math.max(1, Math.round(imageBitmap.width * scale));
  const height = Math.max(1, Math.round(imageBitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image processing canvas unavailable.');
  }
  ctx.drawImage(imageBitmap, 0, 0, width, height);

  let quality = 0.8;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > MAX_STORED_DATA_URL_CHARS && quality > 0.35) {
    quality -= 0.12;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }

  if (dataUrl.length > MAX_STORED_DATA_URL_CHARS) {
    const smallerCanvas = document.createElement('canvas');
    smallerCanvas.width = Math.max(1, Math.round(width * 0.65));
    smallerCanvas.height = Math.max(1, Math.round(height * 0.65));
    const sCtx = smallerCanvas.getContext('2d');
    if (sCtx) {
      sCtx.drawImage(canvas, 0, 0, smallerCanvas.width, smallerCanvas.height);
      dataUrl = smallerCanvas.toDataURL('image/jpeg', 0.68);
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode compressed proof image.'))),
      'image/jpeg',
      quality
    );
  });

  return { blob, dataUrl };
}

export interface UploadedProofResult {
  imageUrl: string;
  storageMode: 'private_backend_storage' | 'firebase_storage' | 'firestore_compressed';
}

export async function uploadDeliveryProofImage(
  orderId: string,
  file: File,
  metadata?: { customerId?: string; deliveryPartnerId?: string }
): Promise<UploadedProofResult> {
  const validationError = validateImageFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const { blob, dataUrl } = await compressImageToJpeg(file);

  // 1. Prefer backend private Firebase Storage upload returning private storage:// URI + V4 signed URL
  try {
    const uploaded = await uploadPrivateProofViaBackend({
      orderId,
      contentType: 'image/jpeg',
      imageBase64: dataUrl,
    });
    if (isSafeImageUrl(uploaded.storagePath)) {
      return { imageUrl: uploaded.storagePath, storageMode: 'private_backend_storage' };
    }
  } catch {
    // Fallback cleanly if backend IAM or Storage bucket is not yet enabled
  }

  // 2. Fallback to Firebase Client Storage SDK with strict participant customMetadata
  try {
    const storagePath = `deliveryProofs/${orderId}/proof_${Date.now()}.jpg`;
    const storageRef = ref(storage, storagePath);
    const uploadPromise = uploadBytes(storageRef, blob, {
      contentType: 'image/jpeg',
      customMetadata: {
        orderId,
        customerId: metadata?.customerId || '',
        deliveryPartnerId: metadata?.deliveryPartnerId || '',
      },
    });

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Storage timeout')), 3500)
    );

    await Promise.race([uploadPromise, timeoutPromise]);
    const downloadUrl = await getDownloadURL(storageRef);
    if (isSafeImageUrl(downloadUrl)) {
      return { imageUrl: downloadUrl, storageMode: 'firebase_storage' };
    }
  } catch {
    // Fallback to validated compressed JPEG persisted directly in /deliveryProofs/{orderId}
  }

  // 3. Preview fallback: validated compressed JPEG stored safely inside Firestore/RTDB
  if (!isSafeImageUrl(dataUrl) || dataUrl.length > 440_000) {
    throw new Error('Compressed proof photo exceeds safe storage limit. Please choose a smaller photo.');
  }

  return { imageUrl: dataUrl, storageMode: 'firestore_compressed' };
}
