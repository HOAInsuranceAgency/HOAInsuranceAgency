import { beforeEach, describe, expect, it, vi } from "vitest";
import { fillAcord25 } from "./acord25";
import { fillTemplate } from "./acordPdf";
import type { Account, Carrier, Certificate, Policy } from "./client";

vi.mock("./acordPdf", () => ({ fillTemplate: vi.fn() }));

const account = { id: "brokerage", name: "Example Realty LLC" } as Account;
const carriers = [{ id: "carrier", name: "Example Specialty Insurance" }] as Carrier[];
const eo = {
  id: "eo", carrierId: "carrier", lines: ["Professional Liability"],
  policyNumber: "EO-123", effectiveDate: "2026-12-02", expirationDate: "2028-12-02",
  glClaimsMade: true,
} as Policy;
const gl = {
  ...eo, id: "gl", lines: ["General Liability"], policyNumber: "GL-456",
  glEachOccurrence: 1000000, glGeneralAggregate: 2000000, glClaimsMade: false,
} as Policy;
const property = { ...eo, id: "property", lines: ["Commercial Property"], policyNumber: "PROP-789" } as Policy;

async function certificateValues(policies: Policy[], insurerRecords = carriers) {
  const cert = { holderName: "Evidence of insurance only", policyIds: policies.map(p => p.id) } as Certificate;
  await fillAcord25(account, cert, policies, insurerRecords);
  return vi.mocked(fillTemplate).mock.calls[0][1];
}

beforeEach(() => vi.mocked(fillTemplate).mockClear());

describe("ACORD 25 coverage classification", () => {
  it("marks the existing GL and umbrella checkboxes for the selected policy rows", async () => {
    const umbrella = { ...eo, id: "umb", lines: ["Umbrella"], policyNumber: "UMB-202" } as Policy;
    const values = await certificateValues([gl, umbrella]);
    expect(values.glCoverage).toEqual({ candidates: ["GeneralLiability_CoverageIndicator_A"], value: "x" });
    expect(values.umbCoverage).toEqual({ candidates: ["Policy_PolicyType_UmbrellaIndicator_A"], value: "x" });
  });

  it("places standalone Professional Liability in OTHER without claiming General Liability", async () => {
    const values = await certificateValues([eo]);
    expect(values).not.toHaveProperty("glCoverage");
    expect(values).not.toHaveProperty("umbCoverage");
    expect(values).not.toHaveProperty("glPolicyNumber");
    expect(values).not.toHaveProperty("glInsurerLetter");
    expect(values).not.toHaveProperty("glClaimsMade");
    expect(values.otherPolicyDescription.value).toBe("Professional Liability");
    expect(values.otherPolicyNumber.value).toBe("EO-123");
    expect(values.otherInsurerLetter.value).toBe("A");
    expect(values.otherEffective.value).toBe("12/2/2026");
    expect(values.otherExpiration.value).toBe("12/2/2028");
  });

  it.each([[eo, gl], [gl, eo]])("keeps General Liability and Professional Liability in their own rows regardless of policy order", async (first, second) => {
    const values = await certificateValues([first, second]);
    expect(values.glPolicyNumber.value).toBe("GL-456");
    expect(values.glEachOccurrence.value).toBe("1,000,000");
    expect(values.glGeneralAggregate.value).toBe("2,000,000");
    expect(values.glOccurrence.value).toBe("x");
    expect(values.otherPolicyDescription.value).toBe("Professional Liability");
    expect(values.otherPolicyNumber.value).toBe("EO-123");
  });

  it.each([[eo, property], [property, eo]])("rejects multiple selected OTHER policies rather than silently dropping coverage", async (first, second) => {
    await expect(certificateValues([first, second])).rejects.toThrow("Choose one OTHER policy per certificate");
    expect(fillTemplate).not.toHaveBeenCalled();
  });

  it("ignores an OTHER policy that was not selected for this certificate", async () => {
    await fillAcord25(account, { holderName: "Evidence of insurance only", policyIds: [eo.id] } as Certificate, [property, eo], carriers);
    expect(vi.mocked(fillTemplate).mock.calls[0][1].otherPolicyNumber.value).toBe("EO-123");
  });
});

