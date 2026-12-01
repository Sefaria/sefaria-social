// Spec 066 AC-006: a post whose text ends with a question mark is a question. The module loads through import.meta.glob, so on
// a base without it the first assertion fails.
import { describe, expect, it } from "vitest";
import type * as QuestionModule from "./question";

const questionModules = import.meta.glob<typeof QuestionModule>("./question.ts");

describe("isQuestion (spec 066)", () => {
  // @feature FEED-079 Social wears the Sefaria Labs brand — a visual preview
  // @ac 066/AC-006
  it("is true for text ending with a question mark, after closing quotes and spaces, and false otherwise", async () => {
    expect(questionModules["./question.ts"], "question.ts exists").toBeDefined();
    const { isQuestion } = await questionModules["./question.ts"]!();
    const cases = [
      "why does it say vayishlach yaakov?",
      "Who wrote this?  ",
      'He asked, "where are you?"',
      "למה כתוב וישלח?",
      "Today's daf: Berakhot 2a.",
      "Is this a question? No.",
      "",
    ];
    expect(cases.map(isQuestion)).toEqual([true, true, true, true, false, false, false]);
  });
});
