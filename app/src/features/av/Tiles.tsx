import { useContext, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useStrings } from "~/features/shell/use-strings";
import type { CallController } from "./call-controller";
import { setFacesVisible, setTilesVisible } from "./video-visibility";
import type { CallParticipant, TrackSource } from "./media";
import { useCallWindowSize } from "./CallWindow";
import { EnlargeIcon, MicIcon, initialsOf } from "./icons";
import { ScreenStageContext } from "./screen-stage-context";
import { TileMenu } from "./TileMenu";
import { registerTileVideo } from "./tile-registry";
import type { SizeName } from "./window-geometry";
import styles from "./av.module.css";

/** The metadata parser keeps only https photos; the tile checks again before it hands an address to an <img> (as ui/Avatar does). */
const photoUrl = z
  .string()
  .url()
  .refine((u) => u.startsWith("https://"));

/**
 * A participant's Sefaria photo over their initials (spec 106), drawn by the same rule as ui/Avatar: decorative, lazy, no
 * credentials or referrer, and removed when it fails so the initials underneath remain. It fills its parent, so nothing shifts.
 */
export function ParticipantPhoto({ picture, className }: { picture?: string | null; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (typeof picture !== "string" || !photoUrl.safeParse(picture).success || failed === picture) return null;
  return (
    <img
      className={className}
      src={picture}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(picture)}
    />
  );
}

export function Video({
  controller,
  participantId,
  source,
  label,
  fit = "cover",
  mirror = false,
}: {
  controller: CallController;
  participantId: string;
  source: TrackSource;
  label: string;
  /** `contain` keeps a whole screen share in view, whatever the box (the enlarged dialog). */
  fit?: "cover" | "contain";
  /** Spec 104: the learner's own camera is drawn as a mirror; nothing else is (what is published and recorded is untouched). */
  mirror?: boolean;
}) {
  const el = useRef<HTMLVideoElement>(null);
  // The track can arrive after the tile shows (a camera is on before its track is subscribed): try again on every change.
  useEffect(() => {
    const media = controller.media();
    const video = el.current;
    if (!media || !video) return;
    let detach: (() => void) | null = null;
    const tryAttach = () => {
      if (!detach) detach = media.attach(participantId, source, video);
    };
    tryAttach();
    const off = media.subscribe(tryAttach);
    return () => {
      off();
      detach?.();
    };
  }, [controller, participantId, source]);
  // The recorder's compositor draws camera tiles from the registry (spec 041).
  useEffect(() => {
    const video = el.current;
    if (source !== "camera" || !video) return;
    return registerTileVideo(participantId, video);
  }, [participantId, source]);
  return (
    <video
      ref={el}
      className={[styles.video, fit === "contain" && styles.videoContain, mirror && styles.videoMirror].filter(Boolean).join(" ")}
      data-mirror={mirror ? "" : undefined}
      aria-label={label}
      autoPlay
      muted
      playsInline
    />
  );
}

/** How many tiles each window size holds (spec 035 AC-003); the rest show as "+N". */
export const TILE_LIMIT: Record<SizeName | "strip", number> = { pill: 0, small: 4, medium: 4, large: 9, custom: 4, strip: 1 };

/** How many faces show over an enlarged screen (spec 110 AC-003), whatever the call window's size. */
const FACES_LIMIT = 4;

/** The phone strip's one tile: whoever is speaking, else the first other person, else the viewer (spec 037). */
export function speakerFirst(participants: CallParticipant[]): CallParticipant[] {
  const rank = (p: CallParticipant) => (!p.local && p.speaking ? 0 : !p.local ? 1 : 2);
  return participants
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
    .map(({ p }) => p);
}

/**
 * The viewer first, then everyone else in the order the engine lists them (the order they arrived). Speaking ranks nothing, so
 * a face never moves when someone starts or stops talking (spec 105); the ring marks the speaker where they are.
 */
export function tileOrder(participants: CallParticipant[]): CallParticipant[] {
  return [...participants.filter((p) => p.local), ...participants.filter((p) => !p.local)];
}

