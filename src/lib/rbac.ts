export const ROLES = ["customer", "support", "warehouse", "manager", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "catalogue.read",
  "catalogue.write",
  "inventory.read",
  "inventory.write",
  "orders.read",
  "orders.write",
  "fulfillment.read",
  "fulfillment.write",
  "emails.read",
  "emails.write",
  "payments.read",
  "payments.write",
  "offers.read",
  "offers.write",
  "users.read",
  "users.write",
  "reports.read",
  "settings.read",
  "settings.write",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  customer: [],
  support: [
    "catalogue.read",
    "orders.read",
    "orders.write",
    "fulfillment.read",
    "fulfillment.write",
    "emails.read",
    "emails.write",
    "payments.read",
    "users.read",
    "reports.read",
    "inventory.read",
  ],
  warehouse: [
    "catalogue.read",
    "inventory.read",
    "inventory.write",
    "orders.read",
    "fulfillment.read",
    "fulfillment.write",
  ],
  manager: [
    "catalogue.read",
    "catalogue.write",
    "inventory.read",
    "inventory.write",
    "orders.read",
    "orders.write",
    "fulfillment.read",
    "fulfillment.write",
    "emails.read",
    "emails.write",
    "payments.read",
    "payments.write",
    "offers.read",
    "offers.write",
    "users.read",
    "reports.read",
    "settings.read",
  ],
  admin: [...PERMISSIONS],
};

export const isRole = (value: unknown): value is Role =>
  typeof value === "string" && (ROLES as readonly string[]).includes(value);

export const can = (role: Role, permission: Permission): boolean =>
  ROLE_PERMISSIONS[role].includes(permission);

export const isStaffRole = (role: Role): boolean => role !== "customer";

export const permissionsFor = (role: Role): readonly Permission[] => ROLE_PERMISSIONS[role];
