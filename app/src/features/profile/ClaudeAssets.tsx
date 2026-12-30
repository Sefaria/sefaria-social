// Claude assets in the interface (spec 063 AC-007): a person's public assets on their profile, the viewer's own assets with
// upload, Publish and Unpublish on their own profile, and the list a shiur page shows. While Sefaria stores the assets a profile
// links to them on Voices instead (spec 114 AC-006). Open is a plain link to the asset's
// sandboxed file on the content origin, in a new tab: the file never loads in this page (docs/runbooks/security.md).
import { useEffect, useId, useRef, useState, type ChangeEvent, type MouseEvent } from "react";
import {
  SocialApiError,
  useSocialApi,
  type AssetsOnVoices,
  type ClaudeAssetProblem,
  type MyClaudeAsset,
  type PublicClaudeAsset,
} from "~/features/api/social-api";
import { useOpenBeside } from "~/features/host/open-beside";
import { ReaderRefLink } from "~/features/host/ReaderRefLink";
import { useStrings } from "~/features/shell/use-strings";
import kit from "~/ui/kit.module.css";
import { besideTextHref } from "./beside-text";
import styles from "./claude-assets.module.css";

export interface AssetItemData {
  key: string;
  title: string;
  description: string;
  firstRef: string | null;
  contentUrl: string;
  /** The reader with this version beside its first ref, linked to the text (spec 065); null when there is no ref. */
  besideHref?: string | null;
  note?: string;
  /** Said on the card before anything that opens the asset, and to a screen reader with each of those (spec 114 AC-011). */
  notice?: string;
}

/** Opens the reader at the asset's first ref with the asset beside it, linked to the text, in the same tab (spec 065). */
function OpenBeside({ href, title, describedBy }: { href: string; title: string; describedBy?: string }) {
  const t = useStrings();
  const open = useOpenBeside();
  // spec 070: through the host, never a page load (in a live room the session goes on); a modified click is the browser's
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!open || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(href);
  };
  return (
    <a
      className={`${kit.button} ${kit.secondary} ${kit.small}`}
      href={href}
      onClick={onClick}
      aria-label={t.assetOpenBesideLabel(title)}
      aria-describedby={describedBy}
      data-action="open-beside"
    >
      {t.assetOpenBeside}
    </a>
  );
}

/** One asset: title, description, its first ref in the reader, Open in a new tab and Open beside the text. */
export function AssetItem({ item }: { item: AssetItemData }) {
  const t = useStrings();
  const titleId = useId();
  const noticeId = useId();
  const describedBy = item.notice ? noticeId : undefined;
  return (
    <li className={styles.item} data-claude-asset={item.key}>
      <p id={titleId} className={styles.title} dir="auto">
        {item.title}
        {item.note ? <span className={styles.note}> · {item.note}</span> : null}
      </p>
      {item.description ? (
        <p className={styles.description} dir="auto">
          {item.description}
        </p>
      ) : null}
      {item.notice ? (
        <p id={noticeId} className={styles.notice} data-asset-notice="">
          {item.notice}
        </p>
      ) : null}
      <div className={styles.actions}>
        <a
          className={`${kit.button} ${kit.primary} ${kit.small}`}
          href={item.contentUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t.assetOpenLabel(item.title)}
          aria-describedby={describedBy}
          data-action="open-asset"
        >
          {t.assetOpen}
        </a>
        {item.besideHref ? <OpenBeside href={item.besideHref} title={item.title} describedBy={describedBy} /> : null}
        {item.firstRef ? <ReaderRefLink textRef={item.firstRef}>{item.firstRef}</ReaderRefLink> : null}
      </div>
    </li>
  );
}

/** An asset that cannot be opened, in its place in the list (spec 114): why, and its title where that may be shown. */
export function UnavailableAssetItem({ title, reason }: { title: string | null; reason: string }) {
  return (
    <li className={styles.item} data-asset-unavailable="">
      {title !== null ? (
        <p className={styles.title} dir="auto">
          {title}
        </p>
      ) : null}
      <p className={styles.muted}>{reason}</p>
    </li>
  );
}

