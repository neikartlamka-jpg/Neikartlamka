import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { newPhone, ORIGIN, signIn } from "./helpers";

function get(path: string, token?: string) {
  return app.request(`/api/auth${path}`, {
    headers: {
      origin: ORIGIN,
      "x-forwarded-for": "10.82.0.1",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
}

describe("passkeys (Better Auth passkey plugin)", () => {
  it("needs a session to add or list passkeys", async () => {
    expect((await get("/passkey/generate-register-options")).status).toBe(401);
    expect((await get("/passkey/list-user-passkeys")).status).toBe(401);
  });

  it("offers registration bound to the NEIKart relying party after a fresh sign-in", async () => {
    const token = await signIn(newPhone());
    const r = await get("/passkey/generate-register-options", token);
    expect(r.status).toBe(200);
    const body = (await r.json()) as { challenge: string; rp: { id: string; name: string } };
    expect(body.rp).toEqual({ id: "localhost", name: "NEIKart" });
    expect(body.challenge.length).toBeGreaterThan(10);

    const list = await get("/passkey/list-user-passkeys", token);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual([]);
  });

  it("gives sign-in options without a session", async () => {
    const r = await get("/passkey/generate-authenticate-options");
    expect(r.status).toBe(200);
    expect(((await r.json()) as { challenge?: string }).challenge).toBeTruthy();
  });
});
