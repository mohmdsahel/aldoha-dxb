export const PHONE = "+971 4 271 1444";
export const PHONE_HREF = "tel:+97142711444";
export const SHOP_PHONE = "+971 4 2717 235";
export const SHOP_PHONE_HREF = "tel:+97142717235";
export const EMAIL = "info@aldohageneral.ae";
export const WEBSITE = "aldohageneral.ae";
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
export const products = [
  ...productCategories.map((c) => c.title),
  "Trade & wholesale supply",
];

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

export const services = [
  ["4x4 accessory supply", "Product range for SUVs, off-road vehicles and pickups."],
  ["Vehicle-specific selection", "Accessory categories organized around popular makes and models."],
  ["Lighting & styling", "Automotive lighting, body styling, exterior trim and protective accessories."],
  ["Interior & electronics", "Interior accessories, multimedia, cameras, sensors and comfort products."],
  ["Trade & wholesale enquiries", "Product enquiries and supply support for retailers, workshops and trading customers."],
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
