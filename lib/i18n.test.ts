import { describe, expect, it } from "vitest";
import { PT, translate } from "./i18n";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("translate", () => {
  it("fills placeholders in either language", () => {
    expect(translate(false, "Implement in {count} repositories", { count: 3 })).toBe("Implement in 3 repositories");
    expect(translate(true, "Implement in {count} repositories", { count: 3 })).toBe("Implementar em 3 repositórios");
  });

  it("falls back to the English text when a translation is missing", () => {
    expect(translate(true, "Not translated yet")).toBe("Not translated yet");
  });

  it("keeps every placeholder in every Portuguese text", () => {
    for (const [english, portuguese] of Object.entries(PT)) {
      expect(placeholders(portuguese), english).toEqual(placeholders(english));
    }
  });
});
