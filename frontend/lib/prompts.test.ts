import { describe, expect, it } from "vitest";
import {
  SLUG_PATTERN,
  extractVariables,
  isValidSlug,
  slugify,
  validateNewPrompt,
} from "@/lib/prompts";

describe("slugify", () => {
  it("lowercases and hyphenates spaces and punctuation", () => {
    expect(slugify("Hello, World!")).toBe("hello-world");
  });
  it("replaces unicode with separators", () => {
    expect(slugify("Café Menü")).toBe("caf-men");
  });
  it("strips leading and trailing separators", () => {
    expect(slugify("  --Hello--  ")).toBe("hello");
  });
  it("truncates to 64 chars without a trailing hyphen", () => {
    const out = slugify("a".repeat(63) + " b");
    expect(out).toBe("a".repeat(63));
    expect(slugify("a".repeat(100))).toHaveLength(64);
  });
  it("returns empty for empty or symbol-only input", () => {
    expect(slugify("")).toBe("");
    expect(slugify("!!!")).toBe("");
    expect(slugify("日本語")).toBe("");
  });
  it("always yields empty or a valid slug", () => {
    for (const s of ["_x", "A b c", "x".repeat(80), "-", "1 2 3", "é" + "a".repeat(70)]) {
      const out = slugify(s);
      expect(out === "" || SLUG_PATTERN.test(out)).toBe(true);
    }
  });
});

describe("isValidSlug", () => {
  it("accepts valid slugs", () => {
    expect(isValidSlug("my-prompt-1")).toBe(true);
    expect(isValidSlug("a".repeat(64))).toBe(true);
  });
  it("rejects uppercase, leading hyphen, too long, empty", () => {
    expect(isValidSlug("My-Prompt")).toBe(false);
    expect(isValidSlug("my_prompt")).toBe(false);
    expect(isValidSlug("-abc")).toBe(false);
    expect(isValidSlug("a".repeat(65))).toBe(false);
    expect(isValidSlug("")).toBe(false);
  });
});

describe("extractVariables", () => {
  it("dedupes by first occurrence and keeps order", () => {
    expect(extractVariables("{{b}} {{a}} {{b}}").map(v => v.name)).toEqual(["b", "a"]);
  });
  it("ignores invalid names", () => {
    expect(extractVariables("{{1x}} {{a-b}} {{ok}}").map(v => v.name)).toEqual(["ok"]);
  });
  it("works across system and user text with defaults", () => {
    expect(extractVariables("sys {{x}}\nuser {{y}}")).toEqual([
      { name: "x", type: "string", required: true, default_value: null },
      { name: "y", type: "string", required: true, default_value: null },
    ]);
  });
});

describe("validateNewPrompt", () => {
  const ok = { name: "N", slug: "n", userPrompt: "hi" };
  it("returns no errors when valid", () => {
    expect(validateNewPrompt(ok)).toEqual({});
  });
  it("requires name", () => {
    expect(validateNewPrompt({ ...ok, name: "  " }).name).toBe("Name is required");
  });
  it("requires slug", () => {
    expect(validateNewPrompt({ ...ok, slug: "" }).slug).toBe("Slug is required");
  });
  it("rejects invalid slug", () => {
    expect(validateNewPrompt({ ...ok, slug: "Bad Slug" }).slug).toBe(
      "Use lowercase letters, numbers or -; start with a letter or number; max 64 characters",
    );
  });
  it("requires non-blank user prompt", () => {
    expect(validateNewPrompt({ ...ok, userPrompt: " \n " }).userPrompt).toBe("User prompt is required");
  });
});
