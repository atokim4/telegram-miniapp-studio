import { describe, expect, it } from "vitest";
import {
  parseAttributionChannel,
  parseInitialStudioUrlState,
  resolveAttribution,
  syncStudioQueryString,
} from "../src/attribution/router.ts";
import { exportBlueprintCodeFiles } from "../src/codegen/aiogram-exporter.ts";

describe("ToS-Safe Marketplace Attribution Router & aiogram 3 Code Exporter", () => {
  it("isolates ?via=pph strictly to PeoplePerHour offers without cross-marketplace or off-platform links", () => {
    const pph = resolveAttribution("?via=pph&blueprint=booking");
    expect(pph.channel).toBe("pph");
    expect(pph.showExternalCodeLinks).toBe(false);
    expect(pph.offers.every((o) => o.url.startsWith("https://www.peopleperhour.com/"))).toBe(true);
    expect(JSON.stringify(pph)).not.toMatch(/upwork\.com|contra\.com|gumroad\.com|t\.me\/|mailto:/i);
  });

  it("isolates ?via=contra strictly to Contra services and profile", () => {
    const contra = resolveAttribution("?via=contra");
    expect(contra.channel).toBe("contra");
    expect(contra.showExternalCodeLinks).toBe(false);
    expect(contra.offers.every((o) => o.url.startsWith("https://contra.com/"))).toBe(true);
    expect(JSON.stringify(contra)).not.toMatch(/upwork\.com|peopleperhour\.com|gumroad\.com|t\.me\/|mailto:/i);
  });

  it("isolates ?via=upwork strictly to Upwork profile and Project Catalog", () => {
    const uw = resolveAttribution("?via=upwork");
    expect(uw.channel).toBe("upwork");
    expect(uw.showExternalCodeLinks).toBe(false);
    expect(uw.offers.every((o) => o.url.startsWith("https://www.upwork.com/"))).toBe(true);
    expect(JSON.stringify(uw)).not.toMatch(/contra\.com|peopleperhour\.com|gumroad\.com|t\.me\/|mailto:/i);
  });

  it("preserves ?via= attribution when updating ?blueprint= and ?tab= query parameters", () => {
    expect(parseAttributionChannel("?via=peopleperhour")).toBe("pph");
    expect(parseAttributionChannel("?via=uw")).toBe("upwork");

    const init = parseInitialStudioUrlState("?via=contra&blueprint=support&tab=security");
    expect(init).toEqual({ channel: "contra", blueprint: "support", tab: "security" });

    const next = syncStudioQueryString("?via=pph&blueprint=shop", {
      blueprint: "booking",
      tab: "security",
    });
    expect(next).toContain("via=pph");
    expect(next).toContain("blueprint=booking");
    expect(next).toContain("tab=security");
  });

  it("exports valid Python 3.12 aiogram 3 handlers, WebAppData HMAC verifier, and Postgres 18 DDL for all 3 blueprints", () => {
    for (const bp of ["shop", "booking", "support"] as const) {
      const files = exportBlueprintCodeFiles(bp);
      expect(files).toHaveLength(3);
      expect(files[0]?.filename).toBe("security_initdata.py");
      expect(files[0]?.content).toContain('hmac.new(b"WebAppData"');
      expect(files[0]?.content).toContain("hmac.compare_digest");
      expect(files[1]?.content).toContain("StatesGroup");
      expect(files[2]?.language).toBe("sql");
    }
  });
});
