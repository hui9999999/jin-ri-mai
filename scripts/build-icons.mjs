import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const root = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(root, 'build');
const iconsDir = path.join(buildDir, 'icons');
const simheiFontFile = 'C:/Windows/Fonts/simhei.ttf';
const msyhFontFile = 'C:/Windows/Fonts/msyh.ttc';
const msyhBoldFontFile = 'C:/Windows/Fonts/msyhbd.ttc';

const uiFontFiles = [msyhFontFile, msyhBoldFontFile, simheiFontFile].filter((f) =>
  fs.existsSync(f)
);
const uiFontFamily = fs.existsSync(msyhFontFile) ? 'Microsoft YaHei' : 'SimHei';

fs.mkdirSync(iconsDir, { recursive: true });

/** 深绿底 + 白色「今」字极简矢量标；用系统字体渲染，字由 Chromium/Resvg 保证准确 */
function svgMarkup(size) {
  // 小尺寸下适当放大字形，避免笔画挤成一团
  const small = size <= 24;
  const fontSize = small ? 94 : 82;
  const baseline = small ? 99 : 92;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs>
    <linearGradient id="deep" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0D7A5F"/>
      <stop offset="1" stop-color="#075541"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="128" height="128" rx="28" fill="url(#deep)"/>
  <text x="64" y="${baseline}" text-anchor="middle" font-family="SimHei" font-size="${fontSize}" fill="#FFFFFF">今</text>
</svg>`;
}

function renderPng(size) {
  const resvg = new Resvg(svgMarkup(size), {
    fitTo: { mode: 'width', value: size },
    font: {
      fontFiles: [simheiFontFile],
      defaultFontFamily: 'SimHei',
      loadSystemFonts: false,
    },
  });
  return Buffer.from(resvg.render().asPng());
}

/** 24-bit 无压缩 Windows BMP 编码器（bottom-up BGR + 4 字节行对齐） */
function encodeBmp24(rgbaPixels, width, height) {
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelBytes = rowStride * height;
  const fileSize = 14 + 40 + pixelBytes;
  const buf = Buffer.alloc(fileSize);

  // BITMAPFILEHEADER (14 bytes)
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(0, 6);
  buf.writeUInt32LE(54, 10); // bfOffBits

  // BITMAPINFOHEADER (40 bytes)
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26); // biPlanes
  buf.writeUInt16LE(24, 28); // biBitCount
  buf.writeUInt32LE(0, 30); // BI_RGB
  buf.writeUInt32LE(pixelBytes, 34);
  buf.writeInt32LE(2835, 38); // 72 DPI
  buf.writeInt32LE(2835, 42);
  buf.writeUInt32LE(0, 46);
  buf.writeUInt32LE(0, 50);

  for (let y = 0; y < height; y++) {
    const srcRow = height - 1 - y;
    const dstBase = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const srcIdx = (srcRow * width + x) * 4;
      const dstIdx = dstBase + x * 3;
      const alpha = rgbaPixels[srcIdx + 3] / 255;
      // Alpha-composite onto white if semi-transparent
      const r = Math.round(rgbaPixels[srcIdx] * alpha + 255 * (1 - alpha));
      const g = Math.round(rgbaPixels[srcIdx + 1] * alpha + 255 * (1 - alpha));
      const b = Math.round(rgbaPixels[srcIdx + 2] * alpha + 255 * (1 - alpha));
      buf[dstIdx] = b;
      buf[dstIdx + 1] = g;
      buf[dstIdx + 2] = r;
    }
  }
  return buf;
}

function renderSvgToBmp24(svg, width, height) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    font: {
      fontFiles: uiFontFiles,
      defaultFontFamily: uiFontFamily,
      loadSystemFonts: false,
    },
  });
  const rendered = resvg.render();
  return encodeBmp24(rendered.pixels, rendered.width, rendered.height);
}

function installerSidebarSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 164 314" width="164" height="314">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="#0D7A5F"/>
      <stop offset="0.55" stop-color="#085441"/>
      <stop offset="1" stop-color="#05392C"/>
    </linearGradient>
    <radialGradient id="glowTop" cx="0.2" cy="0.1" r="0.7">
      <stop offset="0" stop-color="#2BC49A" stop-opacity="0.34"/>
      <stop offset="1" stop-color="#0D7A5F" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowBottom" cx="0.85" cy="0.92" r="0.6">
      <stop offset="0" stop-color="#1EA882" stop-opacity="0.24"/>
      <stop offset="1" stop-color="#05392C" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="164" height="314" fill="url(#bg)"/>
  <rect width="164" height="314" fill="url(#glowTop)"/>
  <rect width="164" height="314" fill="url(#glowBottom)"/>
  <circle cx="148" cy="36" r="46" fill="#FFFFFF" fill-opacity="0.06"/>
  <circle cx="18" cy="276" r="54" fill="#FFFFFF" fill-opacity="0.04"/>

  <rect x="52" y="34" width="60" height="60" rx="16" fill="#FFFFFF" fill-opacity="0.96"/>
  <text x="82" y="76" text-anchor="middle" font-family="${uiFontFamily}" font-weight="700" font-size="36" fill="#0A634D">今</text>

  <text x="82" y="122" text-anchor="middle" font-family="${uiFontFamily}" font-weight="700" font-size="20" fill="#FFFFFF">今日买</text>
  <text x="82" y="142" text-anchor="middle" font-family="${uiFontFamily}" font-size="10.5" fill="#C6ECE0">个人比价与到手价助手</text>

  <line x1="28" y1="160" x2="136" y2="160" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="1"/>

  <rect x="16" y="178" width="132" height="28" rx="7" fill="#FFFFFF" fill-opacity="0.12" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="0.8"/>
  <circle cx="29" cy="192" r="3" fill="#6EE7B7"/>
  <text x="38" y="196" font-family="${uiFontFamily}" font-size="10.5" fill="#F0FDF9">三平台并排比价</text>

  <rect x="16" y="214" width="132" height="28" rx="7" fill="#FFFFFF" fill-opacity="0.12" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="0.8"/>
  <circle cx="29" cy="228" r="3" fill="#6EE7B7"/>
  <text x="38" y="232" font-family="${uiFontFamily}" font-size="10.5" fill="#F0FDF9">AI 选购与防坑</text>

  <rect x="16" y="250" width="132" height="28" rx="7" fill="#FFFFFF" fill-opacity="0.12" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="0.8"/>
  <circle cx="29" cy="264" r="3" fill="#6EE7B7"/>
  <text x="38" y="268" font-family="${uiFontFamily}" font-size="10.5" fill="#F0FDF9">数据仅留本机</text>

  <text x="82" y="299" text-anchor="middle" font-family="${uiFontFamily}" font-size="9" fill="#9FD6C5">DESKTOP EDITION</text>
</svg>`;
}

function uninstallerSidebarSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 164 314" width="164" height="314">
  <defs>
    <linearGradient id="ubg" x1="0" y1="0" x2="0.3" y2="1">
      <stop offset="0" stop-color="#283833"/>
      <stop offset="1" stop-color="#18231F"/>
    </linearGradient>
  </defs>
  <rect width="164" height="314" fill="url(#ubg)"/>
  <circle cx="144" cy="40" r="42" fill="#FFFFFF" fill-opacity="0.04"/>
  <rect x="52" y="42" width="60" height="60" rx="16" fill="#FFFFFF" fill-opacity="0.14" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="1"/>
  <text x="82" y="84" text-anchor="middle" font-family="${uiFontFamily}" font-weight="700" font-size="36" fill="#FFFFFF">今</text>
  <text x="82" y="132" text-anchor="middle" font-family="${uiFontFamily}" font-weight="700" font-size="19" fill="#FFFFFF">今日买</text>
  <text x="82" y="152" text-anchor="middle" font-family="${uiFontFamily}" font-size="11" fill="#B7C7BF">卸载向导</text>
  <rect x="20" y="180" width="124" height="44" rx="8" fill="#FFFFFF" fill-opacity="0.08"/>
  <text x="82" y="199" text-anchor="middle" font-family="${uiFontFamily}" font-size="10" fill="#D4E2DC">仅移除程序文件</text>
  <text x="82" y="214" text-anchor="middle" font-family="${uiFontFamily}" font-size="10" fill="#9FB2AA">本地关注清单默认保留</text>
