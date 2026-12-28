/**
 * Demo data for Churachandpur (Lamka). Shops and people are fictional.
 * Pincode-to-locality mapping and coordinates are approximate and must be
 * checked on the ground before launch (plan.md §15 "Not yet verified").
 */

export const PINCODES = [
  { pincode: "795006", locality: "New Lamka", lat: 24.3378, lng: 93.6911 },
  { pincode: "795128", locality: "Churachandpur", lat: 24.3333, lng: 93.6833 },
  { pincode: "795133", locality: "Kangvai", lat: 24.4194, lng: 93.7419 },
  { pincode: "795134", locality: "Thanlon", lat: 24.1003, lng: 93.4269 },
  { pincode: "795139", locality: "Singhat", lat: 24.0333, lng: 93.5667 },
] as const;

/**
 * `express`: inside Lamka town, so eligible for 1-hour delivery (phase1plan.md 9.12). All eight seeded localities are
 * in the town; the client still has to confirm the final list (plan.md section 13, question 20).
 */
export const LOCALITIES = [
  { name: "New Lamka", pincode: "795006", lat: 24.3378, lng: 93.6911, express: true },
  { name: "Bungmual", pincode: "795006", lat: 24.3462, lng: 93.6957, express: true },
  { name: "Pearsonmun", pincode: "795006", lat: 24.3301, lng: 93.6962, express: true },
  { name: "Mission Compound", pincode: "795006", lat: 24.3289, lng: 93.6874, express: true },
  { name: "Hiangtam Lamka", pincode: "795128", lat: 24.3248, lng: 93.6811, express: true },
  { name: "Zenhang Lamka", pincode: "795128", lat: 24.3392, lng: 93.6788, express: true },
  { name: "Tuibuong", pincode: "795128", lat: 24.3195, lng: 93.6734, express: true },
  { name: "Rengkai", pincode: "795128", lat: 24.3512, lng: 93.6702, express: true },
] as const;

export interface CategorySeed {
  slug: string;
  name: string;
  gstBps: number;
  returnDays: number;
  hsn?: string;
  legal?: boolean;
  isSecondHand?: boolean;
  children?: CategorySeed[];
}

export const CATEGORIES: CategorySeed[] = [
  {
    slug: "grocery", name: "Grocery & staples", gstBps: 500, returnDays: 0, legal: true,
    children: [
      { slug: "rice-grains", name: "Rice & grains", gstBps: 500, returnDays: 0, hsn: "1006", legal: true },
      { slug: "spices", name: "Spices & chillies", gstBps: 500, returnDays: 0, hsn: "0904", legal: true },
      { slug: "oils", name: "Oils & ghee", gstBps: 500, returnDays: 0, hsn: "1514", legal: true },
      { slug: "tea-honey", name: "Tea, honey & more", gstBps: 500, returnDays: 0, hsn: "0902", legal: true },
      { slug: "fruits-vegetables", name: "Fruits & vegetables", gstBps: 0, returnDays: 0, hsn: "0709" },
    ],
  },
  {
    slug: "local", name: "Made in Lamka", gstBps: 500, returnDays: 7,
    children: [
      { slug: "handloom", name: "Handloom & puan", gstBps: 500, returnDays: 7, hsn: "6214" },
      { slug: "bamboo-cane", name: "Bamboo & cane", gstBps: 1800, returnDays: 7, hsn: "4602" },
    ],
  },
  {
    slug: "fashion", name: "Fashion", gstBps: 500, returnDays: 7,
    children: [
      { slug: "men", name: "Men", gstBps: 500, returnDays: 7, hsn: "6205" },
      { slug: "women", name: "Women", gstBps: 500, returnDays: 7, hsn: "6206" },
      { slug: "footwear", name: "Footwear", gstBps: 500, returnDays: 7, hsn: "6404" },
      { slug: "bags", name: "Bags", gstBps: 1800, returnDays: 7, hsn: "4202" },
    ],
  },
  {
    slug: "electronics", name: "Electronics", gstBps: 1800, returnDays: 7,
    children: [
      { slug: "mobiles", name: "Mobiles & accessories", gstBps: 1800, returnDays: 7, hsn: "8517" },
      { slug: "audio", name: "Audio", gstBps: 1800, returnDays: 7, hsn: "8518" },
      { slug: "lighting", name: "Lighting & power", gstBps: 1800, returnDays: 7, hsn: "8539" },
    ],
  },
  {
    slug: "home", name: "Home & kitchen", gstBps: 1800, returnDays: 7,
    children: [
      { slug: "kitchen", name: "Kitchen", gstBps: 1800, returnDays: 7, hsn: "7323" },
      { slug: "furnishing", name: "Furnishing", gstBps: 1800, returnDays: 7, hsn: "6302" },
    ],
  },
  {
    slug: "beauty", name: "Beauty & care", gstBps: 1800, returnDays: 0, legal: true,
    children: [
      { slug: "skincare", name: "Skin care", gstBps: 1800, returnDays: 0, hsn: "3304", legal: true },
      { slug: "haircare", name: "Hair care", gstBps: 1800, returnDays: 0, hsn: "3305", legal: true },
      { slug: "bath", name: "Bath & body", gstBps: 1800, returnDays: 0, hsn: "3401", legal: true },
    ],
  },
  { slug: "stationery", name: "Books & stationery", gstBps: 1200, returnDays: 7, hsn: "4820" },
  {
    slug: "second-hand", name: "Second hand", gstBps: 0, returnDays: 0, isSecondHand: true,
    children: [
      { slug: "mobiles-electronics", name: "Mobiles & electronics", gstBps: 0, returnDays: 0, isSecondHand: true },
      { slug: "furniture", name: "Furniture", gstBps: 0, returnDays: 0, isSecondHand: true },
      { slug: "books", name: "Books", gstBps: 0, returnDays: 0, isSecondHand: true },
      { slug: "other", name: "Other", gstBps: 0, returnDays: 0, isSecondHand: true },
    ],
  },
];

