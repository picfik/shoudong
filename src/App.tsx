import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { lookupEtf } from './lib/etf'
import {
  calculatePortfolio,
  isTradeList,
  type Trade,
  type TradeSide
} from './lib/portfolio'
import {
  exportDatabaseFile,
  importDatabaseFile,
  loadTrades,
  saveTrades,
  deleteTrade as removeTrade
} from './lib/storage'
import {
  getGitHubToken,
  setGitHubToken,
  syncDatabaseWithGitHub
} from './lib/github-sync'

const BUY_BUDGET = 10_000
type Page = 'overview' | 'entry'
type CloudStatus = 'disabled' | 'syncing' | 'synced' | 'error'

function money(value: number): string {
  return new Intl.NumberFormat('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value)
}

function percent(value: number): string {
  return `${(value * 100).toFixed(2)}%`
}

function today(): string {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 10)
}

function Icon({
  name,
  size = 18
}: {
  name: 'grid' | 'plus' | 'arrow' | 'chart' | 'download' | 'upload' | 'trash' | 'spark'
  size?: number
}) {
  const shared = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const
  }
  const paths: Record<typeof name, ReactNode> = {
    grid: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    chart: <><path d="M4 19V5M4 19h16" /><path d="m7 15 4-4 3 2 5-6" /><path d="M16 7h3v3" /></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M5 17v3h14v-3" /></>,
    upload: <><path d="M12 15V3m-5 5 5-5 5 5" /><path d="M5 17v3h14v-3" /></>,
    trash: <><path d="M4 7h16M10 11v6m4-6v6M5 7l1 13h12l1-13M9 7V4h6v3" /></>,
    spark: <><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z" /><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z" /></>
  }
  return <svg {...shared}>{paths[name]}</svg>
}

