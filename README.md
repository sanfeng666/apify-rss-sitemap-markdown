# RSS, Atom, JSON Feed & Sitemap Markdown Monitor ($0.80 / 1k)

Ultra-fast, pure-HTTP universal parser for **RSS 2.0, Atom 1.0, JSON Feed 1.1, XML Sitemaps, and Sitemap Indexes** with auto-discovery, scheduled recency filtering, and optional full-article LLM/RAG Markdown extraction.

## Why Use This Actor?

- **One Actor for feeds + sitemaps**: Auto-detects RSS 2.0, Atom 1.0, JSON Feed, `<urlset>` sitemaps, recursive `<sitemapindex>` child sitemaps, and even bare website URLs via `<link rel="alternate">` discovery.
- **Built for scheduled n8n / Make / Zapier / AI news pipelines**: Filter by `publishedWithinHours` (e.g., last 24h), `publishedAfter`, `keyword`, or `urlContains` (e.g., `/blog/`), with automatic cross-source URL deduplication.
- **Optional full-article Markdown**: Set `fetchFullArticle: true` to fetch linked articles via pure HTTP and output clean `<article>`/`<main>` Markdown ready for LLMs and RAG ingestion.
- **Lowest transparent pricing**: **`$0.0008` per item (`$0.80 / 1,000 items`)**, zero startup fee, and failed/empty sources cost `$0`.

## Input Example

```json
{
  "sources": [
    "https://github.blog/feed/",
    "https://techcrunch.com/feed/",
    "https://apify.com/sitemap.xml"
  ],
  "publishedWithinHours": 72,
  "fetchFullArticle": false,
  "maxItemsPerSource": 15,
  "maxTotalItems": 40
}
```

## Pricing (Pay Per Event)

- **`item-extracted`**: `$0.0008` per matched item (`$0.80 / 1,000 items`).
- **No startup fee**. Empty or unreachable sources cost **$0**.
