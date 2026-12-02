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
  it("places standalone Professional Liability in OTHER without claiming General Liability", async () => {
    const values = await certificateValues([eo]);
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
