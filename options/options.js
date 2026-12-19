import {
  DEFAULT_API_BASE,
  extractHost,
  getSlotIndices,
  maskToken,
  normalizeApiBase,
  originPatternFromBase,
  parsePo0Input,
  parseSlotValue,
} from "../lib/po0-api.js";
import {
  clearLogs,
  exportBackup,
  importBackup,
  loadAllData,
  saveProfiles,
  saveSettings,
} from "../lib/storage.js";
import { generateBypassRules, RULE_FORMATS } from "../lib/rules-export.js";
import { createIcon, hydrateIcons } from "../lib/icons.js";

const $ = (id) => document.getElementById(id);

let appData = null;
let activeRuleFormat = "clash";
let formSlot = "auto";
let pendingDeleteId = "";
let deleteResetTimer = null;
let toastTimer = null;
let optCopyTimer = null;
let navLockUntil = 0;

function fmtRelative(ts) {
  if (!ts) return "未检测";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec} 秒前`;
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小时前`;
  return `${Math.floor(sec / 86400)} 天前`;
}

function getStatusInfo(profile) {
  if (profile.enabled === false) return { dotClass: "", statusClass: "", text: "已暂停" };
  const st = profile.lastState;
  if (!st) return { dotClass: "idle", statusClass: "", text: "等待首次检测" };
  if (st.ok) {
    const cap =
      typeof st.used === "number"
        ? st.limit
          ? `${st.used}/${st.limit}`
          : String(st.used)
        : "";
    const rel = fmtRelative(st.lastRunAt);
    return {
      dotClass: "ok",
      statusClass: "ok",
      text: cap ? `${cap} · ${rel}` : rel,
    };
  }
  const isLeak = st.code === "PROXY_LEAK" || st.code === "PRIVATE_IP";
  return {
    dotClass: isLeak ? "warn" : "err",
    statusClass: isLeak ? "warn" : "err",
    text: isLeak ? "疑似走代理 · 已拦截" : (st.message || "检测异常"),
  };
}

function showToast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2000);
}

function applyTheme(theme) {
  const t = ["system", "light", "dark"].includes(theme) ? theme : "system";
  if (t === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
  $("theme-seg").querySelectorAll(".seg-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themeVal === t);
  });
}

function sendMsg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
      else resolve(resp || { ok: false });
    });
  });
}

async function ensureHostPermission(apiBases) {
  const patterns = Array.from(new Set((apiBases || []).map(originPatternFromBase).filter(Boolean)));
  if (!patterns.length) return true;
  try {
    if (await chrome.permissions.contains({ origins: patterns })) return true;
    return await chrome.permissions.request({ origins: patterns });
  } catch {
    return false;
  }
}

let formSlotCount = 5;

function renderFormSlotRail(slotCount = 5) {
  const rail = $("f-slot-rail");
  const slots = getSlotIndices(slotCount);
  formSlotCount = slots.length;
  rail.textContent = "";
  rail.style.setProperty("--seg-cols", String(1 + slots.length));
  rail.classList.toggle("multi", slots.length >= 6);

  const autoBtn = document.createElement("button");
  autoBtn.type = "button";
  autoBtn.className = `seg-item${formSlot === "auto" ? " active" : ""}`;
  autoBtn.dataset.slot = "auto";
  autoBtn.textContent = "自动";
  rail.appendChild(autoBtn);

  for (const i of slots) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `seg-item${formSlot === String(i) ? " active" : ""}`;
    btn.dataset.slot = String(i);
    btn.textContent = `@${i}`;
    rail.appendChild(btn);
  }
}

function syncFormSlotRail() {
  $("f-slot-rail").querySelectorAll(".seg-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.slot === formSlot);
  });
}

function updateFormParsePreview() {
  const raw = $("f-token").value.trim();
  const preview = $("f-parse-preview");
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
      formSlot = String(parsed.slot);
      const needed = Math.max(formSlotCount, Number(parsed.slot) + 1);
      renderFormSlotRail(needed);
    }
  } else {
    preview.classList.add("invalid");
    preview.appendChild(createIcon("alert-triangle", 12));
    const span = document.createElement("span");
    span.textContent = parsed.error;
    preview.appendChild(span);
  }
}

function resetForm() {
  $("edit-id").value = "";
  $("form-title").textContent = "添加新机器";
  $("f-name").value = "";
  $("f-token").value = "";
  $("f-bases").value = "";
  $("f-parse-preview").classList.add("hidden");
  formSlot = "auto";
  renderFormSlotRail(5);
  $("form-error").classList.add("hidden");
  $("btn-reset-form").classList.add("hidden");
}

