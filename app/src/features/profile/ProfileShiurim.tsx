// A profile's shiurim (spec 079 AC-006..AC-008): "Shiurim" lists a person's public ones for every viewer; on one's own
// profile "Your shiurim" lists all of them with a native choice of who can see each, saved at once. The choice moves a shiur
// into or out of "Shiurim" on the page without a reload; a failed save puts the choice back and says so in a polite live region.
import { useEffect, useId, useState } from "react";
import type { MyShiur, ProfileShiur, ShiurVisibility } from "~/features/api/social-api";
import { useSocialApi } from "~/features/api/social-api";
import { useInterfaceLang } from "~/features/host/host-context";
import { HostLink } from "~/features/host/HostLink";
import { formatDate, formatLength } from "~/features/replay/use-replay";
import { langAttrs } from "~/features/shell/strings";
import { useStrings } from "~/features/shell/use-strings";
import styles from "./claude-assets.module.css";

type Listed = Pick<ProfileShiur, "id" | "title" | "createdAt" | "recordings">;
const VISIBILITIES: ShiurVisibility[] = ["private", "unlisted", "public"];
const newestFirst = <T extends { createdAt: string }>(list: T[]): T[] =>
  [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || 0);

function ShiurLink({ shiur }: { shiur: Listed }) {
  const t = useStrings();
  const lang = useInterfaceLang();
  const total = shiur.recordings.reduce((sum, r) => sum + (r.durationMs ?? 0), 0);
  return (
    <span>
      <HostLink to={`/social/s/${shiur.id}`}>
        <bdi dir="auto">{shiur.title || t.shiurUntitled}</bdi>
      </HostLink>
      <span className={styles.shiurMeta}>
        {formatDate(shiur.createdAt, lang)}
        {total > 0 ? ` · ${formatLength(total)}` : ""}
      </span>
    </span>
  );
}

function PublicList({ shiurim }: { shiurim: Listed[] }) {
  const t = useStrings();
  const id = useId();
  if (!shiurim.length) return null;
  return (
    <section aria-labelledby={id} className={styles.section} data-public-shiurim="">
      <h2 id={id} className={styles.heading}>
        {t.shiurimHeading}
      </h2>
      <ul className={styles.list}>
        {shiurim.map((s) => (
          <li key={s.id} className={styles.item}>
            <ShiurLink shiur={s} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ProfileShiurim({ profileId, isOwn }: { profileId: string; isOwn: boolean }) {
  const t = useStrings();
  const lang = useInterfaceLang();
  const api = useSocialApi();
  const ownId = useId();
  const [others, setOthers] = useState<ProfileShiur[]>([]);
  const [mine, setMine] = useState<MyShiur[]>([]);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!api) return;
    let live = true;
    if (isOwn) {
      api.myShiurim().then(
        (list) => live && setMine(newestFirst(list)),
        () => live && setMine([]),
      );
    } else {
      api.profileShiurim(profileId).then(
        (list) => live && setOthers(newestFirst(list)),
        () => live && setOthers([]),
      );
    }
    return () => {
      live = false;
    };
  }, [api, profileId, isOwn]);

  const setVisibility = (shiurId: string, visibility: ShiurVisibility) =>
    setMine((list) => list.map((s) => (s.id === shiurId ? { ...s, visibility } : s)));

  const change = async (shiur: MyShiur, next: ShiurVisibility) => {
    if (!api) return;
    const previous = shiur.visibility;
    setVisibility(shiur.id, next);
    setSaving((s) => new Set(s).add(shiur.id));
    try {
      await api.updateShiur(shiur.id, { visibility: next });
      setMessage(t.shiurVisibilitySaved(shiur.title));
    } catch {
      setVisibility(shiur.id, previous);
      setMessage(t.shiurVisibilityNotSaved(shiur.title));
    } finally {
      setSaving((s) => {
        const rest = new Set(s);
        rest.delete(shiur.id);
        return rest;
      });
    }
  };

  const optionLabel: Record<ShiurVisibility, string> = {
    private: t.shiurVisibilityPrivate,
    unlisted: t.shiurVisibilityUnlisted,
    public: t.shiurVisibilityPublic,
  };

  if (!isOwn) return <PublicList shiurim={others} />;
  return (
    <>
      <PublicList shiurim={mine.filter((s) => s.visibility === "public")} />
      {mine.length ? (
        <section aria-labelledby={ownId} className={styles.section} data-own-shiurim="" {...langAttrs(lang)}>
          <h2 id={ownId} className={styles.heading}>
            {t.myShiurimHeading}
          </h2>
          <ul className={styles.list}>
            {mine.map((s) => (
              <li key={s.id} className={`${styles.item} ${styles.shiurRow}`}>
                <ShiurLink shiur={s} />
                <label className={styles.choice}>
                  <span>{t.shiurVisibilityLabel(s.title || t.shiurUntitled)}</span>
                  <select
                    value={s.visibility}
                    disabled={saving.has(s.id)}
                    onChange={(e) => void change(s, e.currentTarget.value as ShiurVisibility)}
                  >
                    {VISIBILITIES.map((v) => (
                      <option key={v} value={v}>
                        {optionLabel[v]}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p role="status" aria-live="polite" className={styles.muted} data-shiur-status="">
        {message}
      </p>
    </>
  );
}
