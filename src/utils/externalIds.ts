/**
 * Markers for items that come from an external source (see EXTERNAL_SOURCES.md) rather than
 * the Subsonic server. An external track in the player queue is a `Child` whose id carries
 * this prefix and whose `coverArt` is an absolute image URL. Dependency-free so every
 * Subsonic-id guard point can import it without pulling in the service graph.
 */

export const EXTERNAL_ID_PREFIX = 'ext:';

export function isExternalId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(EXTERNAL_ID_PREFIX);
}

export function isExternalTrack(track: { id?: string } | null | undefined): boolean {
  return isExternalId(track?.id);
}

/** True for an absolute http(s) image URL, i.e. not a Subsonic cover-art id. */
export function isPlainImageUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value);
}
