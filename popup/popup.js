import {
  CONSOLE_URL,
  DEFAULT_API_BASE,
  extractHost,
  getSlotIndices,
  originPatternFromBase,
  parsePo0Input,
  parseSlotValue,
} from "../lib/po0-api.js";
import {
  clearLogs,
  loadAllData,
  saveProfiles,
  saveSettings,
  setActiveProfileId,
  setSlotLabel,
} from "../lib/storage.js";
import { generateBypassRules, RULE_FORMATS } from "../lib/rules-export.js";
import { createIcon, hydrateIcons } from "../lib/icons.js";

const $ = (id) => document.getElementById(id);

const QUICK_LABELS = ["家", "公司", "手机", "宽带", "NAS"];
const THEME_ORDER = ["system", "light", "dark"];
const THEME_ICONS = { system: "monitor", light: "sun", dark: "moon" };
const THEME_TITLES = { system: "主题：跟随系统", light: "主题：浅色", dark: "主题：深色" };
const SHORT_RULE_LABELS = {
  clash: "Clash",
  surge: "Surge",
  shadowrocket: "小火箭",
  singbox: "sing-box",
  switchyomega: "Omega",
};

let appData = null;
let currentProfileId = "";
let activeRuleFormat = "clash";
let isAddingMode = false;
let onboardingSlot = "auto";
let editingSlotIp = "";
let isBusy = false;
let toastTimer = null;
let ipCopyTimer = null;
let ruleCopyTimer = null;

function showToast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 1800);
}

function applyTheme(theme) {
  const t = THEME_ORDER.includes(theme) ? theme : "system";
  if (t === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
  const iconWrap = $("theme-icon");
  if (iconWrap) {
    iconWrap.textContent = "";
    iconWrap.appendChild(createIcon(THEME_ICONS[t], 13));
  }
  const btn = $("btn-theme");
  if (btn) btn.title = `${THEME_TITLES[t]}（点击切换）`;
}

function splitCidr(cidr) {
  const s = String(cidr || "");
  if (s.endsWith("/24")) return { base: s.slice(0, -3), mask: "/24" };
  return { base: s || "—", mask: "" };
}

function fmtRelative(ts) {
  if (!ts) return "未检测";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec} 秒前`;
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小时前`;
  return `${Math.floor(sec / 86400)} 天前`;
}

function fmtTime(ts) {
  const d = new Date(ts);
  const p = (n) => (n < 10 ? "0" + n : "" + n);
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function getActiveProfile() {
  if (!appData || !appData.profiles.length) return null;
  return appData.profiles.find((p) => p.id === currentProfileId) || appData.profiles[0];
}

async function ensureHostPermission(apiBases) {
  const patterns = Array.from(
    new Set((apiBases || []).map(originPatternFromBase).filter(Boolean))
  );
  if (!patterns.length) return true;
  try {
    if (await chrome.permissions.contains({ origins: patterns })) return true;
    return await chrome.permissions.request({ origins: patterns });
  } catch {
    return false;
  }
}

function sendMsg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
      else resolve(resp || { ok: false, error: "无响应" });
    });
  });
}

function setBusy(busy) {
  isBusy = Boolean(busy);
  $("btn-force-add").disabled = isBusy;
  $("btn-refresh").disabled = isBusy;
  $("btn-diagnose").disabled = isBusy;
  $("pin-chips").querySelectorAll(".seg-item").forEach((btn) => {
    btn.disabled = isBusy;
  });
  const icon = $("btn-refresh").querySelector(".svg-icon");
  if (icon) icon.classList.toggle("spinning", isBusy);
}

function isAnySheetOpen() {
  return ["sheet-rules", "sheet-diag", "sheet-logs"].some(
    (id) => !$(id).classList.contains("hidden")
  );
}

function formatGeoText(geo) {
  if (!geo) return "";
  const parts = [];
  if (geo.city) parts.push(geo.city);
  else if (geo.country) parts.push(geo.country);
  if (geo.isp) parts.push(geo.isp);
  return parts.join(" · ");
}

function closeAllSheets() {
  ["sheet-rules", "sheet-diag", "sheet-logs"].forEach((id) => $(id).classList.add("hidden"));
}

