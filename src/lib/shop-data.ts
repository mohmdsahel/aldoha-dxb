import {
  CURRENCY,
  lightingImages,
  slugify,
  stockCategories,
  type CategorySummary,
  type ProductSpec,
  type ServerProduct,
} from "./catalog-meta";
import { stockProductRows } from "./stock-catalogue";

const finishTokens: Array<[RegExp, string]> = [
  [/\bD\.?\s*GRY\b/, "Dark grey"],
  [/\b(BLK|BK)\b/, "Black"],
  [/\bCHR(OME)?\b/, "Chrome"],
  [/\b(SLV|SILVER)\b/, "Silver"],
  [/\b(GLD|GOLD)\b/, "Gold"],
  [/\b(GRY|GREY)\b/, "Grey"],
  [/\b(WHT|WHITE)\b/, "White"],
  [/\b(GRN|GREEN)\b/, "Green"],
  [/\b(BLU|BLUE)\b/, "Blue"],
  [/\bRED\b/, "Red"],
  [/\b(YLW|YEL|YELLOW)\b/, "Yellow"],
  [/\b(MRN|MAROON)\b/, "Maroon"],
  [/\b(ORG|ORANGE)\b/, "Orange"],
  [/\b(WOODEN|WOOD)\b/, "Wood finish"],
];

const materialTokens: Array<[RegExp, string]> = [
  [/\bS\/S\b/, "Stainless steel"],
  [/\bFIBER\s+GLASS\b|\bFIBREGLASS\b/, "Fibreglass"],
  [/\bABS\b/, "ABS"],
  [/\bPVC\b/, "PVC"],
  [/\b(ALM|ALUMINIUM|ALUMINUM)\b/, "Aluminium"],
  [/\bIRON\b/, "Iron"],
  [/\bPLASTIC\b/, "Plastic"],
  [/\bRUBBER\b/, "Rubber"],
  [/\bLEATHER\b/, "Leather"],
];

const lightTokens: Array<[RegExp, string]> = [
  [/\bLED\b/, "LED"],
  [/\bHID\b/, "HID"],
  [/\bXENON\b/, "Xenon"],
  [/\bHALOGEN\b/, "Halogen"],
  [/\bLASER\b/, "Laser"],
  [/\bPROJECTOR\b/, "Projector"],
];

const firstMatch = (text: string, tokens: Array<[RegExp, string]>): string | null => {
  for (const [pattern, label] of tokens) {
    if (pattern.test(text)) return label;
  }
  return null;
};