const publicItem = (a: PublicClaudeAsset): AssetItemData => ({
  key: a.id,
  title: a.title,
  description: a.description,
  firstRef: a.refs[0] ?? null,
  contentUrl: a.contentUrl,
  besideHref: besideTextHref(a.refs[0], a.id, a.versionId),
});

/**
 * A person's assets on their profile: the published ones (spec 063 AC-005, AC-007), and on one's own page all of them with upload
 * and Publish; or, while Sefaria stores them, a link to them on Voices (spec 114 AC-006). Nothing until the server has said which,
 * so that no write that Sefaria has taken over is offered. When that read fails, one's own page still has its own list. When a
 * write there finds that the assets have moved, the server is asked again.
 */
export function ProfileAssets({ profileId, name = "", isOwn = false }: { profileId: string; name?: string; isOwn?: boolean }) {
  const api = useSocialApi();
  const [found, setFound] = useState<PublicClaudeAsset[] | AssetsOnVoices | "failed" | null>(null);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (!api) return;
    let live = true;
    api.profileAssets(profileId).then(
      (answer) => live && setFound(answer),
      () => live && setFound("failed"),
    );
    return () => {
      live = false;
    };
  }, [api, profileId, asks]);
  if (found === null) return null;
  if (found !== "failed" && "voices" in found)
    return <VoicesAssets voices={found.voices} name={name} isOwn={isOwn} takesFocus={asks > 0} />;
  return (
    <>
      {found === "failed" ? null : <PublicAssets assets={found} />}
      {isOwn ? <OwnAssets onMoved={() => setAsks((n) => n + 1)} /> : null}
    </>
  );
}

/**
 * The link to a person's assets on Voices, or to one's own; nothing when the address is not known. It takes the focus when it
 * replaces the control that was just used, unless the person has moved on to another one meanwhile.
 */
function VoicesAssets(props: { voices: AssetsOnVoices["voices"]; name: string; isOwn: boolean; takesFocus: boolean }) {
  const { voices, name, isOwn, takesFocus } = props;
  const t = useStrings();
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (takesFocus && document.activeElement === document.body) link.current?.focus();
  }, [takesFocus]);
  const href = isOwn ? voices.ownProfileUrl : voices.profileUrl;
  if (!href) return null;
  return (
    <section aria-labelledby="profile-assets" className={styles.section} data-profile-assets="">
      <h2 id="profile-assets" className={styles.heading}>
        {t.assetsHeading}
      </h2>
      <p className={styles.voices}>
        <a ref={link} href={href} target="_blank" rel="noopener noreferrer" data-action="open-voices">
          {isOwn ? t.myAssetsOnVoices : t.assetsOnVoices(name)}
        </a>
      </p>
    </section>
  );
}

function PublicAssets({ assets }: { assets: PublicClaudeAsset[] }) {
  const t = useStrings();
  return (
    <section aria-labelledby="profile-assets" className={styles.section} data-profile-assets="">
      <h2 id="profile-assets" className={styles.heading}>
        {t.assetsHeading}
      </h2>
      {assets.length === 0 ? (
        <p className={styles.muted}>{t.assetsNone}</p>
      ) : (
        <ul className={styles.list}>
          {assets.map((a) => (
            <AssetItem key={a.id} item={publicItem(a)} />
          ))}
        </ul>
      )}
    </section>
  );
}

type Message = { kind: "status" | "alert"; text: string; problems?: ClaudeAssetProblem[] };

/** Sefaria took the assets over while this page was open (spec 114). */
const hasMoved = (e: unknown) => e instanceof SocialApiError && e.code === "asset.moved";

/** A file's text, read with FileReader (as UTF-8). */
const readText = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsText(file);
  });

/**
 * The viewer's own assets with upload, Publish and Unpublish (spec 063 AC-007), on their own profile. Once a write has answered
 * that Sefaria took the assets over, the controls stay closed, and `onMoved` may put the link to Voices in place of all this.
 */