function openSheet(id) {
  closeAllSheets();
  $(id).classList.remove("hidden");
}

function closeMachineMenu() {
  $("machine-popover").classList.add("hidden");
  $("btn-machine-menu").setAttribute("aria-expanded", "false");
}

function renderOnboardingSlotRail(maxCount = 5) {
  const rail = $("onboarding-slot-rail");
  const count = Math.max(5, Math.min(16, maxCount));
  rail.textContent = "";
  rail.style.setProperty("--seg-cols", String(1 + count));
  rail.classList.toggle("multi", count > 5);

  const autoBtn = document.createElement("button");
  autoBtn.type = "button";
  autoBtn.className = `seg-item${onboardingSlot === "auto" ? " active" : ""}`;
  autoBtn.dataset.slot = "auto";
  autoBtn.textContent = "自动";
  rail.appendChild(autoBtn);

  for (let i = 0; i < count; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `seg-item${onboardingSlot === String(i) ? " active" : ""}`;
    btn.dataset.slot = String(i);
    btn.textContent = `@${i}`;
    rail.appendChild(btn);
  }
}

function updateParsePreview() {
  const raw = $("input-raw").value.trim();
  const preview = $("parse-preview");
  if (!raw) {
    preview.classList.add("hidden");
    return;
  }
  const parsed = parsePo0Input(raw, DEFAULT_API_BASE);
  preview.textContent = "";
  preview.classList.remove("hidden", "invalid");
  if (parsed.ok) {
    preview.appendChild(createIcon("check", 12));
    const span = document.createElement("span");
    span.textContent = `${extractHost(parsed.apiBases[0])} · Token 有效 · ${parsed.slot === "auto" ? "自动" : "@" + parsed.slot}`;
    preview.appendChild(span);
    if (parsed.slot !== "auto") {
      onboardingSlot = String(parsed.slot);
      const needed = Math.max(5, Number(parsed.slot) + 1);
      renderOnboardingSlotRail(needed);
    }
  } else {
    preview.classList.add("invalid");
    preview.appendChild(createIcon("alert-triangle", 12));
    const span = document.createElement("span");
    span.textContent = parsed.error;
    preview.appendChild(span);
  }
}

function syncOnboardingSlotRail() {
  $("onboarding-slot-rail").querySelectorAll(".seg-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.slot === onboardingSlot);
  });
}

function renderOnboarding(showCancel) {
  $("view-onboarding").classList.remove("hidden");
  $("view-dashboard").classList.add("hidden");
  $("machine-wrap").classList.add("hidden");
  $("onboarding-title").textContent = showCancel ? "添加 Po0 机器" : "接入 Po0 防火墙";
  $("btn-cancel-add").classList.toggle("hidden", !showCancel);
  $("onboarding-error").classList.add("hidden");
  $("input-raw").value = "";
  $("input-name").value = "";
  $("parse-preview").classList.add("hidden");
  onboardingSlot = "auto";
  renderOnboardingSlotRail(5);
}

function renderMachineMenu(activeProfile) {
  const wrap = $("machine-wrap");
  const pop = $("machine-popover");
  wrap.classList.remove("hidden");
  $("machine-label").textContent = activeProfile.name;
  pop.textContent = "";

  const hasMultiple = appData.profiles.length > 1;
  $("machine-chevron").classList.toggle("hidden", !hasMultiple);
  $("btn-machine-menu").disabled = !hasMultiple;
  if (!hasMultiple) {
    closeMachineMenu();
    return;
  }

  for (const p of appData.profiles) {
    const opt = document.createElement("button");
    opt.type = "button";
    opt.className = `machine-opt${p.id === activeProfile.id ? " active" : ""}`;
    const name = document.createElement("span");
    name.textContent = p.name;
    opt.appendChild(name);
    if (p.id === activeProfile.id) {
      opt.appendChild(createIcon("check", 12));
    }
    opt.addEventListener("click", async () => {
      currentProfileId = p.id;
      editingSlotIp = "";
      closeMachineMenu();
      await setActiveProfileId(p.id);
      await sendMsg({ type: "SET_ACTIVE_PROFILE", profileId: p.id });
      renderDashboard();
    });
    pop.appendChild(opt);
  }
}

