import { describe, expect, it, vi } from "vitest";
import { safeDbMessage } from "@/lib/errors";

const ctx = { fallback: "Fallback.", scope: "test" };

describe("safeDbMessage", () => {
  it("shows our own role messages but hides generic RLS errors", () => {
    expect(safeDbMessage({ code: "42501", message: "Only managers can approve companies" }, ctx)).toBe("Only managers can approve companies");
    expect(
      safeDbMessage({ code: "42501", message: "Your company account is awaiting manager approval" }, ctx),
    ).toBe("Your company account is awaiting manager approval");
    expect(safeDbMessage({ code: "42501", message: 'new row violates row-level security policy for table "trucks"' }, ctx)).toBe(
      "You do not have permission to do this.",
    );
  });

  it("shows short business-rule messages (P0001)", () => {
    expect(safeDbMessage({ code: "P0001", message: "Slot is full" }, ctx)).toBe("Slot is full");
    expect(safeDbMessage({ code: "P0001", message: "x".repeat(201) }, { ...ctx })).toBe("Fallback.");
  });

  it("never leaks constraint names", () => {
    expect(safeDbMessage({ code: "23505", message: 'duplicate key value violates unique constraint "trucks_registration_number_key"' }, ctx)).toBe(
      "This record already exists.",
    );
    expect(safeDbMessage({ code: "23514", message: 'violates check constraint "trucks_driver_phone_format"' }, ctx)).toBe(
      "Some of the details entered are not valid.",
    );
  });

  it("uses code overrides and logs unknown errors", () => {
    expect(safeDbMessage({ code: "23505", message: "dup" }, { ...ctx, byCode: { "23505": "Already registered." } })).toBe("Already registered.");
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(safeDbMessage({ code: "XX000", message: "internal" }, ctx)).toBe("Fallback.");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(safeDbMessage(null, ctx)).toBe("Fallback.");
  });
});
