// The photo Sefaria holds for a person, as the API serves it: an https URL or nothing. The token may carry an http URL (its
// schema allows both); it is stored as given, and never served, so no page ever loads a photo over plain http.

export function servedPicture(img: string | null | undefined): string | null {
  if (!img) return null;
  try {
    return new URL(img).protocol === "https:" ? img : null;
  } catch {
    return null;
  }
}
