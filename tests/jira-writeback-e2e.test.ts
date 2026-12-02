import { describe, it, expect, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
// The real helper (as run on the host's machine) in front of a fake Jira, and the real client behind it.
import { createJiraHelper } from "../public/jira-helper.mjs";
import { gatewayForHelper } from "@/jira/helper";

const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r)))); });
async function listen(s: Server): Promise<string> {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

const ORIGIN = "https://me.github.io";

/**
 * A Jira whose issue types have different estimate fields on their screens (as in real Jira):
 * the field the app discovers first (customfield_10022) is on NO screen here.
 */
async function startJira(screens: Record<string, { id: string; name: string }[]>) {
  const stored: Record<string, Record<string, unknown>> = {};
  const comments: string[] = [];
  const typeOf = (key: string) => (key.startsWith("INI") ? "Initiative" : "Story");
  const jira = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const url = new URL(req.url!, "http://x");
    const send = (code: number, o?: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(o === undefined ? "" : JSON.stringify(o)); };
    const m = url.pathname.match(/^\/jira\/rest\/api\/2\/issue\/([A-Z]+-\d+)(\/editmeta|\/comment)?$/);
    if (url.pathname === "/jira/rest/api/2/myself") return send(200, { displayName: "Tester" });
    if (url.pathname === "/jira/rest/api/2/field") {
      return send(200, [{ id: "customfield_10022", name: "Story point estimate" }, { id: "customfield_10002", name: "Story Points" }, { id: "summary", name: "Summary" }]);
    }
    if (!m) return send(404, { errorMessages: ["no route " + url.pathname] });
    const [, key, sub] = m;
    const screen = screens[typeOf(key)] ?? [];
    if (sub === "/editmeta" && req.method === "GET") {
      return send(200, { fields: Object.fromEntries([
        ["summary", { name: "Summary", schema: { type: "string" } }],
        ...screen.map((f) => [f.id, { name: f.name, schema: { type: "number", custom: "x" } }]),
      ]) });
    }
    if (sub === "/comment" && req.method === "POST") { comments.push(JSON.parse(body).body); return send(201, { id: "1" }); }
    if (!sub && req.method === "PUT") {
      const fields = JSON.parse(body).fields as Record<string, unknown>;
      for (const [id, v] of Object.entries(fields)) {
        if (!screen.some((f) => f.id === id)) {
          return send(400, { errorMessages: [], errors: { [id]: `Field '${id}' cannot be set. It is not on the appropriate screen, or unknown.` } });
        }
        (stored[key] ??= {})[id] = v;
      }
      return send(204);
    }
    return send(404, { errorMessages: ["unhandled"] });
  });
  const jiraUrl = `${await listen(jira)}/jira`;
  const helper = await listen(createJiraHelper({
    jira: { baseUrl: jiraUrl, token: "pat", auth: "bearer", storyPointsField: "customfield_10022" },
    origins: [ORIGIN],
  }));
  const gateway = gatewayForHelper(helper, { state: "connected", user: "Tester", jiraUrl, storyPointsField: "customfield_10022" });
  return { gateway, stored, comments };
}

// The browser sends an Origin header; Node's fetch does not, so add it for the helper's CORS check.
const realFetch = globalThis.fetch;
const withOrigin = ((i: RequestInfo | URL, init?: RequestInit) =>
  realFetch(i, { ...init, headers: { ...(init?.headers as Record<string, string>), origin: ORIGIN } })) as typeof fetch;
const origFetch = () => { globalThis.fetch = withOrigin; };
const restore = () => { globalThis.fetch = realFetch; };

describe("Jira write-back through the real helper (fake Jira with per-issue-type screens)", () => {
  it("a Story whose screen has 'Story Points' (not the discovered 'Story point estimate') is written", async () => {
    origFetch();
    try {
      const { gateway, stored, comments } = await startJira({ Story: [{ id: "customfield_10002", name: "Story Points" }], Initiative: [] });
      await gateway.writeEstimate("BMG-1", 5, "agreed");
      expect(stored["BMG-1"]).toEqual({ customfield_10002: 5 });
      expect(comments).toEqual(["agreed"]);
    } finally { restore(); }
  });

  it("an Initiative with a differently named number field ('Aufwand (Punkte)') is written to that field", async () => {
    origFetch();
    try {
      const { gateway, stored } = await startJira({ Story: [], Initiative: [{ id: "customfield_10300", name: "Aufwand (Punkte)" }] });
      await gateway.writeEstimate("INI-584", 13, "agreed");
      expect(stored["INI-584"]).toEqual({ customfield_10300: 13 });
    } finally { restore(); }
  });

  it("with no estimate field on the screen it says so, names the editable number fields, and writes nothing", async () => {
    origFetch();
    try {
      const { gateway, stored, comments } = await startJira({ Initiative: [{ id: "customfield_10400", name: "Budget" }] });
      await expect(gateway.writeEstimate("INI-584", 13, "agreed")).rejects.toThrow(/no estimate field.*Budget \(customfield_10400\)/s);
      expect(stored).toEqual({});
      expect(comments).toEqual([]);
    } finally { restore(); }
  });
});
