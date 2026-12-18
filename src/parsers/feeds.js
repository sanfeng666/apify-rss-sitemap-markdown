import {
  assertSafeHttpUrl,
  decodeEntities,
  extractAllTagValues,
  extractTagValue,
  htmlToMarkdown,
  stripCdata,
  toIsoDate,
} from "../utils/xmlMarkdown.js";

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; RSSSitemapMarkdownBot/1.0)",
  Accept: "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, text/html;q=0.8, */*;q=0.5",
  "Accept-Language": "en-US,en;q=0.9",
};

const MAX_BYTES = 4 * 1024 * 1024;

export async function fetchTextSafe(rawUrl, timeoutMs = 12_000) {
  const safe = assertSafeHttpUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(safe.toString(), { headers: HEADERS, signal: controller.signal, redirect: "follow" });
    if (!resp.ok) return { ok: false, status: resp.status, url: resp.url || safe.toString(), text: "", contentType: "" };
    assertSafeHttpUrl(resp.url || safe.toString());

    const chunks = [];
    let total = 0;
    if (resp.body) {
      for await (const chunk of resp.body) {
        total += chunk.byteLength;
        if (total <= MAX_BYTES) chunks.push(chunk);
        else {
          const rem = MAX_BYTES - (total - chunk.byteLength);
          if (rem > 0) chunks.push(chunk.subarray(0, rem));
          break;
        }
      }
    }
    return {
      ok: true,
      status: resp.status,
      url: resp.url || safe.toString(),
      contentType: (resp.headers.get("content-type") || "").toLowerCase(),
      text: Buffer.concat(chunks).toString("utf-8"),
    };
  } catch (err) {
    return { ok: false, status: 0, url: safe.toString(), text: "", contentType: "", error: err?.message };
  } finally {
    clearTimeout(timer);
  }
}

export function parseRss2(xml, sourceUrl) {
  const feedTitle = extractTagValue(xml.split(/<item[\s>]/i)[0] || "", ["title"]);
  const items = [];
  for (const m of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const block = m[1];
    const title = extractTagValue(block, ["title"]);
    const link = extractTagValue(block, ["link", "guid"]);
    const guid = extractTagValue(block, ["guid"]) || link;
    const author = extractTagValue(block, ["dc:creator", "author"]);
    const pubDate = toIsoDate(extractTagValue(block, ["pubDate", "dc:date", "published", "updated"]));
    const rawContent = extractTagValue(block, ["content:encoded"]) || extractTagValue(block, ["description"]) || "";
    const rawSummary = extractTagValue(block, ["description"]) || "";
    const categories = extractAllTagValues(block, "category");
    const mediaThumb =
      block.match(/<media:(?:content|thumbnail)[^>]+url=["']([^"']+)["']/i)?.[1] ||
      block.match(/<enclosure[^>]+type=["']image\/[^"']+["'][^>]+url=["']([^"']+)["']/i)?.[1] ||
      null;

    items.push({
      sourceType: "rss",
      sourceUrl,
      feedTitle,
      id: guid || link || title,
      url: link,
      title,
      author,
      publishedAt: pubDate,
      categories,
      imageUrl: mediaThumb,
      summary: htmlToMarkdown(rawSummary, 600) || null,
      contentMarkdown: htmlToMarkdown(rawContent, 18_000) || null,
    });
  }
  return items;
}

export function parseAtom(xml, sourceUrl) {
  const headerPart = xml.split(/<entry[\s>]/i)[0] || "";
  const feedTitle = extractTagValue(headerPart, ["title"]);
  const items = [];

  for (const m of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)) {
    const block = m[1];
    const title = extractTagValue(block, ["title"]);
    const linkHref =
      block.match(/<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["']/i)?.[1] ||
      block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] ||
      null;
    const id = extractTagValue(block, ["id"]) || linkHref;
    const authorBlock = block.match(/<author[^>]*>([\s\S]*?)<\/author>/i)?.[1] || "";
    const author = extractTagValue(authorBlock, ["name"]) || extractTagValue(block, ["author"]);
    const pubDate = toIsoDate(extractTagValue(block, ["published", "updated"]));
    const rawContent = extractTagValue(block, ["content", "summary"]) || "";
    const rawSummary = extractTagValue(block, ["summary"]) || "";
    const categories = [];
    for (const cm of block.matchAll(/<category[^>]+(?:label|term)=["']([^"']+)["']/gi)) {
      const val = decodeEntities(cm[1]).trim();
      if (val && !categories.includes(val)) categories.push(val);
    }

    items.push({
      sourceType: "atom",
      sourceUrl,
      feedTitle,
      id,
      url: linkHref ? decodeEntities(linkHref) : null,
      title,
      author,
      publishedAt: pubDate,
      categories,
      imageUrl: null,
      summary: htmlToMarkdown(rawSummary, 600) || null,
      contentMarkdown: htmlToMarkdown(rawContent, 18_000) || null,
    });
  }
  return items;
}

export function parseJsonFeed(text, sourceUrl) {
  const data = JSON.parse(text);
  const feedTitle = data.title || null;
  const rawItems = Array.isArray(data.items) ? data.items : [];
  return rawItems.map((it) => {
    const contentMd = it.content_text
      ? String(it.content_text).slice(0, 18_000)
      : it.content_html
        ? htmlToMarkdown(it.content_html, 18_000)
        : null;
    return {
      sourceType: "json_feed",
      sourceUrl,
      feedTitle,
      id: String(it.id || it.url || ""),
      url: it.url || it.external_url || null,
      title: it.title || null,
      author: it.authors?.[0]?.name || it.author?.name || null,
      publishedAt: toIsoDate(it.date_published || it.date_modified),
      categories: Array.isArray(it.tags) ? it.tags : [],
      imageUrl: it.image || it.banner_image || null,
      summary: it.summary ? String(it.summary).slice(0, 600) : contentMd ? contentMd.slice(0, 600) : null,
      contentMarkdown: contentMd,
    };
  });
}