function App() {
  const [trades, setTrades] = useState<Trade[]>([])
  const [storageState, setStorageState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [storageError, setStorageError] = useState('')
  const [page, setPage] = useState<Page>('overview')
  const [side, setSide] = useState<TradeSide>('buy')
  const [notice, setNotice] = useState('')
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [githubToken, setGithubTokenState] = useState('')
  const [tokenDraft, setTokenDraft] = useState('')
  const [syncPanelOpen, setSyncPanelOpen] = useState(false)
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>('disabled')
  const [cloudError, setCloudError] = useState('')
  const [lastCloudSync, setLastCloudSync] = useState('')
  const syncingRef = useRef(false)
  const syncRequestedRef = useRef(false)
  const syncNotifyRef = useRef(false)
  const runGitHubSyncRef = useRef<(notify: boolean) => Promise<void>>(() =>
    Promise.resolve()
  )
  const importRef = useRef<HTMLInputElement>(null)
  const portfolio = useMemo(() => calculatePortfolio(trades), [trades])
  const knownNames = useMemo(
    () => new Map(trades.map((trade) => [trade.code, trade.name])),
    [trades]
  )

  useEffect(() => {
    let active = true
    void loadTrades()
      .then((savedTrades) => {
        if (!active) return
        setTrades(savedTrades)
        setStorageState('ready')
      })
      .catch((error: unknown) => {
        if (!active) return
        const message = error instanceof Error ? error.message : '无法打开 SQLite 数据库'
        setStorageError(message)
        setStorageState('error')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    try {
      const token = getGitHubToken()
      setGithubTokenState(token)
      setTokenDraft(token)
      if (token) setCloudStatus('syncing')
    } catch (error) {
      setCloudStatus('error')
      setCloudError(error instanceof Error ? error.message : '无法读取同步设置')
    }
  }, [])

  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  const showNotice = useCallback((message: string) => {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 3500)
  }, [])

  const runGitHubSync = useCallback(async (notify = false) => {
    if (!githubToken) return
    if (syncingRef.current) {
      syncRequestedRef.current = true
      syncNotifyRef.current ||= notify
      return
    }
    syncingRef.current = true
    setCloudStatus('syncing')
    setCloudError('')
    try {
      await syncDatabaseWithGitHub()
      setTrades(await loadTrades())
      setCloudStatus('synced')
      setLastCloudSync(new Date().toLocaleTimeString('zh-CN'))
      if (notify) showNotice('数据库已同步到 GitHub')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'GitHub 同步失败'
      setCloudStatus('error')
      setCloudError(message)
      try {
        setTrades(await loadTrades())
      } catch (loadError) {
        const storageMessage = loadError instanceof Error
          ? loadError.message
          : '无法重新读取本地 SQLite 数据库'
        setStorageError(storageMessage)
        setStorageState('error')
      }
      if (notify) showNotice(`本地已保存，GitHub 同步失败：${message}`)
    } finally {
      syncingRef.current = false
      if (syncRequestedRef.current) {
        const notifyNextSync = syncNotifyRef.current
        syncRequestedRef.current = false
        syncNotifyRef.current = false
        window.setTimeout(() => {
          void runGitHubSyncRef.current(notifyNextSync)
        }, 0)
      }
    }
  }, [githubToken, showNotice])
  runGitHubSyncRef.current = runGitHubSync

  useEffect(() => {
    if (!githubToken || storageState !== 'ready') {
      if (!githubToken) setCloudStatus('disabled')
      return
    }
    void runGitHubSync()
    const timer = window.setInterval(() => void runGitHubSync(), 30_000)
    return () => window.clearInterval(timer)
  }, [githubToken, runGitHubSync, storageState])

  function saveGitHubSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      if (!tokenDraft.trim()) {
        throw new Error('请输入 GitHub fine-grained token')
      }
      setGitHubToken(tokenDraft)
      setGithubTokenState(tokenDraft.trim())
      setSyncPanelOpen(false)
      showNotice('GitHub 同步设置已保存')
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '无法保存 GitHub 同步设置')
    }
  }

  function disableGitHubSync() {
    try {
      setGitHubToken('')
      setGithubTokenState('')
      setTokenDraft('')
      setCloudStatus('disabled')
      setCloudError('')
      showNotice('已关闭此浏览器的 GitHub 同步')
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '无法关闭 GitHub 同步')
    }
  }

  async function addTrade(trade: Trade) {
    const updated = [...trades, trade]
    try {
      await saveTrades(updated)
      setTrades(updated)
      setPage('overview')
      showNotice(`${trade.side === 'buy' ? '买入' : '卖出'}记录已保存到 SQLite`)
      if (githubToken) await runGitHubSync(true)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '保存 SQLite 数据库失败')
    }
  }

  async function exportData() {
    try {
      const bytes = await exportDatabaseFile()
      const blob = new Blob([new Uint8Array(bytes).buffer], {
        type: 'application/vnd.sqlite3'
      })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `shoudong-trades-${today()}.sqlite`
      anchor.click()
      URL.revokeObjectURL(url)
      showNotice('SQLite 数据库文件已导出')
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '导出 SQLite 数据库失败')
    }
  }

  async function importData(file: File | undefined) {
    if (!file) return
    try {
      if (/\.(sqlite|db)$/i.test(file.name)) {
        const importedTrades = await importDatabaseFile(file)
        setTrades(importedTrades)
        showNotice(`已导入 ${importedTrades.length} 条 SQLite 记录`)
        if (githubToken) await runGitHubSync(true)
      } else {
        const parsed: unknown = JSON.parse(await file.text())
        if (!isTradeList(parsed)) {
          throw new Error('备份文件格式不正确，未导入任何记录')
        }
        const merged = new Map(trades.map((trade) => [trade.id, trade]))
        for (const trade of parsed) merged.set(trade.id, trade)
        const updated = [...merged.values()]
        await saveTrades(updated)
        setTrades(updated)
        showNotice(`已导入 ${parsed.length} 条记录（重复记录自动合并）`)
        if (githubToken) await runGitHubSync(true)
      }
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '无法读取备份文件')
    } finally {
      if (importRef.current) importRef.current.value = ''
    }
  }

  async function deleteTrade(trade: Trade) {
    const label = `${trade.date} ${trade.code} ${trade.side === 'buy' ? '买入' : '卖出'}`
    if (!window.confirm(`删除这条${label}记录？统计数据会随之重新计算。`)) return
    try {
      setTrades(await removeTrade(trade.id))
      showNotice('记录已删除')
      if (githubToken) await runGitHubSync(true)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '保存删除操作失败')
    }
  }

  async function installApp() {
    if (!installPrompt) return
    await installPrompt.prompt()
    setInstallPrompt(null)
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setPage('overview') }}>
          <span className="brand-mark"><Icon name="chart" size={21} /></span>
          <span className="brand-copy"><strong>手动</strong><small>ETF 交易复盘</small></span>
        </a>
        <div className="nav-caption">工作台</div>
        <nav className="side-nav" aria-label="主导航">
          <button className={page === 'overview' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('overview')}>
            <Icon name="grid" />交易总览
          </button>
          <button className={page === 'entry' ? 'nav-item active' : 'nav-item'} disabled={storageState !== 'ready'} onClick={() => setPage('entry')}>
            <Icon name="plus" />录入交易
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy-card">
            <span className="privacy-icon"><Icon name="spark" size={16} /></span>
            <strong>你的账本 · 可选云同步</strong>
            <p>GitHub 同步开启后，数据库会公开上传到项目仓库。</p>
          </div>
          <span className="sidebar-version">ETF LEDGER <span>·</span> 1.0</span>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="mobile-brand"><span className="brand-mark"><Icon name="chart" size={19} /></span><strong>手动</strong></div>
          <div className="breadcrumbs"><span>工作台</span><span className="crumb-slash">/</span><strong>{page === 'overview' ? '交易总览' : '录入交易'}</strong></div>
          <div className="topbar-actions">
            {installPrompt && <button className="install-button" onClick={installApp}>安装应用</button>}
            <span className={`sync-status ${cloudStatus === 'error' ? 'error' : ''}`}><i />{cloudStatus === 'syncing' ? '正在同步 GitHub' : cloudStatus === 'synced' ? 'GitHub 已同步' : cloudStatus === 'error' ? 'GitHub 同步异常' : storageState === 'ready' ? 'SQLite 本地保存' : storageState === 'loading' ? '正在载入 SQLite' : 'SQLite 加载失败'}</span>
            <button className="install-button" onClick={() => setSyncPanelOpen((open) => !open)}>
              {syncPanelOpen ? '关闭设置' : 'GitHub 同步设置'}
            </button>
          </div>
        </header>

        <div className="content">
          {storageError && <div className="database-error" role="alert">{storageError}</div>}
          {syncPanelOpen && (
            <section className="sync-panel" aria-label="GitHub 同步设置">
              <div className="sync-panel-heading">
                <div><h2>跨设备同步</h2><p>同步至 picfik/shoudong 的 public/trades.sqlite</p></div>
                {lastCloudSync && <span>上次同步 {lastCloudSync}</span>}
              </div>
              <p className="sync-warning">
                这是公开仓库：上传的交易记录和策略说明会对所有人可见，也会进入 Git 提交历史。
                每台设备需设置一个仅授予此仓库 Contents 读写权限的 fine-grained token。
                令牌保存在当前浏览器中；此应用没有后端代理。
              </p>
              {cloudError && <div className="database-error" role="alert">{cloudError}</div>}
              <form className="sync-form" onSubmit={saveGitHubSettings}>
                <label className="field-label" htmlFor="github-token">GitHub fine-grained token</label>
                <input
                  id="github-token"
                  className="text-input"
                  type="password"
                  autoComplete="new-password"
                  value={tokenDraft}
                  onChange={(event) => setTokenDraft(event.target.value)}
                  placeholder="github_pat_…"
                  required
                />
                <div className="sync-actions">
                  {githubToken && <button className="cancel-button" type="button" onClick={disableGitHubSync}>关闭并移除此设备令牌</button>}
                  <button className="primary-button" type="submit">保存并开始同步</button>
                </div>
              </form>
            </section>
          )}
          {page === 'overview' ? (
            <Overview
              portfolio={portfolio}
              trades={trades}
              onNewTrade={(nextSide = 'buy') => {
                if (storageState !== 'ready') return
                setSide(nextSide)
                setPage('entry')
              }}
              onDelete={deleteTrade}
              onExport={exportData}
              onImport={() => importRef.current?.click()}
              storageReady={storageState === 'ready'}
            />
          ) : (
            <EntryPage
              side={side}
              setSide={setSide}
              positions={portfolio.positions}
              knownNames={knownNames}
              onSave={addTrade}
              onCancel={() => setPage('overview')}
            />
          )}
        </div>
        <input ref={importRef} className="visually-hidden" type="file" accept="application/json,.json,.sqlite,.db,application/vnd.sqlite3" onChange={(event) => void importData(event.target.files?.[0])} />
      </main>
      {notice && <div className="toast" role="status">{notice}</div>}
    </div>
  )
}

