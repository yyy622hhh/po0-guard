import {
  syncProfile,
  parseCidrBlocklist,
  defaultGeoLookup,
  parseSlotValue,
} from "./lib/po0-api.js";
import {
  loadAllData,
  saveProfiles,
  getCachedGeo,
  setCachedGeo,
  setCachedGeoBatch,
  appendLog,
  setActiveProfileId,
} from "./lib/storage.js";

const ALARM_NAME = "po0-guard-sync";
const inFlightProfiles = new Set();

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shortActionLabel(action) {
  if (action === "added") return "已新增白名单";
  if (action === "pinned") return "已固定至指定槽位";
  if (action === "refreshed") return "已强制刷新";
  return "已验证（免写）";
}

async function lookupGeoWithCache(cidr) {
  const cached = await getCachedGeo(cidr);
  if (cached) return cached;
  const fresh = await defaultGeoLookup(cidr);
  if (fresh) {
    await setCachedGeo(cidr, fresh);
  }
  return fresh;
}

async function enrichWhitelistGeo(whitelist, enabled) {
  if (!enabled || !Array.isArray(whitelist)) return;
  const targets = [];
  for (const item of whitelist.slice(0, 16)) {
    if (!item || !item.ip) continue;
    const cached = await getCachedGeo(item.ip);
    if (!cached && !targets.includes(item.ip)) {
      targets.push(item.ip);
    }
  }
  if (!targets.length) return;
  const settled = await Promise.allSettled(
    targets.map(async (ip) => ({ ip, geo: await defaultGeoLookup(ip) }))
  );
  const batch = {};
  for (const r of settled) {
    if (r.status === "fulfilled" && r.value && r.value.geo) {
      batch[r.value.ip] = r.value.geo;
    }
  }
  await setCachedGeoBatch(batch);
}

async function updateBadge(profiles, activeProfileId) {
  const active = profiles.filter((p) => p.enabled !== false);
  if (!active.length) {
    await chrome.action.setBadgeText({ text: "" });
    return;
  }

  let targetId = activeProfileId;
  if (targetId === undefined) {
    const data = await loadAllData();
    targetId = data.activeProfileId;
  }

  let hasLeak = false;
  let hasError = false;
  let displayUsed = null;
  let displayLimit = null;

  for (const p of active) {
    const st = p.lastState;
    if (!st) continue;
    if (st.code === "PROXY_LEAK" || st.code === "PRIVATE_IP") {
      hasLeak = true;
    } else if (st.ok === false) {
      hasError = true;
    }
  }

  const preferred = active.find((p) => p.id === targetId && p.lastState && typeof p.lastState.used === "number");
  const fallback = active.find((p) => p.lastState && typeof p.lastState.used === "number");
  const chosen = preferred || fallback;
  if (chosen) {
    displayUsed = chosen.lastState.used;
    displayLimit = chosen.lastState.limit || null;
  }

  if (typeof chrome.action.setBadgeTextColor === "function") {
    await chrome.action.setBadgeTextColor({ color: "#ffffff" });
  }

  if (hasLeak) {
    await chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
    await chrome.action.setBadgeText({ text: "!" });
    return;
  }
  if (hasError) {
    await chrome.action.setBadgeBackgroundColor({ color: "#ef4444" });
    await chrome.action.setBadgeText({ text: "ERR" });
    return;
  }
  if (displayUsed !== null) {
    await chrome.action.setBadgeBackgroundColor({ color: "#10b981" });
    await chrome.action.setBadgeText({
      text: displayLimit ? `${displayUsed}/${displayLimit}` : String(displayUsed),
    });
    return;
  }
  await chrome.action.setBadgeText({ text: "" });
}

async function notifySafe(title, message) {
  try {
    await chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/icon-128.png",
      title,
      message,
    });
  } catch {
    // Notifications may be blocked by OS settings.
  }
}

async function ensureAlarm() {
  const { settings } = await loadAllData();
  const minutes = Math.max(5, Math.min(60, Number(settings.intervalMinutes) || 10));
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (!existing || existing.periodInMinutes !== minutes) {
    await chrome.alarms.create(ALARM_NAME, {
      delayInMinutes: minutes,
      periodInMinutes: minutes,
    });
  }
}

