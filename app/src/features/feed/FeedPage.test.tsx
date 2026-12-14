import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FeedPage } from "./FeedPage";

describe("Rooms feed", () => {
  // @feature HOST-000 Social page shows the surface name and contract version
  // @ac 000/AC-001
  it("identifies Rooms and keeps host diagnostics out of the feed", () => {
    const html = renderToStaticMarkup(<FeedPage />);
    expect(html).toContain("Sefaria Rooms");
    expect(html).toContain('data-contract="1.0"');
    expect(html).not.toContain("Surface:");
  });
});
