import { InternalServerErrorException } from '@nestjs/common';

/**
 * Build an absolute web app URL from FRONTEND_URL, for links that end up in QR codes.
 * A printed QR code with a broken link cannot be fixed afterwards, so a missing or
 * malformed FRONTEND_URL is rejected instead of being encoded.
 */
export function buildFrontendUrl(
  frontendUrl: string | undefined,
  path: string,
): string {
  const base = (frontendUrl ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s"'/?#]+(\/[^\s"'?#]*)?$/.test(base)) {
    throw new InternalServerErrorException(
      'FRONTEND_URL belum dikonfigurasi dengan benar.',
    );
  }
  return `${base}${path}`;
}