</svg>`;
}

function installerHeaderSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 57" width="150" height="57">
  <defs>
    <linearGradient id="hbadge" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0D7A5F"/>
      <stop offset="1" stop-color="#075541"/>
    </linearGradient>
  </defs>
  <rect width="150" height="57" fill="#FFFFFF"/>
  <rect x="44" y="13" width="30" height="30" rx="8" fill="url(#hbadge)"/>
  <text x="59" y="34" text-anchor="middle" font-family="${uiFontFamily}" font-weight="700" font-size="18" fill="#FFFFFF">今</text>
  <text x="82" y="27" font-family="${uiFontFamily}" font-weight="700" font-size="13.5" fill="#14221C">今日买</text>
  <text x="82" y="40" font-family="${uiFontFamily}" font-size="9.5" fill="#56675F">比价助手</text>
</svg>`;
}

/** ICO：Vista+ 支持直接内嵌 PNG 数据，无需转成 BMP 位图 */
function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = icon
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + 16 * entries.length;
  const dirs = entries.map((entry) => {
    const d = Buffer.alloc(16);
    d.writeUInt8(entry.size >= 256 ? 0 : entry.size, 0);
    d.writeUInt8(entry.size >= 256 ? 0 : entry.size, 1);
    d.writeUInt8(0, 2); // color count
    d.writeUInt8(0, 3); // reserved
    d.writeUInt16LE(1, 4); // planes
    d.writeUInt16LE(32, 6); // bit count
    d.writeUInt32LE(entry.png.length, 8);
    d.writeUInt32LE(offset, 12);
    offset += entry.png.length;
    return d;
  });

  return Buffer.concat([header, ...dirs, ...entries.map((e) => e.png)]);
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoEntries = icoSizes.map((size) => ({ size, png: renderPng(size) }));
fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildIco(icoEntries));

for (const size of [16, 32, 48, 128, 256]) {
  fs.writeFileSync(path.join(iconsDir, `${size}.png`), renderPng(size));
}

// 托盘图标（Windows 深色/浅色任务栏均清晰的深绿底白字）
fs.writeFileSync(path.join(buildDir, 'tray.png'), renderPng(20));
fs.writeFileSync(path.join(buildDir, 'tray@2x.png'), renderPng(40));

// Windows NSIS 安装向导品牌位图
fs.writeFileSync(
  path.join(buildDir, 'installerSidebar.bmp'),
  renderSvgToBmp24(installerSidebarSvg(), 164, 314)
);
fs.writeFileSync(
  path.join(buildDir, 'uninstallerSidebar.bmp'),
  renderSvgToBmp24(uninstallerSidebarSvg(), 164, 314)
);
fs.writeFileSync(
  path.join(buildDir, 'installerHeader.bmp'),
  renderSvgToBmp24(installerHeaderSvg(), 150, 57)
);

console.log('图标与安装向导位图已生成:');
console.log('  build/icon.ico          (16/24/32/48/64/128/256)');
console.log('  build/icons/*.png       (16/32/48/128/256)');
console.log('  build/tray.png, tray@2x.png');
console.log('  build/installerSidebar.bmp    (164x314)');
console.log('  build/uninstallerSidebar.bmp  (164x314)');
console.log('  build/installerHeader.bmp     (150x57)');
