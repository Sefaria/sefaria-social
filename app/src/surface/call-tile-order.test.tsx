// @vitest-environment jsdom
// Spec 105: faces in the call window stay in place when someone starts speaking. The viewer comes first, then the others in
// the order the engine lists them (the order they arrived); nobody moves because they speak. Rendered with a fake controller
// (no media), so only the order is under test.
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "~/features/session/test-surface";
import type { CallController } from "~/features/av/call-controller";
import { CallWindowSize } from "~/features/av/CallWindow";
import type { CallParticipant } from "~/features/av/media";
import { Pill } from "~/features/av/Pill";
import { Tiles } from "~/features/av/Tiles";

const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
});

const person = (id: string, name: string, over: Partial<CallParticipant> = {}): CallParticipant => ({
  id,
  name,
  local: false,
  mic: true,
  camera: false,
  screen: false,
  speaking: false,
  ...over,
});
const ruth = (over: Partial<CallParticipant> = {}) => person("u:ruth", "Ruth", { local: true, ...over });
const dana = (over: Partial<CallParticipant> = {}) => person("u:dana", "Dana", over);
const avi = (over: Partial<CallParticipant> = {}) => person("u:avi", "Avi", over);
const eli = (over: Partial<CallParticipant> = {}) => person("u:eli", "Eli", over);
const noa = (over: Partial<CallParticipant> = {}) => person("u:noa", "Noa", over);

const controller = {
  media: () => null,
  role: () => "member",
  view: () => ({ kind: "joined" }),
  subscribe: () => () => undefined,
} as unknown as CallController;

async function tiles(participants: CallParticipant[]) {
  const view = await render(
    createElement(CallWindowSize.Provider, { value: "medium" }, createElement(Tiles, { controller, participants })),
  );
  teardown.push(view.unmount);
  const read = () => ({
    ids: [...view.el.querySelectorAll("[data-participant]")].map((n) => n.getAttribute("data-participant")),
    more: view.el.querySelector("[data-more-participants]")?.textContent ?? null,
    speaking: [...view.el.querySelectorAll("[data-participant][data-speaking=true]")].map((n) =>
      n.getAttribute("data-participant"),
    ),
  });
  return read();
}

const ORDER = ["u:ruth", "u:dana", "u:avi", "u:eli"];

describe("call tile order (spec 105)", () => {
  // @feature SESS-085 Faces in the call window stay in place when someone starts speaking
  // @ac 105/AC-001
  it("shows the viewer first, then the others in the order they are listed, while someone speaks", async () => {
    expect((await tiles([ruth(), dana(), avi(), eli({ speaking: true })])).ids).toEqual(ORDER);
  });

  // @ac 105/AC-002
  it("does not move a speaker, and rings them where they are", async () => {
    const r = await tiles([ruth(), dana(), avi(), eli({ speaking: true })]);
    expect(r.ids).toEqual(ORDER);
    expect(r.speaking).toEqual(["u:eli"]);
  });

  // @ac 105/AC-002
  it("keeps the order as speakers change", async () => {
    for (const who of ["u:avi", "u:eli", "u:dana"]) {
      const mark = (p: CallParticipant) => ({ ...p, speaking: p.id === who });
      const r = await tiles([ruth(), dana(), avi(), eli()].map(mark));
      expect(r.ids).toEqual(ORDER);
      expect(r.speaking).toEqual([who]);
    }
  });

  // @ac 105/AC-003
  it("puts a newcomer last (counted in +N when the window is full), and closes the gap when someone leaves", async () => {
    const joined = await tiles([ruth(), dana(), avi(), eli({ speaking: true }), noa()]);
    expect(joined.ids).toEqual(ORDER);
    expect(joined.more).toBe("+1");
    const left = await tiles([ruth(), dana(), eli({ speaking: true })]);
    expect(left.ids).toEqual(["u:ruth", "u:dana", "u:eli"]);
  });

  // @ac 105/AC-004
  it("puts someone who left and rejoined last", async () => {
    const r = await tiles([ruth(), avi(), eli({ speaking: true }), dana()]);
    expect(r.ids).toEqual(["u:ruth", "u:avi", "u:eli", "u:dana"]);
  });

  // @ac 105/AC-005
  it("keeps a speaker beyond the window's limit counted in +N", async () => {
    const r = await tiles([ruth(), dana(), avi(), eli(), noa({ speaking: true })]);
    expect(r.ids).toEqual(ORDER);
    expect(r.more).toBe("+1");
  });

  // @ac 105/AC-006
  it("keeps the same order in the pill", async () => {
    const participants = [ruth(), dana(), avi(), eli({ speaking: true })];
    const view = await render(createElement(Pill, { controller, participants, mic: true, onExpand: () => undefined }));
    teardown.push(view.unmount);
    const ids = [...view.el.querySelectorAll("[data-pill-participant]")].map((n) => n.getAttribute("data-pill-participant"));
    expect(ids).toEqual(ORDER);
  });
});
