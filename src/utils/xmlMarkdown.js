import net from "node:net";

const ENTITY_MAP = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "-", mdash: "—", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: "...",
};

export function decodeEntities(str) {
  if (!str) return "";
  return String(str).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, code) => {
    if (code.startsWith("#x") || code.startsWith("#X")) {
      const cp = parseInt(code.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    if (code.startsWith("#")) {
      const cp = parseInt(code.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return ENTITY_MAP[code.toLowerCase()] ?? m;
  });
}

export function stripCdata(raw) {
  if (!raw) return "";
  return String(raw).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}

export function extractTagValue(block, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(/:/g, "\\:");
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`, "i");
    const m = block.match(re);
    if (m && m[1]) {
      return decodeEntities(stripCdata(m[1])).trim();
    }
  }
  return null;
}

export function extractAllTagValues(block, tagName) {
  const escaped = tagName.replace(/:/g, "\\:");
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`, "gi");
  const out = [];
  for (const m of block.matchAll(re)) {
    const val = decodeEntities(stripCdata(m[1])).trim();
    if (val && !out.includes(val)) out.push(val);
  }
  return out;
}

export function htmlToMarkdown(html, maxChars = 18_000) {
  if (!html) return "";
  let s = String(html);

  // If full HTML document, prefer <article> or <main> content block
  const articleMatch = s.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = !articleMatch ? s.match(/<main[^>]*>([\s\S]*?)<\/main>/i) : null;
  if (articleMatch && articleMatch[1].length > 200) s = articleMatch[1];
  else if (mainMatch && mainMatch[1].length > 200) s = mainMatch[1];

  s = s
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(/<svg[\s\S]*?<\/svg>/gi, "")
    .replace(/<(nav|header|footer|aside|form|button)[^>]*>[\s\S]*?<\/\1>/gi, "");

  s = s.replace(/<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_, code) => {
    return `\n\n\`\`\`\n${decodeEntities(code.replace(/<[^>]+>/g, "")).trim()}\n\`\`\`\n\n`;
  });
  s = s.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_, t) => `\n\n# ${decodeEntities(t.replace(/<[^>]+>/g, "")).trim()}\n\n`);
  s = s.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, t) => `\n\n## ${decodeEntities(t.replace(/<[^>]+>/g, "")).trim()}\n\n`);
  s = s.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, t) => `\n\n### ${decodeEntities(t.replace(/<[^>]+>/g, "")).trim()}\n\n`);
  s = s.replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
    const text = decodeEntities(label.replace(/<[^>]+>/g, "")).trim();
    if (!text) return "";
    return /^https?:\/\//i.test(href) ? `[${text}](${href})` : text;
  });
  s = s.replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, t) => {
    const c = t.replace(/<[^>]+>/g, "").trim();
    return c ? `**${c}**` : "";
  });
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
    const plain = decodeEntities(inner.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    return plain ? `\n\n> ${plain}\n\n` : "";
  });
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => {
    const line = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return line ? `\n- ${line}` : "";
  });
  s = s
    .replace(/<br[^>]*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|ul|ol)>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ");

  s = decodeEntities(s)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return maxChars > 0 && s.length > maxChars ? `${s.slice(0, maxChars).trimEnd()}...` : s;
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    return low === "::1" || low === "::" || low.startsWith("fc") || low.startsWith("fd") || low.startsWith("fe80");
  }
  return false;
}

export function assertSafeHttpUrl(rawUrl) {
  const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl.replace(/^\/+/, "")}`;
  const u = new URL(withScheme);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`Unsupported protocol: ${u.protocol}`);
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".") || isPrivateIp(host)) {
    throw new Error(`Blocked or invalid host: ${host}`);
  }
  return u;
}

export function toIsoDate(raw) {
  if (!raw) return null;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}