function Overview({
  portfolio,
  trades,
  onNewTrade,
  onDelete,
  onExport,
  onImport,
  storageReady
}: {
  portfolio: ReturnType<typeof calculatePortfolio>
  trades: Trade[]
  onNewTrade: (side?: TradeSide) => void
  onDelete: (trade: Trade) => void | Promise<void>
  onExport: () => void | Promise<void>
  onImport: () => void
  storageReady: boolean
}) {
  const latestTrades = [...trades].sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt
  )

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" />你的投资工作台</div>
          <h1>交易总览<span className="heading-period">· 一目了然</span></h1>
          <p>每一次买入和卖出，都是策略的记录，也是下一次决策的参考。</p>
        </div>
        <button className="primary-button" onClick={() => onNewTrade('buy')} disabled={!storageReady}>
          <Icon name="plus" size={17} />录入一笔交易
        </button>
      </section>

      <section className="metrics-grid" aria-label="收益概览">
        <MetricCard label="累计已实现盈亏" value={`¥${money(portfolio.totalProfit)}`} note={`${portfolio.closedCount} 次完整交易闭环`} tone={portfolio.totalProfit > 0 ? 'positive' : portfolio.totalProfit < 0 ? 'negative' : 'neutral'} icon="chart" />
        <MetricCard label="总体盈亏率" value={percent(portfolio.totalReturn)} note="已平仓交易 · 按投入金额加权" tone={portfolio.totalReturn > 0 ? 'positive' : portfolio.totalReturn < 0 ? 'negative' : 'neutral'} icon="arrow" />
        <MetricCard label="年化收益率" value={percent(portfolio.annualizedReturn)} note="按投入加权持有天数折算" tone={portfolio.annualizedReturn > 0 ? 'positive' : portfolio.annualizedReturn < 0 ? 'negative' : 'neutral'} icon="spark" />
        <MetricCard label="交易胜率" value={percent(portfolio.winRate)} note={`${portfolio.cycles.filter((cycle) => cycle.profit > 0).length} 盈 / ${portfolio.closedCount} 次已平仓`} tone="neutral" icon="grid" />
      </section>

      <section className="section-block">
        <div className="section-heading">
          <div><h2>各 ETF 表现</h2><p>按代码汇总已完成的交易闭环</p></div>
          <span className="section-count">{portfolio.symbols.length} 个代码</span>
        </div>
        {portfolio.symbols.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>ETF</th><th>已闭环</th><th>持仓数量</th><th>已实现盈亏</th><th>盈亏率</th><th>胜率</th></tr></thead>
              <tbody>
                {portfolio.symbols.map((item) => (
                  <tr key={item.code}>
                    <td><div className="fund-cell"><span className="fund-avatar">{item.code.slice(0, 2)}</span><span><strong>{item.name}</strong><small>{item.code}</small></span></div></td>
                    <td>{item.closedCount} 次</td>
                    <td>{item.openQuantity > 0 ? `${item.openQuantity.toLocaleString()} 份` : <span className="muted">—</span>}</td>
                    <td className={item.profit > 0 ? 'positive-text' : item.profit < 0 ? 'negative-text' : ''}>{item.closedCount ? `${item.profit >= 0 ? '+' : ''}¥${money(item.profit)}` : <span className="muted">—</span>}</td>
                    <td><span className={item.returnRate > 0 ? 'rate-pill positive' : item.returnRate < 0 ? 'rate-pill negative' : 'rate-pill'}>{item.closedCount ? percent(item.returnRate) : '—'}</span></td>
                    <td>{item.closedCount ? percent(item.winRate) : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="还没有 ETF 交易记录" description="从第一笔买入开始，记录你的策略与每一次决策。" action="录入第一笔买入" onClick={() => onNewTrade('buy')} />}
      </section>

      <section className="section-block history-section">
        <div className="section-heading history-heading">
          <div><h2>最近交易</h2><p>记录保存在此设备；开启后会同步至 GitHub</p></div>
          <div className="history-actions">
            <button className="quiet-button" onClick={onImport} disabled={!storageReady}><Icon name="upload" size={15} />导入备份</button>
            <button className="quiet-button" onClick={onExport} disabled={!storageReady}><Icon name="download" size={15} />导出 SQLite</button>
            <button className="text-button" onClick={() => onNewTrade('sell')}>录入卖出<Icon name="arrow" size={15} /></button>
          </div>
        </div>
        {latestTrades.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table history-table">
              <thead><tr><th>日期</th><th>方向</th><th>ETF</th><th>成交价</th><th>数量</th><th>策略说明</th><th><span className="visually-hidden">操作</span></th></tr></thead>
              <tbody>
                {latestTrades.slice(0, 8).map((trade) => (
                  <tr key={trade.id}>
                    <td className="date-cell">{trade.date}</td>
                    <td><span className={`side-badge ${trade.side}`}>{trade.side === 'buy' ? '买入' : '卖出'}</span></td>
                    <td><div className="compact-fund"><strong>{trade.name}</strong><small>{trade.code}</small></div></td>
                    <td>¥{money(trade.price)}</td><td>{trade.quantity.toLocaleString()} 份</td>
                    <td className="note-cell" title={trade.note || '—'}>{trade.note || <span className="muted">—</span>}</td>
                    <td><button className="icon-button" aria-label={`删除 ${trade.code} ${trade.side === 'buy' ? '买入' : '卖出'}记录`} title="删除记录" onClick={() => onDelete(trade)}><Icon name="trash" size={15} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="交易记录会显示在这里" description="记录买入时的策略，也记录卖出后的结果。" action="开始录入" onClick={() => onNewTrade('buy')} />
        )}
      </section>

      <section className="section-block cycles-section">
        <div className="section-heading"><div><h2>交易闭环</h2><p>每次买入持仓全部卖出后，形成一笔完整闭环</p></div><span className="section-count">{portfolio.cycles.length} 次</span></div>
        {portfolio.cycles.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>ETF</th><th>买入 → 卖出</th><th>买入成本</th><th>卖出金额</th><th>持有天数</th><th>盈亏</th><th>盈亏率</th></tr></thead>
              <tbody>
                {portfolio.cycles.slice(0, 10).map((cycle, index) => (
                  <tr key={`${cycle.code}-${cycle.sellDate}-${index}`}>
                    <td><div className="compact-fund"><strong>{cycle.name}</strong><small>{cycle.code}</small></div></td>
                    <td className="date-cell">{cycle.buyDate} <span className="date-arrow">→</span> {cycle.sellDate}</td>
                    <td>¥{money(cycle.buyAmount)}</td><td>¥{money(cycle.sellAmount)}</td><td>{cycle.holdingDays} 天</td>
                    <td className={cycle.profit > 0 ? 'positive-text' : cycle.profit < 0 ? 'negative-text' : ''}>{cycle.profit >= 0 ? '+' : ''}¥{money(cycle.profit)}</td>
                    <td><span className={cycle.returnRate > 0 ? 'rate-pill positive' : cycle.returnRate < 0 ? 'rate-pill negative' : 'rate-pill'}>{percent(cycle.returnRate)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="cycle-empty"><span className="cycle-icon"><Icon name="chart" size={20} /></span><span><strong>完成首次买入和卖出后，这里会出现闭环复盘</strong><small>闭环统计基于同一代码的全部买入持仓与后续卖出。</small></span></div>
        )}
      </section>

      <footer className="page-footer"><span>盈亏和收益率按成交金额计算，未计入手续费、税费及分红。</span><span>开启 GitHub 同步后，仓库中的数据库对公众可见；请勿存储敏感内容。</span></footer>
    </>
  )
}

function MetricCard({
  label,
  value,
  note,
  tone,
  icon
}: {
  label: string
  value: string
  note: string
  tone: 'positive' | 'negative' | 'neutral'
  icon: 'chart' | 'arrow' | 'spark' | 'grid'
}) {
  return <article className="metric-card"><div className="metric-top"><span>{label}</span><span className={`metric-icon ${tone}`}><Icon name={icon} size={16} /></span></div><strong className={`metric-value ${tone === 'neutral' ? '' : `${tone}-text`}`}>{value}</strong><span className="metric-note">{note}</span></article>
}

function EmptyState({
  title,
  description,
  action,
  onClick
}: {
  title: string
  description: string
  action: string
  onClick: () => void
}) {
  return <div className="empty-state"><span className="empty-icon"><Icon name="chart" size={20} /></span><strong>{title}</strong><p>{description}</p>  <button className="quiet-button empty-action" onClick={onClick}>{action}<Icon name="arrow" size={15} /></button></div>
}

function EntryPage({
  side,
  setSide,
  positions,
  knownNames,
  onSave,
  onCancel
}: {
  side: TradeSide
  setSide: (side: TradeSide) => void
  positions: ReturnType<typeof calculatePortfolio>['positions']
  knownNames: Map<string, string>
  onSave: (trade: Trade) => void
  onCancel: () => void
}) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [priceInput, setPriceInput] = useState('')
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [lookupState, setLookupState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [lookupMessage, setLookupMessage] = useState('')
  const price = Number(priceInput)
  const quantity = side === 'buy'
    ? Number.isFinite(price) && price > 0 ? Math.floor(BUY_BUDGET / price) : 0
    : positions.find((position) => position.code === code)?.quantity ?? 0
  const position = positions.find((item) => item.code === code)

  useEffect(() => {
    const normalized = code.trim()
    if (!/^\d{6}$/.test(normalized)) {
      setName('')
      setLookupState('idle')
      setLookupMessage(normalized ? '请输入完整的 6 位 ETF 代码' : '')
      return
    }
    const knownName = knownNames.get(normalized)
    if (knownName) {
      setName(knownName)
      setLookupState('ready')
      setLookupMessage('已从本地交易记录匹配')
    } else {
      setName('')
      setLookupState('loading')
      setLookupMessage('正在查询 ETF 名称…')
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      if (knownName) return
      void lookupEtf(normalized, controller.signal)
        .then((result) => {
          setName(result.name)
          setLookupState('ready')
          setLookupMessage(`已识别：${result.name}`)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setLookupState('error')
          setLookupMessage(error instanceof Error ? error.message : '查询失败，请检查网络')
        })
    }, 350)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [code, knownNames])

  useEffect(() => {
    if (side === 'sell') setPriceInput('')
  }, [side, code])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lookupState !== 'ready' || !name) return
    if (!Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(quantity) || quantity <= 0) return
    if (side === 'sell' && !position) return
    onSave({
      id: crypto.randomUUID(),
      code,
      name,
      side,
      date,
      price,
      quantity,
      note: note.trim(),
      createdAt: Date.now()
    })
  }

  return (
    <div className="entry-layout">
      <section className="entry-intro">
        <div className="eyebrow"><span className="eyebrow-line" />策略先行，记录随后</div>
        <h1>录入一笔交易</h1>
        <p>认真记录每次交易的理由，让策略不止停留在想法里。</p>
        <div className="entry-steps">
          <div className="entry-step"><span>01</span><div><strong>选择买入或卖出</strong><small>每一笔交易都清楚留痕</small></div></div>
          <div className="entry-step"><span>02</span><div><strong>输入代码与成交价</strong><small>名称和交易数量自动计算</small></div></div>
          <div className="entry-step"><span>03</span><div><strong>写下你的策略</strong><small>复盘时，找回当时的判断</small></div></div>
        </div>
        <div className="entry-tip"><Icon name="spark" size={17} /><span>单笔买入预算固定为 <strong>¥10,000</strong>，数量按价格自动取整。</span></div>
      </section>
      <section className="form-card">
        <div className="form-card-heading"><div><span className="form-kicker">TRADE ENTRY</span><h2>交易信息</h2></div><span className={`form-direction ${side}`}>{side === 'buy' ? '买入' : '卖出'}记录</span></div>
        <div className="side-toggle" role="tablist" aria-label="交易方向">
          <button type="button" role="tab" aria-selected={side === 'buy'} className={side === 'buy' ? 'selected buy' : ''} onClick={() => setSide('buy')}>买入 ETF</button>
          <button type="button" role="tab" aria-selected={side === 'sell'} className={side === 'sell' ? 'selected sell' : ''} onClick={() => setSide('sell')}>卖出 ETF</button>
        </div>
        <form onSubmit={submit}>
          <label className="field-label" htmlFor="etf-code">ETF 代码</label>
          <div className={`code-input-wrap ${lookupState === 'error' ? 'has-error' : ''}`}>
            <span className="input-prefix">#</span>
            <input id="etf-code" autoComplete="off" inputMode="numeric" maxLength={6} placeholder="输入 6 位代码，如 510300" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} required />
            {lookupState === 'loading' && <span className="lookup-spinner" aria-label="查询中" />}
          </div>
          <div className={`lookup-result ${lookupState}`} aria-live="polite">
            <span className="lookup-dot" />{lookupMessage || '输入代码后自动匹配 ETF 名称'}
          </div>

          {side === 'sell' && code.length === 6 && (
            <div className={`position-hint ${position ? '' : 'empty'}`}>
              <span>{position ? '当前可卖持仓' : '该代码暂无可卖持仓'}</span>
              <strong>{position ? `${position.quantity.toLocaleString()} 份` : '—'}</strong>
            </div>
          )}

          <div className="form-row">
            <div className="field-group">
              <label className="field-label" htmlFor="trade-date">{side === 'buy' ? '买入日期' : '卖出日期'}</label>
              <input className="text-input" id="trade-date" type="date" value={date} max={today()} onChange={(event) => setDate(event.target.value)} required />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="trade-price">成交价 <span className="field-unit">元 / 份</span></label>
              <div className="number-input-wrap"><span>¥</span><input id="trade-price" type="number" min="0.0001" step="0.0001" inputMode="decimal" placeholder="0.0000" value={priceInput} onChange={(event) => setPriceInput(event.target.value)} required /></div>
            </div>
          </div>

          <div className="quantity-card">
            <div><span className="quantity-label">{side === 'buy' ? '自动计算买入数量' : '自动匹配持仓数量'}</span><small>{side === 'buy' ? '¥10,000 ÷ 成交价，向下取整' : '同一代码累计买入数量'}</small></div>
            <strong className={quantity > 0 ? '' : 'muted'}>{quantity > 0 ? quantity.toLocaleString() : '—'}<small>份</small></strong>
          </div>

          <label className="field-label" htmlFor="strategy-note">策略说明 <span className="field-unit">选填</span></label>
          <textarea id="strategy-note" rows={4} maxLength={500} placeholder={side === 'buy' ? '为什么选择现在买入？预期是什么？' : '触发了什么卖出条件？这次复盘有什么收获？'} value={note} onChange={(event) => setNote(event.target.value)} />
          <div className="character-count">{note.length} / 500</div>
          <div className="form-actions"><button type="button" className="cancel-button" onClick={onCancel}>取消</button><button type="submit" className={`primary-button submit-button ${side}`} disabled={lookupState !== 'ready' || !name || !Number.isFinite(price) || price <= 0 || quantity <= 0 || (side === 'sell' && !position)}>{side === 'buy' ? '保存买入记录' : '确认卖出并闭环'}<Icon name="arrow" size={16} /></button></div>
        </form>
        {side === 'sell' && <p className="sell-disclaimer">卖出数量为该代码当前全部持仓。确认卖出后，将按所有买入成本计算本次交易闭环盈亏。</p>}
      </section>
    </div>
  )
}

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

export default App
