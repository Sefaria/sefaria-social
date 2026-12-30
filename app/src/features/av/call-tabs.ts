// Is this person in the room's call in another tab of this browser (spec 115 AC-005)? LiveKit allows one connection per person,
// so joining from a second tab would end the call in the first. Tabs ask each other over a BroadcastChannel; a tab answers only
// for its own signed-in person. No answer in time, or a browser without the channel, means no.
import { z } from "zod";

export const CHANNEL = "social.call";
/** How long the other tabs have to answer. */
export const ANSWER_MS = 300;

const MessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ask"), id: z.string(), roomId: z.string(), viewer: z.string() }),
  z.object({ type: z.literal("here"), id: z.string() }),
]);
type Message = z.infer<typeof MessageSchema>;

export interface CallTabs {
  elsewhere(roomId: string): Promise<boolean>;
  dispose(): void;
}

/** `viewer`: who is signed in here (null: nobody). `inCall`: whether this tab is in, or connecting to, the room's call. */
export function createCallTabs(viewer: () => string | null, inCall: (roomId: string) => boolean): CallTabs {
  if (typeof BroadcastChannel === "undefined") return { elsewhere: async () => false, dispose: () => undefined };
  const channel = new BroadcastChannel(CHANNEL);
  const waiting = new Map<string, (here: boolean) => void>();
  const send = (m: Message) => channel.postMessage(m);
  channel.onmessage = (e: MessageEvent) => {
    const parsed = MessageSchema.safeParse(e.data);
    if (!parsed.success) return;
    const m = parsed.data;
    if (m.type === "here") waiting.get(m.id)?.(true);
    else if (m.viewer === viewer() && inCall(m.roomId)) send({ type: "here", id: m.id });
  };
  return {
    elsewhere(roomId) {
      const me = viewer();
      if (me === null) return Promise.resolve(false);
      const id = crypto.randomUUID();
      return new Promise<boolean>((resolve) => {
        const settle = (here: boolean) => {
          clearTimeout(timer);
          waiting.delete(id);
          resolve(here);
        };
        const timer = setTimeout(() => settle(false), ANSWER_MS);
        waiting.set(id, settle);
        send({ type: "ask", id, roomId, viewer: me });
      });
    },
    dispose() {
      channel.close();
      for (const settle of [...waiting.values()]) settle(false);
    },
  };
}
