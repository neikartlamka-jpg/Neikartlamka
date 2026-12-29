/**
 * Demo catalogue for the live site, at the client's request (29 Dec 2026): one shop, "NEIKart Demo Shop", with two
 * products in every category section, each with at least two photos and two reviews (by Ankur and Santosh, the
 * developers). Every product says it is a demo, the shop is run by the NEIKart team (no real payouts), and nothing
 * here touches real shops, orders or customers.
 *
 *   pnpm --filter @toumun/db demo-catalog            add it (safe to run again: an existing demo shop is left alone)
 *   pnpm --filter @toumun/db demo-catalog -- --remove   hide the demo shop and its products again
 *
 * Photos: the media keys under demo/ and categories/ are photos used under the Unsplash and Pexels licences
 * (apps/api/.media/CREDITS.md, photo-credits.json); each product's second photo is a close-up crop of its first,
 * made by scripts/demo-photos.mjs and stored under demo-detail/.
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import { CONTACT } from "@toumun/domain";
import { rupees } from "@toumun/utils/money";
import { slugify } from "@toumun/utils/text";
import { createDb } from "../index";
import * as s from "../schema/index";

const SHOP_NAME = "NEIKart Demo Shop";
const SHOP_SLUG = "neikart-demo-shop";
const OWNER_EMAIL = "demo-shop@demo.neikart.invalid";
const REVIEWERS = [
  { name: "Ankur", email: "ankur@demo.neikart.invalid" },
  { name: "Santosh", email: "santosh@demo.neikart.invalid" },
] as const;
const DEMO_NOTE = "Demo product: listed by the NEIKart team to show how shopping on NEIKart works.";

interface DemoVariant {
  label?: Record<string, string>;
  mrp: number;
  price: number;
}
interface DemoProduct {
  /** Category path as in the tree, e.g. "grocery.rice-grains". */
  category: string;
  title: string;
  brand?: string;
  /** Media key of the main photo, e.g. "demo/rice" or "categories/oils". */
  photo: string;
  description: string;
  highlights: string[];
  legal?: { netQuantity: string; manufacturer: string; bestBefore?: string };
  variants: DemoVariant[];
  /** [Ankur's rating, his review, Santosh's rating, his review] */
  reviews: [number, string, number, string];
  secondHand?: {
    condition: "like_new" | "good" | "fair";
    note: string;
    priceWhenNew: number;
    billAndBox: boolean;
  };
  madeToOrderDays?: number;
  origin?: string;
}

const maker = `${SHOP_NAME}, ${CONTACT.address}`;