export function OwnAssets({ onMoved }: { onMoved?: () => void }) {
  const t = useStrings();
  const api = useSocialApi();
  const inputId = useId();
  const [assets, setAssets] = useState<MyClaudeAsset[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const reload = () => api?.myAssets().then(setAssets, () => setAssets([]));
  useEffect(() => {
    if (!api) return;
    let live = true;
    api.myAssets().then(
      (list) => live && setAssets(list),
      () => live && setAssets([]),
    );
    return () => {
      live = false;
    };
  }, [api]);

  const closeControls = () => {
    setMoved(true);
    onMoved?.();
  };

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!api || !file) return;
    setBusy(true);
    setMessage({ kind: "status", text: t.assetUploading });
    try {
      const r = await api.saveAsset(await readText(file));
      if (r.ok) {
        setMessage({ kind: "status", text: t.assetSaved(r.asset.title) });
        await reload();
      } else setMessage({ kind: "alert", text: t.assetNotSaved, problems: r.problems });
    } catch (e) {
      setMessage({ kind: "alert", text: hasMoved(e) ? t.myAssetsOnVoices : t.assetSaveFailed });
      if (hasMoved(e)) closeControls();
    } finally {
      setBusy(false);
    }
  };

  const publish = async (asset: MyClaudeAsset, on: boolean) => {
    if (!api) return;
    setBusy(true);
    try {
      await api.publishAsset(asset.id, on);
      setMessage(null);
      await reload();
    } catch (e) {
      const notVerified = e instanceof SocialApiError && e.code === "asset.not_verified";
      const text = notVerified ? t.assetNeedsVerified : hasMoved(e) ? t.myAssetsOnVoices : t.assetPublishFailed;
      setMessage({ kind: "alert", text });
      if (hasMoved(e)) closeControls();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="own-assets" className={styles.section} data-own-assets="">
      <h2 id="own-assets" className={styles.heading}>
        {t.myAssetsHeading}
      </h2>
      <div className={kit.field}>
        <label className={kit.label} htmlFor={inputId}>
          {t.assetUpload}
        </label>
        <input
          id={inputId}
          type="file"
          accept=".html,.htm,text/html"
          disabled={busy || moved}
          onChange={(e) => void upload(e)}
          data-action="upload-asset"
        />
      </div>
      {message ? (
        <div role={message.kind} className={message.kind === "alert" ? styles.problem : styles.muted} data-asset-message="">
          <p>{message.text}</p>
          {message.problems?.length ? (
            <ul>
              {message.problems.map((p, i) => (
                <li key={i} dir="auto" data-asset-problem={p.code}>
                  {p.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {assets === null ? null : assets.length === 0 ? (
        <p className={styles.muted}>{t.myAssetsNone}</p>
      ) : (
        <ul className={styles.list}>
          {assets.map((a) => {
            const current = a.versions.find((v) => v.id === a.currentVersionId);
            const published = a.versions.find((v) => v.id === a.publishedVersionId);
            const besideHref = current ? besideTextHref(a.manifest?.refs[0]?.ref, a.id, current.id) : null;
            return (
              <li key={a.id} className={styles.item} data-own-asset={a.id}>
                <p className={styles.title} dir="auto">
                  {a.title}
                  <span className={styles.note}>
                    {" "}
                    · {a.hidden ? t.assetHidden : t.assetVersionLine(current?.n ?? 0, published?.n ?? null)}
                  </span>
                </p>
                <div className={styles.actions}>
                  {current ? (
                    <a
                      className={`${kit.button} ${kit.secondary} ${kit.small}`}
                      href={current.contentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t.assetOpenLabel(a.title)}
                    >
                      {t.assetOpen}
                    </a>
                  ) : null}
                  {besideHref ? <OpenBeside href={besideHref} title={a.title} /> : null}
                  {current && current.id !== a.publishedVersionId && !a.hidden ? (
                    <button
                      type="button"
                      className={`${kit.button} ${kit.primary} ${kit.small}`}
                      disabled={busy || moved}
                      onClick={() => void publish(a, true)}
                      data-action="publish-asset"
                    >
                      {t.assetPublish(current.n)}
                    </button>
                  ) : null}
                  {a.publishedVersionId ? (
                    <button
                      type="button"
                      className={`${kit.button} ${kit.ghost} ${kit.small}`}
                      disabled={busy || moved}
                      onClick={() => void publish(a, false)}
                      data-action="unpublish-asset"
                    >
                      {t.assetUnpublish}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
