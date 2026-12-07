// Spec 070: opening a text or an asset beside the text from Social, without ever loading a new page. Through the host's openBeside
// (contract 1.1; a reader with SHL-079 keeps a live room's context on it), else through navigate (a 1.0 reader), with the room's
// context while the person is in a room so the session goes on. In a room it is the person's own move: a follower who is away from
// the leader stops following (spec 048), a leader's move reaches those who follow them.
import { useCallback } from "react";
import type { SurfaceHost } from "@sefaria-social/host-contract";
import type { RoomController } from "~/features/session/controller";
import { useRoomController } from "~/features/session/use-room-session";
import { withCtx } from "~/lib/ctx";
import { useHost } from "./host-context";

/** The room the person is in (expanded or detached in its context), or null. */
function currentRoom(controller: Pick<RoomController, "view"> | null): string | null {
  const v = controller?.view();
  return v && (v.kind === "expanded" || v.kind === "detached") ? v.context.id : null;
}

/** Opens `href` (a reader address) beside the text from Social: never a page load. */
export function openFromSocial(
  host: SurfaceHost,
  controller: Pick<RoomController, "view" | "localMove"> | null,
  href: string,
): void {
  const room = currentRoom(controller);
  if (room) controller!.localMove();
  if (host.openBeside) host.openBeside(href);
  else host.navigate(room ? withCtx(href, { kind: "room", id: room }) : href);
}

/** `openFromSocial` for a component: null in standalone mode (no reader), where a plain link is followed. */
export function useOpenBeside(): ((href: string) => void) | null {
  const host = useHost();
  const { controller } = useRoomController();
  const open = useCallback((href: string) => host && openFromSocial(host, controller, href), [host, controller]);
  return host ? open : null;
}
