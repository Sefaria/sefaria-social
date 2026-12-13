// Shiurim on a profile (spec 078 AC-004, AC-007): a person's public shiurim for everyone, and on the viewer's own page all of
// their shiurim, each with a labelled choice of who can see it that saves on change. Each links to its shiur page.
import { useEffect, useId, useState } from "react";
import { useSocialApi, type Shiur } from "~/features/api/social-api";
import { useInterfaceLang } from "~/features/host/host-context";
import { HostLink } from "~/features/host/HostLink";
import { formatDate, formatLength } from "~/features/replay/use-replay";
import { useStrings } from "~/features/shell/use-strings";
import kit from "~/ui/kit.module.css";
import styles from "./claude-assets.module.css";

const VISIBILITIES = ["private", "unlisted", "public"] as const;

function useMeta() {
  const t = useStrings();
  const lang = useInterfaceLang();
  return (s: Shiur) => {
    const length = s.recordings.reduce((sum, r) => sum + (r.durationMs ?? 0), 0);
    return t.shiurMeta(formatDate(s.recordings[0]?.startedAt ?? s.createdAt, lang), length ? formatLength(length) : "");
  };
}

/**
 * Both lists for a profile page: on the viewer's own page the public list is their own list filtered, so it changes as soon as
 * they change who can see a shiur; on anyone else's it is fetched.
 */
export function Shiurim({ profileId, isOwn }: { profileId: string; isOwn: boolean }) {
  const [own, setOwn] = useState<Shiur[] | null>(null);
  if (!isOwn) return <ProfileShiurim profileId={profileId} />;
  return (
    <>
      {own ? <ProfileShiurim profileId={profileId} shiurim={own.filter((s) => s.visibility === "public")} /> : null}
      <OwnShiurim onList={setOwn} />
    </>
  );
}

/** A person's public shiurim, for anyone who opens their profile (fetched unless given). */
export function ProfileShiurim({ profileId, shiurim: given }: { profileId: string; shiurim?: Shiur[] }) {
  const t = useStrings();
  const api = useSocialApi();
  const meta = useMeta();
  const [fetched, setShiurim] = useState<Shiur[] | null>(null);
  const shiurim = given ?? fetched;
  useEffect(() => {
    if (given || !api?.profileShiurim) return;
    let live = true;
    api.profileShiurim(profileId).then(
      (list) => live && setShiurim(list),
      () => live && setShiurim(null),
    );
    return () => {
      live = false;
    };
  }, [api, profileId, given]);
  if (shiurim === null) return null;
  return (
    <section aria-labelledby="profile-shiurim" className={styles.section} data-profile-shiurim="">
      <h2 id="profile-shiurim" className={styles.heading}>
        {t.shiurimHeading}
      </h2>
      {shiurim.length === 0 ? (
        <p className={styles.muted}>{t.shiurimNone}</p>
      ) : (
        <ul className={styles.list}>
          {shiurim.map((s) => (
            <li key={s.id} data-profile-shiur={s.id}>
              <HostLink to={`/social/s/${s.id}`}>
                <span dir="auto">{s.title}</span>
              </HostLink>{" "}
              <span className={styles.muted}>{meta(s)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The viewer's own shiurim, every visibility, with who can see each. */
export function OwnShiurim({ onList }: { onList?: (list: Shiur[]) => void } = {}) {
  const t = useStrings();
  const api = useSocialApi();
  const [shiurim, setShiurim] = useState<Shiur[] | null>(null);
  useEffect(() => {
    if (shiurim) onList?.(shiurim);
  }, [shiurim, onList]);
  useEffect(() => {
    if (!api?.myShiurim) return;
    let live = true;
    api.myShiurim().then(
      (list) => live && setShiurim(list),
      () => live && setShiurim(null),
    );
    return () => {
      live = false;
    };
  }, [api]);
  if (shiurim === null || !api?.updateShiur) return null;
  return (
    <section aria-labelledby="own-shiurim" className={styles.section} data-own-shiurim="">
      <h2 id="own-shiurim" className={styles.heading}>
        {t.ownShiurimHeading}
      </h2>
      {shiurim.length === 0 ? (
        <p className={styles.muted}>{t.ownShiurimNone}</p>
      ) : (
        <ul className={styles.list}>
          {shiurim.map((s) => (
            <OwnShiur
              key={s.id}
              shiur={s}
              onChanged={(next) => setShiurim((list) => list?.map((x) => (x.id === next.id ? next : x)) ?? null)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function OwnShiur({ shiur, onChanged }: { shiur: Shiur; onChanged: (s: Shiur) => void }) {
  const t = useStrings();
  const api = useSocialApi();
  const meta = useMeta();
  const id = useId();
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const change = async (visibility: Shiur["visibility"]) => {
    if (!api?.updateShiur) return;
    setBusy(true);
    setMessage(null);
    try {
      onChanged(await api.updateShiur(shiur.id, { visibility }));
      setMessage({ kind: "status", text: t.shiurVisibilitySaved });
    } catch {
      setMessage({ kind: "alert", text: t.shiurVisibilityFailed });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li data-own-shiur={shiur.id} data-visibility={shiur.visibility}>
      <HostLink to={`/social/s/${shiur.id}`}>
        <span dir="auto">{shiur.title}</span>
      </HostLink>{" "}
      <span className={styles.muted}>{meta(shiur)}</span>
      <div className={kit.field}>
        <label className={kit.label} htmlFor={id}>
          {t.shiurVisibilityLabel(shiur.title)}
        </label>
        <select
          id={id}
          className={kit.input}
          value={shiur.visibility}
          disabled={busy}
          onChange={(e) => void change(e.target.value as Shiur["visibility"])}
          data-shiur-visibility=""
        >
          {VISIBILITIES.map((v) => (
            <option key={v} value={v}>
              {t.shiurVisibility[v]}
            </option>
          ))}
        </select>
      </div>
      {message?.kind === "alert" ? (
        <p role="alert" className={styles.problem}>
          {message.text}
        </p>
      ) : (
        <p role="status" className={styles.muted}>
          {message?.text ?? ""}
        </p>
      )}
    </li>
  );
}