function clearPendingDelete() {
  pendingDeleteId = "";
  if (deleteResetTimer) {
    clearTimeout(deleteResetTimer);
    deleteResetTimer = null;
  }
}

function renderProfiles() {
  const listEl = $("profile-list");
  listEl.textContent = "";
  if (!appData.profiles.length) {
    const empty = document.createElement("div");
    empty.className = "empty-row";
    empty.textContent = "尚未添加机器，请在下方填写加白链接或 Token。";
    listEl.appendChild(empty);
    return;
  }

  for (const p of appData.profiles) {
    const row = document.createElement("div");
    row.className = `machine-row${p.enabled === false ? " paused" : ""}`;

    const left = document.createElement("div");
    left.className = "m-left";

    const stInfo = getStatusInfo(p);
    const dot = document.createElement("span");
    dot.className = `m-dot${stInfo.dotClass ? ` ${stInfo.dotClass}` : ""}`;

    const copy = document.createElement("div");
    copy.className = "m-copy";

    const title = document.createElement("div");
    title.className = "m-title";
    title.textContent = p.name;

    const slotTag = document.createElement("span");
    slotTag.className = "micro-tag";
    slotTag.textContent = p.slot === "auto" ? "自动" : `@${p.slot}`;
    title.appendChild(slotTag);

    if (p.enabled === false) {
      const offTag = document.createElement("span");
      offTag.className = "micro-tag";
      offTag.textContent = "已暂停";
      title.appendChild(offTag);
    }

    const meta = document.createElement("div");
    meta.className = "m-meta";
    const cred = document.createElement("span");
    cred.textContent = `${maskToken(p.token)} · ${(p.apiBases || []).join(", ")}`;
    meta.appendChild(cred);

    const sep = document.createElement("span");
    sep.textContent = "·";
    meta.appendChild(sep);

    const statusEl = document.createElement("span");
    statusEl.className = `m-status${stInfo.statusClass ? ` ${stInfo.statusClass}` : ""}`;
    statusEl.textContent = stInfo.text;
    meta.appendChild(statusEl);

    copy.appendChild(title);
    copy.appendChild(meta);
    left.appendChild(dot);
    left.appendChild(copy);

    const actions = document.createElement("div");
    actions.className = "m-actions";

    if (pendingDeleteId === p.id) {
      const confirmBtn = document.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "btn-danger-solid btn-sm";
      confirmBtn.textContent = "确认删除";
      confirmBtn.addEventListener("click", async () => {
        clearPendingDelete();
        appData.profiles = appData.profiles.filter((x) => x.id !== p.id);
        await saveProfiles(appData.profiles);
        await sendMsg({ type: "UPDATE_BADGE" });
        if ($("edit-id").value === p.id) resetForm();
        renderAll();
        showToast("已删除机器");
      });

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn-secondary btn-sm";
      cancelBtn.textContent = "取消";
      cancelBtn.addEventListener("click", () => {
        clearPendingDelete();
        renderProfiles();
      });

      actions.appendChild(confirmBtn);
      actions.appendChild(cancelBtn);
    } else {
      const syncBtn = document.createElement("button");
      syncBtn.type = "button";
      syncBtn.className = "btn-secondary btn-sm";
      syncBtn.textContent = "同步";
      syncBtn.addEventListener("click", async () => {
        const granted = await ensureHostPermission(p.apiBases);
        if (!granted) {
          showToast("未授予接口访问权限");
          return;
        }
        syncBtn.disabled = true;
        syncBtn.textContent = "同步中";
        try {
          const res = await sendMsg({
            type: "SYNC_PROFILE",
            profileId: p.id,
            forceAdd: false,
            trigger: "manual",
          });
          await reload();
          if (res && res.ok) showToast(`${p.name} 状态已更新`);
          else if (res && res.skipped) showToast(res.message || "正在同步中，请稍候");
          else showToast((res && res.state && res.state.message) || "同步失败");
        } finally {
          syncBtn.disabled = false;
          syncBtn.textContent = "同步";
        }
      });

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "btn-secondary btn-sm";
      toggleBtn.textContent = p.enabled === false ? "启用" : "暂停";
      toggleBtn.addEventListener("click", async () => {
        p.enabled = p.enabled === false;
        await saveProfiles(appData.profiles);
        await sendMsg({ type: "UPDATE_BADGE" });
        renderProfiles();
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn-secondary btn-sm";
      editBtn.textContent = "编辑";
      editBtn.addEventListener("click", () => {
        clearPendingDelete();
        $("edit-id").value = p.id;
        $("form-title").textContent = `编辑机器：${p.name}`;
        $("f-name").value = p.name;
        const parsedSlot = parseSlotValue(p.slot);
        formSlot = String(parsedSlot);
        const machineLimit =
          p.lastState && Number(p.lastState.limit) > 0 ? Number(p.lastState.limit) : 5;
        const railCount =
          parsedSlot !== "auto" ? Math.max(machineLimit, parsedSlot + 1) : machineLimit;
        renderFormSlotRail(railCount);
        $("f-token").value = p.token;
        $("f-bases").value = (p.apiBases || []).join("\n");
        updateFormParsePreview();
        $("btn-reset-form").classList.remove("hidden");
        $("form-error").classList.add("hidden");
        $("f-name").focus();
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn-danger-ghost btn-sm";
      delBtn.appendChild(createIcon("trash", 12));
      delBtn.setAttribute("aria-label", "删除机器");
      delBtn.addEventListener("click", () => {
        clearPendingDelete();
        pendingDeleteId = p.id;
        renderProfiles();
        deleteResetTimer = setTimeout(() => {
          clearPendingDelete();
          renderProfiles();
        }, 4000);
      });

      actions.appendChild(syncBtn);
      actions.appendChild(toggleBtn);
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
    }

    row.appendChild(left);
    row.appendChild(actions);
    listEl.appendChild(row);
  }
}

function renderSettings() {
  const s = appData.settings;
  applyTheme(s.theme);
  $("s-interval").value = String(s.intervalMinutes || 10);
  $("s-cooldown").value = String(s.alertCooldownMinutes || 60);
  $("s-cn-only").checked = Boolean(s.requireCnOnly);
  $("s-geo").checked = Boolean(s.geoLookup);
  $("s-notify").checked = Boolean(s.notifyOnError);
  $("s-blocked").value = s.blockedCidrsText || "";
}

function renderRules() {
  const allBases = [];
  for (const p of appData.profiles) {
    (p.apiBases || []).forEach((b) => allBases.push(b));
  }
  if (!allBases.length) allBases.push(DEFAULT_API_BASE);

  const tabsEl = $("opt-rule-tabs");
  tabsEl.textContent = "";
  for (const fmt of RULE_FORMATS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `seg-item${fmt.id === activeRuleFormat ? " active" : ""}`;
    btn.textContent = fmt.label;
    btn.addEventListener("click", () => {
      activeRuleFormat = fmt.id;
      renderRules();
    });
    tabsEl.appendChild(btn);
  }
  $("opt-rule-output").textContent = generateBypassRules(activeRuleFormat, allBases);
}

function renderAll() {
  renderProfiles();
  renderSettings();
  renderRules();
}

async function reload() {
  appData = await loadAllData();
  renderAll();
}

function bindEvents() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      navLockUntil = Date.now() + 500;
      document.querySelectorAll(".nav-item").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      const target = $(btn.dataset.nav);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  // Scroll-spy for left sidebar navigation
  if (typeof IntersectionObserver !== "undefined") {
    const sections = ["sec-machines", "sec-policies", "sec-rules", "sec-backup"]
      .map((id) => $(id))
      .filter(Boolean);
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < navLockUntil) return;
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length) {
          const activeId = visible[0].target.id;
          document.querySelectorAll(".nav-item").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.nav === activeId);
          });
        }
      },
      { rootMargin: "-18% 0px -62% 0px", threshold: [0, 0.2] }
    );
    sections.forEach((sec) => observer.observe(sec));
  }

  $("theme-seg").querySelectorAll(".seg-item").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const val = btn.dataset.themeVal;
      appData.settings = await saveSettings({ theme: val });
      applyTheme(val);
    });
  });

  $("btn-reset-form").addEventListener("click", resetForm);
  $("f-token").addEventListener("input", updateFormParsePreview);
  ["f-name", "f-token"].forEach((id) => {
    $(id).addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        $("btn-save-machine").click();
      }
    });
  });

  $("f-slot-rail").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-item");
    if (!btn) return;
    formSlot = btn.dataset.slot;
    syncFormSlotRail();
  });

  $("btn-save-machine").addEventListener("click", async () => {
    const errEl = $("form-error");
    errEl.classList.add("hidden");

    const parsed = parsePo0Input($("f-token").value.trim(), DEFAULT_API_BASE);
    if (!parsed.ok) {
      errEl.textContent = parsed.error;
      errEl.classList.remove("hidden");
      return;
    }

    const editId = $("edit-id").value;
    if (appData.profiles.some((p) => p.token === parsed.token && p.id !== editId)) {
      errEl.textContent = "该 Token 已存在，请勿重复添加";
      errEl.classList.remove("hidden");
      return;
    }

    const extraBases = $("f-bases")
      .value.split(/[\s,;]+/)
      .map(normalizeApiBase)
      .filter(Boolean);
    const baseList =
      extraBases.length > 0 && !parsed.explicitBase
        ? extraBases
        : [...extraBases, ...parsed.apiBases];
    const mergedBases = Array.from(new Set(baseList));
    if (!mergedBases.length) mergedBases.push(DEFAULT_API_BASE);

    const granted = await ensureHostPermission(mergedBases);
    if (!granted) {
      errEl.textContent = "未授予访问自定义 API 地址的权限";
      errEl.classList.remove("hidden");
      return;
    }

    const name = $("f-name").value.trim() || `Po0 节点 ${appData.profiles.length + 1}`;
    const slot = formSlot !== "auto" ? Number(formSlot) : parsed.slot;

    if (editId) {
      const idx = appData.profiles.findIndex((p) => p.id === editId);
      if (idx !== -1) {
        const tokenChanged = appData.profiles[idx].token !== parsed.token;
        appData.profiles[idx] = {
          ...appData.profiles[idx],
          name,
          token: parsed.token,
          apiBases: mergedBases,
          slot,
          lastState: tokenChanged ? null : appData.profiles[idx].lastState,
        };
      }
      showToast("机器配置已更新");
    } else {
      appData.profiles.push({
        id: `po0_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        token: parsed.token,
        apiBases: mergedBases,
        slot,
        enabled: true,
        lastState: null,
      });
      showToast("已添加新机器");
    }

    await saveProfiles(appData.profiles);
    await sendMsg({ type: "UPDATE_ALARM" });
    await sendMsg({ type: "UPDATE_BADGE" });
    resetForm();
    renderAll();
  });

  $("btn-save-settings").addEventListener("click", async () => {
    appData.settings = await saveSettings({
      intervalMinutes: Number($("s-interval").value) || 10,
      alertCooldownMinutes: Number($("s-cooldown").value) || 60,
      requireCnOnly: $("s-cn-only").checked,
      geoLookup: $("s-geo").checked,
      notifyOnError: $("s-notify").checked,
      blockedCidrsText: $("s-blocked").value.trim(),
    });
    await sendMsg({ type: "UPDATE_ALARM" });
    showToast("策略设置已保存");
  });

  $("btn-sync-all").addEventListener("click", async () => {
    const btn = $("btn-sync-all");
    btn.disabled = true;
    try {
      await sendMsg({ type: "SYNC_ALL" });
      await reload();
      showToast("全部机器已同步");
    } finally {
      btn.disabled = false;
    }
  });

  $("btn-opt-copy-rule").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("opt-rule-output").textContent);
      const wrap = $("opt-copy-icon");
      wrap.textContent = "";
      wrap.appendChild(createIcon("check", 13));
      $("opt-copy-text").textContent = "已复制";
      if (optCopyTimer) clearTimeout(optCopyTimer);
      optCopyTimer = setTimeout(() => {
        wrap.textContent = "";
        wrap.appendChild(createIcon("copy", 13));
        $("opt-copy-text").textContent = "复制当前规则";
      }, 1400);
    } catch {
      showToast("复制失败，请手动选中复制");
    }
  });

  $("btn-export").addEventListener("click", async () => {
    const redact = $("b-redact").checked;
    const backup = await exportBackup({ redactTokens: redact });
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = redact ? "po0-guard-share.json" : "po0-guard-backup.json";
    a.click();
    URL.revokeObjectURL(url);
    showToast(redact ? "已导出脱敏配置" : "已导出完整备份");
  });

  $("btn-import").addEventListener("click", () => $("file-import").click());
  $("file-import").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      const res = await importBackup(json);
      await reload();
      await sendMsg({ type: "UPDATE_ALARM" });
      await sendMsg({ type: "UPDATE_BADGE" });
      showToast(
        res.redactedSkipped
          ? "已导入备注与策略（脱敏跳过 Token）"
          : `已导入 ${res.importedProfiles} 台机器与配置`
      );
    } catch (err) {
      showToast(err && err.message ? err.message : "导入失败");
    } finally {
      e.target.value = "";
    }
  });

  $("btn-clear-logs").addEventListener("click", async () => {
    await clearLogs();
    showToast("活动日志已清空");
  });
}

(async () => {
  hydrateIcons(document);
  bindEvents();
  await reload();

  // Non-destructive live sync: don't overwrite unsaved policy inputs
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(async (changes, areaName) => {
      if (areaName !== "local" || !appData) return;
      if (changes.profiles) {
        const latest = await loadAllData();
        appData.profiles = latest.profiles;
        renderProfiles();
        renderRules();
      }
      if (changes.settings && changes.settings.newValue) {
        const nextTheme = changes.settings.newValue.theme;
        if (nextTheme && nextTheme !== appData.settings.theme) {
          appData.settings.theme = nextTheme;
          applyTheme(nextTheme);
        }
      }
    });
  }
})();
