export const SUNAAR_WHATSAPP_URL = "https://wa.me/917028970289";

export type SunaarStoreKey =
  | "chandigarh"
  | "manimajra"
  | "lajpat"
  | "rajouri"
  | "pitampura"
  | "jaipur"
  | "noida";

export type SunaarStore = {
  key: SunaarStoreKey;
  slug: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  timing: string;
  pincode: string;
  displayOrder: number;
  email?: string;
  directionsUrl: string;
};

export type StoreDirectoryResult = {
  stores: SunaarStore[];
  whatsappUrl: string;
  source: "upstream" | "last-known-good" | "fallback";
  version: number | null;
  publishedAt: string | null;
  refreshedAt: string | null;
};

export const SUNAAR_STORE_DEFINITIONS = [
  { key: "chandigarh", slug: "chandigarh-sector-22" },
  { key: "manimajra", slug: "manimajra" },
  { key: "lajpat", slug: "lajpat-nagar" },
  { key: "rajouri", slug: "rajouri-garden" },
  { key: "pitampura", slug: "pitampura" },
  { key: "jaipur", slug: "jaipur-c-scheme" },
  { key: "noida", slug: "noida-sector-18" },
] as const satisfies readonly { key: SunaarStoreKey; slug: string }[];

export function directionsForAddress(address: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

const fallbackRows = [
  {
    key: "chandigarh", name: "Chandigarh showroom", city: "Chandigarh",
    address: "Sector 22D, SCF 22, Jewellery Market", phone: "+91 86997-77022",
    timing: "10:30 AM to 8:15 PM", pincode: "160022", displayOrder: 0,
  },
  {
    key: "manimajra", name: "NAC Manimajra showroom", city: "Panchkula / Manimajra",
    address: "SCO 821, Sector 13, NAC, Manimajra, Chandigarh 160101", phone: "+91 90565-55022",
    timing: "10:30 AM to 8:15 PM", pincode: "160101", displayOrder: 1,
  },
  {
    key: "lajpat", name: "New Delhi Lajpat Nagar showroom", city: "New Delhi",
    address: "E 23 A Central Market, Lajpat Nagar-2, New Delhi 110024", phone: "+91 90569-04615",
    timing: "10:45 AM to 8:30 PM", pincode: "110024", displayOrder: 2,
  },
  {
    key: "rajouri", name: "New Delhi Rajouri Garden showroom", city: "New Delhi",
    address: "A-21, Block D, Opp. Metro Pillar 403, Vishal Enclave, New Delhi 110027", phone: "+91 9875929296",
    timing: "10:45 AM to 8:30 PM", pincode: "110027", displayOrder: 3,
  },
  {
    key: "pitampura", name: "New Delhi Pitampura showroom", city: "New Delhi",
    address: "35, Nishant Kunj, Metro Pillar 334, North EX, Pitampura, Delhi 110034", phone: "+91 90569-05222",
    timing: "10:45 AM to 8:30 PM", pincode: "110034", displayOrder: 4,
  },
  {
    key: "jaipur", name: "Jaipur showroom", city: "Jaipur",
    address: "Jaipuria Mansion, Plot No. A-1, Arvind Marg, Panch Batti, C Scheme, Ashok Nagar, Jaipur, Rajasthan 302001",
    phone: "+91 9875932144", timing: "11:00 AM to 8:30 PM", pincode: "302001", displayOrder: 5,
  },
  {
    key: "noida", name: "Wave One, Sector 18", city: "Noida",
    address: "Block G, GF, FF, SF, SCO/07, Wave One, Plot L2A, Sector 18, Noida, Uttar Pradesh 201301",
    phone: "+91 7028970289", timing: "11:00 AM to 8:30 PM", pincode: "201301", displayOrder: 6,
    email: "n18.sunaar@thestjgroup.com",
  },
] as const;

const definitionByKey = new Map(SUNAAR_STORE_DEFINITIONS.map((item) => [item.key, item]));

export const SUNAAR_V7_FALLBACK_STORES: SunaarStore[] = fallbackRows.map((row) => {
  const definition = definitionByKey.get(row.key);
  if (!definition) throw new Error(`Missing store definition for ${row.key}`);
  return {
    ...row,
    slug: definition.slug,
    directionsUrl: directionsForAddress(row.address),
  };
});

export function phoneHref(phone: string) {
  return `tel:+${phone.replace(/\D/gu, "")}`;
}

export function storeBySlug(slug: string, stores: readonly SunaarStore[]) {
  return stores.find((store) => store.slug === slug);
}
