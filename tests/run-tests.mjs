import assert from "node:assert/strict";
import { matchesItemFilters } from "../src/main.js";
import {
  discoverFeedLinkFromHtml,
  extractChildSitemapUrls,
  parseAtom,
  parseJsonFeed,
  parseRss2,
  parseSitemapUrlset,
} from "../src/parsers/feeds.js";
import { assertSafeHttpUrl, htmlToMarkdown } from "../src/utils/xmlMarkdown.js";

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log("Running RSS, Atom, JSON Feed & Sitemap Monitor test suite...\n");

await test("RSS 2.0 parser extracts CDATA titles, author, categories & Markdown content", () => {
  const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
    <channel><title>Tech Feed</title>
      <item>
        <title><![CDATA[AI & Agents in 2026]]></title>
        <link>https://example.com/ai-2026</link>
        <dc:creator>Alice</dc:creator>
        <pubDate>Thu, 17 Dec 2026 12:00:00 GMT</pubDate>
        <category>AI</category><category>Automation</category>
        <content:encoded><![CDATA[<h2>Overview</h2><p>Fast <strong>pure HTTP</strong>.</p>]]></content:encoded>
      </item>
    </channel></rss>`;
  const items = parseRss2(xml, "https://example.com/feed");
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "AI & Agents in 2026");
  assert.equal(items[0].author, "Alice");
  assert.deepEqual(items[0].categories, ["AI", "Automation"]);
  assert.ok(items[0].contentMarkdown.includes("## Overview"));
});

await test("Atom 1.0 & JSON Feed 1.1 parsers normalize cleanly", () => {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Dev Blog</title>
    <entry><id>1</id><title>Release v2</title><link rel="alternate" href="https://dev.example.com/v2"/><author><name>Bob</name></author><updated>2026-12-16T10:00:00Z</updated><summary>New API</summary></entry></feed>`;
  const aItems = parseAtom(atom, "https://dev.example.com/atom.xml");
  assert.equal(aItems[0].url, "https://dev.example.com/v2");
  assert.equal(aItems[0].author, "Bob");

  const jf = JSON.stringify({
    version: "https://jsonfeed.org/version/1.1",
    title: "JSON Blog",
    items: [{ id: "a", url: "https://jf.example.com/a", title: "Post A", content_text: "Hello", tags: ["news"] }],
  });
  const jItems = parseJsonFeed(jf, "https://jf.example.com/feed.json");
  assert.equal(jItems[0].sourceType, "json_feed");
  assert.equal(jItems[0].title, "Post A");
});

await test("Sitemap URLSet, Sitemap Index & HTML alternate feed auto-discovery", () => {
  const idx = `<sitemapindex><sitemap><loc>https://example.com/sitemap-posts.xml</loc></sitemap></sitemapindex>`;
  assert.deepEqual(extractChildSitemapUrls(idx), ["https://example.com/sitemap-posts.xml"]);

  const sm = `<urlset><url><loc>https://example.com/blog/post-1</loc><lastmod>2026-12-15</lastmod><priority>0.8</priority></url></urlset>`;
  const sItems = parseSitemapUrlset(sm, "https://example.com/sitemap.xml");
  assert.equal(sItems[0].url, "https://example.com/blog/post-1");
  assert.equal(sItems[0].priority, 0.8);

  const html = `<html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml" /></head></html>`;
  assert.equal(discoverFeedLinkFromHtml(html, "https://blog.example.com/"), "https://blog.example.com/rss.xml");
});

await test("SSRF guard & recency/keyword/urlContains filters", () => {
  assert.throws(() => assertSafeHttpUrl("http://127.0.0.1/feed"));
  assert.throws(() => assertSafeHttpUrl("http://169.254.169.254/latest"));
  assert.ok(htmlToMarkdown("<article><h1>Title</h1><nav>Menu</nav><p>Body text</p></article>").includes("# Title"));
  assert.equal(
    matchesItemFilters(
      { title: "AI Launch", url: "https://example.com/blog/ai", publishedAt: "2026-12-17T00:00:00.000Z" },
      { keyword: "ai", urlContains: "/blog/", afterTs: Date.parse("2026-12-10T00:00:00Z") }
    ),
    true
  );
});

console.log(`\nAll ${passed} tests passed!`);
