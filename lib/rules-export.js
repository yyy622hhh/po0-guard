import { extractHost, DEFAULT_API_BASE } from "./po0-api.js";

function collectHosts(apiBases) {
  const list = Array.isArray(apiBases) && apiBases.length ? apiBases : [DEFAULT_API_BASE];
  const hosts = Array.from(new Set(list.map(extractHost).filter(Boolean)));
  return hosts.length ? hosts : [extractHost(DEFAULT_API_BASE)];
}

function isIpv4(host) {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

export function generateBypassRules(format, apiBases) {
  const hosts = collectHosts(apiBases);

  switch (format) {
    case "clash": {
      const lines = hosts.map((h) =>
        isIpv4(h) ? `  - IP-CIDR,${h}/32,DIRECT,no-resolve` : `  - DOMAIN,${h},DIRECT`
      );
      return `# Clash / Mihomo (放到 rules: 最前面)\nrules:\n${lines.join("\n")}`;
    }

    case "surge": {
      const lines = hosts.map((h) =>
        isIpv4(h) ? `IP-CIDR,${h}/32,DIRECT,no-resolve` : `DOMAIN,${h},DIRECT`
      );
      return `# Surge [Rule] (放到规则列表最前面)\n${lines.join("\n")}`;
    }

    case "shadowrocket": {
      const lines = hosts.map((h) =>
        isIpv4(h) ? `IP-CIDR,${h}/32,DIRECT,no-resolve` : `DOMAIN,${h},DIRECT`
      );
      return `# Shadowrocket [Rule] (放到规则列表最前面)\n${lines.join("\n")}`;
    }

    case "singbox": {
      const ips = hosts.filter(isIpv4).map((h) => `${h}/32`);
      const domains = hosts.filter((h) => !isIpv4(h));
      const rule = { outbound: "direct" };
      if (ips.length) rule.ip_cidr = ips;
      if (domains.length) rule.domain = domains;
      return `// sing-box route.rules (放到规则数组最前面)\n${JSON.stringify(rule, null, 2)}`;
    }

    case "switchyomega":
    default: {
      return `# SwitchyOmega / 系统代理忽略列表（每行一条）\n${hosts.join("\n")}`;
    }
  }
}

export const RULE_FORMATS = [
  { id: "clash", label: "Clash / Mihomo" },
  { id: "surge", label: "Surge" },
  { id: "shadowrocket", label: "Shadowrocket" },
  { id: "singbox", label: "sing-box" },
  { id: "switchyomega", label: "SwitchyOmega" },
];