async function syncSingleProfileById(profileId, { forceAdd = false, trigger = "manual" } = {}) {
  if (inFlightProfiles.has(profileId)) {
    return { ok: false, skipped: true, message: "正在同步中，请稍候" };
  }
  inFlightProfiles.add(profileId);
  try {
    const data = await loadAllData();
    const idx = data.profiles.findIndex((p) => p.id === profileId);
    if (idx === -1) {
      return { ok: false, message: "未找到该机器配置" };
    }
    const profile = data.profiles[idx];
    const prev = profile.lastState || {};
    const settings = data.settings;
    const blocklist = parseCidrBlocklist(settings.blockedCidrsText);
    const geoFn = settings.geoLookup || settings.requireCnOnly ? lookupGeoWithCache : null;

    const result = await syncProfile({
      apiBases: profile.apiBases,
      token: profile.token,
      slot: parseSlotValue(profile.slot),
      forceAdd,
      blocklist,
      requireCnOnly: Boolean(settings.requireCnOnly),
      lookupGeo: geoFn,
    });

    const now = Date.now();
    const cooldownMs = Math.max(5, Number(settings.alertCooldownMinutes) || 60) * 60 * 1000;

    let nextState;
    if (result.ok) {
      const sameIp = Boolean(result.currentIp && result.currentIp === prev.currentIp);
      nextState = {
        ok: true,
        action: result.action,
        code: "OK",
        message: shortActionLabel(result.action),
        currentIp: result.currentIp,
        geo: result.geo || (sameIp ? prev.geo : null) || null,
        whitelist: result.whitelist,
        used: result.used,
        limit: result.limit,
        endpoint: result.endpoint,
        lastRunAt: now,
        lastOkAt: now,
        consecutiveFails: 0,
        alerted: false,
        lastAlertAt: prev.alerted ? 0 : (prev.lastAlertAt || 0),
      };

      if (prev.alerted && settings.notifyOnError) {
        const capText = result.limit ? `${result.used}/${result.limit}` : String(result.used);
        await notifySafe(
          `Po0 Guard · ${profile.name} 已恢复`,
          `当前网段 ${result.currentIp}（槽位 ${capText}）`
        );
      }
      await appendLog(
        profile.name,
        "ok",
        `${shortActionLabel(result.action)} · ${result.currentIp} (${result.limit ? `${result.used}/${result.limit}` : result.used})`
      );

      // Parallel GeoIP backfill for non-current slots; wait briefly so popup shows them immediately
      if (settings.geoLookup) {
        const enrichPromise = enrichWhitelistGeo(result.whitelist, true).catch(() => {});
        await Promise.race([enrichPromise, sleepMs(2500)]);
      }
    } else {
      const fails = (Number(prev.consecutiveFails) || 0) + 1;
      const isProxyLeak = result.code === "PROXY_LEAK" || result.code === "PRIVATE_IP";
      const shouldNotify =
        Boolean(settings.notifyOnError) &&
        trigger !== "manual" &&
        (result.permanent || isProxyLeak || fails >= 3) &&
        now - (Number(prev.lastAlertAt) || 0) >= cooldownMs;
      const nextIp = result.currentIp || prev.currentIp || "";
      const sameIp = Boolean(nextIp && nextIp === prev.currentIp);

      nextState = {
        ok: false,
        code: result.code || "ERROR",
        message: result.message || "同步失败",
        currentIp: nextIp,
        geo: result.geo || (sameIp ? prev.geo : null) || null,
        whitelist: result.whitelist || prev.whitelist || [],
        used: typeof result.used === "number" ? result.used : prev.used,
        limit: result.limit || prev.limit || null,
        endpoint: result.endpoint || prev.endpoint || "",
        lastRunAt: now,
        lastOkAt: prev.lastOkAt || 0,
        consecutiveFails: fails,
        alerted: shouldNotify ? true : Boolean(prev.alerted),
        lastAlertAt: shouldNotify ? now : (Number(prev.lastAlertAt) || 0),
      };

      if (shouldNotify) {
        await notifySafe(`Po0 Guard · ${profile.name} 异常`, result.message);
      }
      await appendLog(profile.name, isProxyLeak ? "warn" : "error", result.message);
    }

    // Re-read fresh profiles before saving so concurrent edits aren't overwritten
    const latest = await loadAllData();
    const lIdx = latest.profiles.findIndex((p) => p.id === profileId);
    if (lIdx !== -1) {
      latest.profiles[lIdx] = { ...latest.profiles[lIdx], lastState: nextState };
      await saveProfiles(latest.profiles);
      await updateBadge(latest.profiles, latest.activeProfileId);
    }

    return { ok: result.ok, state: nextState, result };
  } finally {
    inFlightProfiles.delete(profileId);
  }
}