export const deriveSpecs = (name: string): ProductSpec[] => {
  const text = name.toUpperCase();
  const specs: ProductSpec[] = [];

  const finish = firstMatch(text, finishTokens);
  if (finish) specs.push({ label: "Finish", value: finish });

  const material = firstMatch(text, materialTokens);
  if (material) specs.push({ label: "Material", value: material });

  const light = firstMatch(text, lightTokens);
  if (light) specs.push({ label: "Light source", value: light });

  const position: string[] = [];
  if (/\bF&R\b/.test(text)) position.push("Front & rear");
  else {
    if (/(?:^|\s)FRONT\b|(?:^|\s)F-(?=[A-Z])/.test(text)) position.push("Front");
    if (/(?:^|\s)REAR\b|(?:^|\s)R-(?=[A-Z])/.test(text)) position.push("Rear");
  }
  if (position.length > 0) specs.push({ label: "Position", value: position.join(" / ") });

  const side: string[] = [];
  if (/\b(LH|L\/H|LEFT)\b/.test(text)) side.push("Left");
  if (/\b(RH|R\/H|RIGHT)\b/.test(text)) side.push("Right");
  if (side.length === 0 && /(?:\(L\+R\)|\bL\/R\b|\bL&R\b)/.test(text)) side.push("Left & right");
  if (side.length > 0) specs.push({ label: "Side", value: side.join(" / ") });

  const packMatch =
    text.match(/(?<![A-Z0-9])(\d{1,2})\s*(?:P|PC|PCS|PCE)(?![A-Z0-9])/) ??
    text.match(/(?<![A-Z0-9])(\d{1,2})\s*P(?=\))/);
  if (packMatch?.[1]) {
    specs.push({ label: "Pack", value: `${packMatch[1]} pieces` });
  } else if (/\bPAIR\b/.test(text)) {
    specs.push({ label: "Pack", value: "Pair" });
  } else if (/\bSET\b/.test(text)) {
    specs.push({ label: "Pack", value: "Set" });
  }

  const sizeMatch = text.match(
    /(?<![A-Z0-9])(\d{2,4}(?:\.\d+)?\s*[X×]\s*\d{2,4}(?:\.\d+)?(?:\s*[X×]\s*\d{1,4}(?:\.\d+)?)?)(?![A-Z0-9])/,
  );
  if (sizeMatch?.[1]) {
    specs.push({
      label: "Size",
      value: sizeMatch[1].replace(/\s*[X×]\s*/g, " × "),
    });
  }

  const capacity = text.match(/\b(\d+(?:\.\d+)?)\s*(L|LTR|LITRE|LITRES|TON|TONS|MAH)\b/);
  if (capacity?.[1] && capacity[2]) {
    const unit = capacity[2];
    specs.push({
      label: unit === "MAH" ? "Battery" : "Capacity",
      value: `${capacity[1]} ${unit === "MAH" ? "mAh" : unit.startsWith("L") ? "L" : "ton"}`,
    });
  }

  const electrical = text.match(/\b(\d+(?:\.\d+)?)\s*(V|VOLT|W|WATT)\b/);
  if (electrical?.[1] && electrical[2]) {
    const unit = electrical[2];
    specs.push({
      label: "Electrical",
      value: `${electrical[1]}${unit === "VOLT" ? "V" : unit === "WATT" ? "W" : unit}`,
    });
  }

  return specs;
};

const fnv1a = (value: string, seed: number): number => {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const opaqueId = (sku: string): string =>
  `p${fnv1a(sku, 0x811c9dc5).toString(36)}${fnv1a(sku, 0x9e3779b9).toString(36)}`;

const buildDescription = (categoryIndex: number, inStock: boolean): string => {
  const category = stockCategories[categoryIndex] ?? stockCategories[0];
  const availability = inStock
    ? "In stock now for UAE-wide delivery or branch collection."
    : "Currently sold out — contact our team to check availability or alternatives.";
  return `${category.blurb} ${availability} Confirm vehicle fitment for your vehicle before ordering.`;
};

const usedIds = new Set<string>();

export const shopProducts: ServerProduct[] = stockProductRows.map(
  ([name, sku, stock, price, categoryIndex], index) => {
    const category = stockCategories[categoryIndex] ?? stockCategories[0];
    const slug = slugify(name);
    const baseId = opaqueId(sku);
    let id = baseId;
    let suffix = 1;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    const inStock = stock > 0;
    return {
      id,
      slug,
      sku,
      name,
      category: category.title,
      description: buildDescription(categoryIndex, inStock),
      price,
      currency: CURRENCY,
      image:
        categoryIndex === 0
          ? (lightingImages[index % lightingImages.length] ?? lightingImages[0]!)
          : category.image,
      options: [],
      specs: deriveSpecs(name),
      rating: 0,
      reviews: 0,
      inStock,
    };
  },
);

const countsByCategory = new Map<string, number>();
for (const product of shopProducts) {
  countsByCategory.set(product.category, (countsByCategory.get(product.category) ?? 0) + 1);
}

export const shopCategories: CategorySummary[] = stockCategories.map((category) => ({
  title: category.title,
  slug: category.slug,
  blurb: category.blurb,
  count: countsByCategory.get(category.title) ?? 0,
  image: category.image,
}));
