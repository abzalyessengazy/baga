/**
 * BAĞA Memleket draft (the owner, 29 Nov 2026): sample lots for the prototype page. Invented for illustration and
 * stamped «образец» on the page; nothing here is a real lot, customer or observed price. Texts live in messages
 * (memleket.lots.<id>); this file holds only numbers and keys.
 */
export type MkCategory = "it" | "office" | "furniture" | "medical";
export type MkMethod = "tender" | "quotes" | "auction";
export type MkRegion = "almaty" | "astana" | "shymkent" | "karaganda";
export type MkStore = "kaspi" | "technodom" | "sulpak" | "halyk";

export interface MkLot {
  id: "l1" | "l2" | "l3" | "l4";
  no: string;
  category: MkCategory;
  method: MkMethod;
  region: MkRegion;
  qty: number;
  unit: "pcs" | "box";
  /** Whole lot, integer tenge. */
  budget: number;
  deadline: string; // YYYY-MM-DD
  match: number;
  reqs: number;
  risks: number;
  /** How far similar lots closed below their budget, %. */
  historyDrop: number;
  /** Which requirement (1-based) each suggestion does not prove; 0 = fits. */
  suggestions: { key: "s1" | "s2" | "s3"; store: MkStore; price: number; unmet: number }[];
}

export const MK_LOTS: MkLot[] = [
  {
    id: "l1", no: "ОБР-0000141", category: "it", method: "tender", region: "almaty", qty: 40, unit: "pcs",
    budget: 14_400_000, deadline: "2026-12-08", match: 92, reqs: 4, risks: 2, historyDrop: 11,
    suggestions: [
      { key: "s1", store: "kaspi", price: 329_990, unmet: 0 },
      { key: "s2", store: "technodom", price: 334_990, unmet: 0 },
      { key: "s3", store: "kaspi", price: 289_990, unmet: 2 },
    ],
  },
  {
    id: "l2", no: "ОБР-0000287", category: "office", method: "quotes", region: "astana", qty: 120, unit: "pcs",
    budget: 1_980_000, deadline: "2026-12-02", match: 78, reqs: 3, risks: 2, historyDrop: 18,
    suggestions: [
      { key: "s1", store: "kaspi", price: 12_900, unmet: 0 },
      { key: "s2", store: "sulpak", price: 13_490, unmet: 0 },
      { key: "s3", store: "kaspi", price: 4_990, unmet: 1 },
    ],
  },
  {
    id: "l3", no: "ОБР-0000352", category: "furniture", method: "tender", region: "shymkent", qty: 25, unit: "pcs",
    budget: 1_625_000, deadline: "2026-12-11", match: 64, reqs: 3, risks: 1, historyDrop: 9,
    suggestions: [
      { key: "s1", store: "kaspi", price: 54_900, unmet: 0 },
      { key: "s2", store: "halyk", price: 57_500, unmet: 0 },
      { key: "s3", store: "kaspi", price: 39_900, unmet: 1 },
    ],
  },
  {
    id: "l4", no: "ОБР-0000419", category: "medical", method: "quotes", region: "karaganda", qty: 60, unit: "pcs",
    budget: 1_260_000, deadline: "2026-12-04", match: 71, reqs: 3, risks: 1, historyDrop: 14,
    suggestions: [
      { key: "s1", store: "kaspi", price: 17_490, unmet: 0 },
      { key: "s2", store: "kaspi", price: 15_990, unmet: 0 },
      { key: "s3", store: "technodom", price: 11_990, unmet: 2 },
    ],
  },
];

/** The header's sample counts (stamped «образец» like everything else). */
export const MK_STATS = { new: 1_284, fit: 37, sum: 486_000_000, soon: 9 };
