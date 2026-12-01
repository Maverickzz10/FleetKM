import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AllowedPhotoMimeType } from '../shared/schemas/trip.ts';
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from './errors.ts';

const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB after client-side compression
const UPLOAD_TTL_SECONDS = 300; // 5 minutes short-lived signed upload URL
const SAFE_PHOTO_PATH_REGEX = /^odometer\/\d+\/[a-zA-Z0-9._-]+\.(jpg|png|webp)$/;

const FALLBACK_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return process.env.PHOTO_SIGNING_SECRET?.trim() || FALLBACK_SIGNING_SECRET;
}

function getStorageRoot(customRoot?: string): string {
  const configuredRoot = customRoot ?? process.env.PHOTO_ROOT?.trim();
  return path.resolve(configuredRoot || path.join(process.cwd(), 'storage', 'private-photos'));
}

export function isUsingSupabaseStorage(): boolean {
  return getSupabaseStorageConfig() !== null;
}

export function hasConfiguredPhotoSigningSecret(): boolean {
  return Boolean(process.env.PHOTO_SIGNING_SECRET?.trim());
}

function extensionForMime(mime: AllowedPhotoMimeType): 'jpg' | 'png' | 'webp' {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
  }
}

function mimeForExtension(photoPath: string): AllowedPhotoMimeType {
  if (photoPath.endsWith('.png')) return 'image/png';
  if (photoPath.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

export function isValidPhotoPath(photoPath: string): boolean {
  return SAFE_PHOTO_PATH_REGEX.test(photoPath);
}

export function assertPhotoOwnedByActor(photoPath: string, actorId: number): void {
  if (!isValidPhotoPath(photoPath)) {
    throw new ValidationError('Invalid odometer photo reference.');
  }
  if (!photoPath.startsWith(`odometer/${actorId}/`)) {
    throw new ForbiddenError('You can only attach odometer photos that you uploaded.');
  }
}

function resolveConfinedFilePath(photoPath: string, customRoot?: string): string {
  if (!isValidPhotoPath(photoPath)) {
    throw new ValidationError('Invalid odometer photo path.');
  }
  const rootDir = getStorageRoot(customRoot);
  const resolved = path.resolve(rootDir, photoPath);
  if (!resolved.startsWith(rootDir + path.sep)) {
    throw new ValidationError('Invalid odometer photo path.');
  }
  return resolved;
}

function detectImageMime(buffer: Buffer): AllowedPhotoMimeType | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

interface SignedUploadPayload {
  path: string;
  actorId: number;
  contentType: AllowedPhotoMimeType;
  exp: number;
}

function signUploadPayload(payload: SignedUploadPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyUploadToken(token: string): SignedUploadPayload {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new UnauthorizedError('Invalid or malformed upload token.');
  }
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new UnauthorizedError('Upload signature check failed.');
  }

  let parsed: SignedUploadPayload;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedUploadPayload;
  } catch {
    throw new UnauthorizedError('Invalid upload token payload.');
  }

  if (
    !parsed ||
    !isValidPhotoPath(parsed.path) ||
    typeof parsed.actorId !== 'number' ||
    typeof parsed.exp !== 'number'
  ) {
    throw new UnauthorizedError('Invalid upload token payload.');
  }

  if (Date.now() > parsed.exp) {
    throw new UnauthorizedError('Signed upload URL has expired. Request a fresh upload URL.');
  }

  return parsed;
}

function getSupabaseStorageConfig(): {
  url: string;
  serviceRoleKey: string;
  bucket: string;
} | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim();
  if (!url || !serviceRoleKey || !bucket) return null;
  return { url, serviceRoleKey, bucket };
}

