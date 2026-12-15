export const PHONE = "+971 4 271 1444";
export const PHONE_HREF = "tel:+97142711444";
export const SHOP_PHONE = "+971 4 2717 235";
export const SHOP_PHONE_HREF = "tel:+97142717235";
export const EMAIL = "info@aldohageneral.ae";
export const WEBSITE = "WWW.aldohageneral.ae";
export const WHATSAPP_1 = { label: "+971 50 651 6526", href: "https://wa.me/971506516526" };
export const WHATSAPP_2 = { label: "+971 52 260 5438", href: "https://wa.me/971522605438" };

export const productCategories = [
  {
    title: "Automotive lighting",
    blurb: "Visibility, safety and signature looks for every drive.",
    items: [
      "Automotive lamps & bulbs",
      "Car headlights",
      "Reflector lights",
      "Daytime running lights (DRL)",
      "Roof lights",
      "Door shadow lights",
      "Emergency & warning lights",
      "Light frames & mounts",
      "Interior car lights",
      "Spotlights",
      "Tail lights",
      "Third brake lights",
    ],
  },
  {
    title: "4x4 & exterior upgrades",
    blurb: "Off-road utility, body styling and protection for SUVs and pickups.",
    items: [
      "Air intake snorkels",
      "Air compressors",
      "Body kits",
      "Bed liners",
      "Front bumpers",
      "Rear bumpers",
      "Door sills & panels",
      "Side fenders & trim",
      "Front grilles",
      "Spoilers",
      "Window trim",
      "Frame guards",
      "Vent shades",
      "Roll bars",
      "Side steps / running boards",
      "Air flow accessories",
      "Side stickers",
      "Roof racks & cargo baskets",
      "Side mirrors",
      "Engine / hood guards",
    ],
  },
  {
    title: "Interior & decorative accessories",
    blurb: "Personalization, protection, comfort and convenience details.",
    items: [
      "Armrests",
      "Center console boxes",
      "Car covers",
      "Car door handles",
      "Exterior stickers & decals",
      "Number plate holders & accessories",
      "Car stickers",
      "Sun visors",
      "Dashboard accessories",
      "Door edge guards",
      "Exterior chrome accessories",
      "Exhaust accessories",
      "Gearbox accessories",
      "Interior decoration accessories",
      "Carpets & mats",
      "Mud flaps",
      "Tool kits",
      "Seat covers",
      "Steering wheel accessories",
      "Gear knobs",
    ],
  },
  {
    title: "Electronics & comfort systems",
    blurb: "Entertainment, safety and everyday convenience on the road.",
    items: [
      "AC control panels",
      "Antennas & components",
      "Car alarm systems",
      "Car cameras",
      "Keyless entry systems",
      "Car stereos & speakers",
      "Mobile holders",
      "Multimedia systems",
      "Navigation frames & wiring",
      "Car refrigerators / cooling boxes",
      "Horns & sirens",
      "Jump starters",
      "Parking sensors",
      "Seat fans & heating systems",
      "Steering wheels & switches",
    ],
  },
];

// Short list used on the homepage.
export const products = [...productCategories.map((c) => c.title), "Trade & wholesale supply"];

export const vehicleMakes = [
  {
    make: "Toyota",
    models: [
      "Land Cruiser",
      "Prado",
      "FJ Cruiser",
      "Camry",
      "Corolla",
      "RAV4",
      "Fortuner",
      "Tundra",
      "Hilux Pickup (Vigo / Revo / Travo)",
    ],
  },
  { make: "Nissan", models: ["Patrol", "Safari", "Super Safari", "Nissan Pickup"] },
  { make: "Mitsubishi", models: ["Pajero", "Pajero Pickup"] },
  { make: "GMC", models: ["Selected models and compatible accessories"] },
  { make: "Chinese vehicle brands", models: ["Jetour", "BYD", "Tank", "iCar"] },
];

export const brands = ["Toyota", "Nissan", "Mitsubishi", "GMC", "Jetour", "BYD", "Tank", "iCar"];

/**
 * Authorised dealer brands. Rendered as typographic wordmarks in each brand's
 * own colour (see components/site/BrandLogo); swap in official logo files here
 * once the artwork is available.
 */
export const authorisedBrands = [
  "DEPO",
  "NEW-CK",
  "FITT",
  "UNCLE",
  "WINBO",
  "EAGLE EYES",
  "MAXLINER",
];

export const services = [
  ["4x4 accessory supply", "Product range for SUVs, off-road vehicles and pickups."],
  ["Vehicle-specific selection", "Accessory categories organized around popular makes and models."],
  [
    "Lighting & styling",
    "Automotive lighting, body styling, exterior trim and protective accessories.",
  ],
  [
    "Interior & electronics",
    "Interior accessories, multimedia, cameras, sensors and comfort products.",
  ],
  [
    "Trade & wholesale enquiries",
    "Product enquiries and supply support for retailers, workshops and trading customers.",
  ],
];