export interface StoreSeed {
  key: string;
  name: string;
  owner: string;
  phone: string;
  locality: (typeof LOCALITIES)[number]["name"];
  tagline: string;
  story: string;
  since: number;
  radiusKm: number;
  feeRs: number;
  freeAboveRs: number | null;
  prepMin: number;
  gstin: string | null;
  businessType: "individual" | "proprietorship" | "partnership";
}

export const STORES: StoreSeed[] = [
  {
    key: "lalmuanpuii", name: "Lalmuanpuii Store", owner: "Lalmuanpuii", phone: "+919800000101", locality: "New Lamka",
    tagline: "Rice, dal and daily needs since 2009",
    story: "We started with one shelf of rice and tea. Most of our customers have been coming for over ten years. Order before noon and we deliver the same day in New Lamka.",
    since: 2009, radiusKm: 6, feeRs: 20, freeAboveRs: 499, prepMin: 25, gstin: "14ABCDE1234F1Z5", businessType: "proprietorship",
  },
  {
    key: "zuali-weaves", name: "Zuali Weaves", owner: "Hmangaihzuali", phone: "+919800000102", locality: "Bungmual",
    tagline: "Handwoven puan and shawls from our own looms",
    story: "Every puan is woven on a loin loom by four women in our family. A full puan takes eight to twelve days. We weave to order for weddings too.",
    since: 2016, radiusKm: 12, feeRs: 30, freeAboveRs: 1499, prepMin: 60, gstin: null, businessType: "individual",
  },
  {
    key: "thangboi-electronics", name: "Thangboi Electronics", owner: "Thangboi", phone: "+919800000103", locality: "Hiangtam Lamka",
    tagline: "Phones, chargers and repairs",
    story: "Mobile accessories, lights and small appliances. Every item is tested in the shop before it leaves. Seven-day replacement on all electronics.",
    since: 2014, radiusKm: 8, feeRs: 30, freeAboveRs: 999, prepMin: 30, gstin: "14FGHIJ5678K1Z2", businessType: "proprietorship",
  },
  {
    key: "vung-home", name: "Vung Home Needs", owner: "Vungzamang", phone: "+919800000104", locality: "Zenhang Lamka",
    tagline: "Steel, cookware and everything for the kitchen",
    story: "Pressure cookers, steel plates, bedsheets and household basics. We keep spare gaskets and handles for the cookers we sell.",
    since: 2011, radiusKm: 8, feeRs: 30, freeAboveRs: 799, prepMin: 40, gstin: "14KLMNO9012P1Z8", businessType: "proprietorship",
  },
  {
    key: "nianghoih-beauty", name: "Nianghoih Beauty Corner", owner: "Nianghoih", phone: "+919800000105", locality: "Pearsonmun",
    tagline: "Skin and hair care, carefully chosen",
    story: "Simple, gentle products we use ourselves. Ask us anything on call before you order.",
    since: 2019, radiusKm: 6, feeRs: 25, freeAboveRs: 599, prepMin: 30, gstin: null, businessType: "individual",
  },
  {
    key: "kap-footwear", name: "Kap Footwear & Fashion", owner: "Kaplianthang", phone: "+919800000106", locality: "Tuibuong",
    tagline: "Shoes, jackets and everyday clothes",
    story: "Footwear and clothing for the whole family. Free size exchange within seven days if the fit is wrong.",
    since: 2013, radiusKm: 10, feeRs: 30, freeAboveRs: 999, prepMin: 30, gstin: "14PQRST3456U1Z1", businessType: "proprietorship",
  },
  {
    key: "lamka-fresh", name: "Lamka Fresh Farm", owner: "Chingngaihlun", phone: "+919800000107", locality: "Rengkai",
    tagline: "Fruit and greens picked this morning",
    story: "From our farm and neighbours' farms around Rengkai. What we pick in the morning reaches you by evening.",
    since: 2021, radiusKm: 7, feeRs: 20, freeAboveRs: 299, prepMin: 20, gstin: null, businessType: "individual",
  },
  {
    key: "suanmung-books", name: "Suanmung Books & Stationery", owner: "Thangsuanmung", phone: "+919800000108", locality: "Mission Compound",
    tagline: "School supplies and books",
    story: "Notebooks, school bags and exam books. Lists for every school in town are at the counter.",
    since: 2005, radiusKm: 6, feeRs: 20, freeAboveRs: 499, prepMin: 30, gstin: "14UVWXY7890Z1Z4", businessType: "proprietorship",
  },
];

