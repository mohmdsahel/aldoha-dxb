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

  it("scopes fulfillment and email permissions", () => {
    expect(can("warehouse", "fulfillment.read")).toBe(true);
    expect(can("warehouse", "fulfillment.write")).toBe(true);
    expect(can("warehouse", "emails.read")).toBe(false);
    expect(can("warehouse", "emails.write")).toBe(false);
    expect(can("warehouse", "payments.write")).toBe(false);
    expect(can("support", "fulfillment.write")).toBe(true);
    expect(can("support", "emails.read")).toBe(true);
    expect(can("support", "emails.write")).toBe(true);
    expect(can("support", "payments.write")).toBe(false);
    expect(can("manager", "fulfillment.write")).toBe(true);
    expect(can("manager", "emails.write")).toBe(true);
    expect(can("manager", "payments.write")).toBe(true);
    expect(can("customer", "fulfillment.read")).toBe(false);
    expect(can("customer", "emails.read")).toBe(false);
  });

  it("grants admin every permission", () => {
    for (const permission of PERMISSIONS) {
      expect(can("admin", permission)).toBe(true);
    }
  });

  it("scopes warehouse, support and manager capabilities", () => {
    expect(can("warehouse", "inventory.write")).toBe(true);
    expect(can("warehouse", "orders.write")).toBe(false);
    expect(can("warehouse", "catalogue.read")).toBe(true);
    expect(can("warehouse", "catalogue.write")).toBe(false);
    expect(can("support", "orders.write")).toBe(true);
    expect(can("support", "catalogue.read")).toBe(true);
    expect(can("support", "catalogue.write")).toBe(false);
    expect(can("support", "users.write")).toBe(false);
    expect(can("manager", "offers.write")).toBe(true);
    expect(can("manager", "catalogue.write")).toBe(true);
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
