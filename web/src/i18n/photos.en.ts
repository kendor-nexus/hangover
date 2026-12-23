import { plural } from '@hangover/shared';

// English texts of the area «photos» (docs/03-arch.md, Languages). The German file has the same keys.
export const photosEn = {
  title: 'Photos',
  lead: (n: number) => `${n} ${plural(n, 'photo', 'photos')} in original size`,
  upload: 'Upload photos',
  unknown: 'Unknown',
  tile: (index: number, name: string) => `Photo ${index} by ${name}`,
  empty: {
    title: 'No photos yet',
    open: 'Upload the first photos of the weekend.',
    closed: 'Uploading is possible from the first day of the weekend.',
  },
  viewer: {
    photo: 'Photo',
    title: (index: number, total: number) => `Photo ${index} of ${total}`,
    gone: 'The photo no longer exists.',
    original: 'Original',
    alt: (by: string) => `Photo by ${by}`,
    info: (by: string, width: number, height: number, size: string) =>
      `By ${by}, ${width} × ${height}, ${size}`,
    previous: 'Previous photo',
    next: 'Next photo',
    remove: {
      title: 'Delete photo?',
      text: 'The photo disappears for everyone.',
      done: 'Photo deleted',
    },
  },
  progress: {
    incomplete: 'Not everything uploaded',
    uploaded: (n: number) => plural(n, '1 photo uploaded', `${n} photos uploaded`),
    step: (current: number, total: number) => `Photo ${current} of ${total}`,
    preparing: 'preparing',
  },
  /** Why one photo of an upload failed. */
  problem: {
    tooEarly: 'Photos can only be uploaded from the first day.',
    forbidden: 'You are not allowed to do that.',
    offline: 'Uploading does not work without a connection.',
    rejected: 'The app rejected the photo.',
    stale: 'A new version of the app is available, please reload the app.',
    cannotScale: 'The photo cannot be reduced on this device.',
  },
  /** Why a file is no photo. */
  refused: {
    empty: 'The file is empty.',
    tooBig: 'The photo is larger than 30 MB.',
    video: 'The app does not accept videos, only photos.',
    notPhoto: 'This is not a photo. JPEG, PNG, WebP and HEIC are possible.',
  },
};
