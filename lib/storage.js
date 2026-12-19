import { DEFAULT_API_BASE, maskToken, normalizeApiBase, parseSlotValue } from "./po0-api.js";

const MAX_LOGS = 30;
const GEO_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const DEFAULT_SETTINGS = {
  intervalMinutes: 10,
  requireCnOnly: true,
  geoLookup: true,
  notifyOnError: true,
  alertCooldownMinutes: 60,
  blockedCidrsText: "",
  theme: "system",
};

const STORAGE_KEYS = [
  "profiles",
  "activeProfileId",
  "slotLabels",
  "geoCache",
  "settings",
  "logs",
];

function getArea() {
  return chrome.storage.local;
}

export async function loadAllData() {
  const raw = await getArea().get(STORAGE_KEYS);
  return {
    profiles: Array.isArray(raw.profiles) ? raw.profiles : [],
    activeProfileId: raw.activeProfileId || "",
    slotLabels: raw.slotLabels && typeof raw.slotLabels === "object" ? raw.slotLabels : {},
    geoCache: raw.geoCache && typeof raw.geoCache === "object" ? raw.geoCache : {},
    settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
    logs: Array.isArray(raw.logs) ? raw.logs : [],
  };
}

export async function getProfiles() {
  const { profiles } = await loadAllData();
  return profiles;
}

export async function saveProfiles(profiles) {
  await getArea().set({ profiles });
}

export async function getActiveProfileId() {
  const { activeProfileId, profiles } = await loadAllData();
  if (activeProfileId && profiles.some((p) => p.id === activeProfileId)) {
    return activeProfileId;
  }
  return profiles[0] ? profiles[0].id : "";
}

export async function setActiveProfileId(id) {
  await getArea().set({ activeProfileId: id || "" });
}

export async function getSettings() {
  const { settings } = await loadAllData();
  return settings;
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...DEFAULT_SETTINGS, ...current, ...partial };
  await getArea().set({ settings: next });
  return next;
}

export async function getSlotLabels() {
  const { slotLabels } = await loadAllData();
  return slotLabels;
}

export async function setSlotLabel(cidr, label) {
  const slotLabels = await getSlotLabels();
  const clean = String(label || "").trim();
  if (clean) slotLabels[cidr] = clean;
  else delete slotLabels[cidr];
  await getArea().set({ slotLabels });
  return slotLabels;
}

export async function getGeoCache() {
  const { geoCache } = await loadAllData();
  return geoCache;
}

export async function getCachedGeo(cidr) {
  const cache = await getGeoCache();
  const entry = cache[cidr];
  if (!entry || !entry.updatedAt) return null;
  if (Date.now() - entry.updatedAt > GEO_TTL_MS) return null;
  return entry;
}

function trimGeoCache(cache) {
  const keys = Object.keys(cache);
  if (keys.length > 120) {
    keys
      .sort((a, b) => (cache[a].updatedAt || 0) - (cache[b].updatedAt || 0))
      .slice(0, keys.length - 120)
      .forEach((k) => delete cache[k]);
  }
}

export async function setCachedGeo(cidr, geo) {
  if (!cidr || !geo) return;
  const cache = await getGeoCache();
  cache[cidr] = { ...geo, updatedAt: Date.now() };
  trimGeoCache(cache);
  await getArea().set({ geoCache: cache });
}

export async function setCachedGeoBatch(entries) {
  if (!entries || typeof entries !== "object") return;
  const keys = Object.keys(entries).filter((k) => k && entries[k]);
  if (!keys.length) return;
  const cache = await getGeoCache();
  const now = Date.now();
  for (const cidr of keys) {
    cache[cidr] = { ...entries[cidr], updatedAt: now };
  }
  trimGeoCache(cache);
  await getArea().set({ geoCache: cache });
}

export async function appendLog(profileName, level, message) {
  const { logs } = await loadAllData();
  const entry = {
    ts: Date.now(),
    profileName: String(profileName || "Po0"),
    level: level || "info",
    message: String(message || "").replace(/pgnfw_[A-Za-z0-9_-]+/g, "pgnfw_***"),
  };
  const next = [entry, ...logs].slice(0, MAX_LOGS);
  await getArea().set({ logs: next });
  return next;
}