function renderCapacity(state) {
  const meter = $("capacity-meter");
  meter.textContent = "";
  const limit = state && Number(state.limit) > 0 ? Math.min(12, Number(state.limit)) : 0;
  meter.classList.toggle("compact", limit >= 8);
  if (!limit) return;
  const wl = state && Array.isArray(state.whitelist) ? state.whitelist : [];
  for (let i = 0; i < limit; i++) {
    const cap = document.createElement("span");
    cap.className = "capsule";
    const entry = wl[i];
    if (entry) {
      const isMe = state.currentIp && entry.ip === state.currentIp;
      const geo = appData.geoCache[entry.ip] || (isMe ? state.geo : null);
      const isForeign = Boolean(geo && geo.countryCode && geo.countryCode !== "CN");
      if (isForeign) cap.classList.add("foreign");
      else if (isMe) cap.classList.add("self");
      else cap.classList.add("used");
    }
    meter.appendChild(cap);
  }
}

function renderPinChips(profile, state) {
  const rail = $("pin-chips");
  const controls = rail.closest(".hero-controls");
  const limit = state && Number(state.limit) > 0 ? Number(state.limit) : null;
  const slots = getSlotIndices(limit);
  const wl = state && Array.isArray(state.whitelist) ? state.whitelist : [];
  const curSlot = parseSlotValue(profile.slot);
  const curSlotStr = String(curSlot);
  const totalCols = 1 + slots.length;

  rail.textContent = "";
  rail.style.setProperty("--seg-cols", String(Math.min(totalCols, 7)));
  rail.classList.toggle("dense", slots.length === 6);
  rail.classList.toggle("multi", slots.length >= 7);
  if (controls) controls.classList.toggle("stacked", slots.length >= 7);

  const autoBtn = document.createElement("button");
  autoBtn.type = "button";
  autoBtn.className = `seg-item${curSlotStr === "auto" ? " active" : ""}`;
  autoBtn.dataset.slot = "auto";
  autoBtn.title = "自动滚动";
  autoBtn.disabled = isBusy;
  autoBtn.textContent = "自动";
  rail.appendChild(autoBtn);

  for (const slotNum of slots) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `seg-item${curSlotStr === String(slotNum) ? " active" : ""}`;
    btn.dataset.slot = String(slotNum);
    btn.disabled = isBusy;

    const label = document.createElement("span");
    label.textContent = `@${slotNum}`;
    btn.appendChild(label);

    const occ = document.createElement("i");
    occ.className = "occ-dot";
    btn.appendChild(occ);

    const occupant = wl.find((e) => e.slot === slotNum);
    if (occupant) {
      const isSelf = state && state.currentIp && occupant.ip === state.currentIp;
      btn.classList.add(isSelf ? "occupied-self" : "occupied");
      btn.title = `@${slotNum} 当前占用：${occupant.ip}`;
    } else {
      btn.title = `@${slotNum} 空闲`;
    }
    rail.appendChild(btn);
  }
}

