import { describe, expect, it } from "vitest";
import { PRODUCTION_CSP } from "./csp.ts";

describe("PRODUCTION_CSP", () => {
  it("設計書2.2節の厳格CSPと完全一致する", () => {
    expect(PRODUCTION_CSP).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-src 'self'; object-src 'none'; form-action 'none'; base-uri 'self';",
    );
  });
});
