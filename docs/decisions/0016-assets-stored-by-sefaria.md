# 0016. Claude assets that Sefaria stores: pins, content addresses and origin

- Status: accepted
- Date: 2026-12-30
- Deciders: Akiva Berger (owner) for the points marked "owner", answering the questions of spec 114; the points marked "this
  build" were chosen by the build session of spec 114, and the owner may change them

## Context

Sefaria takes over storing the interactive pages people save from Claude (`specs/114-assets-live-in-sefaria/spec.md`;
Sefaria-Project's `docs/plans/library-assets.md`). Social then only refers to them: a shiur pins a version, a post shows a card.
Decision [0015](0015-claude-assets.md) assumed that Social has the rows and the files: a foreign key unpins a deleted asset
(point 3), Social's content route checks each grant against the pin (point 6), and Social serves the files (point 8). Sefaria's
content host cannot see Social's pins, and today has only a closed policy.

## Decision

For assets that Sefaria stores (`ASSETS_SOURCE=sefaria`) this replaces points 3, 6 and 8 of 0015. While Social is the source, 0015
holds unchanged.

**In place of point 3: pins**

1. **Anyone may pin another person's asset that is not private**, unlisted ones too, since in Sefaria unlisted means that anyone
   with the link may open it (owner). If its author makes it private or deletes it, the shiur says it is no longer available.
2. **A pin has no foreign key to an asset** (this build). The ids do not change when assets are copied, so existing pins stay
   valid. `services/asset-rows.ts` is the one place that deletes Social's asset rows, and it deletes their pins in the same
   transaction.
3. **A pin keeps the pinned version's title, description and refs** (this build), because Sefaria answers them for the current
   version only. When an older version is pinned and Social has no copy of it, the pin keeps the asset's current title and
   description, and no refs: the answer's `refs` is empty and `firstRef` is `""`.
4. **A takedown by Social's staff still holds** (this build): an asset hidden in Social's own copy cannot be pinned or opened, and
   its title is not shown, whatever Sefaria answers.

**In place of point 6: open network access**

5. **A shiur's assets keep open network access** (owner). The risk taken: a page open in a shiur can send what people do in it to
   an outside server. The sidebar, posts and profiles stay closed. It may be closed later.
6. **The grant's format** (this build): `<contentUrl>/shiur/<shiurId>.<exp>.<mac>`, where `contentUrl` is Sefaria's plain address
   of the version, `exp` is in Unix seconds, 30 minutes ahead, and `mac` is the unpadded base64url of HMAC-SHA256 over
   `shiur:<shiurId>:<versionId>:<exp>`. Sefaria's content host gives the open policy only for a valid grant at exactly that path.
7. **A separate secret** (this build), `SEFARIA_ASSETS_GRANT_SECRET`, shared with Sefaria. Social never signs with
   `ASSET_CONTENT_SECRET` in its place, and refuses to run with one value for both, since each content host would then accept the
   other's grants. Without the secret a shiur gives the plain address, which has the closed policy.
8. **One function makes the grant**, called only by the shiur service for a version pinned in the shiur it is answering. Who may
   read a shiur does not change.
9. **`outsideAddresses`** (this build) is the name of the field in which Sefaria lists, for each version, the outside addresses
   found in its file. Social passes on only that there are some (`outsideContent`), for a notice before the page is opened.

**In place of point 8: the content origin**

10. **Sefaria's content host serves the files**, at the address Sefaria answers. Social takes only a plain version address: http(s),
    ending in the version's id, with no credentials, query or fragment. `ASSET_CONTENT_ORIGIN` stays for Social's own copy.

**Posts**

11. **A post may show any asset that is not private**, whoever made it, as in point 1 (this build). While Social is the source it
    stays the author's own or a published one. A takedown by Social's staff holds here too (point 4).
12. **A post shows the asset's current version and keeps only its title** (this build), in `posts.embed_title`. While Sefaria gives
    no usable answer the card has the kept title, no address, and no author's name (`leader` is null): Social does not know whose
    asset it is.
13. **Deleting an asset, or its author, in Social clears the title that posts keep of it** (this build), other people's posts too,
    together with its pins. The posts stay and say that the asset is no longer available.

**Social's own writes and the profile**

14. **Social's own save, import, publish, unpublish and delete answer 410 `asset.moved`** (this build). Who is calling is checked
    first, as before (401, or 403 for a token that may not use the endpoint); then nothing of the call is read, so the answer is
    the same for a bad body, an unknown asset or a used-up daily limit, and nothing is fetched, counted or stored. Social's copy
    can still be taken down, swept, and deleted with its owner, and read as point 16 says.
15. **A profile links to the person's assets on Voices** (this build): `/profile/<slug>?tab=assets` on `VOICES_ORIGIN`. Social knows
    only the person's Sefaria user id, so it asks Sefaria for their public assets and takes the profile's path from that list
    (`profileUrl`, if Sefaria adds it) or from the author of the first asset. Without a path a visitor sees no link. One's own
    page links to `/profile?tab=assets`, which Voices opens for whoever is signed in. The user id is never answered or logged.
16. **Social's own copy is read only while Sefaria gives the asset.** Until a later release drops the copy, an asset, its file (at a
    shiur's grant address too) and the list on a ref are answered from it, after asking Sefaria. An asset that is deleted, private
    or hidden there is 404 `asset.not_found`, and is left out of the list (owner). So is one that Sefaria gives no usable answer
    for: the safe default (this build). The list asks about the 50 newest assets on the ref, together, and does not fill the
    place of one left out, so it may be shorter (this build). One's own list, for its signed-in owner, does not ask.

**The sidebar** starts with Sefaria's own list of verified authors (owner).

## Consequences

- **A grant stays good until it expires after the asset is unpinned** or the shiur is made private, since Sefaria cannot see
  Social's pins: at most 30 minutes. Under 0015 unpinning ended it at once. The rest of 0015's residual risk is the same: an author
  can pin their own asset, take a grant and hard-code it, for as long as it lives.
- A new pin or post is accepted when Sefaria answers the asset without a content address, and is shown as one that cannot be opened
  right now.
- An older version pinned after the switch may show the title of the current one (point 3).
- The kept title of an asset that is gone stays in `shiur_assets`, with no user id beside it, until its shiur's owner unpins it or
  the shiur is deleted. It is not answered while Sefaria says the asset is gone. But Social does not record that it was gone: when
  Sefaria then gives no usable answer, the shiur shows the kept title again, as spec 114's AC-004 asks, even of an asset that its
  author has made private. To close this, a pin would have to remember that its asset was gone; settle it before the switch.
- The same holds for a post's kept title. It is text that the asset's author wrote, in another person's post. When a user is
  deleted, Social clears the titles of the assets it has a copy of. For an asset saved only in Sefaria it cannot: Sefaria's answer
  names no user id. That title stays in `posts` and `shiur_assets`, with no user id beside it, and shows only while Sefaria gives no
  usable answer. The way to close it is the same.
- While Sefaria is down, Social's own copy cannot be read either, though Social has it (point 16). A deletion or a private mark in
  Sefaria shows in Social's reads within 30 seconds, and in a browser or a cache in between when its kept answer runs out: 60
  seconds for the list on a ref, 5 minutes for a file.
- An asset that its author changes from public to unlisted in Sefaria stays in Social's list on a ref, since Sefaria still gives
  it to anyone with its id. The reader's sidebar switches to Sefaria's list together with Social.
- A visitor sees no link on the profile of someone with no public asset, or while Sefaria does not answer.
- Switching back to Social needs the steps in `docs/runbooks/setup-checklist.md` first.
- Social may sign a grant from an answer up to 30 seconds old, so a valid grant can name an asset that has just been made private,
  taken down or deleted. Sefaria's content host must refuse it: a grant opens the network, not the asset.
- The switch waits for Sefaria's half and for a security review; `docs/runbooks/setup-checklist.md` lists what must come first.
