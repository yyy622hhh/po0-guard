<p align="center">
  <img src="icons/icon-128.png" width="84" height="84" alt="Po0 Guard Logo" />
</p>

<h1 align="center">Po0 Guard</h1>

<p align="center">
  零依赖、纯本地运行的 <strong>Po0 防火墙白名单</strong> 浏览器扩展（Manifest V3）<br />
  后台自动先查后写过白 · 动态槽位固定车位（<code>@0–@(N-1)</code>）可视化 · 防代理 IP 污染体检 · 5 大客户端直连规则导出
</p>

<p align="center">
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-18181b?style=flat-square" />
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/Dependencies-Zero-16a34a?style=flat-square" />
  <img alt="Browsers" src="https://img.shields.io/badge/Browser-Chrome%20%7C%20Edge%20%7C%20Arc%20%7C%20Brave-2563eb?style=flat-square" />
  <img alt="License: MITNC-1.0" src="https://img.shields.io/badge/License-MITNC--1.0-dc2626?style=flat-square" />
</p>

<p align="center">
  <a href="https://github.com/yyy622hhh/po0-guard/releases/latest"><strong>下载最新版 Release (.zip)</strong></a> ·
  <a href="#安装步骤">安装教程</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#常见问题-faq">FAQ</a>
</p>

---

## 界面预览

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/preview-popup-light.png" width="260" alt="主面板 - 浅色模式" /><br />
      <sub>主面板（浅色）</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/preview-popup-dark.png" width="260" alt="主面板 - 深色模式" /><br />
      <sub>主面板（深色）</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/preview-popup-diag.png" width="260" alt="4 步只读连接体检" /><br />
      <sub>连接体检报告 &amp; 一键操作</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/preview-options-dark.png" width="760" alt="设置中心 - 多机器与防护策略管理" /><br />
  <sub>设置中心：多机器管理、实时状态、防护策略、直连规则与脱敏导出</sub>
</p>

---

## 为什么做 Po0 Guard？

使用 Po0 机器时，大家不一定都用 Surge 或想维护系统定时脚本：

- **不挑代理客户端**：无论你用 Clash / Mihomo、Surge、Shadowrocket、sing-box、v2rayN 还是不用代理，装一个浏览器扩展即可管理白名单；通过扩展 `host_permissions` 天然绕过网页跨域限制。
- **把有限的白名单槽位管明白**：自动读取每台机器的实际槽位上限（5 / 6 / 8 / 10+ 均可），告别盲目调接口和手记 IP——谁在车位里、哪个是家里宽带、哪个被移动热点顶掉了、是不是误把代理 IP 加进去了，打开弹窗一眼看清。
- **自动防误写**：先查后写 + 出口直连安全校验，尽量杜绝误加代理 IP 挤占车位。

---

## 核心功能

### 1. 后台自动过白（先查后写）
- **定时巡检**：通过 `chrome.alarms` 后台自动巡检全部已启用机器，支持在设置页调整频率为 **5 / 10 / 15 / 30 分钟**（默认 10 分钟）。
- **启动 / 安装即检**：浏览器启动（`onStartup`）或安装扩展（`onInstalled`）时自动执行一次。
- **点开即刷新**：距离上次检测超过 2 分钟时，打开弹窗自动触发一次检测。
- **Read-before-Write 免写机制**：每次先调用 `GET /api/firewall/<token>`，当前 `/24` 已在白名单且满足目标槽位时只查不写；只有未入白、槽位未对齐或手动点「强制加白」时才发 `POST /add`。

### 2. 可视化白名单「车位」看板
- 动态胶囊容量指示条（自动按接口返回的 `limit` 渲染，适配 5 / 6 / 8 / 10+ 等任意槽位），用颜色区分 **本机（绿）**、**其他正常槽位（灰）** 与 **疑似代理/海外 IP（琥珀）**。
- 显示每个 `/24` 的城市与运营商（通过 `ipwho.is` 并行查询并本地缓存 7 天，可在设置页关闭）。
- **点击任意 `/24` 网段即可复制**。
- 支持为每个网段添加**自定义备注**（内置快捷标签：`家`、`公司`、`手机`、`宽带`、`NAS`）。

