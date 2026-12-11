const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const port = Number(process.argv[2] || 3456);
const outDir = process.argv[3] || path.join(process.cwd(), 'docs', 'screenshots');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 每个场景从重新加载后的干净状态开始，互不干扰
const scenes = [
  { name: '04-ledger-overview', title: '关注清单总览与真实到手价对比', clicks: [] },
  { name: '05-sort-unit-price', title: '按换算单价排序', clicks: ['按换算单价'] },
  { name: '06-only-diff', title: '仅看差异', clicks: ['仅看差异'] },
  { name: '07-sku-filter', title: '按具体型号筛选报价', clicks: ['USB-C版'] },
  { name: '08-price-history-90d', title: '近 90 天价格走势', clicks: ['近90天'] },
  { name: '09-net-price-trial', title: '到手价试算', clicks: ['试算'] },
  { name: '10-add-offer', title: '添加报价', clicks: ['添加报价'] },
  { name: '11-ai-assistant', title: 'AI 选购助手', clicks: ['问 AI'] },
  { name: '12-ai-deep-compare', title: 'AI 深度对比', clicks: ['AI 深度对比'] },
  { name: '13-new-group', title: '新建比价组', clicks: ['新建比价组'] },
  { name: '14-quick-import', title: '录入 / 识图导入', clicks: ['录入 / 识图'] },
  { name: '15-three-platform-search', title: '三平台搜同款', clicks: ['三平台搜同款'] },
  { name: '16-alerts-center', title: '提醒中心', clicks: ['提醒中心'] },
  { name: '17-logistics-center', title: '物流中心', clicks: ['物流中心'] },
  { name: '18-capture-channel', title: '采集通道与风控状态', clicks: ['采集通道'] },
  { name: '19-settings', title: '系统设置', clicks: ['系统设置'] },
  { name: '20-filter-reached', title: '达标筛选', clicks: ['达标(2)'] },
  { name: '21-filter-purchased', title: '已购筛选', clicks: ['已购(1)'] },
  { name: '22-filter-avoid', title: '防坑筛选', clicks: ['防坑(1)'] },
  { name: '23-group-more-actions', title: '商品组更多操作', clicks: ['更多商品组操作'] },
];

async function waitFor(win, expression, timeoutMs = 8000) {
  return win.webContents.executeJavaScript(`
    new Promise(function (resolve) {
      var n = 0;
      function check() {
        try { if (${expression}) return resolve(true); } catch (e) {}
        if (++n > ${Math.ceil(timeoutMs / 100)}) return resolve(false);
        setTimeout(check, 100);
      }
      check();
    })
  `);
}

async function clickText(win, text) {
  const needle = JSON.stringify(text);
  return win.webContents.executeJavaScript(`
    (function () {
      var els = Array.from(document.querySelectorAll('button, a, [role="button"], [role="tab"], label'));
      var el = els.find(function (e) {
        var t = (e.textContent || e.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ');
        return t.indexOf(${needle}) >= 0;
      });
      if (!el) return false;
      el.click();
      return true;
    })()
  `);
}

async function capture(win, name) {
  await wait(650);
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, `${name}.png`), img.toPNG());
  console.log('[capture]', name);
}

async function makeWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: {
      offscreen: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  await win.loadURL(`http://127.0.0.1:${port}/`);
  await waitFor(win, "document.querySelector('#root') && document.querySelector('#root').children.length > 0");
  // 等演示数据真正渲染出来再点击，否则详情区按钮还不存在
  const loaded = await waitFor(win, "document.body.innerText.indexOf('AirPods') >= 0", 10000);
  if (!loaded) {
    const diag = await win.webContents.executeJavaScript(`
      fetch('/api/groups', { credentials: 'include' })
        .then(async function (r) { return { status: r.status, body: (await r.text()).slice(0, 220) }; })
        .catch(function (e) { return { error: String(e) }; })
    `);
    console.log('[capture][diag] 演示数据未渲染:', JSON.stringify(diag));
  }
  await wait(350);
  return win;
}

async function main() {
  await app.whenReady();
  // 每次截图用新临时数据目录（新 token），必须清掉上次运行残留的 Cookie；
  // 同时清 localStorage 以还原真实首次启动引导状态。
  const { session } = require('electron');
  await session.defaultSession.clearStorageData({ storages: ['cookies', 'localstorage'] });
  fs.mkdirSync(outDir, { recursive: true });

  const first = await makeWindow();

  // 首次启动引导 3 步（此时 localStorage 尚无完成标记）
  await capture(first, '01-onboarding-city');
  await clickText(first, '下一步');
  await capture(first, '02-onboarding-extension');
  await clickText(first, '下一步');
  await capture(first, '03-onboarding-ai-key');

  // 关闭引导，让后续场景从干净主界面开始
  await clickText(first, '跳过引导');
  await wait(300);
  await first.close();

  const missed = [];
  for (const scene of scenes) {
    const win = await makeWindow();
    for (const text of scene.clicks) {
      const ok = await clickText(win, text);
      if (!ok) missed.push(`${scene.name} -> ${text}`);
      await wait(280);
    }
    await capture(win, scene.name);
    await win.close();
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    size: '1280x800',
    source: '真实 Electron 界面 + 演示数据（非真实账本）',
    onboarding: [
      { file: '01-onboarding-city.png', title: '首次启动引导 · 常驻城市' },
      { file: '02-onboarding-extension.png', title: '首次启动引导 · 浏览器扩展' },
      { file: '03-onboarding-ai-key.png', title: '首次启动引导 · 可选 AI Key' },
    ],
    scenes: scenes.map((s) => ({ file: `${s.name}.png`, title: s.title })),
    missedClicks: missed,
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log('[capture] 完成，共', 3 + scenes.length, '张；未命中点击:', missed.length);

  for (const f of ['_probe.png', '_dom-dump.json']) {
    const p = path.join(outDir, f);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  app.quit();
}

main().catch((err) => {
  console.error('[capture] 失败', err);
  process.exit(1);
});