export async function createSignedPhotoUploadUrl(
  actorId: number,
  contentType: AllowedPhotoMimeType
): Promise<{
  uploadUrl: string;
  photoPath: string;
  method: 'PUT';
  storageProvider: 'supabase' | 'private-local';
  expiresInSeconds: number;
}> {
  const ext = extensionForMime(contentType);
  const photoPath = `odometer/${actorId}/${Date.now()}-${crypto.randomUUID()}.${ext}`;

  const supabase = getSupabaseStorageConfig();
  if (supabase) {
    const signRes = await fetch(
      `${supabase.url}/storage/v1/object/upload/sign/${encodeURIComponent(supabase.bucket)}/${photoPath}`,
      {
        method: 'POST',
        headers: {
          apikey: supabase.serviceRoleKey,
          Authorization: `Bearer ${supabase.serviceRoleKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expiresIn: UPLOAD_TTL_SECONDS }),
      }
    );

    if (!signRes.ok) {
      throw new Error('Failed to issue private Supabase signed upload URL.');
    }

    const data = (await signRes.json()) as { url?: string; signedURL?: string };
    const rawUrl = data.url ?? data.signedURL;
    if (!rawUrl) {
      throw new Error('Supabase Storage did not return a signed upload URL.');
    }
    const uploadUrl = rawUrl.startsWith('http')
      ? rawUrl
      : `${supabase.url}/storage/v1${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;

    return {
      uploadUrl,
      photoPath,
      method: 'PUT',
      storageProvider: 'supabase',
      expiresInSeconds: UPLOAD_TTL_SECONDS,
    };
  }

  const token = signUploadPayload({
    path: photoPath,
    actorId,
    contentType,
    exp: Date.now() + UPLOAD_TTL_SECONDS * 1000,
  });

  return {
    uploadUrl: `/api/photos/upload?token=${encodeURIComponent(token)}`,
    photoPath,
    method: 'PUT',
    storageProvider: 'private-local',
    expiresInSeconds: UPLOAD_TTL_SECONDS,
  };
}

export async function saveSignedPhotoUpload(
  token: string,
  buffer: Buffer,
  headerContentType?: string,
  customRoot?: string
): Promise<{ photoPath: string; bytes: number }> {
  const payload = verifyUploadToken(token);

  if (!buffer || buffer.length === 0) {
    throw new ValidationError('Uploaded photo is empty.');
  }
  if (buffer.length > MAX_PHOTO_BYTES) {
    throw new ValidationError('Odometer photo exceeds the 2 MB maximum size.');
  }

  const detectedMime = detectImageMime(buffer);
  if (!detectedMime) {
    throw new ValidationError('Uploaded file is not a valid JPEG, PNG, or WebP image.');
  }

  if (headerContentType && !headerContentType.toLowerCase().startsWith(payload.contentType)) {
    throw new ValidationError('Uploaded content type does not match the signed upload request.');
  }

  const targetFile = resolveConfinedFilePath(payload.path, customRoot);
  await fs.mkdir(path.dirname(targetFile), { recursive: true });
  await fs.writeFile(targetFile, buffer, { mode: 0o600 });

  return { photoPath: payload.path, bytes: buffer.length };
}

export async function verifyStoredPhotoExists(
  photoPath: string,
  customRoot?: string
): Promise<void> {
  if (!isValidPhotoPath(photoPath)) {
    throw new ValidationError('Invalid odometer photo reference.');
  }

  const supabase = getSupabaseStorageConfig();
  if (supabase) {
    const res = await fetch(
      `${supabase.url}/storage/v1/object/info/authenticated/${encodeURIComponent(supabase.bucket)}/${photoPath}`,
      {
        headers: {
          apikey: supabase.serviceRoleKey,
          Authorization: `Bearer ${supabase.serviceRoleKey}`,
        },
      }
    );
    if (!res.ok) {
      throw new ValidationError(
        'Uploaded odometer photo was not found in private storage. Please re-upload the photo.'
      );
    }
    return;
  }

  const resolved = resolveConfinedFilePath(photoPath, customRoot);
  try {
    const stat = await fs.stat(resolved);
    if (!stat.isFile() || stat.size === 0) {
      throw new ValidationError('Odometer photo is missing or empty.');
    }
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError(
      'Uploaded odometer photo was not found in private storage. Please upload a photo first.'
    );
  }
}

export async function readStoredPhotoForAuthorizedUser(
  photoPath: string,
  customRoot?: string
): Promise<{ buffer: Buffer; contentType: AllowedPhotoMimeType }> {
  if (!isValidPhotoPath(photoPath)) {
    throw new ForbiddenError('Invalid odometer photo reference.');
  }

  const supabase = getSupabaseStorageConfig();
  if (supabase) {
    const res = await fetch(
      `${supabase.url}/storage/v1/object/authenticated/${encodeURIComponent(supabase.bucket)}/${photoPath}`,
      {
        headers: {
          apikey: supabase.serviceRoleKey,
          Authorization: `Bearer ${supabase.serviceRoleKey}`,
        },
      }
    );
    if (!res.ok) {
      throw new NotFoundError('Odometer photo not found.');
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    const detectedMime = detectImageMime(buffer);
    if (!detectedMime) {
      throw new ValidationError('Stored odometer photo is not a valid image.');
    }
    return {
      buffer,
      contentType: detectedMime,
    };
  }

  const resolved = resolveConfinedFilePath(photoPath, customRoot);
  try {
    const buffer = await fs.readFile(resolved);
    return {
      buffer,
      contentType: mimeForExtension(photoPath),
    };
  } catch {
    throw new NotFoundError('Odometer photo not found.');
  }
}