export const leadership = [
  {
    name: "Shaed Ismail Abbadi",
    role: "Managing Director",
    initials: "SA",
    quote:
      "Trust is earned through consistency. Our goal is to help every customer find the right accessories, backed by dependable service and a relationship that lasts.",
  },
  {
    name: "Abdulla Shayan",
    role: "General Manager",
    initials: "AS",
    quote:
      "Great service starts with understanding the customer. We work to make product selection practical, responsive and reliable for every vehicle and every business.",
  },
];

export const branches = [
  {
    name: "Deira Main Outlets",
    place: "Ayal Nasir Hub",
    detail: "Al Musalla Road / Sikka 21 Street, near Hyatt Regency and Palm Deira Metro",
  },
  {
    name: "Deira Corporate Office",
    place: "Galleria Shopping Mall",
    detail: "Office 123, 1st Floor, Al Corniche, Deira, Dubai",
  },
  {
    name: "Ras Al Khor",
    place: "Al Aweer New Automarket",
    detail: "Block 7, Office 63, Ras Al Khor Industrial 3, next to Sahara Motors",
  },
  {
    name: "Al Nahda",
    place: "Dubai",
    detail: "Active trade counter serving nearby workshops and fleets",
  },
  {
    name: "Souq Al Haraj",
    place: "Sharjah",
    detail: "Active trade counter in the region's automotive market",
  },
];

export const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Wide banner artwork for the page headers.
 *
 * Rendered through the workspace image endpoint so the repo does not have to
 * carry large binaries; each header lays a navy veil over the photo so the
 * title stays legible. Swap any value for a real photo URL when photography is
 * available — the header only needs the path.
 */
const banner = (prompt: string) =>
  `/api/ide/v1/text_to_image?prompt=${encodeURIComponent(prompt)}&image_size=landscape_16_9`;

export const pageBanners = {
  about: banner(
    "cinematic wide photograph of a large automotive spare parts warehouse in Dubai, tall shelves stacked with boxed car accessories and 4x4 parts, warm industrial lighting, deep shadows, dark moody tones",
  ),
  products: banner(
    "cinematic wide photograph of automotive lighting and 4x4 accessories arranged on a dark workshop bench, LED headlights, off-road spotlights, chrome trim parts, dramatic studio lighting, deep dark background",
  ),
  trade: banner(
    "cinematic wide photograph of an automotive parts distribution warehouse loading bay in Dubai, pallets of boxed car accessories and a loading van, warm industrial lighting, deep shadows, dark moody tones",
  ),
  branches: banner(
    "cinematic wide photograph of a Deira Dubai street lined with automotive shops and car parts storefronts at dusk, warm shop lights, dark moody sky",
  ),
  contact: banner(
    "cinematic wide photograph of a modern automotive trade office interior in Dubai, service counter with car parts on display shelves, warm lighting, dark tones",
  ),
  cart: banner(
    "cinematic wide photograph of car accessories and boxed auto parts laid out on a dark counter ready for packing, studio lighting, moody dark background",
  ),
  checkout: banner(
    "cinematic wide photograph of a delivery van being loaded with boxed car parts in a Dubai warehouse at dusk, warm light, dark moody tones",
  ),
};

/** Who the trade desk serves. */
export const tradeSegments = [
  ["Automotive retailers", "Stock the accessory lines your walk-in customers ask for."],
  ["Workshops & garages", "Fitment-ready parts for the vehicles you service every day."],
  ["Fleets & utility operators", "Repeat supply for pickups, SUVs and working vehicles."],
  ["Wholesalers & traders", "Bulk and mixed-SKU orders for onward distribution."],
];

/** What the trade programme includes — no figures, quoted per requirement. */
export const tradeBenefits = [
  ["Trade pricing on request", "Send your requirement list and we quote line by line."],
  ["Vehicle-specific sourcing", "We match the part to the make, model and year you specify."],
  ["Priority stock allocation", "Regular accounts get first call on incoming stock."],
  ["Mixed-SKU orders", "Combine lighting, exterior, interior and electronics in one shipment."],
  ["UAE-wide distribution", "Collect from our Dubai branches or arrange delivery."],
  ["A named account contact", "One point of contact for quotes, orders and follow-up."],
];

/** Online-shop questions, answered without inventing policy details. */
export const shopFaqs = [
  [
    "How do I place an order?",
    "Add what you need to your cart, choose the options for each item and check out. Payment is taken on our secure payment page and you receive an order reference straight away.",
  ],
  [
    "Is online payment secure?",
    "Card details are entered on our payment provider's hosted page. They are never sent to, seen by or stored on this website.",
  ],
  [
    "Will the part fit my vehicle?",
    "Fitment and availability vary by model year, trim and specification. Send us your vehicle details with the enquiry and we will confirm before dispatch.",
  ],
  [
    "Do you deliver across the UAE?",
    "Yes. Orders can be delivered within the UAE, or collected from our Deira, Ras Al Khor and Sharjah trade counters. Our team confirms the arrangement with you after checkout.",
  ],
  [
    "Can I buy at trade prices?",
    "Retailers, workshops, fleets and traders can request trade pricing from our trade desk — share your requirement list and we will quote.",
  ],
  [
    "Can I order by phone or WhatsApp?",
    "Of course. Call the office or message us on WhatsApp and the team will take the order manually, including items not listed online.",
  ],
];