export const DEMO_PRODUCTS: DemoProduct[] = [
  // Grocery & staples
  {
    category: "grocery.rice-grains",
    title: "Hill sticky rice",
    brand: "Lamka Harvest",
    photo: "demo/rice",
    description:
      "Short-grain sticky rice from the Churachandpur hills. Cooks soft and slightly sweet; good for festive dishes and everyday meals.",
    highlights: ["Grown in Churachandpur district", "Hand-cleaned", "Unpolished"],
    legal: { netQuantity: "5 kg", manufacturer: maker, bestBefore: "6 months from packing" },
    variants: [
      { label: { pack: "5 kg" }, mrp: 450, price: 410 },
      { label: { pack: "10 kg" }, mrp: 880, price: 790 },
    ],
    reviews: [
      5,
      "Very clean rice, no stones at all. The 10 kg bag came to the door the same evening.",
      4,
      "Soft and sticky, just like home. Would like a 25 kg pack too.",
    ],
  },
  {
    category: "grocery.rice-grains",
    title: "Aromatic black rice",
    brand: "Lamka Harvest",
    photo: "demo/black-rice",
    description:
      "Traditional black rice with a nutty aroma. Soak for two hours before cooking; perfect for kheer and festive meals.",
    highlights: ["Whole grain", "Naturally aromatic", "Soak 2 hours before cooking"],
    legal: { netQuantity: "1 kg", manufacturer: maker, bestBefore: "9 months from packing" },
    variants: [{ label: { pack: "1 kg" }, mrp: 260, price: 220 }],
    reviews: [
      5,
      "Made kheer with it for Christmas, everyone loved it. Good quality grains.",
      5,
      "Exactly the black rice we get in the village. Well packed.",
    ],
  },
  {
    category: "grocery.spices",
    title: "Dried king chilli",
    photo: "demo/king-chilli",
    description:
      "Very hot, smoky sun-dried chillies. One chilli is enough for a whole pot of chutney or curry.",
    highlights: ["Extremely hot", "Sun dried", "Sealed pouch"],
    legal: { netQuantity: "50 g", manufacturer: maker, bestBefore: "12 months" },
    variants: [
      { label: { pack: "50 g" }, mrp: 120, price: 99 },
      { label: { pack: "100 g" }, mrp: 230, price: 190 },
    ],
    reviews: [
      5,
      "Seriously hot, use gloves! Great smoky flavour in eromba.",
      4,
      "Strong and fresh. The pouch could have a zip lock.",
    ],
  },
  {
    category: "grocery.spices",
    title: "Turmeric powder, high curcumin",
    photo: "demo/turmeric",
    description: "Bright, earthy turmeric ground in small batches with nothing added.",
    highlights: ["High curcumin", "No colour added", "Small-batch ground"],
    legal: { netQuantity: "200 g", manufacturer: maker, bestBefore: "12 months" },
    variants: [{ label: { pack: "200 g" }, mrp: 180, price: 160 }],
    reviews: [
      4,
      "Lovely colour and smell, much better than the loose powder I used to buy.",
      5,
      "Pure turmeric, you can tell from the colour. Will reorder.",
    ],
  },
  {
    category: "grocery.oils",
    title: "Cold-pressed mustard oil",
    brand: "Lamka Harvest",
    photo: "demo/mustard-oil",
    description: "Kachi ghani mustard oil with a strong, clean pungency, pressed without heat.",
    highlights: ["Cold pressed", "Glass bottle"],
    legal: { netQuantity: "1 litre", manufacturer: maker, bestBefore: "9 months" },
    variants: [{ label: { pack: "1 L" }, mrp: 240, price: 215 }],
    reviews: [
      5,
      "Proper pungent mustard oil, great for pickles.",
      4,
      "Good oil, bottle was wrapped well so nothing leaked.",
    ],
  },
  {
    category: "grocery.oils",
    title: "Herb-infused cooking oil",
    photo: "categories/oils",
    description: "Light cooking oil infused with herbs, for salads, dressings and stir-fries.",
    highlights: ["Herb infused", "Glass bottle", "500 ml"],
    legal: { netQuantity: "500 ml", manufacturer: maker, bestBefore: "9 months" },
    variants: [{ label: { pack: "500 ml" }, mrp: 320, price: 279 }],
    reviews: [
      4,
      "Nice light flavour, good for salads.",
      4,
      "Pretty bottle, makes a good gift too.",
    ],
  },
  {
    category: "grocery.tea-honey",
    title: "Hill orthodox tea, loose leaf",
    brand: "Hill Leaf",
    photo: "demo/tea",
    description:
      "Whole-leaf orthodox tea with a bright, malty cup. Best brewed for three to four minutes, without milk.",
    highlights: ["Whole leaf", "Brew 3–4 minutes"],
    legal: { netQuantity: "250 g", manufacturer: maker, bestBefore: "12 months" },
    variants: [{ label: { pack: "250 g" }, mrp: 220, price: 199 }],
    reviews: [
      5,
      "Beautiful whole leaves and a very fresh cup.",
      4,
      "Strong and malty. I add a little milk anyway.",
    ],
  },
  {
    category: "grocery.tea-honey",
    title: "Wild forest honey",
    brand: "Lamka Harvest",
    photo: "demo/honey",
    description:
      "Raw, unheated honey from hill forests. It may crystallise in winter; warm the jar gently to soften.",
    highlights: ["Raw and unheated", "Glass jar"],
    legal: { netQuantity: "500 g", manufacturer: maker, bestBefore: "18 months" },
    variants: [{ label: { pack: "500 g" }, mrp: 450, price: 399 }],
    reviews: [
      5,
      "Thick, dark and delicious. Tastes real.",
      5,
      "Bought two jars, one for my mother. Both arrived safely.",
    ],
  },
  {
    category: "grocery.fruits-vegetables",
    title: "Sweet hill pineapple",
    photo: "demo/pineapple",
    description: "Juicy hill pineapple, picked ripe. Best eaten within three days.",
    highlights: ["Picked ripe", "About 1–1.3 kg each"],
    variants: [
      { label: { pack: "1 piece" }, mrp: 80, price: 65 },
      { label: { pack: "3 pieces" }, mrp: 240, price: 180 },
    ],
    reviews: [
      5,
      "So sweet! The kids finished it in one go.",
      4,
      "Very ripe and juicy, one was slightly smaller.",
    ],
  },
  {
    category: "grocery.fruits-vegetables",
    title: "Hill oranges",
    photo: "demo/oranges",
    description: "Thin-skinned, sweet-sour oranges, in season from November to February.",
    highlights: ["In season", "Thin skin", "Easy to peel"],
    variants: [{ label: { pack: "1 kg" }, mrp: 120, price: 99 }],
    reviews: [
      4,
      "Sweet and juicy, a couple were a little sour.",
      5,
      "Fresh oranges delivered in under an hour. Great.",
    ],
  },

  // Made in Lamka
  {
    category: "local.handloom",
    title: "Handwoven puan, maroon and black",
    brand: "Lamka Weavers",
    photo: "demo/shawl",
    description:
      "Traditional puan woven on a loin loom with a geometric border. Each piece is slightly different.",
    highlights: ["Woven on a loin loom", "About 10 days to weave", "Cotton"],
    variants: [{ label: { length: "Standard" }, mrp: 3200, price: 2800 }],
    madeToOrderDays: 10,
    reviews: [
      5,
      "Beautiful weaving, the border is so neat. Worth the wait.",
      5,
      "Ordered it for my sister's wedding. Everyone asked where it was from.",
    ],
  },
  {
    category: "local.handloom",
    title: "Handloom tote bag",
    brand: "Lamka Weavers",
    photo: "demo/woven-bag",
    description:
      "Strong woven tote with an inner pocket, made from loom off-cuts, so no two are the same.",
    highlights: ["Inner pocket", "Fits a 14-inch laptop"],
    variants: [{ mrp: 750, price: 650 }],
    reviews: [
      5,
      "I use it every day for work. Sturdy and pretty.",
      4,
      "Lovely colours. Handles could be a bit longer.",
    ],
  },
  {
    category: "local.bamboo-cane",
    title: "Bamboo storage basket",
    photo: "demo/bamboo-basket",
    description:
      "Hand-split bamboo basket for vegetables, clothes or toys, made by local craftspeople.",
    highlights: ["Handmade", "Medium: 35 cm wide"],
    variants: [
      { label: { size: "Medium" }, mrp: 450, price: 380 },
      { label: { size: "Large" }, mrp: 650, price: 560 },
    ],
    reviews: [
      5,
      "Strong and neatly made. Using it for vegetables in the kitchen.",
      4,
      "Nice basket, the large one is really big.",
    ],
  },
  {
    category: "local.bamboo-cane",
    title: "Cane hanging basket",
    photo: "categories/bamboo-cane",
    description: "A light cane basket with a handle, for fruit, flowers or as a hanging planter.",
    highlights: ["Handwoven cane", "Carry handle"],
    variants: [{ mrp: 420, price: 349 }],
    reviews: [
      4,
      "Looks lovely hanging on our veranda with a plant.",
      5,
      "Fine work, you can see the care in the weaving.",
    ],
  },

  // Fashion
  {
    category: "fashion.men",
    title: "Cotton kurta, regular fit",
    photo: "demo/kurta",
    description: "Breathable cotton kurta for everyday and church wear.",
    highlights: ["100% cotton", "Regular fit"],
    variants: ["S", "M", "L", "XL"].map((sz) => ({ label: { size: sz }, mrp: 1199, price: 899 })),
    reviews: [
      5,
      "Comfortable and the size chart was accurate.",
      4,
      "Good fabric. Colour is slightly darker than the photo.",
    ],
  },
  {
    category: "fashion.men",
    title: "Cotton overshirt",
    photo: "categories/men",
    description: "A relaxed cotton overshirt that works as a light jacket on cool evenings.",
    highlights: ["Cotton twill", "Two chest pockets"],
    variants: ["M", "L", "XL"].map((sz) => ({ label: { size: sz }, mrp: 1599, price: 1199 })),
    reviews: [
      4,
      "Nice thick cotton, perfect for November evenings.",
      5,
      "Great fit, wearing it all the time.",
    ],
  },
  {
    category: "fashion.women",
    title: "Handwoven winter wrap",
    photo: "categories/women",
    description:
      "A warm, colourful handwoven wrap with traditional patterns, for cold mornings and festive days.",
    highlights: ["Handwoven", "Warm acrylic blend"],
    variants: [{ mrp: 1499, price: 1249 }],
    reviews: [
      5,
      "The colours are even brighter in person. Very warm.",
      5,
      "Bought it as a Christmas gift, my aunt loved it.",
    ],
  },
  {
    category: "fashion.women",
    title: "Women's denim jacket",
    photo: "categories/fashion",
    description: "A classic mid-blue denim jacket with a relaxed fit.",
    highlights: ["Relaxed fit", "Mid-blue wash"],
    variants: ["S", "M", "L"].map((sz) => ({ label: { size: sz }, mrp: 2299, price: 1799 })),
    reviews: [
      4,
      "Good quality denim, fits as expected.",
      4,
      "Nice jacket. Exchanged for a bigger size easily.",
    ],
  },
  {
    category: "fashion.footwear",
    title: "Everyday white sneakers",
    brand: "Kap",
    photo: "demo/sneakers",
    description: "Light canvas sneakers with a cushioned sole.",
    highlights: ["Canvas upper", "Cushioned sole"],
    variants: ["6", "7", "8", "9", "10"].map((sz) => ({
      label: { size: `UK ${sz}` },
      mrp: 1799,
      price: 1299,
    })),
    reviews: [
      5,
      "Very comfortable for walking around town.",
      4,
      "Clean look. Run slightly large, order half a size down.",
    ],
  },
  {
    category: "fashion.footwear",
    title: "Leather sandals",
    brand: "Kap",
    photo: "demo/sandals",
    description: "Genuine leather sandals with an adjustable strap.",
    highlights: ["Genuine leather", "Adjustable strap"],
    variants: ["7", "8", "9"].map((sz) => ({ label: { size: `UK ${sz}` }, mrp: 1499, price: 999 })),
    reviews: [4, "Soft leather, got comfortable after two days.", 5, "Good sandals for the price."],
  },
  {
    category: "fashion.bags",
    title: "School backpack, 30 L",
    photo: "demo/backpack",
    description: "Water-resistant backpack with a padded laptop sleeve and padded straps.",
    highlights: ["30 litres", "Padded straps", "Laptop sleeve"],
    variants: [
      { label: { colour: "Navy" }, mrp: 1299, price: 899 },
      { label: { colour: "Black" }, mrp: 1299, price: 899 },
    ],
    reviews: [
      5,
      "My son carries all his books in it, still looks new.",
      4,
      "Roomy and light. Rain cover would be nice.",
    ],
  },
  {
    category: "fashion.bags",
    title: "Woven shopper bag",
    photo: "categories/handloom",
    description:
      "A sturdy woven shopper with leather-look handles, roomy enough for the weekly market.",
    highlights: ["Woven body", "Leather-look handles"],
    variants: [{ mrp: 899, price: 749 }],
    reviews: [5, "Holds a lot and looks smart.", 4, "Good bag, slightly stiff at first."],
  },

  // Electronics
  {
    category: "electronics.mobiles",
    title: "Smartphone, 6 GB RAM, 128 GB",
    brand: "Generic",
    photo: "demo/phone",
    description: "6.6-inch display, 5000 mAh battery, dual SIM 4G. Tested before dispatch.",
    highlights: ["5000 mAh battery", "Dual SIM 4G", "1-year warranty"],
    variants: [
      { label: { colour: "Black" }, mrp: 14999, price: 12499 },
      { label: { colour: "Blue" }, mrp: 14999, price: 12499 },
    ],
    reviews: [
      4,
      "Battery easily lasts a day and a half. Good value.",
      4,
      "Smooth phone, camera is fine in daylight.",
    ],
  },
  {
    category: "electronics.mobiles",
    title: "Power bank, 20000 mAh",
    brand: "VoltMax",
    photo: "demo/powerbank",
    description:
      "Charges a phone about four times. Two USB outputs and fast charging; handy during power cuts.",
    highlights: ["20000 mAh", "Fast charging", "Two outputs"],
    origin: "China",
    variants: [{ mrp: 1999, price: 1399 }],
    reviews: [
      5,
      "A lifesaver during power cuts. Charges my phone four times.",
      4,
      "Works well, a little heavy.",
    ],
  },
  {
    category: "electronics.audio",
    title: "Wireless earbuds",
    brand: "VoltMax",
    photo: "demo/earbuds",
    description:
      "Bluetooth 5.3 earbuds with a charging case. About 6 hours per charge, 24 hours with the case.",
    highlights: ["Bluetooth 5.3", "About 24 hours with the case"],
    origin: "China",
    variants: [
      { label: { colour: "White" }, mrp: 2499, price: 1299 },
      { label: { colour: "Black" }, mrp: 2499, price: 1299 },
    ],
    reviews: [
      4,
      "Good sound for the price and they pair quickly.",
      5,
      "Comfortable for long calls. Battery is great.",
    ],
  },
  {
    category: "electronics.audio",
    title: "Bluetooth earbuds, bass edition",
    brand: "VoltMax",
    photo: "categories/audio",
    description: "Deep-bass Bluetooth earbuds with touch controls and a pocket-size case.",
    highlights: ["Deep bass", "Touch controls"],
    origin: "China",
    variants: [{ mrp: 2999, price: 1799 }],
    reviews: [
      5,
      "Really punchy bass, great for music.",
      4,
      "Touch controls take a day to get used to.",
    ],
  },
  {
    category: "electronics.lighting",
    title: "LED bulb, 9 W, pack of 4",
    brand: "Brightline",
    photo: "demo/led-bulb",
    description: "Cool white B22 bulbs that use about one fifth the power of an old bulb.",
    highlights: ["9 W, cool white", "B22 fitting", "1-year replacement"],
    variants: [{ mrp: 499, price: 349 }],
    reviews: [5, "Bright and the electricity bill went down.", 4, "Good bulbs, well packed."],
  },
  {
    category: "electronics.lighting",
    title: "LED bulb, 12 W, warm white",
    brand: "Brightline",
    photo: "categories/lighting",
    description: "A warm-white 12 W LED bulb for living rooms and bedrooms.",
    highlights: ["12 W, warm white", "B22 fitting"],
    variants: [
      { label: { pack: "Single" }, mrp: 149, price: 119 },
      { label: { pack: "Pack of 2" }, mrp: 289, price: 219 },
    ],
    reviews: [4, "Nice warm light, cosy for the bedroom.", 5, "Bright enough for the whole room."],
  },

  // Home & kitchen
  {
    category: "home.kitchen",
    title: "Stainless steel pressure cooker",
    brand: "Kitchen Pro",
    photo: "demo/pressure-cooker",
    description:
      "Inner-lid steel cooker that works on gas and induction. A spare gasket is included.",
    highlights: ["Gas and induction", "Spare gasket included"],
    variants: [
      { label: { size: "3 L" }, mrp: 2450, price: 1999 },
      { label: { size: "5 L" }, mrp: 2950, price: 2399 },
    ],
    reviews: [
      5,
      "Heavy and well made. Dal is ready in three whistles.",
      4,
      "Good cooker, the handle gets a little warm.",
    ],
  },
  {
    category: "home.kitchen",
    title: "Electric kettle, 1.5 L",
    brand: "Kitchen Pro",
    photo: "demo/kettle",
    description: "Glass kettle that boils in about four minutes and switches off on its own.",
    highlights: ["Auto shut-off", "1500 W"],
    variants: [{ mrp: 1499, price: 999 }],
    reviews: [
      5,
      "Boils really fast, perfect for morning tea.",
      4,
      "Nice to see the water boiling. Easy to clean.",
    ],
  },
  {
    category: "home.furnishing",
    title: "Cotton bedsheet with 2 pillow covers",
    photo: "demo/bedsheet",
    description: "Breathable cotton double bedsheet in a simple check.",
    highlights: ["Double bed", "100% cotton"],
    variants: [
      { label: { colour: "Grey check" }, mrp: 1199, price: 849 },
      { label: { colour: "Blue check" }, mrp: 1199, price: 849 },
    ],
    reviews: [
      4,
      "Soft cotton and the colour didn't fade after washing.",
      5,
      "Good size for our double bed.",
    ],
  },
  {
    category: "home.furnishing",
    title: "Woven cushion covers, set of 2",
    photo: "demo/cushion",
    description: "Woven cushion covers, 16 × 16 inches, with a zip. Covers only.",
    highlights: ["16 × 16 inches", "Zip closure"],
    variants: [{ mrp: 599, price: 449 }],
    reviews: [4, "Simple and nice, fits our sofa cushions.", 4, "Good quality zip and stitching."],
  },

  // Beauty & care
  {
    category: "beauty.skincare",
    title: "Daily moisturising cream",
    brand: "Lamka Naturals",
    photo: "demo/face-cream",
    description: "Light, fragrance-free cream for dry winter skin.",
    highlights: ["Fragrance free", "For all skin types"],
    legal: { netQuantity: "50 g", manufacturer: maker, bestBefore: "24 months from manufacture" },
    variants: [{ mrp: 349, price: 299 }],
    reviews: [
      5,
      "My skin stopped feeling dry in the cold. No smell, which I like.",
      4,
      "Absorbs quickly. Would like a bigger jar.",
    ],
  },
  {
    category: "beauty.skincare",
    title: "Tinted lip balm",
    brand: "Lamka Naturals",
    photo: "demo/lip-balm",
    description: "Moisturising shea butter balm with a light tint.",
    highlights: ["Shea butter", "Light tint"],
    legal: { netQuantity: "4.5 g", manufacturer: maker, bestBefore: "24 months from manufacture" },
    variants: [
      { label: { shade: "Rose" }, mrp: 199, price: 169 },
      { label: { shade: "Berry" }, mrp: 199, price: 169 },
    ],
    reviews: [
      5,
      "Lovely tint and keeps lips soft all day.",
      4,
      "Nice shade, wish it lasted a bit longer.",
    ],
  },
  {
    category: "beauty.haircare",
    title: "Mild herbal shampoo",
    brand: "Lamka Naturals",
    photo: "demo/shampoo",
    description: "Sulphate-free shampoo gentle enough for daily use.",
    highlights: ["Sulphate free", "Daily use"],
    legal: { netQuantity: "200 ml", manufacturer: maker, bestBefore: "24 months from manufacture" },
    variants: [{ mrp: 299, price: 249 }],
    reviews: [4, "Gentle and my hair feels soft.", 5, "Nice herbal smell, not too strong."],
  },
  {
    category: "beauty.haircare",
    title: "Herbal hair oil",
    brand: "Lamka Naturals",
    photo: "categories/haircare",
    description: "A light herbal hair oil in a pump bottle, for a weekly scalp massage.",
    highlights: ["Non-sticky", "Pump bottle"],
    legal: { netQuantity: "200 ml", manufacturer: maker, bestBefore: "24 months from manufacture" },
    variants: [{ mrp: 349, price: 289 }],
    reviews: [
      5,
      "Not sticky at all and smells lovely.",
      4,
      "Good oil, the pump makes it easy to use.",
    ],
  },
  {
    category: "beauty.bath",
    title: "Handmade soap, set of 3",
    brand: "Lamka Naturals",
    photo: "demo/soap",
    description: "Cold-process soaps: turmeric, charcoal and plain.",
    highlights: ["Handmade", "3 × 100 g"],
    legal: { netQuantity: "300 g", manufacturer: maker, bestBefore: "12 months" },
    variants: [{ mrp: 399, price: 330 }],
    reviews: [
      5,
      "The charcoal one is my favourite. Lasts long too.",
      5,
      "Gentle on skin, nice gift set.",
    ],
  },
  {
    category: "beauty.bath",
    title: "Natural soap bars, assorted",
    brand: "Lamka Naturals",
    photo: "categories/bath",
    description: "Four assorted natural soap bars in soft colours, gently scented.",
    highlights: ["4 bars", "Gently scented"],
    legal: { netQuantity: "400 g", manufacturer: maker, bestBefore: "12 months" },
    variants: [{ mrp: 499, price: 420 }],
    reviews: [4, "Pretty bars and a light scent.", 4, "Good value for four bars."],
  },

  // Books & stationery
  {
    category: "stationery",
    title: "Ruled notebooks, pack of 6",
    photo: "demo/notebook",
    description: "A4 long notebooks, 172 pages each, used by most schools in town.",
    highlights: ["A4, 172 pages", "Pack of 6"],
    variants: [{ mrp: 420, price: 360 }],
    reviews: [5, "Good paper, ink doesn't bleed through.", 4, "Exactly what the school asked for."],
  },
  {
    category: "stationery",
    title: "Colour pencils and sketch set",
    photo: "categories/bags",
    description:
      "24 colour pencils with a sketch pad and a pencil cup, for school and hobby drawing.",
    highlights: ["24 colours", "Sketch pad included"],
    variants: [{ mrp: 399, price: 329 }],
    reviews: [
      5,
      "My daughter loves it, colours are bright.",
      4,
      "Nice set. The pencil cup is a bonus.",
    ],
  },

  // Second hand
  {
    category: "second-hand.mobiles-electronics",
    title: "Used smartphone, 4 GB RAM, 64 GB",
    photo: "categories/mobiles",
    description: "Owner-used phone, reset and signed out, with the original bill and box.",
    highlights: ["Minor scratch on the back", "Battery health checked"],
    variants: [{ mrp: 7000, price: 7000 }],
    secondHand: {
      condition: "good",
      note: "Minor scratch on the back panel; screen is unmarked. Reset and signed out of all accounts.",
      priceWhenNew: 11999,
      billAndBox: true,
    },
    reviews: [
      4,
      "Exactly as described, the scratch is barely visible.",
      4,
      "Came with bill and box. Battery is still good.",
    ],
  },
  {
    category: "second-hand.mobiles-electronics",
    title: "Used wireless earbuds",
    photo: "categories/electronics",
    description: "Lightly used Bluetooth earbuds with case and charging cable.",
    highlights: ["Case and cable included", "Cleaned and tested"],
    variants: [{ mrp: 650, price: 650 }],
    secondHand: {
      condition: "like_new",
      note: "Used for about two months. Cleaned, tested and working perfectly.",
      priceWhenNew: 1499,
      billAndBox: false,
    },
    reviews: [
      5,
      "Like new and half the price. Very happy.",
      4,
      "Works perfectly, case has a tiny mark.",
    ],
  },
  {
    category: "second-hand.furniture",
    title: "Used wooden study table",
    photo: "demo/study-table",
    description: "Solid wood study table, lightly used, no major damage.",
    highlights: ["Solid wood", "Minor wear on the legs"],
    variants: [{ mrp: 2200, price: 2200 }],
    secondHand: {
      condition: "good",
      note: "Light scuffs on the legs from everyday use. The top is in good condition.",
      priceWhenNew: 4200,
      billAndBox: false,
    },
    reviews: [
      5,
      "Sturdy table, my son uses it every day.",
      4,
      "Small marks as described, otherwise solid.",
    ],
  },
  {
    category: "second-hand.furniture",
    title: "Used two-seater sofa",
    photo: "categories/furniture",
    description: "A grey two-seater sofa in good condition, from a smoke-free home.",
    highlights: ["Two-seater", "Smoke-free home"],
    variants: [{ mrp: 6500, price: 6500 }],
    secondHand: {
      condition: "good",
      note: "Fabric is clean; slight fading on one armrest from sunlight.",
      priceWhenNew: 14000,
      billAndBox: false,
    },
    reviews: [4, "Comfortable and clean, great price.", 5, "Looks almost new in our living room."],
  },
  {
    category: "second-hand.books",
    title: "Used class 10 textbook set",
    photo: "categories/books",
    description: "Previous year's class 10 textbook set, all subjects.",
    highlights: ["Complete set", "Some pencil notes"],
    variants: [{ mrp: 600, price: 600 }],
    secondHand: {
      condition: "fair",
      note: "Some pencil notes and highlighting inside. Covers are intact.",
      priceWhenNew: 1450,
      billAndBox: false,
    },
    reviews: [
      5,
      "Saved us a lot of money. All books were there.",
      4,
      "Pencil notes are actually helpful!",
    ],
  },
  {
    category: "second-hand.books",
    title: "Used notebook and diary bundle",
    photo: "demo/notebook",
    description: "A bundle of lightly used notebooks and diaries with plenty of blank pages left.",
    highlights: ["Bundle of 8", "Mostly blank pages"],
    variants: [{ mrp: 200, price: 200 }],
    secondHand: {
      condition: "good",
      note: "A few pages used in some notebooks; those pages have been removed.",
      priceWhenNew: 560,
      billAndBox: false,
    },
    reviews: [4, "Good for rough work at home.", 4, "Fair deal for eight notebooks."],
  },
  {
    category: "second-hand.other",
    title: "Used denim jacket, size M",
    photo: "demo/jacket",
    description: "Mid-blue denim jacket with a soft lining, worn for one winter.",
    highlights: ["Size M", "Lined"],
    variants: [{ mrp: 900, price: 900 }],
    secondHand: {
      condition: "good",
      note: "Worn one winter; washed and in good shape, no tears.",
      priceWhenNew: 2499,
      billAndBox: false,
    },
    reviews: [5, "Fits perfectly and looks great.", 4, "Good condition, as described."],
  },
  {
    category: "second-hand.other",
    title: "Pre-loved dresses, bundle of 3",
    photo: "categories/other",
    description: "Three pre-loved everyday dresses in good condition, size M.",
    highlights: ["3 dresses", "Size M"],
    variants: [{ mrp: 1200, price: 1200 }],
    secondHand: {
      condition: "good",
      note: "Gently worn and freshly washed. One has a small mended seam.",
      priceWhenNew: 3600,
      billAndBox: false,
    },
    reviews: [4, "Nice dresses, good value for three.", 5, "All three fit well. Lovely prints."],
  },
];

