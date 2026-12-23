import { photoFrameHead, PHOTO_FRAME_TYPE, type PhotoOverview } from '@hangover/shared';
import { ApiError, SIGNED_OUT } from '../../api.ts';
import type { Prepared } from './prepare.ts';

/**
 * Sends a photo as one request: the two previews and the original unchanged (docs/03-arch.md,
 * API). XMLHttpRequest reports the progress, which fetch does not.
 */
export async function uploadPhoto(
  weekendId: string,
  file: File,
  prepared: Prepared,
  onProgress: (fraction: number) => void,
): Promise<PhotoOverview> {
  const head = photoFrameHead(
    { width: prepared.width, height: prepared.height, name: file.name },
    new Uint8Array(await prepared.thumb.arrayBuffer()),
    new Uint8Array(await prepared.preview.arrayBuffer()),
  );
  // The file stays a reference inside the Blob and is not copied into memory.
  const body = new Blob([...head, file] as BlobPart[]);
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `/api/weekends/${weekendId}/photos`);
    request.setRequestHeader('content-type', PHOTO_FRAME_TYPE);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
      if (request.status >= 200 && request.status < 300) {
        return resolve(JSON.parse(request.responseText) as PhotoOverview);
      }
      let code = 'error';
      try {
        code = (JSON.parse(request.responseText) as { error?: string }).error ?? code;
      } catch {
        // No JSON in the answer.
      }
      reject(new ApiError(request.status, code));
    };
    request.onerror = () => reject(new ApiError(0, 'network'));
    request.send(body);
  });
}
