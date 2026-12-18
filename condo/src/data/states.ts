import { US_STATE_CATALOG, type USStateCode } from "../../../shared/usStates";
import { BRAND } from "../constants";
import { stateExamples } from "./stateExamples";

// Official department links from the NAIC directory and state sites.
// https://content.naic.org/state-insurance-departments
const regulators: Record<USStateCode, string> = {
  AK: "https://insurance.alaska.gov/",
  AL: "https://www.aldoi.gov/",
  AR: "https://insurance.arkansas.gov/",
  AZ: "https://difi.az.gov/",
  CA: "https://www.insurance.ca.gov/",
  CO: "https://doi.colorado.gov/",
  CT: "https://portal.ct.gov/cid",
  DC: "https://disb.dc.gov/",
  DE: "https://insurance.delaware.gov/",
  FL: "https://floir.gov/",
  GA: "https://oci.georgia.gov/",
  HI: "https://cca.hawaii.gov/ins/",
  IA: "https://iid.iowa.gov/",
  ID: "https://doi.idaho.gov/",
  IL: "https://idoi.illinois.gov/",
  IN: "https://www.in.gov/idoi/",
  KS: "https://www.insurance.kansas.gov/",
  KY: "https://insurance.ky.gov/",
  LA: "https://www.ldi.la.gov/",
  MA: "https://www.mass.gov/orgs/division-of-insurance",
  MD: "https://insurance.maryland.gov/",
  ME: "https://www.maine.gov/pfr/insurance/home",
  MI: "https://www.michigan.gov/difs",
  MN: "https://mn.gov/commerce/",
  MO: "https://dci.mo.gov/",
  MS: "https://www.mid.ms.gov/",
  MT: "https://csimt.gov/",
  NC: "https://www.ncdoi.gov/",
  ND: "https://www.insurance.nd.gov/",
  NE: "https://doi.nebraska.gov/",
  NH: "https://www.insurance.nh.gov/",
  NJ: "https://www.nj.gov/dobi/",
  NM: "https://www.osi.state.nm.us/",
  NV: "https://doi.nv.gov/contact-us/",
  NY: "https://www.dfs.ny.gov/",
  OH: "https://insurance.ohio.gov/home",
  OK: "https://www.oid.ok.gov/",
  OR: "https://dfr.oregon.gov/",
  PA: "https://www.pa.gov/agencies/insurance",
  RI: "https://dbr.ri.gov/insurance-overview",
  SC: "https://doi.sc.gov/",
  SD: "https://dlr.sd.gov/insurance",
  TN: "https://www.tn.gov/commerce/insurance-division.html",
  TX: "https://www.tdi.texas.gov/",
  UT: "https://insurance.utah.gov/",
  VA: "https://www.scc.virginia.gov/consumers/insurance/",
  VT: "https://dfr.vermont.gov/",
  WA: "https://www.insurance.wa.gov/",
  WI: "https://oci.wi.gov/",
  WV: "https://www.wvinsurance.gov/",
  WY: "https://doi.wyo.gov/",
};

// New guides stay out of the index until their condo-specific copy is reviewed.
const reviewed = new Set<USStateCode>();
export const states = [...US_STATE_CATALOG]
  .sort((a, b) => a.name.localeCompare(b.name))
  .map(({ name, code }) => {
    const location = code === "DC" ? "the District of Columbia" : name;
    const heroTitle = "Condo Insurance in " + location;
    return {
      abbr: code,
      name,
      location,
      slug: name.toLowerCase().replaceAll(" ", "-"),
      heroTitle,
      title: heroTitle + " | " + BRAND,
      description: "A guide for condo boards in " + location + ". Compare master policy limits, deductibles and unit owner responsibilities before renewal.",
      example: stateExamples[code],
      regulator: regulators[code],
      reviewed: reviewed.has(code),
    };
  });

export const reviewedStateSlugs = states.filter(state => state.reviewed).map(state => state.slug);
