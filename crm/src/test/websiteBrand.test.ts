import { describe, expect, it } from "vitest";
import { websiteBrand, websiteFormLabel } from "../../../shared/leadSource";

describe("website intake identity", () => {
  it.each([
    ["website-condo-review", "ProtectMyCondo", "Condo association review"],
    ["website-condo-owner", "ProtectMyCondo", "Condo unit owner form"],
    ["website-quote", "ProtectMyHOA", "Quote form"],
    ["website-contact", "ProtectMyHOA", "Contact form"],
    ["website-coverage-calculator", "ProtectMyHOA", "Coverage calculator"],
    ["website-blog", "ProtectMyHOA", "Blog insurance review"],
    ["website-blog-briefing", "ProtectMyHOA", "Board briefing signup"],
    ["website-assessment:New Hampshire", "ProtectMyHOA", "Instant assessment"],
    ["website-ho6:willow-condominium", "ProtectMyHOA", "Association / HO-6 form"],
  ])("maps %s to its own brand and form", (source, brand, form) => {
    expect(websiteBrand(source)).toBe(brand);
    expect(websiteFormLabel(source)).toBe(form);
  });

  it.each([null, undefined, "", "website", "website-condo", "website-condo-owner:unknown", "website-condo-review-extra",
    "website-ho6:", "website-assessment:", "website-other", "CONDO", "ORGANIC_WEBSITE", "PHONE", "manual"])(
    "leaves the brand unset for %s", source => {
      expect(websiteBrand(source)).toBeNull();
      expect(websiteFormLabel(source)).toBe("Not recorded");
    },
  );
});