/**
 * The call's tiles (spec 034 AC-006): one per participant, with their camera when it is on, their name, a muted mark and a
 * speaking ring; screen shares get their own tile. Audio plays through the engine's hidden elements, not here. The window's
 * size decides how many tiles show (spec 035); only participants with a tile receive video (AC-011), and audio is untouched.
 *
 * With `faces` they are the faces shown over an enlarged screen (spec 110): the same tiles, at most four, without the shared
 * screens and without what the call window's tiles offer (Enlarge, follow, the owner's menu).
 */
export function Tiles({
  controller,
  participants,
  onPick,
  faces = false,
}: {
  controller: CallController;
  participants: CallParticipant[];
  /** Spec 048 AC-007: the viewer clicked another person's tile (to follow them in the room). */
  onPick?: (participantId: string) => void;
  /** Spec 110: draw the faces over the enlarged screen, which ask for their own video beside the window's tiles. */
  faces?: boolean;
}) {
  const t = useStrings();
  const stage = useContext(ScreenStageContext);
  const size = useCallWindowSize();
  const ordered = size === "strip" && !faces ? speakerFirst(participants) : tileOrder(participants);
  const shown = ordered.slice(0, faces ? FACES_LIMIT : TILE_LIMIT[size]);
  const more = ordered.length - shown.length;
  const visibleKey = shown
    .filter((p) => !p.local)
    .map((p) => p.id)
    .join(",");
  useEffect(() => {
    const media = controller.media();
    if (!media) return;
    const setVisible = faces ? setFacesVisible : setTilesVisible;
    setVisible(media, visibleKey ? visibleKey.split(",") : []);
    return () => setVisible(media, []);
  }, [controller, visibleKey, faces]);
  const screens = faces ? [] : shown.filter((p) => p.screen);
  return (
    <ul className={styles.tiles}>
      {screens.map((p) => (
        <li key={`${p.id}:screen`} data-participant-screen={p.id} className={styles.tile}>
          <Video controller={controller} participantId={p.id} source="screen" label={t.screenOf(p.name || t.someone)} />
          {stage && (
            <button
              type="button"
              className={styles.tileEnlarge}
              data-action="enlarge-screen"
              aria-label={t.enlargeScreen(p.name || t.someone)}
              title={t.enlargeScreen(p.name || t.someone)}
              onClick={(e) => stage.enlarge(p.id, e.currentTarget)}
            >
              <EnlargeIcon />
            </button>
          )}
        </li>
      ))}
      {shown.map((p) => (
        <li
          key={p.id}
          data-participant={p.id}
          data-speaking={p.speaking}
          data-camera={p.camera || undefined}
          className={`${styles.tile} ${p.speaking ? styles.speaking : ""}`}
        >
          {p.camera ? (
            <Video controller={controller} participantId={p.id} source="camera" label={p.name || t.someone} mirror={p.local} />
          ) : (
            <span className={styles.initials} aria-hidden="true" data-initials="">
              {initialsOf(p.name || t.someone)}
              <ParticipantPhoto picture={p.picture} className={styles.initialsPhoto} />
            </span>
          )}
          {onPick && !faces && !p.local && (
            <button
              type="button"
              className={styles.tilePick}
              data-action="follow-tile"
              aria-label={t.followName(p.name || t.someone)}
              title={t.followName(p.name || t.someone)}
              onClick={() => onPick(p.id)}
            />
          )}
          <span className={styles.name}>
            {!p.mic && (
              <span className={styles.mutedIcon}>
                <MicIcon off />
              </span>
            )}
            <bdi dir="auto">{p.name || t.someone}</bdi>
            {p.local && <> ({t.you})</>}
            {!p.mic && <span className={styles.muted}> · {t.muted}</span>}
          </span>
          {!faces && <TileMenu controller={controller} participant={p} />}
        </li>
      ))}
      {more > 0 && (
        <li data-more-participants="" className={`${styles.tile} ${styles.moreTile}`}>
          {t.moreParticipants(more)}
        </li>
      )}
    </ul>
  );
}