describe("ACORD 25 insurer identifiers", () => {
  it("prints the policy's legal issuing company instead of the carrier brand", async () => {
    const values = await certificateValues([{ ...eo, issuingCompanyName: "Example Casualty and Surety Company" }]);
    expect(values.insurerA.value).toBe("Example Casualty and Surety Company");
    expect(values.otherInsurerLetter.value).toBe("A");
    expect(carriers[0].name).toBe("Example Specialty Insurance");
  });

  it("uses the issuing company's NAIC code instead of the carrier's", async () => {
    const values = await certificateValues([{ ...eo, issuingCompanyName: "Example Casualty", issuingCompanyNaicCode: " 01234 " }], [{ ...carriers[0], naicCode: "56789" }]);
    expect(values.insurerANaic.value).toBe("01234");
  });

  it.each([undefined, "bad-code", "1234", "123456"])("does not copy the carrier NAIC when the policy issuer code is %s", async (issuingCompanyNaicCode) => {
    const values = await certificateValues([{ ...eo, issuingCompanyName: "Example Casualty", issuingCompanyNaicCode }], [{ ...carriers[0], naicCode: "56789" }]);
    expect(values).not.toHaveProperty("insurerANaic");
  });

  it("falls back to the carrier when the policy has no legal issuer name", async () => {
    const values = await certificateValues([{ ...eo, issuingCompanyName: "  ", issuingCompanyNaicCode: "01234" }], [{ ...carriers[0], naicCode: "56789" }]);
    expect(values.insurerA.value).toBe("Example Specialty Insurance");
    expect(values.insurerANaic.value).toBe("56789");
  });

  it("can identify a reviewed legal issuer even without a carrier record", async () => {
    const values = await certificateValues([{ ...eo, carrierId: null, issuingCompanyName: "Example Casualty", issuingCompanyNaicCode: "01234" }], []);
    expect(values.insurerA.value).toBe("Example Casualty");
    expect(values.insurerANaic.value).toBe("01234");
    expect(values.otherInsurerLetter.value).toBe("A");
  });

  it("assigns separate insurer letters to different companies under one carrier", async () => {
    const values = await certificateValues([
      { ...gl, issuingCompanyName: "Example Property and Casualty" },
      { ...eo, id: "umbrella", lines: ["Umbrella"], issuingCompanyName: "Example Indemnity" },
      { ...eo, id: "wc", lines: ["Workers Comp"], issuingCompanyName: "Example Workers Insurance" },
      { ...eo, issuingCompanyName: "Example Casualty and Surety" },
    ]);
    expect(values.insurerA.value).toBe("Example Property and Casualty");
    expect(values.insurerB.value).toBe("Example Indemnity");
    expect(values.insurerC.value).toBe("Example Workers Insurance");
    expect(values.insurerD.value).toBe("Example Casualty and Surety");
    expect(values.glInsurerLetter.value).toBe("A");
    expect(values.umbInsurerLetter.value).toBe("B");
    expect(values.wcInsurerLetter.value).toBe("C");
    expect(values.otherInsurerLetter.value).toBe("D");
  });

  it("shares one insurer letter for the same company and NAIC", async () => {
    const issuer = { issuingCompanyName: " Example Casualty ", issuingCompanyNaicCode: "01234" };
    const values = await certificateValues([{ ...eo, ...issuer }, { ...gl, ...issuer }]);
    expect(values.insurerA.value).toBe("Example Casualty");
    expect(values).not.toHaveProperty("insurerB");
    expect(values.glInsurerLetter.value).toBe("A");
    expect(values.otherInsurerLetter.value).toBe("A");
  });

  it("shares a legal issuer across different carrier appointments", async () => {
    const issuer = { issuingCompanyName: "Example Casualty", issuingCompanyNaicCode: "01234" };
    const values = await certificateValues([{ ...eo, ...issuer }, { ...gl, carrierId: "another-appointment", ...issuer }]);
    expect(values.insurerA.value).toBe("Example Casualty");
    expect(values).not.toHaveProperty("insurerB");
    expect(values.glInsurerLetter.value).toBe("A");
    expect(values.otherInsurerLetter.value).toBe("A");
  });

  it("does not include a legal issuer from an unselected policy", async () => {
    await fillAcord25(account, { holderName: "Evidence of insurance only", policyIds: [eo.id] } as Certificate,
      [eo, { ...gl, issuingCompanyName: "Unselected Insurance Company" }], carriers);
    const values = vi.mocked(fillTemplate).mock.calls[0][1];
    expect(values.insurerA.value).toBe("Example Specialty Insurance");
    expect(values).not.toHaveProperty("insurerB");
  });

  it.each(["0DXC36", "1234", "123456", ""])("omits invalid NAIC company code %s", async (naicCode) => {
    const values = await certificateValues([eo], [{ ...carriers[0], naicCode }]);
    expect(values).not.toHaveProperty("insurerANaic");
    expect(values.insurerA.value).toBe("Example Specialty Insurance");
  });

  it("preserves a valid five-digit NAIC company code", async () => {
    const values = await certificateValues([eo], [{ ...carriers[0], naicCode: " 01234 " }]);
    expect(values.insurerANaic.value).toBe("01234");
  });
});