### 3. 动态固定车位（`@0–@(N-1)`）
- 自动根据接口返回的实际 `limit` 动态渲染车位切换器（5 槽位显示 `@0–@4`，6 槽位显示 `@0–@5`，7+ 槽位自动切换为宽排布局），带占槽指示小圆点（绿点表示当前本机占用，灰点表示其他 IP 占用）。
- 自动预校验槽位越界，避免向后端发送超出机器上限的固定请求。
- 支持一键将当前网络固定至指定槽位，避免经常变动的手机热点或临时网络把常用固定宽带挤出白名单。

### 4. 多层防代理 IP 污染保护
- 自动拦截私网与保留地址（RFC 1918 私网、CGNAT、回环与基准测试等保留网段）。
- 默认开启 **「仅允许中国大陆直连出口加白」**，检测到海外出口自动拦截写入并提示。
- 支持在设置页配置 **自定义禁止加白网段**（填入你的海外 VPS IP 或 `/24`）。
- 自动识别接口 3xx 重定向（`REDIRECT`）并立即给出明确报错，不浪费重试次数。

### 5. 4 步只读连接体检 & 上下文一键修复
- 体检全程为 **纯 `GET` 只读检查**，绝不会误改写防火墙。
- 依次排查：**官方 API 连通性** → **出口直连校验（防代理污染）** → **白名单与车位状态** → **槽位健康度（排查误加海外/代理 IP）**。
- 报告底部根据结果动态提供快捷操作：**「立即强制加白」**、**「查看直连规则」**、**「前往控制台清理 / 启用」**。

### 6. 5 大代理客户端直连规则一键导出
自动汇总所有已配置机器的 API 地址，生成可直接粘贴到规则列表最前面的直连配置：
- **Clash / Mihomo**（`IP-CIDR` / `DOMAIN`）
- **Surge**
- **Shadowrocket**
- **sing-box**（`route.rules` JSON）
- **SwitchyOmega / 系统代理忽略列表**

### 7. 多机器管理 & 主备 API 容灾
- 支持添加多台 Po0 机器，弹窗左上角一键切换，设置页展示每台机器的实时状态与同步时间。
- 每台机器支持填写**多个主备 API 地址**（每行一个），主地址不可达时自动故障切换。
- 支持单机快捷 **同步 / 暂停 / 编辑 / 行内二次确认删除**，并自动拦截重复 Token。

### 8. 角标实时状态 & 静默冷却告警
- 扩展图标角标实时显示当前活跃机器状态（详阅下表）。
- 平时完全静默，仅在异常（如检测到代理出口或连续失败 3 次）及故障恢复时发送桌面通知，并支持 **15 / 30 / 60 / 180 分钟** 冷却防打扰。

### 9. 智能粘贴解析、快捷键与主题
- 添加机器时支持直接粘贴多种格式（完整加白 URL、状态 URL、`token@slot`、裸 Token、甚至完整 `curl` 命令）。
- 内置完整键盘快捷键操作与三档主题（**跟随系统 / 浅色 / 深色**），弹窗与设置页实时同步。

### 10. 脱敏备份与安全分享
- 设置页支持导出 / 导入 JSON 配置（策略、车位备注、机器列表）。
- 导出默认勾选 **「脱敏隐藏 Token」**，你可以放心把自己的策略和备注分享给他人；关闭脱敏即可做完整备份用于个人多设备迁移。

---

## 安装步骤

> 适用于 **Chrome / Edge / Arc / Brave** 等所有 Chromium 内核浏览器。

### 方式一：下载 Release 安装包（推荐）