export interface VariantSeed {
  label?: Record<string, string>;
  mrp: number;
  price: number;
  stock: number;
  /** A higher price that applied 3 weeks ago — exercises the 30-day lowest price rule. */
  previousPrice?: number;
}

export interface ProductSeed {
  store: string;
  category: string;
  title: string;
  brand?: string;
  image: string;
  description: string;
  highlights: string[];
  origin?: string;
  legal?: { netQuantity?: string; manufacturer?: string; bestBefore?: string };
  attrs?: Record<string, string>;
  variants: VariantSeed[];
  rating?: [number, number];
  /** Made to order: days the seller needs before it can be delivered. */
  madeToOrderDays?: number;
  secondHand?: {
    condition: "like_new" | "good" | "fair" | "for_parts";
    conditionNote: string;
    priceWhenNew: number;
    hasBillAndBox: boolean;
  };
}

const loc = "Churachandpur, Manipur";

export const PRODUCTS: ProductSeed[] = [
  // Grocery — Lalmuanpuii Store
  { store: "lalmuanpuii", category: "grocery.rice-grains", title: "Hill sticky rice", brand: "Lamka Harvest", image: "rice", description: "Short-grain sticky rice grown in the Churachandpur hills. Cooks soft and slightly sweet.", highlights: ["Grown in Churachandpur district", "Hand-cleaned", "No polish"], legal: { netQuantity: "5 kg", manufacturer: `Lalmuanpuii Store, New Lamka, ${loc}`, bestBefore: "6 months from packing" }, variants: [{ label: { pack: "5 kg" }, mrp: 450, price: 410, stock: 40 }, { label: { pack: "10 kg" }, mrp: 880, price: 790, stock: 18 }], rating: [4.6, 38] },
  { store: "lalmuanpuii", category: "grocery.rice-grains", title: "Aromatic black rice", brand: "Lamka Harvest", image: "black-rice", description: "Aromatic black rice, rich in antioxidants. Traditional for kheer and festive meals.", highlights: ["Aromatic", "Whole grain", "Soak 2 hours before cooking"], legal: { netQuantity: "1 kg", manufacturer: `Lalmuanpuii Store, New Lamka, ${loc}`, bestBefore: "9 months from packing" }, variants: [{ label: { pack: "1 kg" }, mrp: 260, price: 220, stock: 30, previousPrice: 240 }], rating: [4.8, 21] },
  { store: "lalmuanpuii", category: "grocery.tea-honey", title: "Hill orthodox tea, loose leaf", brand: "Hill Leaf", image: "tea", description: "Whole-leaf orthodox tea with a bright, malty cup. Best without milk.", highlights: ["Whole leaf", "Brew 3–4 minutes"], legal: { netQuantity: "250 g", manufacturer: "Hill Leaf Growers Co-op, Manipur", bestBefore: "12 months" }, variants: [{ label: { pack: "250 g" }, mrp: 220, price: 199, stock: 50 }], rating: [4.4, 17] },
  { store: "lalmuanpuii", category: "grocery.tea-honey", title: "Wild forest honey", brand: "Lamka Harvest", image: "honey", description: "Raw honey from hill forests. It may crystallise in winter; warm the jar gently to soften.", highlights: ["Raw and unheated", "Glass jar"], legal: { netQuantity: "500 g", manufacturer: `Lalmuanpuii Store, New Lamka, ${loc}`, bestBefore: "18 months" }, variants: [{ label: { pack: "500 g" }, mrp: 450, price: 399, stock: 22 }], rating: [4.7, 29] },
  { store: "lalmuanpuii", category: "grocery.oils", title: "Cold-pressed mustard oil", brand: "Lamka Harvest", image: "mustard-oil", description: "Kachi ghani mustard oil with a strong, clean pungency.", highlights: ["Cold pressed", "Glass bottle"], legal: { netQuantity: "1 litre", manufacturer: "Barak Valley Oils, Silchar, Assam", bestBefore: "9 months" }, variants: [{ label: { pack: "1 L" }, mrp: 240, price: 215, stock: 35 }], rating: [4.3, 12] },
  { store: "lalmuanpuii", category: "grocery.spices", title: "Dried king chilli", image: "king-chilli", description: "Very hot, smoky dried chillies. Use one at a time.", highlights: ["Extremely hot", "Sun dried"], legal: { netQuantity: "50 g", manufacturer: `Lalmuanpuii Store, New Lamka, ${loc}`, bestBefore: "12 months" }, variants: [{ label: { pack: "50 g" }, mrp: 120, price: 99, stock: 60 }], rating: [4.9, 44] },
  { store: "lalmuanpuii", category: "grocery.spices", title: "Turmeric powder, Lakadong", image: "turmeric", description: "High-curcumin turmeric from Meghalaya, ground in small batches.", highlights: ["High curcumin", "No colour added"], legal: { netQuantity: "200 g", manufacturer: "Jaintia Hills Spice Growers, Meghalaya", bestBefore: "12 months" }, variants: [{ label: { pack: "200 g" }, mrp: 180, price: 160, stock: 40 }], rating: [4.5, 9] },
  { store: "lalmuanpuii", category: "grocery.spices", title: "Fresh ginger", image: "ginger", description: "Fibre-light ginger from local farms.", highlights: ["Local farms", "Picked this week"], variants: [{ label: { pack: "500 g" }, mrp: 70, price: 60, stock: 25 }], rating: [4.2, 6] },

  // Lamka Fresh Farm
  { store: "lamka-fresh", category: "grocery.fruits-vegetables", title: "Sweet pineapple", image: "pineapple", description: "Juicy hill pineapple. We pick it ripe, so eat within three days.", highlights: ["Picked ripe", "About 1–1.3 kg each"], variants: [{ label: { pack: "1 piece" }, mrp: 80, price: 65, stock: 30 }, { label: { pack: "3 pieces" }, mrp: 240, price: 180, stock: 10 }], rating: [4.7, 33] },
  { store: "lamka-fresh", category: "grocery.fruits-vegetables", title: "Hill oranges", image: "oranges", description: "Thin-skinned, sweet-sour oranges. In season November to February.", highlights: ["In season", "Thin skin"], variants: [{ label: { pack: "1 kg" }, mrp: 120, price: 99, stock: 40 }], rating: [4.6, 27] },
  { store: "lamka-fresh", category: "grocery.fruits-vegetables", title: "Mustard greens bundle", image: "greens", description: "Tender mustard leaves, good for stir-fry and soup.", highlights: ["Picked this morning", "About 500 g"], variants: [{ label: { pack: "1 bundle" }, mrp: 40, price: 30, stock: 50 }], rating: [4.4, 15] },

  // Zuali Weaves — handloom
  { store: "zuali-weaves", category: "local.handloom", title: "Handwoven puan, maroon and black", brand: "Zuali Weaves", image: "shawl", description: "Traditional wrap skirt woven on a loin loom with a geometric border. Each piece is slightly different.", highlights: ["Woven on a loin loom", "About 8–12 days to weave", "Cotton"], attrs: { material: "Cotton" }, variants: [{ label: { length: "Standard" }, mrp: 3200, price: 2800, stock: 4 }], rating: [4.9, 18], madeToOrderDays: 12 },
  { store: "zuali-weaves", category: "local.handloom", title: "Woven shawl, natural white", brand: "Zuali Weaves", image: "shawl", description: "Soft cotton shawl with a simple striped border. Warm enough for winter mornings.", highlights: ["Cotton", "2.2 m × 1 m"], attrs: { material: "Cotton" }, variants: [{ mrp: 1800, price: 1550, stock: 6, previousPrice: 1700 }], rating: [4.8, 11] },
  { store: "zuali-weaves", category: "local.handloom", title: "Handloom tote bag", brand: "Zuali Weaves", image: "woven-bag", description: "Strong woven tote with an inner pocket. Made from loom off-cuts, so no two are the same.", highlights: ["Inner pocket", "Fits a 14-inch laptop"], variants: [{ mrp: 750, price: 650, stock: 12 }], rating: [4.6, 14] },

  // Bamboo
  { store: "vung-home", category: "local.bamboo-cane", title: "Bamboo storage basket", image: "bamboo-basket", description: "Hand-split bamboo basket for vegetables, clothes or toys.", highlights: ["Handmade", "Medium: 35 cm wide"], origin: "India", variants: [{ label: { size: "Medium" }, mrp: 450, price: 380, stock: 10 }, { label: { size: "Large" }, mrp: 650, price: 560, stock: 6 }], rating: [4.5, 8] },

  // Electronics — Thangboi
  { store: "thangboi-electronics", category: "electronics.mobiles", title: "Smartphone, 6 GB RAM, 128 GB", brand: "Generic", image: "phone", description: "6.6-inch display, 5000 mAh battery, dual SIM. Tested in the shop before dispatch.", highlights: ["5000 mAh battery", "Dual SIM 4G", "1-year brand warranty"], origin: "India", variants: [{ label: { colour: "Black" }, mrp: 14999, price: 12499, stock: 5 }, { label: { colour: "Blue" }, mrp: 14999, price: 12499, stock: 3 }], rating: [4.3, 26] },
  { store: "thangboi-electronics", category: "electronics.mobiles", title: "Power bank, 20000 mAh", brand: "VoltMax", image: "powerbank", description: "Charges a phone about four times. Two USB outputs and fast charging.", highlights: ["20000 mAh", "Fast charging"], origin: "China", variants: [{ mrp: 1999, price: 1399, stock: 14 }], rating: [4.4, 41] },
  { store: "thangboi-electronics", category: "electronics.audio", title: "Wireless earbuds", brand: "VoltMax", image: "earbuds", description: "Bluetooth 5.3 earbuds with a charging case. Around 6 hours per charge.", highlights: ["Bluetooth 5.3", "About 24 hours with the case"], origin: "China", variants: [{ label: { colour: "White" }, mrp: 2499, price: 1299, stock: 20, previousPrice: 1499 }, { label: { colour: "Black" }, mrp: 2499, price: 1299, stock: 12 }], rating: [4.1, 57] },
  { store: "thangboi-electronics", category: "electronics.lighting", title: "LED bulb, 9 W, pack of 4", brand: "Brightline", image: "led-bulb", description: "Cool white B22 bulbs. Uses about one fifth the power of an old bulb.", highlights: ["9 W, cool white", "B22 fitting", "1-year replacement"], origin: "India", variants: [{ mrp: 499, price: 349, stock: 40 }], rating: [4.5, 63] },

  // Home — Vung
  { store: "vung-home", category: "home.kitchen", title: "Stainless steel pressure cooker", brand: "Kitchen Pro", image: "pressure-cooker", description: "Inner-lid steel cooker that works on gas and induction. We stock spare gaskets.", highlights: ["Gas and induction", "Spare gasket included"], origin: "India", variants: [{ label: { size: "3 L" }, mrp: 2450, price: 1999, stock: 8 }, { label: { size: "5 L" }, mrp: 2950, price: 2399, stock: 5 }], rating: [4.6, 22] },
  { store: "vung-home", category: "home.kitchen", title: "Electric kettle, 1.5 L", brand: "Kitchen Pro", image: "kettle", description: "Steel kettle that boils in about four minutes and switches off on its own.", highlights: ["Auto shut-off", "1500 W"], origin: "India", variants: [{ mrp: 1499, price: 999, stock: 15 }], rating: [4.4, 35] },
  { store: "vung-home", category: "home.kitchen", title: "Steel dinner set, 6 plates and tumblers", brand: "Kitchen Pro", image: "steel-utensils", description: "Heavy-gauge steel plates and tumblers for everyday use.", highlights: ["Food-grade steel", "12 pieces"], origin: "India", variants: [{ mrp: 1350, price: 1150, stock: 9 }], rating: [4.5, 12] },
  { store: "vung-home", category: "home.furnishing", title: "Cotton bedsheet with 2 pillow covers", image: "bedsheet", description: "Breathable cotton double bedsheet in a simple check.", highlights: ["Double bed", "100% cotton"], origin: "India", variants: [{ label: { colour: "Grey check" }, mrp: 1199, price: 849, stock: 11 }, { label: { colour: "Blue check" }, mrp: 1199, price: 849, stock: 7 }], rating: [4.3, 19] },
  { store: "vung-home", category: "home.furnishing", title: "Cushion cover, woven, set of 2", image: "cushion", description: "Woven cushion covers, 16 × 16 inches. Covers only.", highlights: ["16 × 16 inches", "Zip closure"], origin: "India", variants: [{ mrp: 599, price: 449, stock: 16 }], rating: [4.2, 7] },

  // Beauty — Nianghoih
  { store: "nianghoih-beauty", category: "beauty.skincare", title: "Daily moisturising cream", brand: "Nianghoih Naturals", image: "face-cream", description: "Light cream for dry winter skin. Fragrance free.", highlights: ["Fragrance free", "For all skin types"], origin: "India", legal: { netQuantity: "50 g", manufacturer: "Gentle Care Labs, Guwahati, Assam", bestBefore: "24 months from manufacture" }, variants: [{ mrp: 349, price: 299, stock: 20 }], rating: [4.4, 16] },
  { store: "nianghoih-beauty", category: "beauty.bath", title: "Handmade soap, set of 3", brand: "Nianghoih Naturals", image: "soap", description: "Cold-process soaps: turmeric, charcoal and plain.", highlights: ["Handmade", "3 × 100 g"], origin: "India", legal: { netQuantity: "300 g", manufacturer: "Nianghoih Beauty Corner, Pearsonmun", bestBefore: "12 months" }, variants: [{ mrp: 399, price: 330, stock: 18 }], rating: [4.7, 24] },
  { store: "nianghoih-beauty", category: "beauty.haircare", title: "Mild herbal shampoo", brand: "Nianghoih Naturals", image: "shampoo", description: "Sulphate-free shampoo for daily use.", highlights: ["Sulphate free"], origin: "India", legal: { netQuantity: "200 ml", manufacturer: "Gentle Care Labs, Guwahati, Assam", bestBefore: "24 months from manufacture" }, variants: [{ mrp: 299, price: 249, stock: 25 }], rating: [4.2, 10] },
  { store: "nianghoih-beauty", category: "beauty.skincare", title: "Tinted lip balm", brand: "Nianghoih Naturals", image: "lip-balm", description: "Moisturising balm with a light rose tint.", highlights: ["Shea butter", "Light tint"], origin: "India", legal: { netQuantity: "4.5 g", manufacturer: "Gentle Care Labs, Guwahati, Assam", bestBefore: "24 months from manufacture" }, variants: [{ label: { shade: "Rose" }, mrp: 199, price: 169, stock: 30 }, { label: { shade: "Berry" }, mrp: 199, price: 169, stock: 22 }], rating: [4.5, 31] },

  // Fashion — Kap
  { store: "kap-footwear", category: "fashion.footwear", title: "Everyday white sneakers", brand: "Kap", image: "sneakers", description: "Light canvas sneakers with a cushioned sole.", highlights: ["Canvas upper", "Cushioned sole"], origin: "India", variants: ["6", "7", "8", "9", "10"].map((s, i) => ({ label: { size: `UK ${s}` }, mrp: 1799, price: 1299, stock: 3 + i })), rating: [4.3, 48] },
  { store: "kap-footwear", category: "fashion.footwear", title: "Leather sandals", brand: "Kap", image: "sandals", description: "Genuine leather sandals with an adjustable strap.", highlights: ["Genuine leather", "Adjustable strap"], origin: "India", variants: ["7", "8", "9"].map((s) => ({ label: { size: `UK ${s}` }, mrp: 1499, price: 999, stock: 4 })), rating: [4.1, 13] },
  { store: "kap-footwear", category: "fashion.men", title: "Cotton kurta, regular fit", image: "kurta", description: "Breathable cotton kurta for everyday and church wear.", highlights: ["100% cotton", "Regular fit"], origin: "India", variants: ["S", "M", "L", "XL"].map((s) => ({ label: { size: s }, mrp: 1199, price: 899, stock: 6 })), rating: [4.2, 9] },
  { store: "kap-footwear", category: "fashion.men", title: "Denim jacket", image: "jacket", description: "Mid-blue denim jacket with a soft inner lining for winter.", highlights: ["Lined", "Mid-blue"], origin: "Bangladesh", variants: ["M", "L", "XL"].map((s) => ({ label: { size: s }, mrp: 2499, price: 1899, stock: 4, previousPrice: 2099 })), rating: [4.4, 20] },
  { store: "kap-footwear", category: "fashion.bags", title: "School backpack, 30 L", image: "backpack", description: "Water-resistant backpack with a padded laptop sleeve.", highlights: ["30 litres", "Padded straps"], origin: "India", variants: [{ label: { colour: "Navy" }, mrp: 1299, price: 899, stock: 10 }, { label: { colour: "Black" }, mrp: 1299, price: 899, stock: 8 }], rating: [4.5, 36] },

  // Stationery
  { store: "suanmung-books", category: "stationery", title: "Ruled notebooks, pack of 6", image: "notebook", description: "A4 long notebooks, 172 pages each. Used by most schools in town.", highlights: ["A4, 172 pages", "Pack of 6"], origin: "India", variants: [{ mrp: 420, price: 360, stock: 60 }], rating: [4.6, 52] },

  // Own store (platform-owned)
  { store: "toumun-bazaar", category: "home.kitchen", title: "NEIKart steel water bottle, 1 litre", brand: "NEIKart", image: "steel-utensils", description: "Our own-brand insulated steel bottle. Keeps water cool through the day.", highlights: ["Double-wall insulated", "1 litre", "Leak-proof cap"], origin: "India", variants: [{ mrp: 599, price: 449, stock: 50 }], rating: [4.8, 12] },

  // Second hand
  { store: "thangboi-electronics", category: "second-hand.mobiles-electronics", title: "Used smartphone, 4 GB RAM, 64 GB", image: "phone", description: "Owner-used phone, sold with original bill and box.", highlights: ["Minor scratch on back panel", "Battery health checked in-store"], origin: "India", variants: [{ mrp: 7000, price: 7000, stock: 1 }], rating: [4.0, 3], secondHand: { condition: "good", conditionNote: "Minor scratch on the back panel; screen is unmarked. Battery health checked in-store.", priceWhenNew: 11999, hasBillAndBox: true } },
  { store: "vung-home", category: "second-hand.furniture", title: "Used wooden study table", image: "study-table", description: "Solid wood study table, light use, no major damage.", highlights: ["Solid wood", "Minor wear on the legs"], origin: "India", variants: [{ mrp: 2200, price: 2200, stock: 1 }], rating: [4.2, 2], secondHand: { condition: "good", conditionNote: "Light scuffs on the legs from everyday use. Top surface is in good condition.", priceWhenNew: 4200, hasBillAndBox: false } },
  { store: "suanmung-books", category: "second-hand.books", title: "Used NCERT textbook set, class 10", image: "notebook", description: "Previous year's class 10 textbook set, all subjects.", highlights: ["Complete set", "Some pages have pencil notes"], origin: "India", variants: [{ mrp: 600, price: 600, stock: 1 }], rating: [4.5, 4], secondHand: { condition: "fair", conditionNote: "Some pencil notes and highlighting inside. Covers are intact.", priceWhenNew: 1450, hasBillAndBox: false } },
];

export const REVIEW_SNIPPETS = [
  { name: "Mary L.", rating: 5, body: "Delivered the same evening and packed well. Will order again." },
  { name: "Thangminlen", rating: 5, body: "Exactly as shown. The shop called to confirm the size first." },
  { name: "Esther N.", rating: 4, body: "Good quality for the price. Delivery took a day longer than shown." },
  { name: "Paominlal", rating: 5, body: "Very fresh. Much better than what we get at the market." },
  { name: "Grace V.", rating: 4, body: "Nice, but I wish there were more colours." },
];
