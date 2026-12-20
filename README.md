# 手动 · ETF 交易复盘

一个使用 TypeScript、React 和 Vite 构建的本地优先 ETF 交易记录 PWA，可通过 GitHub Pages 部署。

## 功能

- 买入：输入 6 位 ETF 代码后自动查询名称；填写买入日期、成交价和策略说明；数量按 `floor(10,000 ÷ 成交价)` 自动计算。
- 卖出：按代码显示全部当前持仓；输入卖出日期和成交价后一键卖出全部持仓。
- 复盘：统计各 ETF 的已实现盈亏、盈亏率、胜率，以及每次完整买卖闭环的收益与持有时间。
- PWA：可安装到设备，并缓存应用页面以便离线查看。
- 数据：交易记录仅保存在当前浏览器；可导出 JSON 备份，也可导入并合并备份。

首次录入某个代码时，需要联网通过腾讯行情接口查询 ETF 名称。已录入的代码名称会保存在本地，之后可离线使用。行情接口仅用于名称识别，不会上传交易记录。

## 数据保存位置

交易记录保存在浏览器当前网站来源的 IndexedDB 中，内容是标准 SQLite 数据库文件 `trades.sqlite`。首次打开时，应用会载入仓库中的 `public/trades.sqlite`；同时会把旧版 `localStorage`（键名 `shoudong-etf-trades-v1`）记录迁移到 SQLite。之后录入的变更保存在当前浏览器，不会自动上传到 GitHub 或同步到其他设备。清除该网站的浏览器数据可能会删除本机数据库；请用“导出 SQLite”定期备份。

`public/trades.sqlite` 是公开仓库中的数据库快照。更新快照时，请从应用导出 SQLite 数据库，将文件替换为 `public/trades.sqlite` 并提交推送。该文件会对所有访客公开；不要在其中保存不希望公开的交易或策略信息。应用不会保存 GitHub 访问令牌，也不会在浏览器中自动推送提交。

创建一个空的 SQLite 初始数据库：

```sh
npm run db:init
```

总体盈亏率为已完成闭环的总盈亏除以总买入成本。年化收益率按已平仓交易的投入金额加权持有天数折算。胜率按盈利闭环数除以已平仓闭环数；持仓中的交易不计入收益统计。以上均为毛收益估算，不含手续费、税费及分红。

## 本地开发

```sh
npm ci
npm run dev
```

## 构建

```sh
npm run build
npm run preview
```

```sh
npm test
```

推送到 `main` 后，GitHub Actions 会构建并发布到 GitHub Pages。首次发布时，请在仓库 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**。