export function parseSitemapUrlset(xml, sourceUrl) {
  const items = [];
  for (const m of xml.matchAll(/<url(?:\s[^>]*)?>([\s\S]*?)<\/url>/gi)) {
    const block = m[1];
    const loc = extractTagValue(block, ["loc"]);
    if (!loc) continue;
    const lastmod = toIsoDate(extractTagValue(block, ["lastmod"]));
    const changefreq = extractTagValue(block, ["changefreq"]);
    const priority = extractTagValue(block, ["priority"]);
    const imgLoc = extractTagValue(block, ["image:loc"]);
    const imgTitle = extractTagValue(block, ["image:title", "news:title"]);

    items.push({
      sourceType: "sitemap",
      sourceUrl,
      feedTitle: null,
      id: loc,
      url: loc,
      title: imgTitle || null,
      author: null,
      publishedAt: lastmod,
      categories: changefreq ? [changefreq] : [],
      imageUrl: imgLoc,
      priority: priority ? Number(priority) : null,
      summary: null,
      contentMarkdown: null,
    });
  }
  return items;
}

export function extractChildSitemapUrls(xml) {
  const urls = [];
  for (const m of xml.matchAll(/<sitemap(?:\s[^>]*)?>([\s\S]*?)<\/sitemap>/gi)) {
    const loc = extractTagValue(m[1], ["loc"]);
    if (loc && /^https?:\/\//i.test(loc)) urls.push(loc);
  }
  return urls;
}

export function discoverFeedLinkFromHtml(html, baseUrl) {
  const m = html.match(/<link[^>]+rel=["']alternate["'][^>]+type=["']application\/(?:rss|atom|feed)\+(?:xml|json)["'][^>]+href=["']([^"']+)["']/i)
    || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+type=["']application\/(?:rss|atom|feed)\+(?:xml|json)["']/i);
  if (!m?.[1]) return null;
  try {
    return new URL(decodeEntities(m[1]), baseUrl).toString();
  } catch {
    return null;
  }
}

export async function parseFeedOrSitemap(rawUrl, { maxChildSitemaps = 3, maxItems = 100, timeoutMs = 12_000 } = {}) {
  const res = await fetchTextSafe(rawUrl, timeoutMs);
  if (!res.ok || !res.text) return { matched: false, items: [] };

  const trimmed = res.text.trim();

  // 1. JSON Feed
  if (trimmed.startsWith("{") && trimmed.includes('"items"')) {
    try {
      const items = parseJsonFeed(trimmed, res.url);
      return { matched: true, sourceType: "json_feed", items: items.slice(0, maxItems) };
    } catch {
      // Fall through
    }
  }

  // 2. Sitemap Index (<sitemapindex>)
  if (/<sitemapindex[\s>]/i.test(trimmed.slice(0, 2000))) {
    const childUrls = extractChildSitemapUrls(trimmed).slice(0, maxChildSitemaps);
    const childResults = await Promise.all(childUrls.map((cu) => fetchTextSafe(cu, timeoutMs)));
    const items = [];
    for (const cr of childResults) {
      if (!cr.ok || !cr.text) continue;
      for (const it of parseSitemapUrlset(cr.text, cr.url)) {
        items.push(it);
        if (items.length >= maxItems) break;
      }
      if (items.length >= maxItems) break;
    }
    return { matched: true, sourceType: "sitemap_index", items };
  }

  // 3. Sitemap URLSet (<urlset>)
  if (/<urlset[\s>]/i.test(trimmed.slice(0, 2000))) {
    return { matched: true, sourceType: "sitemap", items: parseSitemapUrlset(trimmed, res.url).slice(0, maxItems) };
  }

  // 4. RSS 2.0 (<rss or <rdf:RDF)
  if (/<(?:rss|rdf:rdf)[\s>]/i.test(trimmed.slice(0, 2000))) {
    return { matched: true, sourceType: "rss", items: parseRss2(trimmed, res.url).slice(0, maxItems) };
  }

  // 5. Atom 1.0 (<feed)
  if (/<feed[\s>]/i.test(trimmed.slice(0, 2000))) {
    return { matched: true, sourceType: "atom", items: parseAtom(trimmed, res.url).slice(0, maxItems) };
  }

  // 6. Auto-discover RSS/Atom link from HTML homepage
  if (/<html[\s>]|<!doctype html/i.test(trimmed.slice(0, 1000))) {
    const discovered = discoverFeedLinkFromHtml(trimmed, res.url);
    if (discovered && discovered !== res.url) {
      return parseFeedOrSitemap(discovered, { maxChildSitemaps, maxItems, timeoutMs });
    }
  }

  return { matched: false, items: [] };
}

export async function hydrateArticleMarkdown(item, { maxMarkdownChars = 18_000, timeoutMs = 10_000 } = {}) {
  if (!item.url) return item;
  const page = await fetchTextSafe(item.url, timeoutMs);
  if (!page.ok || !page.text) return item;
  const md = htmlToMarkdown(page.text, maxMarkdownChars);
  const htmlTitle = !item.title ? extractTagValue(page.text.slice(0, 10_000), ["title"]) : item.title;
  return {
    ...item,
    title: htmlTitle || item.title,
    contentMarkdown: md && md.length > (item.contentMarkdown?.length || 0) ? md : item.contentMarkdown,
  };
}