function renderSlots(profile, state) {
  const listEl = $("slot-list");
  listEl.textContent = "";
  const wl = state && Array.isArray(state.whitelist) ? state.whitelist : [];

  if (!wl.length) {
    const empty = document.createElement("div");
    empty.className = "slot-empty";
    empty.textContent = state ? "白名单暂无记录" : "点击右上刷新或「强制加白」读取车位";
    listEl.appendChild(empty);
    return;
  }

  for (const entry of wl) {
    const isMe = Boolean(state.currentIp && entry.ip === state.currentIp);
    const geo = appData.geoCache[entry.ip] || (isMe ? state.geo : null);
    const isForeign = Boolean(geo && geo.countryCode && geo.countryCode !== "CN");
    const customLabel = appData.slotLabels[entry.ip] || "";
    const parts = splitCidr(entry.ip);

    const row = document.createElement("div");
    row.className = "slot-row";

    const main = document.createElement("div");
    main.className = "slot-main";

    const left = document.createElement("div");
    left.className = "slot-left";

    const dot = document.createElement("span");
    dot.className = "row-dot";
    if (isForeign) dot.classList.add("foreign");
    else if (isMe) dot.classList.add("self");
    else if (entry.slot !== null) dot.classList.add("pinned");

    const copy = document.createElement("div");
    copy.className = "row-copy";

    const ipLine = document.createElement("div");
    ipLine.className = "row-ip-line";

    const ipBtn = document.createElement("button");
    ipBtn.type = "button";
    ipBtn.className = "row-ip-btn";
    ipBtn.title = `点击复制 ${entry.ip}`;
    const baseSpan = document.createElement("span");
    baseSpan.textContent = parts.base;
    ipBtn.appendChild(baseSpan);
    if (parts.mask) {
      const mSpan = document.createElement("span");
      mSpan.className = "row-mask";
      mSpan.textContent = parts.mask;
      ipBtn.appendChild(mSpan);
    }
    ipBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(entry.ip);
        showToast(`已复制 ${entry.ip}`);
      } catch {
        showToast("复制失败");
      }
    });
    ipLine.appendChild(ipBtn);

    if (isMe) {
      const t = document.createElement("span");
      t.className = "micro-tag self";
      t.textContent = "本机";
      ipLine.appendChild(t);
    }
    if (entry.slot !== null) {
      const t = document.createElement("span");
      t.className = "micro-tag pin";
      t.appendChild(createIcon("pin", 9));
      const num = document.createElement("span");
      num.textContent = `@${entry.slot}`;
      t.appendChild(num);
      ipLine.appendChild(t);
    }
    if (isForeign) {
      const t = document.createElement("span");
      t.className = "micro-tag foreign";
      t.textContent = "疑似代理";
      ipLine.appendChild(t);
    }

    const sub = document.createElement("div");
    sub.className = "row-sub";
    sub.textContent = formatGeoText(geo) || "归属地未获取";

    copy.appendChild(ipLine);
    copy.appendChild(sub);

    left.appendChild(dot);
    left.appendChild(copy);

    const remarkBtn = document.createElement("button");
    remarkBtn.type = "button";
    remarkBtn.className = `remark-btn${customLabel ? " has-val" : " empty"}`;
    remarkBtn.textContent = customLabel || "备注";
    remarkBtn.addEventListener("click", () => {
      editingSlotIp = editingSlotIp === entry.ip ? "" : entry.ip;
      renderSlots(profile, state);
    });

    main.appendChild(left);
    main.appendChild(remarkBtn);
    row.appendChild(main);

    if (editingSlotIp === entry.ip) {
      const editor = document.createElement("div");
      editor.className = "inline-editor";

      const quickRow = document.createElement("div");
      quickRow.className = "quick-row";
      for (const q of QUICK_LABELS) {
        const qBtn = document.createElement("button");
        qBtn.type = "button";
        qBtn.className = "qchip";
        qBtn.textContent = q;
        qBtn.addEventListener("click", () => {
          input.value = q;
          input.focus();
        });
        quickRow.appendChild(qBtn);
      }

      const bar = document.createElement("div");
      bar.className = "editor-bar";

      const input = document.createElement("input");
      input.type = "text";
      input.className = "editor-input";
      input.value = customLabel;
      input.placeholder = "输入备注，留空清除";
      input.maxLength = 20;

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "ghost-icon tiny";
      okBtn.appendChild(createIcon("check", 12));

      const xBtn = document.createElement("button");
      xBtn.type = "button";
      xBtn.className = "ghost-icon tiny";
      xBtn.appendChild(createIcon("x", 12));

      const commit = async () => {
        appData.slotLabels = await setSlotLabel(entry.ip, input.value);
        editingSlotIp = "";
        renderSlots(profile, state);
        showToast("备注已保存");
      };

      okBtn.addEventListener("click", commit);
      xBtn.addEventListener("click", () => {
        editingSlotIp = "";
        renderSlots(profile, state);
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") commit();
        else if (e.key === "Escape") {
          editingSlotIp = "";
          renderSlots(profile, state);
        }
      });

      bar.appendChild(input);
      bar.appendChild(okBtn);
      bar.appendChild(xBtn);
      editor.appendChild(quickRow);
      editor.appendChild(bar);
      row.appendChild(editor);
      setTimeout(() => input.focus(), 0);
    }

    listEl.appendChild(row);
  }
}

