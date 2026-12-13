import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFreshnessWebQueries,
  buildLiveWebSearchQuery,
  parseBingNewsRss,
  parseBingWebHtml,
  parseDeepSeekSearchResponse,
  parseDuckDuckGoHtml,
  resolveDeepSeekSearchEndpoint,
} from '../server/adapters/webSearch.js';
import { extractGuideQueryHint } from '../server/services/aiService.js';

test('buildLiveWebSearchQuery and buildFreshnessWebQueries strip filler and add recent-month query', () => {
  const q1 = buildLiveWebSearchQuery('最新的荣耀手机有那几款', undefined, 2026);
  assert.ok(q1.includes('荣耀手机'));
  assert.ok(!q1.includes('有那几款'));
  assert.ok(q1.includes('2026年'));

  const q2 = buildLiveWebSearchQuery('2025款 小米15 Pro 值不值得买', undefined, 2026);
  assert.ok(q2.includes('2025款'));
  assert.ok(!q2.includes('2026年'));

  const fq = buildFreshnessWebQueries(
    '最新的荣耀手机有那几款',
    undefined,
    new Date('2026-12-08T12:00:00Z')
  );
  assert.ok(fq.recentQuery?.includes('2026年11月 12月'));
  assert.ok(fq.recentQuery?.includes('荣耀手机'));
  assert.ok(fq.primaryQuery.includes('2026年 荣耀手机'));
});

test('extractGuideQueryHint keeps brand + category phrases intact instead of collapsing to generic words', () => {
  const hint1 = extractGuideQueryHint('最新的荣耀手机有那几款');
  assert.equal(hint1.query, '荣耀手机');

  const hint2 = extractGuideQueryHint('预算400以内的追觅吹风机哪款好');
  assert.ok(hint2.query.includes('追觅'));
  assert.equal(hint2.budget, '400元');

  const hint3 = extractGuideQueryHint('预算 5000 左右想买轻薄本，不知道买哪款、16G 还是 32G?');
  assert.equal(hint3.query, '轻薄本');
  assert.equal(hint3.budget, '5000元');

  const hint4 = extractGuideQueryHint('学生党平板推荐：预算2500-3500，记笔记+追剧');
  assert.equal(hint4.query, '平板电脑');
  assert.equal(hint4.budget, '2500-3500元');
});

test('parseBingWebHtml extracts title, decoded target URL, snippet, and siteName', () => {
  const target = 'https://www.honor.com/cn/phones/magic8/';
  const encodedU =
    'a1' +
    Buffer.from(target, 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

  const html = `
    <ol id="b_results">
      <li class="b_algo">
        <h2><a href="https://cn.bing.com/ck/a?!&&p=123&u=${encodedU}&ntb=1">荣耀最新款手机发布汇总</a></h2>
        <div class="b_caption">
          <cite>https://www.honor.com/cn/phones/magic8/</cite>
          <p>2026-10-15 荣耀正式发布全新旗舰机型，搭载新一代芯片与青海湖电池。</p>
        </div>
      </li>
    </ol>
  `;

  const items = parseBingWebHtml(html, 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, '荣耀最新款手机发布汇总');
  assert.equal(items[0].url, target);
  assert.equal(items[0].siteName, 'www.honor.com');
  assert.equal(items[0].publishedAt, '2026-10-15');
  assert.ok(items[0].snippet.includes('青海湖电池'));
});

test('parseBingNewsRss extracts title, decoded link, source, and formatted date', () => {
  const xml = `<?xml version="1.0" encoding="utf-8" ?>
    <rss version="2.0" xmlns:News="http://www.bing.com/news">
      <channel>
        <item>
          <title>荣耀新款数字系列官宣本月发布</title>
          <link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3A%2F%2Fwww.ithome.com%2F0%2F999%2F123.htm</link>
          <description>&lt;b&gt;IT之家&lt;/b&gt;消息，新机全系升级大底主摄与快充。</description>
          <pubDate>Tue, 01 Dec 2026 08:30:00 GMT</pubDate>
          <News:Source>IT之家</News:Source>
        </item>
      </channel>
    </rss>`;

  const items = parseBingNewsRss(xml, 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, '荣耀新款数字系列官宣本月发布');
  assert.equal(items[0].url, 'https://www.ithome.com/0/999/123.htm');
  assert.equal(items[0].siteName, 'IT之家');
  assert.equal(items[0].publishedAt, '2026-12-01');
  assert.ok(!items[0].snippet.includes('<b>'));
});

test('parseDuckDuckGoHtml extracts decoded destination links and snippets', () => {
  const html = `
    <div class="results">
      <div class="result">
        <a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fhonor-2026">荣耀2026最新机型盘点</a>
        <a class="result__snippet">详细对比各档位新机参数与价格走势。</a>
      </div>
    </div>
  `;

  const items = parseDuckDuckGoHtml(html, 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://example.com/honor-2026');
  assert.ok(items[0].snippet.includes('详细对比'));
});

test('resolveDeepSeekSearchEndpoint and parseDeepSeekSearchResponse handle DeepSeek Search API', () => {
  assert.equal(
    resolveDeepSeekSearchEndpoint('https://api.deepseek.com/v1'),
    'https://api.deepseek.com/v1/tools/search'
  );
  assert.equal(
    resolveDeepSeekSearchEndpoint('https://api.deepseek.com'),
    'https://api.deepseek.com/v1/tools/search'
  );
  assert.equal(
    resolveDeepSeekSearchEndpoint('https://api.deepseek.com/v1/chat/completions'),
    'https://api.deepseek.com/v1/tools/search'
  );

  const items = parseDeepSeekSearchResponse(
    {
      results: [
        {
          rerank_score: 2.75,
          title: '荣耀最新旗舰 2026 款正式发售',
          url: 'https://www.honor.com/cn/news/2026-flagship',
          snippet: '全新一代旗舰配置与售价公布。',
          summary: '2026年最新旗舰系列全系搭载大容量电池与高刷护眼屏，起售价进一步下探。',
        },
      ],
    },
    5
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].provider, 'deepseek');
  assert.equal(items[0].siteName, 'honor.com');
  assert.ok(items[0].summary?.includes('大容量电池'));
});
