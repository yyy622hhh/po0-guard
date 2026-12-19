import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_API_BASE,
  getSlotIndices,
  isPrivateOrReserved,
  matchBlockedSubnet,
  normalizeSubnet,
  parseCidrBlocklist,
  parsePo0Input,
  parseSlotValue,
  sanitizeMessage,
  syncProfile,
} from "../lib/po0-api.js";
import { generateBypassRules } from "../lib/rules-export.js";

const FAKE_TOKEN = "pgnfw_demo_token_1234567890abcdef";

function mockResp(status, bodyObj) {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => (typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj)),
  };
}

test("parsePo0Input accepts full add URL with slot, status URL, token@slot, and bare token", () => {
  const a = parsePo0Input(`https://43.142.1.200/api/firewall/${FAKE_TOKEN}/add?slot=2`);
  assert.equal(a.ok, true);
  assert.deepEqual(a.apiBases, ["https://43.142.1.200"]);
  assert.equal(a.token, FAKE_TOKEN);
  assert.equal(a.slot, 2);

  const b = parsePo0Input(`https://124.221.69.228/api/firewall/${FAKE_TOKEN}`);
  assert.equal(b.ok, true);
  assert.deepEqual(b.apiBases, ["https://124.221.69.228"]);
  assert.equal(b.slot, "auto");

  const c = parsePo0Input(`${FAKE_TOKEN}@0`);
  assert.equal(c.ok, true);
  assert.deepEqual(c.apiBases, [DEFAULT_API_BASE]);
  assert.equal(c.slot, 0);

  const d = parsePo0Input(FAKE_TOKEN);
  assert.equal(d.ok, true);
  assert.equal(d.slot, "auto");

  const bad = parsePo0Input("https://example.com/not-a-token");
  assert.equal(bad.ok, false);
});

test("normalizeSubnet and isPrivateOrReserved validate IPv4 /24 cleanly", () => {
  assert.equal(normalizeSubnet("198.51.100.24"), "198.51.100.0/24");
  assert.equal(normalizeSubnet("198.51.100.0/24"), "198.51.100.0/24");
  assert.equal(normalizeSubnet("999.1.1.1"), null);
  assert.equal(normalizeSubnet("invalid"), null);

  assert.equal(isPrivateOrReserved("10.0.0.1"), true);
  assert.equal(isPrivateOrReserved("192.168.1.1"), true);
  assert.equal(isPrivateOrReserved("198.18.0.1"), true);
  assert.equal(isPrivateOrReserved("100.64.0.1"), true);
  assert.equal(isPrivateOrReserved("198.51.100.0/24"), false);
});

test("parseCidrBlocklist and matchBlockedSubnet ignore comments and normalize", () => {
  const list = parseCidrBlocklist("# comment\n203.0.113.5, 198.51.100.0/24;\n");
  assert.deepEqual(list, ["203.0.113.0/24", "198.51.100.0/24"]);
  assert.equal(matchBlockedSubnet("203.0.113.99", list), true);
  assert.equal(matchBlockedSubnet("192.0.2.0/24", list), false);
});

