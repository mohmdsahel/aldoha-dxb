import { productCategories } from "./site-data";

export type ProductOption = { name: string; values: string[] };

export type Product = {
  id: string;
  slug: string;
  sku: string;
  name: string;
  category: string;
  description: string;
  price: number;
  currency: "AED";
  image: string;
  options: ProductOption[];
  rating: number;
  reviews: number;
  inStock: boolean;
};

export const CURRENCY = "AED";

export const formatPrice = (amount: number) =>
  `${CURRENCY} ${amount.toLocaleString("en-AE", { maximumFractionDigits: 0 })}`;

export const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

// Deterministic hash so prices, ratings and stock never change between renders.
const hash = (value: string) => {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
};

// Product imagery is served by the workspace image endpoint. Prompts are grouped
// per category so a handful of renders covers the whole catalogue.
const imagePrompts: Record<string, string[]> = {
  "Automotive lighting": [
    "professional ecommerce product photo of an automotive LED headlight unit for a 4x4 SUV, studio lighting, dark grey seamless background, sharp detail, commercial catalogue shot",
    "commercial product photo of a pair of round off-road LED spotlights with mounting bracket, studio lighting, neutral grey background, high detail",
    "ecommerce catalogue photo of a modern car daytime running light and tail light set, studio lighting, soft shadow, dark background",
  ],
  "4x4 & exterior upgrades": [
    "professional ecommerce product photo of an off-road snorkel air intake for a pickup truck, studio lighting, dark grey background, commercial catalogue shot",
    "commercial product photo of a stainless steel 4x4 front bumper and bull bar, studio lighting, neutral grey background, high detail",
    "ecommerce catalogue photo of an aluminium roof rack cargo basket for an SUV, studio lighting, dark background, sharp detail",
  ],
  "Interior & decorative accessories": [
    "professional ecommerce product photo of premium black leather car seat covers, studio lighting, light grey seamless background, commercial catalogue shot",
    "commercial product photo of a set of tailored car floor mats with edge stitching, studio lighting, neutral grey background, high detail",
    "ecommerce catalogue photo of a car interior accessory set, steering wheel cover and gear knob, studio lighting, dark background",
  ],
  "Electronics & comfort systems": [
    "professional ecommerce product photo of a double din car multimedia stereo head unit with touchscreen, studio lighting, dark grey background, commercial catalogue shot",
    "commercial product photo of a car parking sensor kit with display and sensors, studio lighting, neutral grey background, high detail",
    "ecommerce catalogue photo of a car dash camera and mobile holder, studio lighting, dark background, sharp detail",
  ],
};

const categoryFallbackPrompt =
  "professional ecommerce product photo of an automotive car accessory, studio lighting, neutral grey background, commercial catalogue shot";

// Wider shots used for the category tiles on the homepage.
const categoryPrompts: Record<string, string> = {
  "Automotive lighting":
    "cinematic wide photograph of a wall of automotive lighting products in a dark workshop, LED headlights, spotlights and tail lights arranged in rows, warm rim lighting, dark background",
  "4x4 & exterior upgrades":
    "cinematic wide photograph of a 4x4 pickup fitted with an off-road bumper, roof rack and snorkel in a dark workshop, side view, dramatic lighting, dark background",
  "Interior & decorative accessories":
    "cinematic wide photograph of a premium car interior detail with leather seats, stitched floor mats and a modern dashboard, warm soft lighting, dark tones",
  "Electronics & comfort systems":
    "cinematic wide photograph of modern car electronics on a dark bench, touchscreen multimedia head unit, parking sensors, dash camera and wiring, studio lighting, dark background",
};

const buildImage = (category: string, index: number) => {
  const prompts = imagePrompts[category] ?? [categoryFallbackPrompt];
  const prompt = prompts[index % prompts.length] ?? categoryFallbackPrompt;
  return `/api/ide/v1/text_to_image?prompt=${encodeURIComponent(prompt)}&image_size=landscape_4_3`;
};

const optionSets: Record<string, ProductOption[]> = {
  "Automotive lighting": [
    { name: "Light colour", values: ["Warm white", "Cool white", "6000K"] },
    { name: "Pack", values: ["Single", "Pair", "Set of 4"] },
  ],
  "4x4 & exterior upgrades": [
    { name: "Finish", values: ["Matte black", "Gloss black", "Chrome"] },
    { name: "Vehicle fit", values: ["Land Cruiser", "Patrol", "Pajero", "Universal"] },
  ],
  "Interior & decorative accessories": [
    { name: "Colour", values: ["Black", "Beige", "Grey"] },
    { name: "Set", values: ["Front only", "Full set"] },
  ],
  "Electronics & comfort systems": [
    { name: "Voltage", values: ["12V", "24V"] },
    { name: "Warranty", values: ["6 months", "12 months"] },
  ],
};

const descriptionTemplates: Record<string, (item: string) => string> = {
  "Automotive lighting": (item) =>
    `${item} built for demanding UAE roads. Weather-sealed, vibration resistant and tested for consistent brightness — compatible with SUVs, pickups and passenger cars.`,
  "4x4 & exterior upgrades": (item) =>
    `${item} engineered for off-road and daily use. Durable materials with a precision fit that upgrades both the look and the utility of your 4x4 or pickup.`,
  "Interior & decorative accessories": (item) =>
    `${item} that lifts comfort and finish inside the cabin. Hard-wearing materials, easy to install and designed to match factory trim.`,
  "Electronics & comfort systems": (item) =>
    `${item} with a trade-grade build and straightforward installation. Reliable electronics for everyday driving, fleets and workshops.`,
};

const buildProduct = (category: string, item: string, index: number): Product => {
  const slug = slugify(item);
  const seed = hash(`${category}-${item}`);
  const price = Math.round((45 + (seed % 1800)) / 5) * 5;
  return {
    id: slug,
    slug,
    sku: `AD-${String((seed % 90000) + 10000)}`,
    name: item,
    category,
    description:
      descriptionTemplates[category]?.(item) ??
      `${item} supplied from Dubai with trade-ready availability and fitment support.`,
    price,
    currency: CURRENCY,
    image: buildImage(category, index),
    options: optionSets[category] ?? [],
    rating: Number((3.9 + (seed % 11) / 10).toFixed(1)),
    reviews: 4 + (seed % 120),
    inStock: seed % 11 !== 0,
  };
};

export const shopProducts: Product[] = productCategories.flatMap((category) =>
  category.items.map((item, index) => buildProduct(category.title, item, index)),
);

const buildCategoryImage = (category: string) => {
  const prompt = categoryPrompts[category] ?? categoryFallbackPrompt;
  return `/api/ide/v1/text_to_image?prompt=${encodeURIComponent(prompt)}&image_size=landscape_4_3`;
};

export const shopCategories = productCategories.map((category) => ({
  title: category.title,
  slug: slugify(category.title),
  blurb: category.blurb,
  count: category.items.length,
  image: buildCategoryImage(category.title),
}));

// One product per category, used for the homepage spotlight row.
export const featuredProducts: Product[] = shopCategories
  .map((category) => shopProducts.find((product) => product.category === category.title))
  .filter((product): product is Product => Boolean(product));

export const getProductById = (id: string) => shopProducts.find((product) => product.id === id);