1. 前往 [**Releases 页面**](https://github.com/yyy622hhh/po0-guard/releases/latest) 下载 `po0-guard-v1.0.1.zip` 并解压到本地任意**固定目录**（加载后请勿删除该目录）。
2. 打开浏览器扩展管理页：
   - Chrome：`chrome://extensions`
   - Edge：`edge://extensions`
   - Brave：`brave://extensions`
3. 开启页面右上角的 **「开发者模式」**。
4. 点击 **「加载已解压的扩展程序」**，选中解压后的文件夹即可。
5. 点击浏览器右上角拼图图标，将 **Po0 Guard** 固定到工具栏方便查看角标与操作。

### 方式二：从源码加载

```bash
git clone git@github.com:yyy622hhh/po0-guard.git
```

然后在扩展管理页开启「开发者模式」，点击「加载已解压的扩展程序」，选择克隆下来的 `po0-guard` 目录。

---

## 快速上手

### 第 1 步：接入你的 Po0 机器

打开 [Po0 控制台](https://console.po0.io) → 进入机器详情页 → 复制防火墙加白链接或 Token → 点击浏览器工具栏的 **Po0 Guard** 图标粘贴即可。

支持的粘贴格式如下（均为占位示例）：

| 格式类型 | 示例 | 说明 |
| --- | --- | --- |
| 完整加白链接 | `https://<po0-api-host>/api/firewall/pgnfw_your_token_here/add?slot=0` | 自动识别接口地址、Token 与默认槽位 `@0` |
| 状态查询链接 | `https://<po0-api-host>/api/firewall/pgnfw_your_token_here` | 自动识别接口地址与 Token |
| Token 带槽位 | `pgnfw_your_token_here@1` | 使用默认 API 地址，默认固定至 `@1` |
| 裸 Token | `pgnfw_your_token_here` | 使用默认 API 地址，默认自动滚动 |
| `curl` 命令 | `curl -X POST "https://<po0-api-host>/api/firewall/pgnfw_your_token_here/add?slot=2"` | 自动提取内嵌 URL、Token 与槽位 |

> 若你使用的是非默认域名/IP，保存时浏览器会弹窗请求该地址的访问权限，点击「允许」即可。

### 第 2 步：配置代理直连规则（使用代理软件必看）

如果你在电脑上开启了 Clash / Surge / Shadowrocket / sing-box 等全局或 TUN 代理，浏览器扩展发出的请求也会受代理规则影响：

1. 在弹窗底部点击 **「直连规则」**（或按快捷键 `G`）。
2. 选择你正在使用的代理客户端，点击 **「复制当前规则」**。
3. 将规则放到代理配置文件的**最前面**并重载配置。
4. 回到弹窗点击 **「体检」**（或按 `D`），确认第 2 项「出口直连校验」显示为你本地宽带的归属地与运营商。

### 第 3 步：固定车位与日常建议

- **家里宽带 / 公司网络等固定出口**：建议固定到 `@0`、`@1`。
- **手机热点 / 咖啡馆等频繁变化的出口**：建议保持「自动」，防止临时 IP 把常用固定车位顶掉。
- **点击车位右侧的「备注」**：打上 `家`、`公司`、`手机` 等标签，方便后续辨认。
- **设置页策略建议**：保持开启「仅允许中国大陆直连出口加白」与「异常通知」；如果你常用某些海外节点，可将其 IP 或 `/24` 填入「自定义禁止加白网段」作为双保险。

---

## 快捷键与角标说明

### 快捷键（弹窗内）

| 按键 | 功能 |
| --- | --- |
| `R` | 仅查询刷新状态 |
| `F` | 强制加白当前出口 |
| `D` | 运行 4 步只读体检 |
| `G` | 打开直连绕过规则面板 |
| `L` | 打开最近活动日志 |
| `Esc` | 关闭当前弹层 / 退出添加模式 / 取消编辑备注 |
| `Enter` / `Cmd+Enter` | 在表单中快速保存提交 |

### 工具栏角标状态

| 角标 | 颜色 | 含义 |
| --- | --- | --- |
| `x/N` | 绿色 | 正常，显示当前活跃机器已用/实际总槽位数（如 `4/5`、`4/6`） |
| `!` | 琥珀色 | 检测到疑似代理出口或保留/私网 IP（已阻止写入） |
| `ERR` | 红色 | 存在已启用机器 API 异常（网络失败、鉴权失败或防火墙未开启） |
| 空白 | — | 尚未完成首次检测或所有机器均已暂停 |

---

## 常见问题（FAQ）

<details>
<summary><strong>Q1：浏览器关掉以后还能自动过白吗？</strong></summary>

不能。浏览器扩展的后台定时任务（`chrome.alarms`）依赖浏览器进程存活；但只要你打开浏览器（即使不点开插件弹窗），扩展会在启动时立即补检一次，并在后台每 10 分钟（可自定义）自动巡检。
</details>

<details>
<summary><strong>Q2：为什么提示「检测到海外出口，疑似误走代理，已阻止加白」？</strong></summary>

这是防代理 IP 污染保护生效了：请求 Po0 API 时走到了海外代理节点。请先按「第 2 步」配置代理直连规则。如果你本人就在海外使用，可以在设置页关闭「仅允许中国大陆直连出口加白」。
</details>

<details>
<summary><strong>Q3：白名单里出现了「疑似代理」车位怎么办？</strong></summary>

点击弹窗底部的「体检」，如果检测到海外/代理 IP 占用槽位，报告底部会出现 **「前往控制台清理」** 按钮，点击即可直达 `console.po0.io` 删除误加记录。
</details>

<details>
<summary><strong>Q4：Po0 官方更换了 API 地址怎么办？</strong></summary>

打开扩展「设置页 → 机器管理 → 编辑」，将新地址填入「主备 API 地址」（可填多行实现主备容灾），保存时按提示授予新地址访问权限即可。
</details>

<details>
<summary><strong>Q5：日志和导出的配置会泄露我的 Token 吗？</strong></summary>

不会。活动日志和错误提示都会自动将 `pgnfw_*` 替换为脱敏字符串；导出 JSON 配置时默认勾选「脱敏隐藏 Token」，仅在你主动取消勾选做个人完整备份时才会包含原始 Token。
</details>

---

## 权限与隐私说明

Po0 Guard 纯本地运行，**没有后端服务，不会收集或上报任何遥测数据**。

| 权限 | 用途 |
| --- | --- |
| `storage` | 在本机 `chrome.storage.local` 保存机器配置、备注、设置、日志与 GeoIP 缓存 |
| `alarms` | 按用户设定的间隔在后台定时触发自动巡检 |
| `notifications` | 在发生异常或恢复时按冷却时间推送桌面提醒（可在设置页关闭） |
| `host_permissions` | 默认允许直连内置 Po0 API 接口及 `https://ipwho.is/*`（归属地查询） |
| `optional_host_permissions` | 仅当你添加自定义 API 地址并手动点击允许时申请对应域名权限 |

> **关于归属地查询**：仅在开启「显示车位归属地与运营商」或「仅允许中国大陆直连出口加白」时，将 `/24` 网段前缀（仅网段前缀，不含最后一位真实主机地址）发送至 `ipwho.is`，结果本地缓存 7 天。可在设置页随时关闭。

---

## 本地开发、测试与打包

### 目录结构

```text
po0-guard/
├── manifest.json          # MV3 扩展清单
├── background.js          # Service Worker（定时巡检、Badge、通知、只读体检）
├── lib/
│   ├── po0-api.js         # 输入解析、先查后写、重定向/安全校验、GeoIP
│   ├── storage.js         # chrome.storage.local 封装、缓存裁剪、备份清洗
│   ├── rules-export.js    # 5 客户端直连规则生成器
│   └── icons.js           # Lucide 风格内联 SVG 构建器
├── popup/                 # 弹窗主界面（浅/深色主题、车位看板、滑出面板）
├── options/               # 设置中心（多机器、防护策略、规则导出、备份）
├── icons/                 # 扩展图标（SVG + 16/32/48/128 PNG）
├── test/po0-api.test.mjs  # 核心逻辑单元测试（Node.js 内置 test runner）
└── scripts/
    ├── pack.sh            # 打包干净的发行版 zip 至 dist/
    └── gen_icons.py       # 使用 Chrome Headless + sips 从 SVG 重新生成 PNG
```

### 常用命令

```bash
# 运行单元测试（需 Node.js 18+）
node --test test/po0-api.test.mjs

# 打包可分发的发行版压缩包（输出至 dist/po0-guard-v<version>.zip）
./scripts/pack.sh

# 如修改了 icons/icon.svg，重新生成全尺寸 PNG 图标（macOS）
python3 scripts/gen_icons.py
```

---

## License

[MITNC-1.0 (MIT + NO CLAUDE License)](LICENSE)
