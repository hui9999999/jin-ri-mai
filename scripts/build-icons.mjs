import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const root = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(root, 'build');
const iconsDir = path.join(buildDir, 'icons');
const extIconsDir = path.join(root, 'extension', 'icons');
const fontFile = 'C:/Windows/Fonts/simhei.ttf';

fs.mkdirSync(iconsDir, { recursive: true });
fs.mkdirSync(extIconsDir, { recursive: true });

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
      fontFiles: [fontFile],
      defaultFontFamily: 'SimHei',
      loadSystemFonts: false,
    },
  });
  return Buffer.from(resvg.render().asPng());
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

// Edge 商店要求的 16 / 48 / 128 扩展图标
for (const size of [16, 48, 128]) {
  fs.writeFileSync(
    path.join(extIconsDir, `icon${size}.png`),
    renderPng(size)
  );
}

// 托盘图标（Windows 深色/浅色任务栏均清晰的深绿底白字）
fs.writeFileSync(path.join(buildDir, 'tray.png'), renderPng(20));
fs.writeFileSync(path.join(buildDir, 'tray@2x.png'), renderPng(40));

console.log('图标已生成:');
console.log('  build/icon.ico          (16/24/32/48/64/128/256)');
console.log('  build/icons/*.png       (16/32/48/128/256)');
console.log('  build/tray.png, tray@2x.png');
console.log('  extension/icons/icon{16,48,128}.png');