/** Media key of a product's close-up photo (see scripts/demo-photos.mjs). */
export const detailKey = (photo: string) => `demo-detail/${photo.replace("/", "-")}`;

const db = createDb(process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL);
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);

/** Hides the demo shop and its products (soft delete: price history is append-only by law, so nothing is erased). */
async function remove() {
  const r = await db.execute<{ id: string }>(sql`select id from stores where slug = ${SHOP_SLUG}`);
  const shop = r.rows[0];
  if (!shop) return console.info("No demo shop to remove.");
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`update products set deleted_at = now() where store_id = ${shop.id} and deleted_at is null`,
    );
    await tx.execute(sql`update stores set deleted_at = now() where id = ${shop.id}`);
  });
  console.info(
    "The demo shop and its products are hidden from the site. Run without --remove to show them again.",
  );
}

async function add() {
  const exists = await db.execute<{ id: string; hidden: boolean }>(
    sql`select id, deleted_at is not null as hidden from stores where slug = ${SHOP_SLUG}`,
  );
  const shop = exists.rows[0];
  if (shop && !shop.hidden) return console.info(`${SHOP_NAME} already exists; nothing changed.`);
  if (shop) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`update stores set deleted_at = null where id = ${shop.id}`);
      await tx.execute(sql`update products set deleted_at = null where store_id = ${shop.id}`);
    });
    return console.info(`${SHOP_NAME} and its products are shown again.`);
  }

  const cats = await db.execute<{
    id: string;
    path: string;
    default_hsn: string | null;
    default_gst_rate_bps: number;
  }>(sql`select id, path::text as path, default_hsn, default_gst_rate_bps from categories`);
  const catByPath = new Map(cats.rows.map((c) => [c.path.replace(/_/g, "-"), c]));
  for (const p of DEMO_PRODUCTS)
    if (!catByPath.has(p.category)) throw new Error(`Unknown category ${p.category}`);

  await db.transaction(async (tx) => {
    const user = async (name: string, email: string, role: string) => {
      const found = await tx.execute<{ id: string }>(
        sql`select id from users where email = ${email}`,
      );
      if (found.rows[0]) return found.rows[0].id;
      const [u] = await tx
        .insert(s.users)
        .values({ name, email, role, createdAt: daysAgo(30) })
        .returning({ id: s.users.id });
      return u!.id;
    };
    const ownerId = await user(SHOP_NAME, OWNER_EMAIL, "customer,seller");
    const reviewerIds = [
      await user(REVIEWERS[0].name, REVIEWERS[0].email, "customer"),
      await user(REVIEWERS[1].name, REVIEWERS[1].email, "customer"),
    ];

    // Reuse the demo seller after a --remove; otherwise create it. Not platform-owned, so pages say "NEIKart Demo Shop".
    const existing = await tx.execute<{ id: string }>(
      sql`select id from sellers where owner_user_id = ${ownerId} limit 1`,
    );
    let sellerId = existing.rows[0]?.id;
    if (!sellerId) {
      const [seller] = await tx
        .insert(s.sellers)
        .values({
          ownerUserId: ownerId,
          legalName: SHOP_NAME,
          displayName: SHOP_NAME,
          businessType: "proprietorship",
          panLast4: "0000",
          panHolderName: "NEIKart",
          status: "active",
          kycStep: 5,
          isPlatformOwned: false,
          approvedAt: daysAgo(30),
        })
        .returning();
      sellerId = seller!.id;
      await tx.insert(s.sellerMembers).values({ sellerId, userId: ownerId, role: "owner" });
    }
    await tx.execute(
      sql`insert into ledger_accounts (code, type, seller_id) values (${`seller_payable:${sellerId}`}, 'liability', ${sellerId}) on conflict do nothing`,
    );

    const hours = ["08:00", "19:30"] as [string, string];
    const [store] = await tx
      .insert(s.stores)
      .values({
        sellerId,
        name: SHOP_NAME,
        slug: SHOP_SLUG,
        tagline: "Demo products showing how shopping on NEIKart works",
        story:
          "This is NEIKart's demo shop. Its products show how listings, photos, reviews, checkout and delivery work on NEIKart while real Lamka shops join. Real shops and their products appear alongside it.",
        ownerName: "NEIKart team",
        phone: CONTACT.phone,
        line1: "Zomi Colony",
        locality: "New Lamka",
        city: "Churachandpur",
        district: "Churachandpur",
        stateCode: "MN",
        pincode: "795128",
        location: { lng: 93.6911, lat: 24.3378 },
        deliveryMode: "radius",
        deliveryRadiusM: 10_000,
        deliveryFeePaise: rupees(20),
        freeDeliveryAbovePaise: rupees(499),
        prepMinutes: 20,
        sinceYear: 2026,
        openingHours: {
          mon: hours,
          tue: hours,
          wed: hours,
          thu: hours,
          fri: hours,
          sat: hours,
          sun: null,
        },
      })
      .returning();

    const used = new Set<string>();
    for (const [index, p] of DEMO_PRODUCTS.entries()) {
      const cat = catByPath.get(p.category)!;
      let slug = slugify(p.title);
      if (used.has(slug)) slug = `${slug}-${index}`;
      used.add(slug);
      const ratingAvg = (p.reviews[0] + p.reviews[2]) / 2;
      const [product] = await tx
        .insert(s.products)
        .values({
          storeId: store!.id,
          categoryId: cat.id,
          title: p.title,
          slug: `${slug}-demo`,
          description: `${p.description}\n\n${DEMO_NOTE}`,
          brand: p.brand ?? null,
          hsnCode: cat.default_hsn,
          gstRateBps: cat.default_gst_rate_bps,
          countryOfOrigin: p.origin ?? "India",
          legal: p.legal ?? {},
          attrs: {},
          highlights: p.highlights,
          status: "active",
          ratingAvg: ratingAvg.toFixed(1),
          ratingCount: 2,
          soldCount: 0,
          createdAt: daysAgo(20 - (index % 20)),
          condition: p.secondHand?.condition ?? null,
          conditionNote: p.secondHand?.note ?? null,
          priceWhenNewPaise: p.secondHand ? rupees(p.secondHand.priceWhenNew) : null,
          hasBillAndBox: p.secondHand?.billAndBox ?? false,
          ownershipDeclared: Boolean(p.secondHand),
          madeToOrderDays: p.madeToOrderDays ?? null,
        })
        .returning();

      await tx.insert(s.media).values([
        {
          ownerType: "product",
          ownerId: product!.id,
          storageKey: p.photo,
          mime: "image/jpeg",
          alt: p.title,
          status: "ready",
          sort: 0,
        },
        {
          ownerType: "product",
          ownerId: product!.id,
          storageKey: detailKey(p.photo),
          mime: "image/jpeg",
          alt: `${p.title}, close-up`,
          status: "ready",
          sort: 1,
        },
      ]);

      for (const [vi, v] of p.variants.entries()) {
        const [variant] = await tx
          .insert(s.productVariants)
          .values({
            productId: product!.id,
            sku: `DEMO-${String(index + 1).padStart(2, "0")}-${vi + 1}`,
            options: v.label ?? {},
            mrpPaise: rupees(v.mrp),
            pricePaise: rupees(v.price),
            sort: vi,
          })
          .returning();
        await tx
          .insert(s.inventory)
          .values({ variantId: variant!.id, onHand: p.secondHand ? 1 : 25 });
        await tx.insert(s.priceHistory).values({
          variantId: variant!.id,
          mrpPaise: rupees(v.mrp),
          pricePaise: rupees(v.price),
          createdAt: daysAgo(20),
        });
      }

      for (const [r, reviewerId] of reviewerIds.entries()) {
        await tx.insert(s.reviews).values({
          productId: product!.id,
          userId: reviewerId,
          authorName: REVIEWERS[r]!.name,
          rating: p.reviews[r * 2] as number,
          body: p.reviews[r * 2 + 1] as string,
          createdAt: daysAgo(2 + r * 3 + (index % 5)),
        });
      }
    }

    await tx.execute(sql`
      update stores st set rating_avg = agg.avg, rating_count = agg.cnt
      from (select round(avg(rating_avg), 1) as avg, sum(rating_count)::int as cnt from products where store_id = ${store!.id}) agg
      where st.id = ${store!.id}`);
    await tx.execute(sql`
      insert into brands (name, slug)
      select distinct on (lower(brand)) brand, regexp_replace(lower(trim(brand)), '[^a-z0-9]+', '-', 'g')
      from products where store_id = ${store!.id} and brand is not null and trim(brand) <> '' order by lower(brand), brand
      on conflict do nothing`);
    await tx.execute(
      sql`update products p set brand_id = b.id from brands b where lower(b.name) = lower(p.brand) and p.brand_id is null and p.store_id = ${store!.id}`,
    );
  });
  console.info(
    `${SHOP_NAME}: ${DEMO_PRODUCTS.length} demo products, ${DEMO_PRODUCTS.length * 2} photos, ${DEMO_PRODUCTS.length * 2} reviews.`,
  );
}

try {
  await (process.argv.includes("--remove") ? remove() : add());
} finally {
  await db.$client.end();
}