export async function clearLogs() {
  await getArea().set({ logs: [] });
}

export async function exportBackup({ redactTokens = true } = {}) {
  const data = await loadAllData();
  return {
    schema: "po0-guard-backup-v1",
    exportedAt: new Date().toISOString(),
    redacted: Boolean(redactTokens),
    profiles: data.profiles.map((p) => ({
      id: p.id,
      name: p.name,
      apiBases: p.apiBases,
      token: redactTokens ? maskToken(p.token) : p.token,
      slot: p.slot,
      enabled: p.enabled !== false,
    })),
    slotLabels: data.slotLabels,
    settings: data.settings,
  };
}

function sanitizeSlotLabels(raw) {
  const clean = {};
  if (!raw || typeof raw !== "object") return clean;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k !== "string" || !k.trim()) continue;
    if (typeof v !== "string") continue;
    const label = v.trim().slice(0, 20);
    if (label) clean[k.trim()] = label;
  }
  return clean;
}

function sanitizeSettings(raw, fallback) {
  const base = { ...DEFAULT_SETTINGS, ...(fallback || {}) };
  if (!raw || typeof raw !== "object") return base;
  const interval = Number(raw.intervalMinutes);
  const cooldown = Number(raw.alertCooldownMinutes);
  const theme = ["system", "light", "dark"].includes(raw.theme) ? raw.theme : base.theme;
  return {
    intervalMinutes: Number.isFinite(interval)
      ? Math.max(5, Math.min(60, Math.round(interval)))
      : base.intervalMinutes,
    requireCnOnly:
      raw.requireCnOnly !== undefined ? Boolean(raw.requireCnOnly) : base.requireCnOnly,
    geoLookup: raw.geoLookup !== undefined ? Boolean(raw.geoLookup) : base.geoLookup,
    notifyOnError:
      raw.notifyOnError !== undefined ? Boolean(raw.notifyOnError) : base.notifyOnError,
    alertCooldownMinutes: Number.isFinite(cooldown)
      ? Math.max(5, Math.min(1440, Math.round(cooldown)))
      : base.alertCooldownMinutes,
    blockedCidrsText:
      raw.blockedCidrsText !== undefined ? String(raw.blockedCidrsText) : base.blockedCidrsText,
    theme,
  };
}

export async function importBackup(jsonObj) {
  if (!jsonObj || typeof jsonObj !== "object" || jsonObj.schema !== "po0-guard-backup-v1") {
    throw new Error("备份文件格式不正确");
  }
  const existing = await loadAllData();
  const mergedLabels = { ...existing.slotLabels, ...sanitizeSlotLabels(jsonObj.slotLabels) };
  const mergedSettings = sanitizeSettings(jsonObj.settings, existing.settings);

  let importedProfiles = 0;
  const nextProfiles = existing.profiles.slice();
  if (!jsonObj.redacted && Array.isArray(jsonObj.profiles)) {
    for (const p of jsonObj.profiles) {
      if (!p || !p.token || !/^pgnfw_[A-Za-z0-9_-]{8,}$/.test(p.token)) continue;
      if (nextProfiles.some((e) => e.token === p.token)) continue;
      const sanitizedBases = Array.isArray(p.apiBases)
        ? Array.from(new Set(p.apiBases.map(normalizeApiBase).filter(Boolean)))
        : [];
      nextProfiles.push({
        id:
          typeof p.id === "string" && p.id.trim()
            ? p.id.trim()
            : `po0_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: String(p.name || "Po0 服务器").trim() || "Po0 服务器",
        apiBases: sanitizedBases.length ? sanitizedBases : [DEFAULT_API_BASE],
        token: p.token,
        slot: parseSlotValue(p.slot),
        enabled: p.enabled !== false,
        lastState: null,
      });
      importedProfiles += 1;
    }
  }

  await getArea().set({
    profiles: nextProfiles,
    slotLabels: mergedLabels,
    settings: mergedSettings,
  });

  return {
    importedProfiles,
    redactedSkipped: Boolean(jsonObj.redacted),
  };
}