test("syncProfile does read-only GET when subnet already present and not forceAdd", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ method: init.method, url });
    return mockResp(200, {
      enabled: true,
      limit: 6,
      currentIp: "198.51.100.0/24",
      whitelist: [{ ip: "198.51.100.0/24", slot: null }],
    });
  };
  const res = await syncProfile({
    apiBases: [DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    fetchImpl,
    requireCnOnly: true,
    lookupGeo: async () => ({ countryCode: "CN", country: "中国", city: "北京", isp: "联通" }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.action, "verified");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
});

test("syncProfile sends POST /add?slot=1 when pinning an existing unpinned IP", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ method: init.method, url });
    if (init.method === "GET") {
      return mockResp(200, {
        enabled: true,
        limit: 6,
        currentIp: "198.51.100.0/24",
        whitelist: [{ ip: "198.51.100.0/24", slot: null }],
      });
    }
    return mockResp(200, {
      enabled: true,
      limit: 6,
      currentIp: "198.51.100.0/24",
      whitelist: [{ ip: "198.51.100.0/24", slot: 1 }],
    });
  };
  const res = await syncProfile({
    apiBases: [DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    slot: 1,
    fetchImpl,
    requireCnOnly: true,
    lookupGeo: async () => ({ countryCode: "CN", country: "中国", city: "北京", isp: "联通" }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.action, "pinned");
  assert.equal(res.assignedSlot, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, "POST");
  assert.ok(calls[1].url.endsWith("/add?slot=1"));
});

test("syncProfile blocks non-CN proxy exit without calling POST", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(init.method);
    return mockResp(200, {
      enabled: true,
      limit: 6,
      currentIp: "203.0.113.0/24",
      whitelist: [],
    });
  };
  const res = await syncProfile({
    apiBases: [DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    fetchImpl,
    requireCnOnly: true,
    lookupGeo: async () => ({ countryCode: "US", country: "美国", city: "洛杉矶", isp: "TestNet" }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.code, "PROXY_LEAK");
  assert.deepEqual(calls, ["GET"]);
});

test("syncProfile falls over to backup endpoint on 500 and never leaks token", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url);
    if (url.startsWith("https://bad.example.com")) {
      return mockResp(404, "not found");
    }
    return mockResp(200, {
      enabled: true,
      limit: 6,
      currentIp: "198.51.100.0/24",
      whitelist: [{ ip: "198.51.100.0/24", slot: null }],
    });
  };
  const res = await syncProfile({
    apiBases: ["https://bad.example.com", DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    fetchImpl,
    retryDelays: [1, 1],
    requireCnOnly: false,
  });
  assert.equal(res.ok, true);
  assert.equal(res.endpoint, "43.142.1.200");
  assert.equal(calls.length, 2);

  assert.equal(sanitizeMessage(`err ${FAKE_TOKEN}`, FAKE_TOKEN).includes(FAKE_TOKEN), false);
});

test("generateBypassRules covers all 5 proxy client formats", () => {
  const bases = ["https://43.142.1.200", "https://api.example.com"];
  assert.ok(generateBypassRules("clash", bases).includes("IP-CIDR,43.142.1.200/32,DIRECT,no-resolve"));
  assert.ok(generateBypassRules("clash", bases).includes("DOMAIN,api.example.com,DIRECT"));
  assert.ok(generateBypassRules("surge", bases).includes("IP-CIDR,43.142.1.200/32,DIRECT,no-resolve"));
  assert.ok(generateBypassRules("shadowrocket", bases).includes("DOMAIN,api.example.com,DIRECT"));
  assert.ok(generateBypassRules("singbox", bases).includes('"ip_cidr"'));
  assert.ok(generateBypassRules("switchyomega", bases).includes("43.142.1.200"));
});

test("parsePo0Input parses curl commands and sets explicitBase accurately", () => {
  const curlInput = `curl -X POST "https://124.221.69.228/api/firewall/${FAKE_TOKEN}/add?slot=3"`;
  const parsed = parsePo0Input(curlInput);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.explicitBase, true);
  assert.deepEqual(parsed.apiBases, ["https://124.221.69.228"]);
  assert.equal(parsed.token, FAKE_TOKEN);
  assert.equal(parsed.slot, 3);

  const bare = parsePo0Input(FAKE_TOKEN);
  assert.equal(bare.ok, true);
  assert.equal(bare.explicitBase, false);
  assert.deepEqual(bare.apiBases, [DEFAULT_API_BASE]);
});