function renderLogsSheet() {
  const listEl = $("log-list");
  listEl.textContent = "";
  const logs = appData.logs || [];
  $("logs-label").textContent = logs.length ? `日志 (${logs.length})` : "日志";
  $("btn-sheet-clear-logs").classList.toggle("hidden", logs.length === 0);

  if (!logs.length) {
    const empty = document.createElement("div");
    empty.className = "slot-empty";
    empty.textContent = "暂无活动记录";
    listEl.appendChild(empty);
    return;
  }

  for (const item of logs.slice(0, 20)) {
    const row = document.createElement("div");
    row.className = `log-row ${item.level || "info"}`;

    const dot = document.createElement("span");
    dot.className = "log-dot";

    const t = document.createElement("span");
    t.className = "log-time";
    t.textContent = fmtTime(item.ts);

    const m = document.createElement("span");
    m.className = "log-msg";
    m.textContent = `${item.profileName} · ${item.message}`;

    row.appendChild(dot);
    row.appendChild(t);
    row.appendChild(m);
    listEl.appendChild(row);
  }
}

function renderRulesSheet() {
  const profile = getActiveProfile();
  const apiBases = profile ? profile.apiBases : [DEFAULT_API_BASE];
  const tabsEl = $("rule-tabs");
  tabsEl.textContent = "";

  for (const fmt of RULE_FORMATS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `seg-item${fmt.id === activeRuleFormat ? " active" : ""}`;
    btn.textContent = SHORT_RULE_LABELS[fmt.id] || fmt.label;
    btn.title = fmt.label;
    btn.addEventListener("click", () => {
      activeRuleFormat = fmt.id;
      renderRulesSheet();
    });
    tabsEl.appendChild(btn);
  }
  $("rule-output").textContent = generateBypassRules(activeRuleFormat, apiBases);
}

function renderDashboard() {
  const profile = getActiveProfile();
  if (!profile) {
    renderOnboarding(false);
    return;
  }

  $("view-onboarding").classList.add("hidden");
  $("view-dashboard").classList.remove("hidden");
  renderMachineMenu(profile);

  const state = profile.lastState || null;
  const dot = $("status-dot");
  dot.className = "status-dot";
  const heroStage = $("hero-stage");

  const alertEl = $("alert-bar");
  const alertBtn = $("alert-action-rules");
  if (state && !state.ok) {
    const isLeak = state.code === "PROXY_LEAK" || state.code === "PRIVATE_IP";
    dot.classList.add(isLeak ? "warn" : "err");
    heroStage.dataset.state = isLeak ? "warn" : "err";
    $("status-text").textContent = isLeak ? "疑似走代理 · 已拦截" : "检测异常";
    alertEl.classList.remove("hidden");
    alertEl.classList.toggle("warn", isLeak);
    $("alert-text").textContent = state.message || "同步失败";
    alertBtn.classList.toggle("hidden", !isLeak && state.code !== "NETWORK" && state.code !== "REDIRECT");
  } else if (state && state.ok) {
    dot.classList.add("ok");
    heroStage.dataset.state = "ok";
    $("status-text").textContent = state.message || "已放行";
    alertEl.classList.add("hidden");
  } else {
    heroStage.dataset.state = "idle";
    $("status-text").textContent = "等待首次检测";
    alertEl.classList.add("hidden");
  }

  const hasIp = Boolean(state && state.currentIp);
  const parts = splitCidr(hasIp ? state.currentIp : "");
  $("hero-ip-main").textContent = parts.base;
  $("hero-ip-mask").textContent = parts.mask;
  $("hero-ip-mask").classList.toggle("hidden", !parts.mask);

  const geoStr = state && state.geo ? formatGeoText(state.geo) : "";
  $("hero-geo").textContent = geoStr || (hasIp ? "直连出口" : "点击刷新开始检测");
  $("hero-time").textContent = state ? fmtRelative(state.lastRunAt) : "未检测";
  $("wl-endpoint").textContent =
    state && state.endpoint ? state.endpoint : extractHost(profile.apiBases[0]);
  $("slot-pill").textContent =
    state && typeof state.used === "number"
      ? state.limit
        ? `${state.used}/${state.limit}`
        : String(state.used)
      : "—";

  renderCapacity(state);
  renderPinChips(profile, state);

  renderSlots(profile, state);
  renderLogsSheet();
}

