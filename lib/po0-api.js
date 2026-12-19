export const DEFAULT_API_BASE = "https://43.142.1.200";
export const CONSOLE_URL = "https://console.po0.io";
export const DEFAULT_HOSTS = ["43.142.1.200", "124.221.69.228"];

const TOKEN_RE = /(pgnfw_[A-Za-z0-9_-]{8,})/;

export function normalizeApiBase(raw) {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  try {
    const u = new URL(s.includes("://") ? s : `https://${s}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}

export function extractHost(baseUrl) {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return String(baseUrl || "").replace(/^https?:\/\//i, "").split("/")[0].split(":")[0];
  }
}

export function originPatternFromBase(baseUrl) {
  try {
    const u = new URL(baseUrl);
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

export function parseSlotValue(val, maxSlots = null) {
  if (val === null || val === undefined || val === "" || val === "auto") return "auto";
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0 || n > 99) return "auto";
  if (Number.isInteger(maxSlots) && maxSlots > 0 && n >= maxSlots) return "auto";
  return n;
}

export function getSlotIndices(limit) {
  const n = Number(limit);
  const count = Number.isInteger(n) && n > 0 ? Math.min(n, 32) : 5;
  return Array.from({ length: count }, (_, i) => i);
}

/**
 * Accepts:
 * - Full add URL: https://43.142.1.200/api/firewall/pgnfw_xxx/add?slot=0
 * - Status URL:   https://43.142.1.200/api/firewall/pgnfw_xxx
 * - Token w/ pin: pgnfw_xxx@0
 * - Bare token:   pgnfw_xxx
 */
export function parsePo0Input(raw, defaultBase = DEFAULT_API_BASE) {
  const input = String(raw || "").trim();
  if (!input) {
    return { ok: false, error: "请输入 Po0 加白链接或 pgnfw_ Token" };
  }

  let apiBase = "";
  let token = "";
  let slot = "auto";

  const embeddedUrlMatch = input.match(/https?:\/\/[^\s'"`<>]+/i);
  const candidateUrl = embeddedUrlMatch
    ? embeddedUrlMatch[0].replace(/[,;)'"`]+$/, "")
    : "";

  if (candidateUrl) {
    let url;
    try {
      url = new URL(candidateUrl);
    } catch {
      return { ok: false, error: "链接格式无效，请检查是否复制完整" };
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { ok: false, error: "仅支持 http:// 或 https:// 接口地址" };
    }
    apiBase = `${url.protocol}//${url.host}`;
    const pathMatch = url.pathname.match(/\/api\/firewall\/(pgnfw_[A-Za-z0-9_-]+)(?:\/add)?\/?$/);
    if (pathMatch) {
      token = pathMatch[1];
    } else {
      const fallbackMatch = url.pathname.match(TOKEN_RE);
      if (fallbackMatch) token = fallbackMatch[1];
    }
    const slotParam = url.searchParams.get("slot");
    if (slotParam !== null) {
      slot = parseSlotValue(slotParam);
    }
    if (!token) {
      const anyToken = input.match(TOKEN_RE);
      if (anyToken) token = anyToken[1];
    }
  } else {
    const atMatch = input.match(/^(pgnfw_[A-Za-z0-9_-]{8,})(?:@(\d{1,2}))?$/);
    if (atMatch) {
      token = atMatch[1];
      slot = atMatch[2] !== undefined ? parseSlotValue(atMatch[2]) : "auto";
    } else {
      const anyToken = input.match(TOKEN_RE);
      if (anyToken) token = anyToken[1];
    }
  }

  if (!token) {
    return { ok: false, error: "未识别到 pgnfw_ 开头的 Token" };
  }

  const normalizedDefault = normalizeApiBase(defaultBase) || DEFAULT_API_BASE;
  const explicitBase = Boolean(apiBase);
  const bases = [];
  if (apiBase) bases.push(apiBase);
  else bases.push(normalizedDefault);

  return {
    ok: true,
    apiBases: bases,
    explicitBase,
    token,
    slot,
  };
}

export function normalizeSubnet(value) {
  const m = String(value || "").trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/24)?$/);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
}

