// Where the recording card goes (spec 108): the inline-start bottom corner, above or beside whatever is there.
import { describe, expect, it } from "vitest";
import { cardPlace } from "./card-place";

const DESKTOP = { left: 0, top: 64, right: 1280, bottom: 800 };
const PHONE = { left: 0, top: 56, right: 375, bottom: 667 };
const CARD = { width: 340, height: 120 };

describe("the recording card's place (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  it("is the bottom inline-start corner when nothing is there, mirrored in Hebrew", () => {
    expect(cardPlace(CARD, DESKTOP, [], "ltr")).toEqual({ left: 16, top: 664 });
    expect(cardPlace(CARD, DESKTOP, [], "rtl")).toEqual({ left: 924, top: 664 });
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  it("is above the room window, and above a call window over that", () => {
    const room = { left: 16, top: 500, width: 340, height: 284 };
    expect(cardPlace(CARD, DESKTOP, [room], "ltr")).toEqual({ left: 16, top: 372 });
    const call = { left: 16, top: 300, width: 320, height: 190 };
    expect(cardPlace(CARD, DESKTOP, [call, room], "ltr")).toEqual({ left: 16, top: 172 });
    expect(cardPlace(CARD, PHONE, [{ left: 19, top: 367, width: 340, height: 284 }], "rtl")).toEqual({ left: 19, top: 239 });
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  it("is at the other side when that column is full, and in its corner when there is no room anywhere", () => {
    const room = { left: 16, top: 184, width: 340, height: 600 };
    expect(cardPlace(CARD, DESKTOP, [room], "ltr")).toEqual({ left: 924, top: 664 });
    const everything = { left: 0, top: 56, width: 375, height: 611 };
    expect(cardPlace(CARD, PHONE, [everything], "ltr")).toEqual({ left: 16, top: 531 });
  });
});
