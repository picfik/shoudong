# 手动 · ETF 交易复盘

一个使用 TypeScript、React 和 Vite 构建的本地优先 ETF 交易记录 PWA，可通过 GitHub Pages 部署。

## 功能

- 买入：输入 6 位 ETF 代码后自动查询名称；填写买入日期、成交价和策略说明；数量按 `floor(10,000 ÷ 成交价)` 自动计算。
- 卖出：按代码显示全部当前持仓；输入卖出日期和成交价后一键卖出全部持仓。
- 复盘：统计各 ETF 的已实现盈亏、盈亏率、胜率，以及每次完整买卖闭环的收益与持有时间。
- PWA：可安装到设备，并缓存应用页面以便离线查看。
- 数据：交易记录以 JSON 格式保存在当前浏览器，可导出 JSON 备份，也可导入并合并备份。

首次录入某个代码时，需要联网通过腾讯行情接口查询 ETF 名称。已录入的代码名称会保存在本地，之后可离线使用。行情接口仅用于名称识别，不会上传交易记录。

## 数据保存位置

交易记录以 JSON 格式保存在浏览器当前网站来源的 `localStorage` 中，结构为 `{ version, trades, deletedTradeIds }`。默认仅保存在当前浏览器。

### 阿里云 OSS 跨设备同步

应用直接从阿里云 OSS 对象 `https://shoudong1.oss-cn-hangzhou.aliyuncs.com/trades.json` 拉取和上传 JSON 数据库，不经过后端代理。保存或删除交易后立即上传，打开页面时拉取最新版本；合并按记录 id 去重，删除标记会传播到其他设备，避免已删除的记录被重新同步回来。

**公开写入风险：**数据库中的交易日期、金额和策略说明可被任何能访问 OSS 地址的人读取，也可能被任何具备公开上传权限的人覆盖。需要在 OSS Bucket 中配置允许浏览器跨域的 `GET` 与 `PUT`，并将该对象设为公开读取与公开写入。并发编辑可能产生覆盖；请先定期导出 JSON 离线备份。

首次使用时，需在 OSS 上创建一个空的 `trades.json`。可用仓库中已有的初始文件：

```sh
npm run db:init
```

该命令会生成 `public/trades.json`（内容为 `{ "version": 1, "trades": [], "deletedTradeIds": [] }`），把它上传到 OSS 同名对象即可。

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