export function isPrivateOrReserved(cidr) {
  const norm = normalizeSubnet(cidr);
  if (!norm) return true;
  const [a, b] = norm.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

export function parseCidrBlocklist(text) {
  const seen = new Set();
  String(text || "")
    .split(/[\s,;]+/)
    .forEach((item) => {
      const s = item.trim();
      if (!s || s.startsWith("#")) return;
      const norm = normalizeSubnet(s);
      if (norm) seen.add(norm);
    });
  return Array.from(seen);
}

export function matchBlockedSubnet(cidr, blocklist) {
  const norm = normalizeSubnet(cidr);
  if (!norm || !Array.isArray(blocklist)) return false;
  return blocklist.some((item) => normalizeSubnet(item) === norm);
}

export function maskToken(token) {
  const s = String(token || "");
  if (s.length <= 12) return "pgnfw_***";
  return `${s.slice(0, 10)}...${s.slice(-4)}`;
}

export function sanitizeMessage(msg, token) {
  let out = String(msg || "");
  if (token) {
    out = out.split(token).join("[TOKEN]");
  }
  return out.replace(/pgnfw_[A-Za-z0-9_-]+/g, "pgnfw_***");
}

function isRetryableStatus(status) {
  return status === 0 || status === 400 || status === 429 || status >= 500;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry(fetchImpl, method, url, hostLabel, token, options = {}) {
  const timeoutMs = options.timeoutMs || 8000;
  const maxAttempts = options.maxAttempts || 3;
  const retryDelays = options.retryDelays || [900, 1800];
  let lastStatus = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    let status = 0;
    try {
      const init = {
        method,
        cache: "no-store",
        credentials: "omit",
        redirect: "manual",
        signal: controller ? controller.signal : undefined,
      };
      if (method === "POST") {
        init.headers = { "Content-Type": "application/json" };
        init.body = "";
      }
      const resp = await fetchImpl(url, init);
      status = resp && typeof resp.status === "number" ? resp.status : 0;
      lastStatus = status;

      if (resp && (resp.type === "opaqueredirect" || (status >= 300 && status < 400))) {
        return {
          ok: false,
          status: status || 302,
          permanent: false,
          code: "REDIRECT",
          message: `接口发生重定向 (${hostLabel})，请检查 API 地址是否正确`,
        };
      }

      if (status >= 200 && status < 300) {
        const text = await resp.text();
        try {
          return { ok: true, status, data: JSON.parse(text) };
        } catch {
          return { ok: false, status, permanent: false, code: "BAD_JSON", message: `接口返回非 JSON (${hostLabel})` };
        }
      }

      if (status === 401 || status === 403 || status === 404) {
        return {
          ok: false,
          status,
          permanent: true,
          code: "AUTH_OR_PATH",
          message: `HTTP ${status} (${hostLabel})，请检查 Token 或接口地址`,
        };
      }
    } catch (err) {
      status = 0;
      lastStatus = 0;
      if (attempt >= maxAttempts) {
        const isAbort = err && err.name === "AbortError";
        return {
          ok: false,
          status: 0,
          permanent: false,
          code: "NETWORK",
          message: `${isAbort ? "请求超时" : "网络连接失败"} (${hostLabel})`,
        };
      }
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (attempt < maxAttempts && isRetryableStatus(status)) {
      await sleep(retryDelays[Math.min(attempt - 1, retryDelays.length - 1)]);
      continue;
    }
    break;
  }

  return {
    ok: false,
    status: lastStatus,
    permanent: false,
    code: lastStatus ? "HTTP_ERROR" : "NETWORK",
    message: sanitizeMessage(
      `${lastStatus ? `HTTP ${lastStatus}` : "连接超时/网络异常"} (${hostLabel})`,
      token
    ),
  };
}

function normalizeWhitelist(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((entry) => {
      const ip = normalizeSubnet(entry && entry.ip);
      if (!ip) return null;
      const slot =
        entry && entry.slot !== null && entry.slot !== undefined && entry.slot !== ""
          ? Number(entry.slot)
          : null;
      return {
        ip,
        slot: slot !== null && Number.isInteger(slot) ? slot : null,
      };
    })
    .filter(Boolean);
}

function isPinnedMatch(list, current, desiredSlot) {
  const entry = list.find((e) => e.ip === current);
  if (!entry) return false;
  if (desiredSlot === "auto") return true;
  return entry.slot === desiredSlot;
}

export async function defaultGeoLookup(ipOrCidr, fetchImpl = fetch) {
  const cleanIp = String(ipOrCidr || "").replace(/\/24$/, "");
  const m = cleanIp.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const queryIp = cleanIp.endsWith(".0") ? `${m[1]}.${m[2]}.${m[3]}.1` : cleanIp;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
  try {
    const resp = await fetchImpl(`https://ipwho.is/${encodeURIComponent(queryIp)}?lang=zh-CN`, {
      cache: "no-store",
      credentials: "omit",
      signal: controller ? controller.signal : undefined,
    });
    if (!resp.ok) return null;
    const d = await resp.json();
    if (!d || d.success === false) return null;
    return {
      countryCode: String(d.country_code || "").toUpperCase(),
      country: String(d.country || ""),
      city: String(d.city || d.region || ""),
      isp: String((d.connection && (d.connection.isp || d.connection.org)) || ""),
      updatedAt: Date.now(),
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function checkExitSafety(current, { blocklist, requireCnOnly, lookupGeo, hostLabel }) {
  if (!current) {
    return { ok: false, permanent: false, code: "NO_IP", message: `未返回有效出口 IPv4 (${hostLabel})` };
  }
  if (isPrivateOrReserved(current)) {
    return {
      ok: false,
      permanent: true,
      code: "PRIVATE_IP",
      currentIp: current,
      message: `检测到保留/私网出口 ${current}，已阻止写入白名单`,
    };
  }
  if (matchBlockedSubnet(current, blocklist)) {
    return {
      ok: false,
      permanent: true,
      code: "PROXY_LEAK",
      currentIp: current,
      message: `命中黑名单网段 ${current}（疑似代理出口），已阻止写入白名单`,
    };
  }
  if (typeof lookupGeo === "function") {
    const geo = await lookupGeo(current);
    if (requireCnOnly && geo && geo.countryCode && geo.countryCode !== "CN") {
      return {
        ok: false,
        permanent: true,
        code: "PROXY_LEAK",
        currentIp: current,
        geo,
        message: `检测到海外出口 ${current}（${geo.country || geo.countryCode}），疑似误走代理，已阻止加白`,
      };
    }
    return { ok: true, geo: geo || null };
  }
  return { ok: true, geo: null };
}

/**
 * Perform read-before-write whitelist sync against one or more Po0 API endpoints.
 */
export async function syncProfile({
  apiBases,
  token,
  slot = "auto",
  forceAdd = false,
  readOnly = false,
  blocklist = [],
  requireCnOnly = true,
  lookupGeo = null,
  fetchImpl = fetch,
  retryDelays = [900, 1800],
  timeoutMs = 8000,
}) {
  const bases = (Array.isArray(apiBases) ? apiBases : [apiBases])
    .map(normalizeApiBase)
    .filter(Boolean);
  const desiredSlot = parseSlotValue(slot);

  if (!bases.length) {
    return { ok: false, permanent: true, code: "NO_ENDPOINT", message: "未配置有效的 Po0 接口地址" };
  }
  if (!token || !/^pgnfw_[A-Za-z0-9_-]{8,}$/.test(token)) {
    return { ok: false, permanent: true, code: "INVALID_TOKEN", message: "Token 格式无效" };
  }

  let lastErr = { ok: false, permanent: false, code: "UNKNOWN", message: "同步失败" };

  for (const base of bases) {
    const hostLabel = extractHost(base);
    const statusUrl = `${base}/api/firewall/${token}`;
    const addUrl =
      desiredSlot === "auto"
        ? `${statusUrl}/add`
        : `${statusUrl}/add?slot=${desiredSlot}`;

    const getRes = await fetchJsonWithRetry(fetchImpl, "GET", statusUrl, hostLabel, token, {
      timeoutMs,
      retryDelays,
    });
    if (!getRes.ok) {
      lastErr = getRes;
      continue;
    }

    const gData = getRes.data;
    if (!gData || typeof gData !== "object") {
      lastErr = { ok: false, permanent: false, code: "BAD_JSON", message: `响应结构异常 (${hostLabel})` };
      continue;
    }
    if (gData.enabled !== true) {
      return {
        ok: false,
        permanent: true,
        code: "DISABLED",
        endpoint: hostLabel,
        message: "Po0 防火墙当前未开启",
      };
    }

    const currentIp = normalizeSubnet(gData.currentIp);
    const whitelist = normalizeWhitelist(gData.whitelist);
    const limit = Number(gData.limit) > 0 ? Number(gData.limit) : (whitelist.length || null);

    const safety = await checkExitSafety(currentIp, {
      blocklist,
      requireCnOnly,
      lookupGeo,
      hostLabel,
    });
    if (!safety.ok) {
      return {
        ...safety,
        whitelist,
        limit,
        used: whitelist.length,
        endpoint: hostLabel,
        enabled: true,
      };
    }

    const slotOutOfRange = desiredSlot !== "auto" && Boolean(limit) && desiredSlot >= limit;
    const alreadySatisfied = !slotOutOfRange && isPinnedMatch(whitelist, currentIp, desiredSlot);
    if (readOnly) {
      return {
        ok: true,
        action: alreadySatisfied ? "verified" : "unlisted",
        inWhitelist: whitelist.some((e) => e.ip === currentIp),
        slotMatched: alreadySatisfied,
        slotOutOfRange,
        currentIp,
        geo: safety.geo,
        whitelist,
        used: whitelist.length,
        limit,
        endpoint: hostLabel,
        slot: desiredSlot,
        enabled: true,
      };
    }

    if (slotOutOfRange) {
      return {
        ok: false,
        permanent: true,
        code: "INVALID_SLOT",
        currentIp,
        geo: safety.geo,
        whitelist,
        limit,
        used: whitelist.length,
        endpoint: hostLabel,
        enabled: true,
        message: `固定车位 @${desiredSlot} 超出当前机器上限（共 ${limit} 个槽位，可用 @0–@${limit - 1}）`,
      };
    }

    if (alreadySatisfied && !forceAdd) {
      return {
        ok: true,
        action: "verified",
        currentIp,
        geo: safety.geo,
        whitelist,
        used: whitelist.length,
        limit,
        endpoint: hostLabel,
        slot: desiredSlot,
        enabled: true,
      };
    }

    const postRes = await fetchJsonWithRetry(fetchImpl, "POST", addUrl, hostLabel, token, {
      timeoutMs,
      retryDelays,
    });
    if (!postRes.ok) {
      lastErr = postRes;
      continue;
    }

    const pData = postRes.data;
    if (!pData || typeof pData !== "object") {
      lastErr = { ok: false, permanent: false, code: "BAD_JSON", message: `写入响应结构异常 (${hostLabel})` };
      continue;
    }
    if (pData.enabled !== true) {
      return {
        ok: false,
        permanent: true,
        code: "DISABLED",
        endpoint: hostLabel,
        message: "Po0 防火墙当前未开启",
      };
    }

    const pIp = normalizeSubnet(pData.currentIp) || currentIp;
    const pList = normalizeWhitelist(pData.whitelist);
    const pLimit = Number(pData.limit) > 0 ? Number(pData.limit) : limit;
    const postSafety =
      pIp !== currentIp
        ? await checkExitSafety(pIp, { blocklist, requireCnOnly, lookupGeo, hostLabel })
        : safety;

    if (!postSafety.ok) {
      return {
        ...postSafety,
        whitelist: pList,
        limit: pLimit,
        used: pList.length,
        endpoint: hostLabel,
        enabled: true,
      };
    }

    const entryAfter = pList.find((e) => e.ip === pIp);
    if (!entryAfter) {
      lastErr = {
        ok: false,
        permanent: false,
        code: "VERIFY_MISS",
        message: `加白后白名单未包含 ${pIp} (${hostLabel})`,
        whitelist: pList,
        limit: pLimit,
        used: pList.length,
        currentIp: pIp,
      };
      continue;
    }

    const hadEntry = whitelist.some((e) => e.ip === pIp);
    let action = "added";
    if (desiredSlot !== "auto" && (!hadEntry || !alreadySatisfied)) action = "pinned";
    else if (hadEntry && forceAdd) action = "refreshed";

    return {
      ok: true,
      action,
      currentIp: pIp,
      geo: postSafety.geo,
      whitelist: pList,
      used: pList.length,
      limit: pLimit,
      endpoint: hostLabel,
      slot: desiredSlot,
      assignedSlot: entryAfter.slot,
      enabled: true,
    };
  }

  return lastErr;
}
