import { describe, expect, it } from "vitest";
import { MIN_PASSWORD_LENGTH, passwordProblem } from "./password";

describe("passwordProblem (phase3plan.md section 10, NIST 800-63B)", () => {
  it("asks for at least 10 characters and nothing else about composition", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(10);
    expect(passwordProblem("short pw")).toMatch(/at least 10/);
    expect(passwordProblem("river tea lamka bicycle")).toBeNull(); // spaces, no digits, no symbols: fine
    expect(passwordProblem("ALLCAPSBUTLONG")).toBeNull();
  });

  it.each([
    "password123",
    "Password@2026",
    "1234567890",
    "qwertyuiop",
    "iloveyou12345",
    "!!password!!",
    "aaaaaaaaaaaa",
    "abababababab",
    "neikart2027",
    "Manipur12345",
  ])("refuses the known or guessable %s", (pw) => {
    expect(passwordProblem(pw)).toMatch(/too easy to guess/);
  });

  it("refuses the person's own email name, name or phone number", () => {
    expect(passwordProblem("lalmuanpuia1", { email: "lalmuanpuia@example.com" })).toMatch(/your name, email or phone/);
    expect(passwordProblem("my9876543210!", { phone: "+919876543210" })).toMatch(/your name, email or phone/);
    expect(passwordProblem("Thangboi Kipgen", { name: "Thangboi Kipgen" })).toMatch(/your name, email or phone/);
    expect(passwordProblem("river tea lamka bicycle", { email: "lalmuanpuia@example.com", phone: "+919876543210" })).toBeNull();
  });
});
