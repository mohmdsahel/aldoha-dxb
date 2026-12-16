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

// Product imagery is served from local files in public/ so it works on any host.
const productImages = Array.from({ length: 12 }, (_, index) => `/light${index + 1}.png`);

const categoryImages = [
  "/images/categories/automotive-lighting.jpg",
  "/light2.png",
  "/light3.png",
  "/light4.png",
];

const buildImage = (seed: number) => productImages[seed % productImages.length] ?? productImages[0]!;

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
    image: buildImage(seed),
    options: optionSets[category] ?? [],
    rating: Number((3.9 + (seed % 11) / 10).toFixed(1)),
    reviews: 4 + (seed % 120),
    inStock: seed % 11 !== 0,
  };
};

export const shopProducts: Product[] = productCategories.flatMap((category) =>
  category.items.map((item, index) => buildProduct(category.title, item, index)),
);

export const shopCategories = productCategories.map((category, index) => ({
  title: category.title,
  slug: slugify(category.title),
  blurb: category.blurb,
  count: category.items.length,
  image: categoryImages[index % categoryImages.length] ?? categoryImages[0]!,
}));

// One product per category, used for the homepage spotlight row.
export const featuredProducts: Product[] = shopCategories
  .map((category) => shopProducts.find((product) => product.category === category.title))
  .filter((product): product is Product => Boolean(product));
