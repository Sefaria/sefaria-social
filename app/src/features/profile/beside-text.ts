// Spec 065: the reader link that opens a Claude asset beside its first ref, linked to the text: the text is panel 1 and the asset
// panel 2 (`a2=<assetId>@<versionId>`), `link=2-1` links the asset to the text. The same form as the MCP's `save_asset` answer
// (ai-chatbot `claude_assets/tools.py` `reader_link`). The host contract cannot express an asset panel (contract 1.x), so this
// is a plain, relative link: Social pages are served under /social on the reader's own origin.

/** A ref's address: the trailing chapter, verse, daf or range (`1:1-5`, `2a:3`, `1:30-2:2`). */
const ADDRESS = /^(.+?) (\d+[ab]?(?::\d+[ab]?)*(?:-\d+[ab]?(?::\d+[ab]?)*)?)$/;

/** The reader's URL form of a ref: `Genesis 1:30-2:2` → `Genesis.1.30-2.2`, `Berakhot 2a:3` → `Berakhot.2a.3`. */
export function readerUrlRef(ref: string): string {
  const m = ADDRESS.exec(ref.trim());
  if (!m) return ref.trim().replace(/ /g, "_");
  return `${m[1]!.replace(/ /g, "_")}.${m[2]!.replace(/:/g, ".")}`;
}

/** The reader link for an asset version beside its first ref; null without a ref or a version. */
export function besideTextHref(
  firstRef: string | null | undefined,
  assetId: string,
  versionId: string | null | undefined,
): string | null {
  if (!firstRef || !versionId) return null;
  const path = readerUrlRef(firstRef).split("/").map(encodeURIComponent).join("/");
  return `/${path}?a2=${encodeURIComponent(assetId)}@${encodeURIComponent(versionId)}&link=2-1`;
}
