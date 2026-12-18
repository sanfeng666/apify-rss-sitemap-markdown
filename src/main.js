/**
 * Apify Pay-Per-Event + MCP Actor entrypoint:
 * RSS, Atom, JSON Feed & Sitemap Markdown Monitor ($0.80 / 1k items).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Actor, log } from "apify";
import { hydrateArticleMarkdown, parseFeedOrSitemap } from "./parsers/feeds.js";

const DEFAULT_SAMPLE_SOURCES = [
  "https://github.blog/feed/",
  "https://techcrunch.com/feed/",
  "https://apify.com/sitemap.xml",
];

async function safeCharge(eventName, count = 1) {
  if (!count || count <= 0) return;
  try {
    if (typeof Actor.charge === "function") {
      await Actor.charge({ eventName, count });
    }
  } catch (err) {
    log.debug(`PPE charge skipped locally (${eventName} x${count}): ${err.message}`);
  }
}

export function matchesItemFilters(item, filters = {}) {
  if (filters.afterTs && item.publishedAt) {
    const ts = Date.parse(item.publishedAt);
    if (Number.isFinite(ts) && ts < filters.afterTs) return false;
  }
  if (filters.keyword) {
    const hay = `${item.title || ""} ${item.summary || ""} ${item.url || ""} ${(item.categories || []).join(" ")}`.toLowerCase();
    if (!hay.includes(filters.keyword)) return false;
  }
  if (filters.urlContains) {
    if (!(item.url || "").toLowerCase().includes(filters.urlContains)) return false;
  }
  return true;
}

export async function runActor() {
  await Actor.init();
  try {
    let input = {};
    try {
      input = (await Actor.getInput()) || {};
    } catch (err) {
      log.info("No INPUT record found; running default RSS + Sitemap sample.", { reason: err?.message });
    }

    const rawSources = [
      ...(Array.isArray(input.sources) ? input.sources : []),
      ...(Array.isArray(input.feedUrls) ? input.feedUrls : []),
      ...(Array.isArray(input.startUrls) ? input.startUrls : []),
    ]
      .map((x) => (typeof x === "string" ? x.trim() : String(x?.url || "").trim()))
      .filter(Boolean);

    const sources = rawSources.length > 0 ? rawSources : DEFAULT_SAMPLE_SOURCES;
    const maxItemsPerSource = Math.max(1, Math.min(2000, Number(input.maxItemsPerSource) || 15));
    const maxTotalItems = Math.max(1, Math.min(20_000, Number(input.maxTotalItems) || 50));
    const maxChildSitemaps = Math.max(1, Math.min(20, Number(input.maxChildSitemaps) || 2));
    const fetchFullArticle = Boolean(input.fetchFullArticle);
    const maxMarkdownChars = Math.max(500, Math.min(50_000, Number(input.maxMarkdownChars) || 18_000));
    const concurrency = Math.max(1, Math.min(12, Number(input.concurrency) || 4));
    const timeoutMs = Math.max(4000, Math.min(25_000, Number(input.timeoutMs) || 12_000));

    let afterTs = null;
    if (input.publishedWithinHours && Number(input.publishedWithinHours) > 0) {
      afterTs = Date.now() - Number(input.publishedWithinHours) * 3_600_000;
    } else if (input.publishedAfter) {
      const parsed = Date.parse(input.publishedAfter);
      if (Number.isFinite(parsed)) afterTs = parsed;
    }

    const filters = {
      afterTs,
      keyword: String(input.keyword || "").trim().toLowerCase(),
      urlContains: String(input.urlContains || "").trim().toLowerCase(),
    };

    log.info(`Starting RSS/Atom/Sitemap monitor for ${sources.length} source(s)`, {
      maxItemsPerSource,
      maxTotalItems,
      fetchFullArticle,
      concurrency,
    });

    const summary = {
      sourcesRequested: sources.length,
      sourcesMatched: 0,
      sourcesFailed: 0,
      itemsReturned: 0,
      bySourceType: {},
      billableEventsCharged: 0,
      startedAt: new Date().toISOString(),
    };

    const seenKeys = new Set();
    let cursor = 0;

    const workers = Array.from({ length: Math.min(concurrency, sources.length) }, async () => {
      while (cursor < sources.length && summary.itemsReturned < maxTotalItems) {
        const srcUrl = sources[cursor++];
        try {
          const res = await parseFeedOrSitemap(srcUrl, {
            maxChildSitemaps,
            maxItems: maxItemsPerSource * 2,
            timeoutMs,
          });
          if (!res.matched || res.items.length === 0) {
            summary.sourcesFailed++;
            continue;
          }
          summary.sourcesMatched++;

          const matched = [];
          for (const item of res.items) {
            if (matched.length >= maxItemsPerSource) break;
            if (!matchesItemFilters(item, filters)) continue;
            const dedupKey = (item.url || item.id || "").toLowerCase();
            if (dedupKey && seenKeys.has(dedupKey)) continue;
            if (dedupKey) seenKeys.add(dedupKey);
            matched.push(item);
          }

          const remaining = maxTotalItems - summary.itemsReturned;
          let batch = matched.slice(0, Math.max(0, remaining));

          if (fetchFullArticle && batch.length > 0) {
            batch = await Promise.all(
              batch.map((item) => hydrateArticleMarkdown(item, { maxMarkdownChars, timeoutMs }))
            );
          }

          if (batch.length > 0) {
            summary.itemsReturned += batch.length;
            for (const it of batch) {
              summary.bySourceType[it.sourceType] = (summary.bySourceType[it.sourceType] || 0) + 1;
            }
            await Actor.pushData(batch);
            await safeCharge("item-extracted", batch.length);
            summary.billableEventsCharged += batch.length;
          }
        } catch (err) {
          summary.sourcesFailed++;
          log.warning(`Source parse failed for ${srcUrl}: ${err.message}`);
        }
      }
    });

    await Promise.all(workers);

    summary.finishedAt = new Date().toISOString();
    await Actor.setValue("SUMMARY", summary);
    log.info("RSS/Atom/Sitemap extraction complete", summary);
    await Actor.exit();
  } catch (err) {
    log.exception(err, "RSS & Sitemap Monitor failed");
    await Actor.fail(err?.message || "Actor failed");
  }
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
if (isDirectRun) {
  runActor();
}
