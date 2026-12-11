> **发给商店用**：直接发送 `../今日买-商店截图集.zip`（含图集 `STORE_SCREENSHOTS.html`、隐私政策、23 张 PNG 与本清单）；或在本地双击 `../STORE_SCREENSHOTS.html` 浏览、打印成 PDF 后转发。

# 今日买 · Edge 加载项商店功能截图

- **数量**：23 张（对应商店要求的 23 张功能截图）
- **规格**：1280 × 800 PNG，真实 Electron 桌面应用界面
- **数据来源**：临时目录 + 演示数据，**非真实账本、非示意图、非合成图**
- **生成方式**：`npx tsx scripts/capture-screenshots.ts`
  （启动临时服务与演示数据 → 离屏 BrowserWindow 逐场景点击 → `capturePage()` → 清理临时数据）
- **机器可读清单**：`manifest.json`（含生成时间、每张标题、未命中点击记录）

> 截图展示的是桌面应用界面，扩展本身在浏览器中工作；商店提交时建议配合文字说明「扩展为桌面应用提供三平台实时采集能力」。

## 截图清单与建议图注

| # | 文件 | 展示功能 | 建议图注 |
| --- | --- | --- | --- |
| 01 | `01-onboarding-city.png` | 首次启动引导 · 常驻城市 | 三步完成设置，数据只留在本机 |
| 02 | `02-onboarding-extension.png` | 首次启动引导 · 浏览器扩展 | 安装扩展并完成一键授权连接 |
| 03 | `03-onboarding-ai-key.png` | 首次启动引导 · 可选 AI Key | AI 能力可选，不填也能比价盯盘 |
| 04 | `04-ledger-overview.png` | 关注清单与真实到手价对比 | 一屏看清各渠道真实到手价 |
| 05 | `05-sort-unit-price.png` | 按换算单价排序 | 跨规格按单位价格公平比较 |
| 06 | `06-only-diff.png` | 仅看差异 | 快速定位渠道差价 |
| 07 | `07-sku-filter.png` | 按具体型号筛选报价 | 按型号分组，避免串款误比 |
| 08 | `08-price-history-90d.png` | 近 90 天价格走势 | 价格历史与快照明细 |
| 09 | `09-net-price-trial.png` | 到手价试算 | 叠加优惠券与活动的试算器 |
| 10 | `10-add-offer.png` | 添加报价 | 手动补充渠道报价 |
| 11 | `11-ai-assistant.png` | AI 选购助手 | 结合本地账本的自然语言建议 |
| 12 | `12-ai-deep-compare.png` | AI 深度对比 | 多维度解读渠道差异 |
| 13 | `13-new-group.png` | 新建比价组 | 建立关注商品与目标价 |
| 14 | `14-quick-import.png` | 录入 / 识图导入 | 粘贴链接、口令或截图快速录入 |
| 15 | `15-three-platform-search.png` | 三平台搜同款 | 京东 / 淘宝天猫 / 拼多多并排搜 |
| 16 | `16-alerts-center.png` | 提醒中心 | 降价、达标与异常提醒 |
| 17 | `17-logistics-center.png` | 物流中心 | 订单匹配与物流状态跟踪 |
| 18 | `18-capture-channel.png` | 采集通道与风控状态 | 通道状态、冷却与自动同步开关 |
| 19 | `19-settings.png` | 系统设置 | 本地配置、凭证轮换与检查更新 |
| 20 | `20-filter-reached.png` | 达标筛选 | 已达目标价的商品 |
| 21 | `21-filter-purchased.png` | 已购筛选 | 已购商品归档视图 |
| 22 | `22-filter-avoid.png` | 防坑筛选 | 高于防坑价的商品 |
| 23 | `23-group-more-actions.png` | 商品组更多操作 | 分组管理与快捷操作 |

## 提交前检查

- [x] 更新检查仓库已配置为 `hui9999999/jin-ri-mai`，发布页 <https://github.com/hui9999999/jin-ri-mai/releases>
- [ ] 把 `EDGE_STORE_URL` 换成真实商店详情页链接后重拍 02（引导第 2 步）
- [ ] 隐私政策 URL 指向 `docs/PRIVACY_POLICY.md` 的公开托管地址
- [ ] 商店描述里如实说明扩展会读取电商页面上的商品/价格/订单/物流展示信息（见隐私政策第三节）