async function refreshDataAndRender() {
  appData = await loadAllData();
  applyTheme(appData.settings.theme);
  if (!currentProfileId || !appData.profiles.some((p) => p.id === currentProfileId)) {
    currentProfileId =
      appData.activeProfileId && appData.profiles.some((p) => p.id === appData.activeProfileId)
        ? appData.activeProfileId
        : (appData.profiles[0] && appData.profiles[0].id) || "";
  }
  if (!appData.profiles.length || isAddingMode) {
    renderOnboarding(appData.profiles.length > 0);
  } else {
    renderDashboard();
  }
}

async function runSync(forceAdd) {
  if (isBusy) return;
  const profile = getActiveProfile();
  if (!profile) return;
  const granted = await ensureHostPermission(profile.apiBases);
  if (!granted) {
    showToast("未授予接口访问权限");
    return;
  }
  setBusy(true);
  try {
    const res = await sendMsg({
      type: "SYNC_PROFILE",
      profileId: profile.id,
      forceAdd,
      trigger: "manual",
    });
    await refreshDataAndRender();
    if (res && res.ok) showToast(forceAdd ? "已强制加白" : "状态已更新");
    else if (res && res.skipped) showToast(res.message || "正在同步中，请稍候");
    else if (res && res.state && res.state.message) showToast(res.state.message);
    else showToast((res && res.error) || "操作未成功");
  } finally {
    setBusy(false);
  }
}

function renderDiagFooter(summary) {
  const footer = $("diag-footer");
  footer.textContent = "";
  if (!summary) {
    footer.classList.add("hidden");
    return;
  }
  footer.classList.remove("hidden");

  if (summary.allOk) {
    const okBanner = document.createElement("div");
    okBanner.className = "diag-all-ok";
    okBanner.appendChild(createIcon("shield-check", 13));
    const txt = document.createElement("span");
    txt.textContent = "当前链路与车位均健康";
    okBanner.appendChild(txt);
    footer.appendChild(okBanner);
    return;
  }

  if (summary.needsAdd) {
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "btn-primary flex-1";
    addBtn.appendChild(createIcon("zap", 12));
    const txt = document.createElement("span");
    txt.textContent = "立即强制加白";
    addBtn.appendChild(txt);
    addBtn.addEventListener("click", () => {
      closeAllSheets();
      runSync(true);
    });
    footer.appendChild(addBtn);
  }

  if (summary.hasProxyLeak || summary.apiFailed) {
    const rulesBtn = document.createElement("button");
    rulesBtn.type = "button";
    rulesBtn.className = "btn-secondary flex-1";
    rulesBtn.appendChild(createIcon("code", 12));
    const txt = document.createElement("span");
    txt.textContent = "查看直连规则";
    rulesBtn.appendChild(txt);
    rulesBtn.addEventListener("click", () => {
      renderRulesSheet();
      openSheet("sheet-rules");
    });
    footer.appendChild(rulesBtn);
  }

  if (summary.hasForeignSlot || summary.disabled) {
    const consoleBtn = document.createElement("button");
    consoleBtn.type = "button";
    consoleBtn.className = "btn-secondary flex-1";
    const txt = document.createElement("span");
    txt.textContent = summary.disabled ? "前往控制台启用" : "前往控制台清理";
    consoleBtn.appendChild(txt);
    consoleBtn.appendChild(createIcon("external-link", 11));
    consoleBtn.addEventListener("click", () => {
      chrome.tabs.create({ url: CONSOLE_URL });
    });
    footer.appendChild(consoleBtn);
  }
}

