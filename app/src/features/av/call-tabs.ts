// Is this person in the room's call in another tab of this browser (spec 115 AC-005)? LiveKit allows one connection per person,
// so joining from a second tab would end the call in the first. Tabs ask each other over a BroadcastChannel; a tab answers only
// for its own signed-in person. Of two tabs asking about the same call at once, the lower question id goes in: that tab
// answers the other, and the other gives way as soon as it hears the lower question. No answer in time, or a browser without the channel, means no.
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

/** `viewer`: who is signed in here (null: nobody). `inCall`: whether this tab is in the room's call, or on its way into it. */
export function createCallTabs(viewer: () => string | null, inCall: (roomId: string) => boolean): CallTabs {
  if (typeof BroadcastChannel === "undefined") return { elsewhere: async () => false, dispose: () => undefined };
  const channel = new BroadcastChannel(CHANNEL);
  let open = true;
  const waiting = new Map<string, { roomId: string; settle: (here: boolean) => void }>();
  const send = (m: Message) => channel.postMessage(m);
  channel.onmessage = (e: MessageEvent) => {
    const parsed = MessageSchema.safeParse(e.data);
    if (!parsed.success) return;
    const m = parsed.data;
    if (m.type === "here") waiting.get(m.id)?.settle(true);
    else if (m.viewer === viewer()) {
      const mine = [...waiting].filter(([, asked]) => asked.roomId === m.roomId);
      if (inCall(m.roomId) || mine.some(([id]) => id < m.id)) send({ type: "here", id: m.id });
      else for (const [, asked] of mine) asked.settle(true);
    }
  };
  return {
    elsewhere(roomId) {
      const me = viewer();
      if (me === null || !open) return Promise.resolve(false);
      const id = crypto.randomUUID();
      return new Promise<boolean>((resolve) => {
        const settle = (here: boolean) => {
          clearTimeout(timer);
          waiting.delete(id);
          resolve(here);
        };
        const timer = setTimeout(() => settle(false), ANSWER_MS);
        waiting.set(id, { roomId, settle });
        send({ type: "ask", id, roomId, viewer: me });
      });
    },
    dispose() {
      open = false;
      channel.close();
      for (const asked of [...waiting.values()]) asked.settle(false);
    },
  };
}
