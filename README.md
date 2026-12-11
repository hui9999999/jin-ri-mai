# 今日买

本机优先的商品比价与到手价助手。把京东 / 淘宝天猫 / 拼多多的报价、SKU、优惠券和价格历史收进一张表，看清**真实到手价**，盯住降价与物流。

![关注清单与真实到手价对比](docs/screenshots/04-ledger-overview.png)

> 账本、AI Key 与电商登录态只保存在你自己的电脑上。项目**没有自建服务器**、无追踪、无广告。启用相应功能时，应用会从你的电脑直接向电商站点、AI 服务商、天气/快递服务等第三方发请求，详见[隐私政策](docs/PRIVACY_POLICY.md)。

## 功能

- **三平台搜同款**：京东 / 淘宝天猫 / 拼多多并发搜索，扩展复用浏览器已登录会话采集页面上的商品与价格
- **真实到手价对比**：按型号 / SKU 分组避免串款误比，支持换算单价、仅看差异、到手价试算
- **价格历史**：本地快照与近 30 / 90 天走势，配合目标价与防坑价
- **提醒与推送**：降价、达标、异常提醒，可配置 Webhook 推送到飞书 / 企业微信 / 钉钉 / Bark
- **订单与物流**：订单自动匹配、运单状态同步
- **AI 选购助手**：可选填 AI 服务地址与 Key；不填也能正常比价盯盘
- **本机安全**：服务只绑定 `127.0.0.1`，随机 256-bit 凭证，Host / Origin / CORS 白名单，凭证可轮换
- **应用内检查更新**：静默检查 + 30 分钟缓存，只提示不静默下载

不装扩展也能手动录入、比价与盯盘，核心功能可完全离线使用。

## 下载与安装

Windows x64 安装包请到 [Releases](https://github.com/hui9999999/jin-ri-mai/releases) 下载 `今日买-Setup.exe`。

- 安装包**未签名**，SmartScreen 可能提示风险：选择「更多信息 → 仍要运行」；如仍有顾虑可从源码自行构建
- 安装目录可自选；卸载不会删除账本（为覆盖升级保留），彻底清理需手动移除 `%APPDATA%\今日买\`
- 浏览器扩展的商店版待上架；当前从「设置 → 采集通道 → 打开离线扩展文件夹」加载随包附带的扩展目录，再到扩展管理页选择「加载已解压的扩展程序」，最后回应用点「一键授权连接」

首次启动有 3 步引导：常驻城市 → 浏览器扩展 → 可选 AI Key，随时可在设置里修改。

## 开发

需要 Node.js 22+。

```bash
npm install
npm run dev            # 前端 + 本地服务
npm run dev:electron   # Electron 桌面壳（自动编译主进程）
npm test               # 116 项测试
npm run typecheck
npm run build          # 前端产物 → dist/client
npm run dist:win       # NSIS 安装包 → release*/
```

## 目录结构

| 路径 | 说明 |
| --- | --- |
| `client/` | React 前端界面 |
| `shared/` | 前后端共用的解析、定价、比价与版本元数据 |
| `server/` | Express 本地服务、SQLite 账本、出站请求安全收口 |
| `electron/` | 桌面主进程与沙箱 preload |
| `extension/` | Edge / Chrome Manifest V3 扩展 |
| `scripts/` | 构建、打包、图标生成与截图生成脚本 |
| `docs/` | 隐私政策、发布说明、功能截图与商店提交材料 |

服务端只监听回环地址；所有对第三方服务的请求统一经过 `safeFetch`（协议 / 内网地址 / 逐跳重定向 / 响应体大小校验）。

## 文档

- [隐私政策](docs/PRIVACY_POLICY.md)
- [v1.0.0 发布说明](docs/RELEASE_NOTES_v1.0.0.md)
- [功能截图与商店材料](docs/STORE_SCREENSHOTS.html) · [截图目录](docs/screenshots/)
- [问题反馈](https://github.com/hui9999999/jin-ri-mai/issues)
