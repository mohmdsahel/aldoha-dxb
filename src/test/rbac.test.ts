import { describe, expect, it } from "vitest";
import { can, isRole, isStaffRole, PERMISSIONS, permissionsFor, ROLES } from "@/lib/rbac";

describe("rbac", () => {
  it("recognises only known roles", () => {
    expect(isRole("admin")).toBe(true);
    expect(isRole("superuser")).toBe(false);
    expect(isRole(null)).toBe(false);
  });

  it("gives customers no admin permissions", () => {
    expect(permissionsFor("customer")).toEqual([]);
    expect(isStaffRole("customer")).toBe(false);
  });

  it("grants admin every permission", () => {
    for (const permission of PERMISSIONS) {
      expect(can("admin", permission)).toBe(true);
    }
  });

  it("scopes warehouse, support and manager capabilities", () => {
    expect(can("warehouse", "inventory.write")).toBe(true);
    expect(can("warehouse", "orders.write")).toBe(false);
    expect(can("support", "orders.write")).toBe(true);
    expect(can("support", "users.write")).toBe(false);
    expect(can("manager", "offers.write")).toBe(true);
    expect(can("manager", "users.write")).toBe(false);
    expect(can("manager", "settings.write")).toBe(false);
    expect(can("manager", "settings.read")).toBe(true);
  });

  it("classifies all non-customer roles as staff", () => {
    for (const role of ROLES) {
      expect(isStaffRole(role)).toBe(role !== "customer");
    }
  });
});
