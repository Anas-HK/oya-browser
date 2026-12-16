/** Use the image projected by Kubernetes for new work. Inventory and cleanup never depend on that file. */
import { HttpError } from '../../../../platform/errors.ts';
import { Status } from '../../../../platform/http-status.ts';

const PINNED = /^([^@\s]+)@sha256:[a-f0-9]{64}$/;

/** A missing projection is not a pool miss. Never disclose a private repository or route a failed read to fallback. */
export async function currentImage(config) {
  if (!config.readProjectedImage) return config;
  const image = await config.readProjectedImage().catch(() => '');
  const repo = PINNED.exec(config.image)?.[1];
  if (!repo || PINNED.exec(image)?.[1] !== repo)
    throw new HttpError(Status.UNAVAILABLE, 'The browser image is unavailable. Try again shortly.');
  return { ...config, image };
}
