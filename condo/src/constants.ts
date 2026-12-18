import { AGENCY, AGENCY_FMT } from "../../shared/agency";

export const BRAND = "Condo Insurance Agency";
export const PHONE = AGENCY.phone;
export const PHONE_HREF = AGENCY_FMT.phoneHref;
export const EMAIL = AGENCY.email;
export const EMAIL_HREF = AGENCY_FMT.emailHref;
export const LEAD_EMAIL = AGENCY.leadEmail;
export const LEAD_EMAIL_HREF = AGENCY_FMT.leadEmailHref;
export const ADDRESS_LINE1 = AGENCY.addressLine1;
export const ADDRESS_LINE2 = AGENCY_FMT.addressLine2;
export const QUOTE_URL = "/quote/";
export const SOCIAL = {
  instagram: "https://www.instagram.com/hoainsuranceagency",
  facebook: "https://www.facebook.com/people/HOA-Insurance-Agency/61575377498498/",
  linkedin: "https://www.linkedin.com/company/hoa-insurance-agency",
};

export const NAV_LINKS = [
  { label: "Home", path: "/" },
  {
    label: "Coverage",
    children: [
      { label: "Condo Association Insurance", path: "/condo-insurance/" },
      { label: "Coverage Overview", path: "/what-we-do/" },
      { label: "Master Policy Review", path: "/master-policy-review/" },
      { label: "Board Resources", path: "/board-resources/" },
      { label: "Property Managers", path: "/property-managers/" },
      { label: "Unit Owners", path: "/unit-owners/" },
    ],
  },
  { label: "Why Choose Us", path: "/why-choose-us/" },
  {
    label: "Company",
    children: [
      { label: "About Us", path: "/about-us/" },
      { label: "Leadership", path: "/team/" },
      { label: "Carriers", path: "/carriers/" },
      { label: "Blog", path: "/blog/" },
    ],
  },
  { label: "Contact", path: "/contact/" },
];
