import { describe, expect, test } from "bun:test";
import { tableMissing } from "../src/lib/consequence-memory.server";

describe("consequence memory degradation", () => {
  test("a missing table disables the persisted store", () => {
    expect(tableMissing({ code: "PGRST205", message: "Could not find the table" })).toBe(true);
    expect(tableMissing({ code: "42P01", message: "relation does not exist" })).toBe(true);
    expect(tableMissing({ message: "Could not find the table 'x' in the schema cache" })).toBe(
      true,
    );
  });

  test("a transient error does not disable the store", () => {
    expect(
      tableMissing({ code: "57014", message: "canceling statement due to statement timeout" }),
    ).toBe(false);
    expect(tableMissing({ message: "connection reset" })).toBe(false);
    expect(tableMissing(null)).toBe(false);
  });
});
