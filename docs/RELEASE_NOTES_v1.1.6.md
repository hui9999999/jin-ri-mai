# 今日买 v1.1.6 · 物流同步接入桌面端

> 物流中心不再要求额外登录——订单采集和搜索共用同一套登录态。

## 问题

物流中心的「刷新物流」原来只走浏览器扩展（`chrome.tabs.query` 扫描你已打开的订单页标签）。桌面应用没有这些标签，扩展也调不通，于是弹出平台登录页让你重新登录——即使你在搜索页刚登录过。

## 本次修复

- **桌面端订单采集**：主进程后台打开各平台订单页（不可见窗口），注入 `orderSync.js` 的 `collectOrders()` 提取订单，再提交到 `/api/passive-logistics-sync` 匹配物流
  - 京东：`order.jd.com/center/list.action`
  - 淘宝：`buyertrade.taobao.com/trade/itemlist/list_bought_items.htm`
  - 拼多多：`mobile.yangkeduo.com/orders.html`
- **登录态共享**：订单采集与三平台搜索共用 `persist:pl-commerce` 分区。**在搜索页登录过一次，物流中心直接可用**，不需要再登录
- **需要登录时的提示**：未登录平台会明确提示「订单同步需要登录：京东」，引导去搜索页完成一次登录，而不是弹个孤立的登录窗

## 验证

脚本注入与调用链路已实测通过：`orderSync.js` 正确挂载 `collectOrders()`，订单页跳转登录时能识别并返回 `needsLogin`。

## 下载

| 文件 | 说明 |
| --- | --- |
| `-Setup.exe` | Windows x64 安装包（NSIS，约 89 MB） |

SHA-256：`6d1d50fafba55e518648bebd430da34b425f11c2f9638dc0d2364e517fb24436`

**SmartScreen**：未签名，出现提示时选「更多信息 → 仍要运行」。

## 使用方式

1. 先在「三平台搜同款」搜一次商品，需要登录的平台点「登录XX后自动重试」完成登录
2. 到「物流中心」点「刷新物流」——会后台打开订单页读取物流进度，**无需再次登录**

## 从旧版升级

覆盖安装即可，账本数据不会丢。已登录的平台无需重新登录。

## 反馈

<https://github.com/hui9999999/jin-ri-mai/issues>
