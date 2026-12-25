export type ProductOption = { name: string; values: string[] };
export type ProductSpec = { label: string; value: string };

/** Public product shape. Internal references such as SKUs never belong here. */
export type Product = {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  price: number;
  currency: string;
  image: string;
  options: ProductOption[];
  specs: ProductSpec[];
  rating: number;
  reviews: number;
  inStock: boolean;
};

export type CategoryMeta = {
  slug: string;
  title: string;
  blurb: string;
  image: string;
  sortOrder: number;
};

export type CategorySummary = {
  title: string;
  slug: string;
  blurb: string;
  count: number;
  image: string;
};

export const CURRENCY = "AED";

export const formatPrice = (amount: number, currency = CURRENCY) =>
  `${currency} ${amount.toLocaleString("en-AE", { maximumFractionDigits: 2 })}`;

export const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

export const stockCategories = [
  {
    title: "Automotive lighting",
    slug: "automotive-lighting",
    blurb: "Headlamps, tail lamps, fog lights, bulbs, covers and lighting trim.",
    image: "/images/categories/automotive-lighting.jpg",
  },
  {
    title: "Bumpers, grilles & body kits",
    slug: "bumpers-grilles-body-kits",
    blurb: "Front and rear bumpers, grilles, body kits, bull bars and spoilers.",
    image: "/images/categories/bumpers-grilles-body-kits.svg",
  },
  {
    title: "Exterior styling & protection",
    slug: "exterior-styling-protection",
    blurb:
      "Body mouldings, fenders, mud flaps, mirror covers, handles, hood trim and exterior protection.",
    image: "/images/categories/exterior-styling-protection.svg",
  },
  {
    title: "4x4, cargo & towing",
    slug: "4x4-cargo-towing",
    blurb: "Bed liners, steps, roof racks, canopies, winches, compressors and towing accessories.",
    image: "/images/categories/4x4-cargo-towing.svg",
  },
  {
    title: "Stickers, letters & emblems",
    slug: "stickers-letters-emblems",
    blurb: "Vehicle decals, body stickers, lettering, emblems and logo sets.",
    image: "/images/categories/stickers-letters-emblems.svg",
  },
  {
    title: "Interior & comfort accessories",
    slug: "interior-comfort-accessories",
    blurb:
      "Mats, steering covers, gear knobs, dashboard trim, vents, consoles and cabin accessories.",
    image: "/images/categories/interior-comfort.svg",
  },
  {
    title: "Electronics & driver assistance",
    slug: "electronics-driver-assistance",
    blurb: "Cameras, parking sensors, multimedia, chargers and electrical upgrades.",
    image: "/images/categories/electronics-assistance.svg",
  },
  {
    title: "Car care, covers & glass",
    slug: "car-care-covers-glass",
    blurb: "Car body covers, tyre covers, window film, cleaning and detailing supplies.",
    image: "/images/categories/car-care-covers.svg",
  },
] as const;

export const lightingImages = Array.from({ length: 12 }, (_, index) => `/light${index + 1}.png`);

export type ServerProduct = Product & { sku: string };

export const toPublicProduct = (product: ServerProduct): Product => {
  const { sku: _sku, ...publicProduct } = product;
  return publicProduct;
};