async function handleDiagnose() {
  if (isBusy) return;
  const profile = getActiveProfile();
  if (!profile) return;
  const granted = await ensureHostPermission(profile.apiBases);
  if (!granted) {
    showToast("未授予接口访问权限");
    return;
  }
  setBusy(true);
  try {
    const res = await sendMsg({ type: "DIAGNOSE_PROFILE", profileId: profile.id });
    await refreshDataAndRender();
    const listEl = $("diag-list");
    listEl.textContent = "";
    if (res && res.ok && Array.isArray(res.steps)) {
      for (const step of res.steps) {
        const row = document.createElement("div");
        row.className = "diag-row";

        const dot = document.createElement("span");
        dot.className = `diag-dot${step.ok ? "" : " warn"}`;

        const body = document.createElement("div");
        const label = document.createElement("div");
        label.className = "diag-label";
        label.textContent = step.label;
        const detail = document.createElement("div");
        detail.className = "diag-detail";
        detail.textContent = step.detail || "";

        body.appendChild(label);
        body.appendChild(detail);
        row.appendChild(dot);
        row.appendChild(body);
        listEl.appendChild(row);
      }
      renderDiagFooter(res.summary || null);
      openSheet("sheet-diag");
    } else {
      showToast((res && res.error) || "体检失败");
    }
  } finally {
    setBusy(false);
  }
}