test("syncProfile still returns GeoIP when requireCnOnly is false", async () => {
  const fetchImpl = async () =>
    mockResp(200, {
      enabled: true,
      limit: 6,
      currentIp: "203.0.113.0/24",
      whitelist: [{ ip: "203.0.113.0/24", slot: null }],
    });
  const res = await syncProfile({
    apiBases: [DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    fetchImpl,
    requireCnOnly: false,
    lookupGeo: async () => ({ countryCode: "US", country: "美国", city: "洛杉矶", isp: "TestNet" }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.geo.countryCode, "US");
  assert.equal(res.geo.city, "洛杉矶");
});

test("syncProfile readOnly mode never sends POST even when IP is unlisted", async () => {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    calls.push(init.method);
    return mockResp(200, {
      enabled: true,
      limit: 6,
      currentIp: "198.51.100.0/24",
      whitelist: [],
    });
  };
  const res = await syncProfile({
    apiBases: [DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    readOnly: true,
    fetchImpl,
    requireCnOnly: true,
    lookupGeo: async () => ({ countryCode: "CN", country: "中国", city: "北京", isp: "联通" }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.action, "unlisted");
  assert.equal(res.inWhitelist, false);
  assert.deepEqual(calls, ["GET"]);
});

test("syncProfile detects opaqueredirect immediately without retrying", async () => {
  let count = 0;
  const fetchImpl = async () => {
    count += 1;
    return {
      status: 0,
      ok: false,
      type: "opaqueredirect",
      text: async () => "",
    };
  };
  const res = await syncProfile({
    apiBases: [DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    fetchImpl,
    retryDelays: [1, 1],
  });
  assert.equal(res.ok, false);
  assert.equal(res.code, "REDIRECT");
  assert.equal(count, 1);
});

test("syncProfile DISABLED result includes endpoint", async () => {
  const fetchImpl = async () => mockResp(200, { enabled: false });
  const res = await syncProfile({
    apiBases: [DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    fetchImpl,
  });
  assert.equal(res.ok, false);
  assert.equal(res.code, "DISABLED");
  assert.equal(res.endpoint, "43.142.1.200");
});

test("parseSlotValue, parsePo0Input, and getSlotIndices support arbitrary slot counts", () => {
  assert.equal(parseSlotValue(7), 7);
  assert.equal(parseSlotValue("5", 5), "auto");
  assert.equal(parseSlotValue("4", 5), 4);
  assert.deepEqual(getSlotIndices(5), [0, 1, 2, 3, 4]);
  assert.deepEqual(getSlotIndices(8), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(getSlotIndices(null), [0, 1, 2, 3, 4]);

  const high = parsePo0Input(`${FAKE_TOKEN}@7`);
  assert.equal(high.ok, true);
  assert.equal(high.slot, 7);

  const highUrl = parsePo0Input(`https://43.142.1.200/api/firewall/${FAKE_TOKEN}/add?slot=5`);
  assert.equal(highUrl.ok, true);
  assert.equal(highUrl.slot, 5);
});

test("syncProfile blocks out-of-range slot without sending POST when limit is 5", async () => {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    calls.push(init.method);
    return mockResp(200, {
      enabled: true,
      limit: 5,
      currentIp: "198.51.100.0/24",
      whitelist: [],
    });
  };
  const res = await syncProfile({
    apiBases: [DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    slot: 5,
    fetchImpl,
    requireCnOnly: false,
  });
  assert.equal(res.ok, false);
  assert.equal(res.code, "INVALID_SLOT");
  assert.equal(res.limit, 5);
  assert.deepEqual(calls, ["GET"]);
});

test("syncProfile pins high slot @7 cleanly on an 8-slot machine", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ method: init.method, url });
    if (init.method === "GET") {
      return mockResp(200, {
        enabled: true,
        limit: 8,
        currentIp: "198.51.100.0/24",
        whitelist: [],
      });
    }
    return mockResp(200, {
      enabled: true,
      limit: 8,
      currentIp: "198.51.100.0/24",
      whitelist: [{ ip: "198.51.100.0/24", slot: 7 }],
    });
  };
  const res = await syncProfile({
    apiBases: [DEFAULT_API_BASE],
    token: FAKE_TOKEN,
    slot: 7,
    fetchImpl,
    requireCnOnly: false,
  });
  assert.equal(res.ok, true);
  assert.equal(res.action, "pinned");
  assert.equal(res.limit, 8);
  assert.equal(res.assignedSlot, 7);
  assert.ok(calls[1].url.endsWith("/add?slot=7"));
});
