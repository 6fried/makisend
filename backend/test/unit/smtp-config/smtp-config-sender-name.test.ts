/**
 * The sender display name, end to end: migration 0008, the HTTP routes, and the way it
 * is stored.
 *
 * ── Failure analysis (written before the code) ──
 *  M1  The migration rewrites or breaks a configuration created before it: the row must
 *      come out untouched, with no name (it keeps sending the bare address).
 *  M2  An INSERT that does not know the new column (the `user:create` script, an older
 *      deploy running against the new schema) must still work.
 *  M3  The name is stored in clear in D1: it must be ciphertext, like the rest of the
 *      configuration, and read back exactly through the API.
 *  M4  The name cannot be removed: PUT with an empty name must clear it, and the API must
 *      then answer null instead of an empty string.
 *  M5  A name with accents and an apostrophe is mangled by the round trip.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "@/index";
import type { Bindings } from "@/index";

const dir = join(import.meta.dirname, "../../../drizzle");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const upTo = (n: number) => files.filter((f) => Number(f.slice(0, 4)) <= n);
const statements = (names: string[]) =>
  names.flatMap((f) =>
    readFileSync(join(dir, f), "utf-8")
      .split("--> statement-breakpoint")
      .map((x) => x.trim())
      .filter(Boolean),
  );

const NAME = "L'équipe Ludi Lyfe";
const ADDRESS = "noreply@ludilyfe.sixfried.com";

let mf: Miniflare;
let d1: D1Database;

async function freshD1(): Promise<{ mf: Miniflare; d1: D1Database }> {
  const m = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    compatibilityDate: "2026-07-10",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["makisend_db"],
  });
  return { mf: m, d1: await m.getD1Database("makisend_db") };
}

describe("M1/M2 migration 0008 on a database that already holds a configuration", () => {
  beforeAll(async () => {
    ({ mf, d1 } = await freshD1());
    for (const sql of statements(upTo(7))) await d1.prepare(sql).run();
    await d1.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('u1','n','a@b.co',0,0,0)").run();
    await d1
      .prepare("INSERT INTO smtp_config (id, user_id, smtphostname, smtpusername, smtppassword, sender_email) VALUES ('old','u1','enc-h','enc-u','enc-p','enc-s')")
      .run();
    for (const sql of statements(files.filter((f) => Number(f.slice(0, 4)) === 8))) await d1.prepare(sql).run();
  });
  afterAll(async () => { await mf.dispose(); });

  it("M1 the existing configuration is untouched and now has no name", async () => {
    const row = await d1
      .prepare("SELECT smtphostname, smtpusername, smtppassword, sender_email, sender_name FROM smtp_config WHERE id='old'")
      .first();
    expect(row).toEqual({ smtphostname: "enc-h", smtpusername: "enc-u", smtppassword: "enc-p", sender_email: "enc-s", sender_name: null });
  });

  it("M2 an INSERT that does not know the new column still works, and the name can be NULL", async () => {
    await d1
      .prepare("INSERT INTO smtp_config (id, user_id, smtphostname, smtpusername, smtppassword, sender_email) VALUES ('new','u1','h','u','p','s')")
      .run();
    const row = await d1.prepare("SELECT sender_name FROM smtp_config WHERE id='new'").first();
    expect(row).toEqual({ sender_name: null });

    await d1.prepare("UPDATE smtp_config SET sender_name = NULL WHERE id='old'").run();
  });
});

describe("M3/M4/M5 the name through the HTTP routes, on the full schema", () => {
  const ORIGIN = "http://localhost:4321";
  let env: Bindings;
  let cookie = "";
  let m2: Miniflare;
  const call = (path: string, init: RequestInit = {}) =>
    app.request(
      path,
      { ...init, headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: cookie, ...(init.headers ?? {}) } },
      env,
    );
  const stored = (id: string) =>
    env.makisend_db.prepare("SELECT sender_name FROM smtp_config WHERE id=?").bind(id).first<{ sender_name: string | null }>();

  beforeAll(async () => {
    const f = await freshD1();
    m2 = f.mf;
    for (const sql of statements(files)) await f.d1.prepare(sql).run();
    env = {
      AES_256_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      makisend_db: f.d1,
      BETTER_AUTH_SECRET: "test-secret",
      BETTER_AUTH_URL: "http://localhost:8787",
      FRONTEND_URL: ORIGIN,
      RATE_LIMIT: "off",
    } as unknown as Bindings;
    const res = await app.request(
      "/api/auth/sign-up/email",
      { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: JSON.stringify({ email: "owner@example.com", password: "password123" }) },
      env,
    );
    const h = res.headers as Headers & { getSetCookie?: () => string[] };
    cookie = (h.getSetCookie ? h.getSetCookie() : [h.get("set-cookie")]).map((c) => (c ?? "").split(";")[0]).join("; ");
  });
  afterAll(async () => { await m2.dispose(); });

  const payload = {
    smtpHostname: "smtp.zeptomail.eu",
    smtpPort: 587,
    smtpUsername: "emailapikey",
    smtpPassword: "PHtE6r0",
    senderEmail: ADDRESS,
  };
  let id = "";

  it("M3 a configuration is created with its name, stored encrypted and read back whole", async () => {
    const res = await call("/smtp-config", { method: "POST", body: JSON.stringify({ ...payload, senderName: NAME }) });
    const body = (await res.json()) as { config: { id: string; senderName: string | null; senderEmail: string } };
    expect(res.status).toBe(201);
    expect(body.config).toMatchObject({ senderName: NAME, senderEmail: ADDRESS });
    id = body.config.id;

    const cell = await stored(id);
    expect(cell?.sender_name).toBeTruthy();
    expect(cell?.sender_name).not.toContain("Ludi");
    expect(cell?.sender_name).not.toContain("équipe");
    // The ciphertext is the {"kid","iv","data"} envelope the rest of the configuration uses.
    expect(Object.keys(JSON.parse(cell!.sender_name!) as object).sort()).toEqual(["data", "iv", "kid"]);

    const read = await call(`/smtp-config/${id}`);
    expect(((await read.json()) as { config: { senderName: string } }).config.senderName).toBe(NAME);

    const list = await call("/smtp-config");
    const { configs } = (await list.json()) as { configs: { id: string; senderName: string | null }[] };
    expect(configs.find((c) => c.id === id)?.senderName).toBe(NAME);
  });

  it("M4 the name can be changed, then removed, and the address is still the same", async () => {
    const renamed = await call(`/smtp-config/${id}`, { method: "PUT", body: JSON.stringify({ senderName: "Ludi Lyfe" }) });
    expect(((await renamed.json()) as { config: { senderName: string } }).config.senderName).toBe("Ludi Lyfe");
    expect((await stored(id))?.sender_name).not.toContain("Ludi");

    const cleared = await call(`/smtp-config/${id}`, { method: "PUT", body: JSON.stringify({ senderName: "" }) });
    const body = (await cleared.json()) as { config: { senderName: string | null; senderEmail: string } };
    expect(body.config.senderName).toBeNull();
    expect(body.config.senderEmail).toBe(ADDRESS);
    // NULL, not an empty ciphertext: the row is back to the old bare-address shape.
    expect((await stored(id))?.sender_name).toBeNull();
  });

  it("M5 a name with accents, an apostrophe and a quote survives the round trip exactly", async () => {
    const exotic = "L' équipe «Ludi Lyfe» — n°1";
    const res = await call(`/smtp-config/${id}`, { method: "PUT", body: JSON.stringify({ senderName: exotic }) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { config: { senderName: string } }).config.senderName).toBe(exotic);
  });

  it("M4 a name with a line break is refused with the reason, and nothing is stored", async () => {
    const before = (await stored(id))?.sender_name;
    const res = await call(`/smtp-config/${id}`, { method: "PUT", body: JSON.stringify({ senderName: "L'équipe\r\nBcc: evil@example.com" }) });
    const body = (await res.json()) as { details: { fieldErrors: Record<string, string[]> } };
    expect(res.status).toBe(400);
    expect(body.details.fieldErrors.senderName?.[0]).toMatch(/line break/);
    expect((await stored(id))?.sender_name).toBe(before);
  });
});