function bindEvents() {
  document.addEventListener("click", (e) => {
    if (!$("machine-wrap").contains(e.target)) closeMachineMenu();
  });

  $("btn-machine-menu").addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = $("machine-popover");
    const open = pop.classList.toggle("hidden") === false;
    $("btn-machine-menu").setAttribute("aria-expanded", String(open));
  });

  $("btn-theme").addEventListener("click", async () => {
    const cur = (appData && appData.settings && appData.settings.theme) || "system";
    const next = THEME_ORDER[(THEME_ORDER.indexOf(cur) + 1) % THEME_ORDER.length];
    appData.settings = await saveSettings({ theme: next });
    applyTheme(next);
    showToast(THEME_TITLES[next]);
  });

  $("btn-open-add").addEventListener("click", () => {
    closeAllSheets();
    closeMachineMenu();
    isAddingMode = true;
    renderOnboarding(appData && appData.profiles.length > 0);
  });

  $("btn-cancel-add").addEventListener("click", () => {
    isAddingMode = false;
    renderDashboard();
  });

  $("btn-open-console").addEventListener("click", () => {
    chrome.tabs.create({ url: CONSOLE_URL });
  });

  $("btn-open-options").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });

  $("input-raw").addEventListener("input", updateParsePreview);
  $("input-raw").addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      $("btn-save-profile").click();
    }
  });
  $("input-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      $("btn-save-profile").click();
    }
  });

  $("onboarding-slot-rail").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-item");
    if (!btn) return;
    onboardingSlot = btn.dataset.slot;
    syncOnboardingSlotRail();
  });

  $("btn-save-profile").addEventListener("click", async () => {
    const errEl = $("onboarding-error");
    errEl.classList.add("hidden");
    const parsed = parsePo0Input($("input-raw").value, DEFAULT_API_BASE);
    if (!parsed.ok) {
      errEl.textContent = parsed.error;
      errEl.classList.remove("hidden");
      return;
    }
    if (appData.profiles.some((p) => p.token === parsed.token)) {
      errEl.textContent = "该 Token 已存在，请勿重复添加";
      errEl.classList.remove("hidden");
      return;
    }
    const granted = await ensureHostPermission(parsed.apiBases);
    if (!granted) {
      errEl.textContent = "需要允许访问该接口域名/IP 才能检测白名单";
      errEl.classList.remove("hidden");
      return;
    }
    const slot = onboardingSlot !== "auto" ? Number(onboardingSlot) : parsed.slot;
    const id = `po0_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    appData.profiles.push({
      id,
      name: $("input-name").value.trim() || `Po0 节点 ${appData.profiles.length + 1}`,
      apiBases: parsed.apiBases,
      token: parsed.token,
      slot,
      enabled: true,
      lastState: null,
    });
    await saveProfiles(appData.profiles);
    currentProfileId = id;
    await setActiveProfileId(id);
    await sendMsg({ type: "UPDATE_ALARM" });
    isAddingMode = false;
    renderDashboard();
    await runSync(false);
  });

  $("btn-copy-ip").addEventListener("click", async () => {
    const base = $("hero-ip-main").textContent;
    if (!base || base === "—") return;
    const mask = $("hero-ip-mask").classList.contains("hidden") ? "" : $("hero-ip-mask").textContent;
    try {
      await navigator.clipboard.writeText(`${base}${mask}`);
      $("ip-copied").classList.remove("hidden");
      if (ipCopyTimer) clearTimeout(ipCopyTimer);
      ipCopyTimer = setTimeout(() => $("ip-copied").classList.add("hidden"), 1200);
    } catch {
      showToast("复制失败");
    }
  });

  $("btn-force-add").addEventListener("click", () => runSync(true));
  $("btn-refresh").addEventListener("click", () => runSync(false));
  $("btn-diagnose").addEventListener("click", handleDiagnose);

  $("pin-chips").addEventListener("click", async (e) => {
    const btn = e.target.closest(".seg-item");
    if (!btn || isBusy) return;
    const profile = getActiveProfile();
    if (!profile) return;
    const newSlot = parseSlotValue(btn.dataset.slot);
    const idx = appData.profiles.findIndex((p) => p.id === profile.id);
    if (idx === -1) return;
    appData.profiles[idx].slot = newSlot;
    await saveProfiles(appData.profiles);
    renderDashboard();
    await runSync(newSlot !== "auto");
  });

  const openRules = () => {
    renderRulesSheet();
    openSheet("sheet-rules");
  };
  $("btn-rules").addEventListener("click", openRules);
  $("alert-action-rules").addEventListener("click", openRules);

  $("btn-logs").addEventListener("click", () => {
    renderLogsSheet();
    openSheet("sheet-logs");
  });

  $("btn-sheet-clear-logs").addEventListener("click", async () => {
    await clearLogs();
    await refreshDataAndRender();
    showToast("活动日志已清空");
  });

  document.querySelectorAll("[data-close]").forEach((el) => {
    el.addEventListener("click", () => {
      $(el.getAttribute("data-close")).classList.add("hidden");
    });
  });

  $("btn-copy-rule").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("rule-output").textContent);
      const wrap = $("copy-rule-icon");
      wrap.textContent = "";
      wrap.appendChild(createIcon("check", 13));
      $("copy-rule-text").textContent = "已复制";
      if (ruleCopyTimer) clearTimeout(ruleCopyTimer);
      ruleCopyTimer = setTimeout(() => {
        wrap.textContent = "";
        wrap.appendChild(createIcon("copy", 13));
        $("copy-rule-text").textContent = "复制当前规则";
      }, 1400);
    } catch {
      showToast("复制失败，请手动选中复制");
    }
  });

  // Keyboard shortcuts (Raycast / Linear DNA)
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = document.activeElement && document.activeElement.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    if (e.key === "Escape") {
      closeAllSheets();
      closeMachineMenu();
      if (editingSlotIp) {
        editingSlotIp = "";
        const profile = getActiveProfile();
        if (profile) renderSlots(profile, profile.lastState || null);
      } else if (isAddingMode && appData && appData.profiles.length > 0) {
        isAddingMode = false;
        renderDashboard();
      }
      return;
    }
    if (typing || isAddingMode || isBusy || isAnySheetOpen() || !appData || !appData.profiles.length) return;
    const k = e.key.toLowerCase();
    if (k === "r") runSync(false);
    else if (k === "f") runSync(true);
    else if (k === "d") handleDiagnose();
    else if (k === "g") openRules();
    else if (k === "l") {
      renderLogsSheet();
      openSheet("sheet-logs");
    }
  });
}

(async () => {
  hydrateIcons(document);
  bindEvents();
  await refreshDataAndRender();

  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (isAddingMode || editingSlotIp) return;
      if (
        changes.profiles ||
        changes.geoCache ||
        changes.slotLabels ||
        changes.logs ||
        changes.settings ||
        changes.activeProfileId
      ) {
        refreshDataAndRender().catch(() => {});
      }
    });
  }

  const profile = getActiveProfile();
  if (profile && !isAddingMode) {
    const last = profile.lastState && profile.lastState.lastRunAt;
    if (!last || Date.now() - last > 120000) {
      runSync(false).catch(() => {});
    }
  }
})();