async function syncAllEnabledProfiles(trigger = "alarm") {
  const { profiles } = await loadAllData();
  const enabled = profiles.filter((p) => p.enabled !== false);
  for (const p of enabled) {
    await syncSingleProfileById(p.id, { forceAdd: false, trigger });
  }
}

// Top-level MV3 listeners (must be synchronous for service worker wakeup)
chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm().catch(() => {});
  syncAllEnabledProfiles("install").catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm().catch(() => {});
  syncAllEnabledProfiles("startup").catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === ALARM_NAME) {
    syncAllEnabledProfiles("alarm").catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (!msg || typeof msg.type !== "string") {
        sendResponse({ ok: false, error: "Invalid message" });
        return;
      }

      if (msg.type === "SYNC_PROFILE") {
        const res = await syncSingleProfileById(msg.profileId, {
          forceAdd: Boolean(msg.forceAdd),
          trigger: msg.trigger || "manual",
        });
        sendResponse(res);
        return;
      }

      if (msg.type === "SYNC_ALL") {
        await syncAllEnabledProfiles("manual");
        const data = await loadAllData();
        sendResponse({ ok: true, profiles: data.profiles });
        return;
      }

      if (msg.type === "UPDATE_ALARM") {
        await ensureAlarm();
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "UPDATE_BADGE") {
        const { profiles, activeProfileId } = await loadAllData();
        await updateBadge(profiles, activeProfileId);
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "SET_ACTIVE_PROFILE") {
        await setActiveProfileId(msg.profileId);
        const { profiles } = await loadAllData();
        await updateBadge(profiles, msg.profileId);
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "DIAGNOSE_PROFILE") {
        const data = await loadAllData();
        const profile = data.profiles.find((p) => p.id === msg.profileId);
        if (!profile) {
          sendResponse({ ok: false, error: "未找到该机器配置" });
          return;
        }
        const settings = data.settings;
        const blocklist = parseCidrBlocklist(settings.blockedCidrsText);
        const geoFn = settings.geoLookup || settings.requireCnOnly ? lookupGeoWithCache : null;

        // True read-only GET check: never mutates the firewall during diagnostics
        const res = await syncProfile({
          apiBases: profile.apiBases,
          token: profile.token,
          slot: parseSlotValue(profile.slot),
          readOnly: true,
          blocklist,
          requireCnOnly: Boolean(settings.requireCnOnly),
          lookupGeo: geoFn,
        });

        const steps = [];
        const isDisabled = res.code === "DISABLED";
        const apiReachable =
          Boolean(res.ok) ||
          isDisabled ||
          res.code === "PROXY_LEAK" ||
          res.code === "PRIVATE_IP" ||
          res.code === "NO_IP";

        // Step 1: API reachability
        steps.push({
          label: "官方 API 连通性",
          ok: apiReachable,
          detail: apiReachable
            ? isDisabled
              ? `已连通 ${res.endpoint || profile.apiBases[0]}，但防火墙处于关闭状态`
              : `已连通 ${res.endpoint || profile.apiBases[0]}`
            : res.message || "无法连接 Po0 API",
        });

        // Step 2: Egress / Proxy-leak check
        const leakFree = res.code !== "PROXY_LEAK" && res.code !== "PRIVATE_IP";
        const hasProxyLeak = !leakFree;
        const geoStr = res.geo ? `${res.geo.country || ""} ${res.geo.city || ""} ${res.geo.isp || ""}`.trim() : "";
        steps.push({
          label: "出口直连校验（防代理污染）",
          ok: !isDisabled && Boolean(res.currentIp) && leakFree,
          detail: isDisabled
            ? "Po0 防火墙未开启，请前往控制台启用"
            : res.currentIp
              ? leakFree
                ? `${res.currentIp}${geoStr ? ` · ${geoStr}` : "（直连正常）"}`
                : res.message
              : "未能获取出口 IP",
        });

        // Step 3: Whitelist membership & slot
        const desiredSlot = parseSlotValue(profile.slot);
        const wl = Array.isArray(res.whitelist) ? res.whitelist : [];
        const matchEntry = res.currentIp ? wl.find((e) => e.ip === res.currentIp) : null;
        const slotOutOfRange =
          !isDisabled &&
          desiredSlot !== "auto" &&
          Boolean(res.limit) &&
          desiredSlot >= res.limit;
        const slotOk =
          !isDisabled &&
          !slotOutOfRange &&
          Boolean(matchEntry) &&
          (desiredSlot === "auto" || matchEntry.slot === desiredSlot);
        const needsAdd =
          !isDisabled && !slotOutOfRange && leakFree && Boolean(res.currentIp) && !slotOk;
        const capLabel = res.limit ? `${res.used}/${res.limit}` : String(res.used);

        steps.push({
          label: "白名单与车位状态",
          ok: slotOk,
          detail: isDisabled
            ? "Po0 防火墙未开启，无法校验车位状态"
            : slotOutOfRange
              ? `固定车位 @${desiredSlot} 超出当前机器上限（共 ${res.limit} 个槽位，可用 @0–@${res.limit - 1}），请重新选择`
              : !res.currentIp
                ? "缺少当前出口 IP，无法核对白名单"
                : matchEntry
                  ? desiredSlot === "auto"
                    ? `已放行（槽位 ${capLabel}，${matchEntry.slot !== null ? `固定 @${matchEntry.slot}` : "动态"}）`
                    : matchEntry.slot === desiredSlot
                      ? `已固定在 @${desiredSlot}（${capLabel}）`
                      : `在白名单中，但未固定到 @${desiredSlot}（当前${matchEntry.slot !== null ? ` @${matchEntry.slot}` : "动态"}）`
                  : "当前网段不在白名单中，可点击下方「立即强制加白」",
        });

        // Step 4: Backfill GeoIP for slots and check if any foreign IP occupies a slot
        if (wl.length && settings.geoLookup) {
          const enrichPromise = enrichWhitelistGeo(wl, true).catch(() => {});
          await Promise.race([enrichPromise, sleepMs(2500)]);
        }

        const foreignSlots = [];
        for (const item of wl) {
          const g = await getCachedGeo(item.ip);
          if (g && g.countryCode && g.countryCode !== "CN") {
            foreignSlots.push(`${item.ip} (${g.country || g.countryCode})`);
          }
        }
        steps.push({
          label: "槽位健康度（排查误加代理 IP）",
          ok: !isDisabled && foreignSlots.length === 0,
          detail: isDisabled
            ? "防火墙未开启，跳过槽位扫描"
            : foreignSlots.length === 0
              ? "未发现海外/代理 IP 占用槽位"
              : `发现疑似代理 IP：${foreignSlots.join("、")}，建议到控制台清理`,
        });

        const summary = {
          allOk: steps.every((s) => s.ok),
          hasProxyLeak,
          hasForeignSlot: foreignSlots.length > 0,
          needsAdd,
          apiFailed: !apiReachable,
          disabled: isDisabled,
        };

        sendResponse({ ok: true, steps, summary });
        return;
      }

      sendResponse({ ok: false, error: `Unknown message: ${msg.type}` });
    } catch (err) {
      sendResponse({
        ok: false,
        error: err && err.message ? err.message : String(err),
      });
    }
  })();
  return true; // keep async message channel open
});
