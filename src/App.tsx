import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { lookupEtf } from './lib/etf'
import {
  calculatePortfolio,
  calculateTradeDetails,
  type Trade,
  type TradeSide
} from './lib/portfolio'
import {
  exportDatabaseFile,
  importCsvDataset,
  importDatabaseFile,
  loadDatabase,
  addTrade as storeTrade,
  saveDailyPrices,
  deleteTrade as removeTrade,
  deleteCsvDataset as removeCsvDataset
} from './lib/storage'
import {
  MANUAL_DATASET_ID,
  type DailyPrice,
  type LedgerDatabase,
  type TradeDataset
} from './lib/database'
import { parseTradeCsv } from './lib/csv-import'
import { fetchHistoricalPrices } from './lib/market-data'
import PriceChart from './components/PriceChart'
import { pushDatabaseToOSS, syncDatabaseWithOSS } from './lib/oss-sync'

const BUY_BUDGET = 10_000
type Page = 'overview' | 'entry'
type CloudStatus = 'disabled' | 'syncing' | 'synced' | 'error'
type SyncMode = 'pull' | 'push'

function money(value: number): string {
  return new Intl.NumberFormat('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value)
}

function priceFormat(value: number): string {
  return new Intl.NumberFormat('zh-CN', {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4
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
  const [datasets, setDatasets] = useState<TradeDataset[]>([
    { id: MANUAL_DATASET_ID, name: '手动录入', kind: 'manual', createdAt: 0 }
  ])
  const [dailyPrices, setDailyPrices] = useState<DailyPrice[]>([])
  const [storageState, setStorageState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [storageError, setStorageError] = useState('')
  const [page, setPage] = useState<Page>('overview')
  const [selectedDatasetId, setSelectedDatasetId] = useState(MANUAL_DATASET_ID)
  const [selectedCode, setSelectedCode] = useState('')
  const [side, setSide] = useState<TradeSide>('buy')
  const [notice, setNotice] = useState('')
  const [chartStatus, setChartStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [chartError, setChartError] = useState('')
  const [chartRetry, setChartRetry] = useState(0)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [syncPanelOpen, setSyncPanelOpen] = useState(false)
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>('disabled')
  const [cloudError, setCloudError] = useState('')
  const [lastCloudSync, setLastCloudSync] = useState('')
  const syncingRef = useRef(false)
  const syncRequestedRef = useRef(false)
  const syncNotifyRef = useRef(false)
  const pendingModeRef = useRef<SyncMode>('pull')
  const runOSSSyncRef = useRef<(mode: SyncMode, notify: boolean) => Promise<void>>(() =>
    Promise.resolve()
  )
  const importRef = useRef<HTMLInputElement>(null)
  const csvImportRef = useRef<HTMLInputElement>(null)
  const datasetTrades = useMemo(
    () => trades.filter((trade) => trade.datasetId === selectedDatasetId),
    [trades, selectedDatasetId]
  )
  const codes = useMemo(
    () => [...new Set(datasetTrades.map((trade) => trade.code))].sort(),
    [datasetTrades]
  )
  const activeCode = codes.includes(selectedCode) ? selectedCode : codes[0] ?? ''
  const activeTrades = useMemo(
    () => datasetTrades.filter((trade) => trade.code === activeCode),
    [datasetTrades, activeCode]
  )
  const activeDatasetKind = datasets.find(
    (dataset) => dataset.id === selectedDatasetId
  )?.kind
  const portfolio = useMemo(
    () => calculatePortfolio(datasetTrades, activeDatasetKind === 'csv'),
    [datasetTrades, activeDatasetKind]
  )
  const manualTrades = useMemo(
    () => trades.filter((trade) => trade.datasetId === MANUAL_DATASET_ID),
    [trades]
  )
  const manualPortfolio = useMemo(() => calculatePortfolio(manualTrades), [manualTrades])
  const activePrices = useMemo(
    () => dailyPrices.filter((point) => point.code === activeCode),
    [dailyPrices, activeCode]
  )
  const chartStartDate = activeTrades.reduce(
    (start, trade) => (trade.date < start ? trade.date : start),
    today()
  )
  const activeFetchedAt = activePrices.reduce(
    (latest, point) => Math.max(latest, point.fetchedAt),
    0
  )
  const activeCachedStart = activePrices.reduce(
    (start, point) => (point.date < start ? point.date : start),
    '9999-12-31'
  )
  const knownNames = useMemo(
    () => new Map(trades.map((trade) => [trade.code, trade.name])),
    [trades]
  )
  const recentCode = useMemo(
    () => manualTrades.reduce<Trade | undefined>(
      (latest, trade) => !latest || trade.createdAt > latest.createdAt ? trade : latest,
      undefined
    )?.code ?? '',
    [manualTrades]
  )

  function applyDatabase(database: LedgerDatabase) {
    setTrades(database.trades)
    setDatasets(database.datasets)
    setDailyPrices(database.prices)
  }

  useEffect(() => {
    let active = true
    void loadDatabase()
      .then((database) => {
        if (!active) return
        applyDatabase(database)
        setStorageState('ready')
      })
      .catch((error: unknown) => {
        if (!active) return
        const message = error instanceof Error ? error.message : '无法读取本地数据'
        setStorageError(message)
        setStorageState('error')
      })
    return () => {
      active = false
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

  const runOSSSync = useCallback(async (mode: SyncMode, notify = false) => {
    if (syncingRef.current) {
      syncRequestedRef.current = true
      syncNotifyRef.current ||= notify
      if (mode === 'push') pendingModeRef.current = 'push'
      return
    }
    syncingRef.current = true
    setCloudStatus('syncing')
    setCloudError('')
    try {
      const result =
        mode === 'push'
          ? await pushDatabaseToOSS()
          : await syncDatabaseWithOSS()
      if (result.changed) applyDatabase(result.database)
      setCloudStatus('synced')
      setLastCloudSync(new Date().toLocaleTimeString('zh-CN'))
      if (notify) showNotice('数据库已同步到 OSS')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'OSS 同步失败'
      setCloudStatus('error')
      setCloudError(message)
      try {
        applyDatabase(await loadDatabase())
      } catch (loadError) {
        const storageMessage = loadError instanceof Error
          ? loadError.message
          : '无法重新读取本地数据'
        setStorageError(storageMessage)
        setStorageState('error')
      }
      if (notify) showNotice(`本地已保存，OSS 同步失败：${message}`)
    } finally {
      syncingRef.current = false
      if (syncRequestedRef.current) {
        const notifyNextSync = syncNotifyRef.current
        const nextMode = pendingModeRef.current
        syncRequestedRef.current = false
        syncNotifyRef.current = false
        pendingModeRef.current = 'pull'
        window.setTimeout(() => {
          void runOSSSyncRef.current(nextMode, notifyNextSync)
        }, 0)
      }
    }
  }, [showNotice])
  runOSSSyncRef.current = runOSSSync

  useEffect(() => {
    if (storageState !== 'ready') return
    if (!activeCode || activeTrades.length === 0) {
      setChartStatus('idle')
      setChartError('')
      return
    }

    const cacheIsFresh =
      activePrices.length > 0 &&
      activeCachedStart <= chartStartDate &&
      Date.now() - activeFetchedAt < 6 * 60 * 60 * 1000
    if (cacheIsFresh) {
      setChartStatus('ready')
      setChartError('')
      return
    }

    const controller = new AbortController()
    setChartStatus('loading')
    setChartError('')
    void fetchHistoricalPrices(
      activeCode,
      chartStartDate,
      today(),
      controller.signal
    )
      .then(async (points) => {
        const fetchedAt = Date.now()
        const fetchedPrices = points.map((point) => ({ ...point, fetchedAt }))
        setDailyPrices((current) => {
          const merged = new Map(
            current.map((point) => [`${point.code}:${point.date}`, point])
          )
          for (const point of fetchedPrices) {
            merged.set(`${point.code}:${point.date}`, point)
          }
          return [...merged.values()].sort(
            (first, second) =>
              first.code.localeCompare(second.code) ||
              first.date.localeCompare(second.date)
          )
        })
        setChartStatus('ready')
        try {
          applyDatabase(await saveDailyPrices(fetchedPrices))
          void runOSSSync('push')
        } catch (error) {
          const message = error instanceof Error ? error.message : '本地缓存失败'
          setChartError(`行情已加载，但未能保存到 SQLite：${message}`)
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setChartStatus('error')
        setChartError(error instanceof Error ? error.message : '无法加载日线行情')
      })
    return () => controller.abort()
  }, [
    activeCode,
    activeTrades.length,
    activePrices.length,
    activeFetchedAt,
    activeCachedStart,
    chartStartDate,
    chartRetry,
    runOSSSync,
    storageState
  ])

  useEffect(() => {
    if (storageState !== 'ready') return
    void runOSSSync('pull')
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void runOSSSync('pull')
    }, 5000)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') void runOSSSync('pull')
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [runOSSSync, storageState])

  async function addTrade(trade: Trade) {
    try {
      const calculated = calculateTradeDetails([...manualTrades, trade])
      const savedTrade = calculated.find((item) => item.id === trade.id)
      if (!savedTrade) throw new Error('无法计算交易记录，未保存')
      applyDatabase(await storeTrade(savedTrade))
      setSelectedDatasetId(MANUAL_DATASET_ID)
      setSelectedCode(trade.code)
      setPage('overview')
      showNotice(`${trade.side === 'buy' ? '买入' : '卖出'}记录已保存`)
      await runOSSSync('push', true)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '保存记录失败')
    }
  }

  async function exportData() {
    try {
      const bytes = await exportDatabaseFile()
      const blob = new Blob([bytes.slice().buffer], { type: 'application/vnd.sqlite3' })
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
      const database = await importDatabaseFile(file)
      applyDatabase(database)
      showNotice(`已导入 ${database.trades.length} 条记录（重复记录自动合并）`)
      await runOSSSync('push', true)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '无法读取备份文件')
    } finally {
      if (importRef.current) importRef.current.value = ''
    }
  }

  async function importCsv(file: File | undefined) {
    if (!file) return
    try {
      const parsed = parseTradeCsv(await file.text(), file.name)
      const database = await importCsvDataset(parsed.dataset, parsed.trades)
      applyDatabase(database)
      setSelectedDatasetId(parsed.dataset.id)
      setSelectedCode(parsed.trades[0]?.code ?? '')
      showNotice(`已将 ${parsed.trades.length} 条交易导入「${parsed.dataset.name}」`)
      await runOSSSync('push', true)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'CSV 导入失败')
    } finally {
      if (csvImportRef.current) csvImportRef.current.value = ''
    }
  }

  async function deleteTrade(trade: Trade) {
    const label = `${trade.date} ${trade.code} ${trade.side === 'buy' ? '买入' : '卖出'}`
    const datasetName =
      datasets.find((dataset) => dataset.id === trade.datasetId)?.name ?? '当前数据集'
    if (
      !window.confirm(
        `从「${datasetName}」中删除 ${label}？只删除这一条记录，不会删除其他交易或整个数据集。`
      )
    ) return
    try {
      applyDatabase(await removeTrade(trade.id))
      showNotice(`已删除 ${label}，统计数据已重新计算`)
      await runOSSSync('push', true)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '保存删除操作失败')
    }
  }

  async function deleteDataset(datasetId: string) {
    const dataset = datasets.find((item) => item.id === datasetId)
    if (!dataset || dataset.kind !== 'csv') return
    const tradeCount = trades.filter(
      (trade) => trade.datasetId === datasetId
    ).length
    if (
      !window.confirm(
        `删除 CSV 数据集「${dataset.name}」及其中全部 ${tradeCount} 条交易记录？此操作会同步到其他终端，无法撤销。`
      )
    ) return
    try {
      applyDatabase(await removeCsvDataset(datasetId))
      if (selectedDatasetId === datasetId) {
        setSelectedDatasetId(MANUAL_DATASET_ID)
        setSelectedCode('')
      }
      showNotice(`已删除「${dataset.name}」及其 ${tradeCount} 条交易记录`)
      await runOSSSync('push', true)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '删除 CSV 数据集失败')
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
            <p>数据保存在本地，并通过阿里云 OSS 跨设备同步。</p>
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
            <span className={`sync-status ${cloudStatus === 'error' ? 'error' : ''}`}><i />{cloudStatus === 'syncing' ? '正在同步 OSS' : cloudStatus === 'synced' ? 'OSS 已同步' : cloudStatus === 'error' ? 'OSS 同步异常' : storageState === 'ready' ? '本地已保存' : storageState === 'loading' ? '正在载入数据' : '本地数据加载失败'}</span>
            <button className="install-button" onClick={() => setSyncPanelOpen((open) => !open)}>
              {syncPanelOpen ? '关闭设置' : 'OSS 同步设置'}
            </button>
          </div>
        </header>

        <div className="content">
          {storageError && <div className="database-error" role="alert">{storageError}</div>}
          {syncPanelOpen && (
            <section className="sync-panel" aria-label="OSS 同步设置">
              <div className="sync-panel-heading">
                <div><h2>跨设备同步</h2><p>同步至 shoudong1 OSS 的 trades.sqlite</p></div>
                {lastCloudSync && <span>上次同步 {lastCloudSync}</span>}
              </div>
              <p className="sync-warning">
                SQLite 数据库公开存储在阿里云 OSS；保存或删除后立即上传，并在页面前台时每 5 秒拉取更新。
                此应用没有后端代理，必须先在 OSS Bucket 中配置公开读取、公开上传和浏览器跨域权限。
                并发编辑可能互相覆盖，请定期导出 SQLite 备份。
              </p>
              {cloudError && <div className="database-error" role="alert">{cloudError}</div>}
              <div className="sync-actions">
                <button className="primary-button" type="button" onClick={() => void runOSSSync('push', true)}>立即同步</button>
              </div>
            </section>
          )}
          {page === 'overview' ? (
            <Overview
              portfolio={portfolio}
              trades={datasetTrades}
              datasets={datasets}
              selectedDatasetId={selectedDatasetId}
              selectedCode={activeCode}
              codes={codes}
              chartTrades={activeTrades}
              prices={activePrices}
              chartStatus={chartStatus}
              chartError={chartError}
              onRetryChart={() => setChartRetry((retry) => retry + 1)}
              onDatasetChange={(id) => {
                setSelectedDatasetId(id)
                setSelectedCode('')
              }}
              onCodeChange={setSelectedCode}
              onNewTrade={(nextSide = 'buy') => {
                if (storageState !== 'ready') return
                setSelectedDatasetId(MANUAL_DATASET_ID)
                setSide(nextSide)
                setPage('entry')
              }}
              onDelete={deleteTrade}
              onDeleteDataset={deleteDataset}
              onExport={exportData}
              onImport={() => importRef.current?.click()}
              onImportCsv={() => csvImportRef.current?.click()}
              storageReady={storageState === 'ready'}
            />
          ) : (
            <EntryPage
              side={side}
              setSide={setSide}
              trades={manualTrades}
              positions={manualPortfolio.positions}
              knownNames={knownNames}
              initialCode={recentCode}
              onSave={addTrade}
              onCancel={() => setPage('overview')}
            />
          )}
        </div>
        <input ref={importRef} className="visually-hidden" type="file" accept=".sqlite,.db,.json,application/vnd.sqlite3,application/json" onChange={(event) => void importData(event.target.files?.[0])} />
        <input ref={csvImportRef} className="visually-hidden" type="file" accept=".csv,text/csv" onChange={(event) => void importCsv(event.target.files?.[0])} />
      </main>
      {notice && <div className="toast" role="status">{notice}</div>}
    </div>
  )
}

function Overview({
  portfolio,
  trades,
  datasets,
  selectedDatasetId,
  selectedCode,
  codes,
  chartTrades,
  prices: chartPrices,
  chartStatus,
  chartError,
  onRetryChart,
  onDatasetChange,
  onCodeChange,
  onNewTrade,
  onDelete,
  onDeleteDataset,
  onExport,
  onImport,
  onImportCsv,
  storageReady
}: {
  portfolio: ReturnType<typeof calculatePortfolio>
  trades: Trade[]
  datasets: TradeDataset[]
  selectedDatasetId: string
  selectedCode: string
  codes: string[]
  chartTrades: Trade[]
  prices: DailyPrice[]
  chartStatus: 'idle' | 'loading' | 'ready' | 'error'
  chartError: string
  onRetryChart: () => void
  onDatasetChange: (id: string) => void
  onCodeChange: (code: string) => void
  onNewTrade: (side?: TradeSide) => void
  onDelete: (trade: Trade) => void | Promise<void>
  onDeleteDataset: (datasetId: string) => void | Promise<void>
  onExport: () => void | Promise<void>
  onImport: () => void
  onImportCsv: () => void
  storageReady: boolean
}) {
  const selectedDataset = datasets.find(
    (dataset) => dataset.id === selectedDatasetId
  )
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

      <section className="dataset-controls" aria-label="交易数据集">
        <label>
          <span>当前数据集</span>
          <select
            value={selectedDatasetId}
            onChange={(event) => onDatasetChange(event.target.value)}
          >
            {datasets.map((dataset) => (
              <option key={dataset.id} value={dataset.id}>{dataset.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span>图表 ETF</span>
          <select
            value={selectedCode}
            onChange={(event) => onCodeChange(event.target.value)}
            disabled={codes.length === 0}
          >
            {codes.length === 0 && <option value="">暂无代码</option>}
            {codes.map((code) => {
              const trade = trades.find((item) => item.code === code)
              return <option key={code} value={code}>{code} {trade?.name ?? ''}</option>
            })}
          </select>
        </label>
        <span className="dataset-trade-count">{trades.length} 条交易记录</span>
      </section>

      <section className="metrics-grid" aria-label="收益概览">
        <MetricCard label="累计已实现盈亏" value={`¥${money(portfolio.totalProfit)}`} note={`${portfolio.closedCount} 次完整交易闭环`} tone={portfolio.totalProfit > 0 ? 'positive' : portfolio.totalProfit < 0 ? 'negative' : 'neutral'} icon="chart" />
        <MetricCard label="总体盈亏率" value={percent(portfolio.totalReturn)} note="已平仓交易 · 按投入金额加权" tone={portfolio.totalReturn > 0 ? 'positive' : portfolio.totalReturn < 0 ? 'negative' : 'neutral'} icon="arrow" />
        <MetricCard label="年化收益率" value={percent(portfolio.annualizedReturn)} note="按投入加权持有天数折算" tone={portfolio.annualizedReturn > 0 ? 'positive' : portfolio.annualizedReturn < 0 ? 'negative' : 'neutral'} icon="spark" />
        <MetricCard label="交易胜率" value={percent(portfolio.winRate)} note={`${portfolio.cycles.filter((cycle) => cycle.profit > 0).length} 盈 / ${portfolio.closedCount} 次已平仓`} tone="neutral" icon="grid" />
      </section>

      <section className="section-block chart-section">
        <div className="section-heading">
          <div>
            <h2>历史价格与交易点位</h2>
            <p>{selectedCode ? `${selectedCode} · 灰色虚线为每日收盘价，均线按交易日计算` : '导入 CSV 或录入交易后显示行情图表'}</p>
          </div>
          {chartStatus === 'loading' && <span className="chart-loading">正在获取公开日线行情…</span>}
        </div>
        {selectedCode && chartPrices.length > 0 ? (
          <PriceChart
            key={`${selectedDatasetId}-${selectedCode}`}
            prices={chartPrices}
            trades={chartTrades}
            cycles={portfolio.cycles}
          />
        ) : (
          <div className="chart-empty">
            {chartStatus === 'loading'
              ? '正在获取历史日线数据…'
              : chartStatus === 'error'
                ? '行情暂时不可用，可检查网络后重新选择数据集或代码'
                : '此数据集暂无交易代码，导入 CSV 或录入手动交易后即可查看'}
          </div>
        )}
        {chartError && (
          <div className="chart-error" role="alert">
            <span>{chartError}</span>
            {chartStatus === 'error' && <button type="button" onClick={onRetryChart}>重试行情</button>}
          </div>
        )}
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
          <div><h2>数据集交易记录</h2><p>每个 CSV 文件独立统计；手动录入单独保存在「手动录入」数据集</p></div>
          <div className="history-actions">
            {selectedDataset?.kind === 'csv' && (
              <button
                className="quiet-button dataset-delete-button"
                type="button"
                onClick={() => onDeleteDataset(selectedDataset.id)}
                disabled={!storageReady}
              >
                <Icon name="trash" size={15} />删除此 CSV 数据集
              </button>
            )}
            <button className="quiet-button" onClick={onImportCsv} disabled={!storageReady}><Icon name="upload" size={15} />导入 CSV</button>
            <button className="quiet-button" onClick={onImport} disabled={!storageReady}><Icon name="upload" size={15} />导入备份</button>
            <button className="quiet-button" onClick={onExport} disabled={!storageReady}><Icon name="download" size={15} />导出 SQLite</button>
            <button className="text-button" onClick={() => onNewTrade('sell')}>录入卖出<Icon name="arrow" size={15} /></button>
          </div>
        </div>
        {latestTrades.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table history-table">
              <thead><tr><th>日期</th><th>方向</th><th>ETF</th><th>成交价</th><th>数量</th><th>持仓</th><th>成本基准</th><th>盈亏</th><th>收益率</th><th>策略</th><th><span className="visually-hidden">操作</span></th></tr></thead>
              <tbody>
                {latestTrades.map((trade) => (
                  <tr key={trade.id}>
                    <td className="date-cell">{trade.date}</td>
                    <td><span className={`side-badge ${trade.side}`}>{trade.side === 'buy' ? '买入' : '卖出'}</span></td>
                    <td><div className="compact-fund"><strong>{trade.name}</strong><small>{trade.code}</small></div></td>
                    <td>¥{priceFormat(trade.price)}</td>
                    <td>{trade.quantity.toLocaleString()} 份</td>
                    <td>{trade.position.toLocaleString()} 份</td>
                    <td>¥{priceFormat(trade.costBasis)}</td>
                    <td className={trade.profit > 0 ? 'positive-text' : trade.profit < 0 ? 'negative-text' : ''}>
                      {trade.profit > 0 ? '+' : ''}¥{money(trade.profit)}
                    </td>
                    <td>{percent(trade.returnRate)}</td>
                    <td className="note-cell" title={trade.strategy || '—'}>{trade.strategy || <span className="muted">—</span>}</td>
                    <td>
                      {selectedDataset?.kind === 'manual' && (
                        <button
                          className="row-delete-button"
                          aria-label={`删除 ${trade.date} ${trade.code} ${trade.side === 'buy' ? '买入' : '卖出'}记录`}
                          title="只删除当前这一条手动交易"
                          onClick={() => onDelete(trade)}
                        >
                          <Icon name="trash" size={15} />删除
                        </button>
                      )}
                    </td>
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

      <footer className="page-footer"><span>盈亏和收益率按成交金额计算，未计入手续费、税费及分红。</span><span>OSS 数据库公开可见，请勿存储敏感内容。</span></footer>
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
  trades,
  positions,
  knownNames,
  initialCode,
  onSave,
  onCancel
}: {
  side: TradeSide
  setSide: (side: TradeSide) => void
  trades: Trade[]
  positions: ReturnType<typeof calculatePortfolio>['positions']
  knownNames: Map<string, string>
  initialCode: string
  onSave: (trade: Trade) => void
  onCancel: () => void
}) {
  const [code, setCode] = useState(initialCode)
  const [name, setName] = useState('')
  const [priceInput, setPriceInput] = useState('')
  const [date, setDate] = useState(today)
  const [strategy, setStrategy] = useState('')
  const [formError, setFormError] = useState('')
  const [lookupState, setLookupState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [lookupMessage, setLookupMessage] = useState('')
  const price = Number(priceInput)
  const quantity = side === 'buy'
    ? Number.isFinite(price) && price > 0
      ? Math.floor((BUY_BUDGET / price) / 100) * 100
      : 0
    : positions.find((position) => position.code === code)?.quantity ?? 0
  const position = positions.find((item) => item.code === code)
  const previewDetails = useMemo(() => {
    if (
      !name ||
      !/^\d{6}$/.test(code) ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !Number.isSafeInteger(quantity) ||
      quantity <= 0
    ) {
      return undefined
    }
    const previewTrade: Trade = {
      id: '__entry-preview__',
      datasetId: MANUAL_DATASET_ID,
      strategy,
      code,
      name,
      side,
      date,
      price,
      quantity,
      position: 0,
      costBasis: 0,
      profit: 0,
      returnRate: 0,
      createdAt: Number.MAX_SAFE_INTEGER
    }
    return calculateTradeDetails([...trades, previewTrade]).find(
      (trade) => trade.id === previewTrade.id
    )
  }, [code, date, name, price, quantity, side, strategy, trades])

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
    setFormError('')
    if (side === 'sell') setPriceInput('')
  }, [side, code])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lookupState !== 'ready' || !name) {
      setFormError(lookupState === 'loading' ? 'ETF 名称仍在查询，请稍后再保存。' : '请先输入有效的 ETF 代码并完成名称查询。')
      return
    }
    if (!Number.isFinite(price) || price <= 0) {
      setFormError('请输入大于 0 的有效成交价。')
      return
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      setFormError(side === 'buy'
        ? '按 ¥10,000 预算和 100 份整手规则计算后，买入数量为 0。'
        : '该代码暂无可卖持仓，请先录入买入记录。')
      return
    }
    if (side === 'sell' && !position) {
      setFormError('该代码暂无可卖持仓，请先录入买入记录。')
      return
    }
    setFormError('')
    onSave({
      id: crypto.randomUUID(),
      datasetId: MANUAL_DATASET_ID,
      strategy: strategy.trim(),
      code,
      name,
      side,
      date,
      price,
      quantity,
      position: 0,
      costBasis: 0,
      profit: 0,
      returnRate: 0,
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
        <div className="entry-tip"><Icon name="spark" size={17} /><span>单笔买入预算固定为 <strong>¥10,000</strong>，数量向下取整到 100 份。</span></div>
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
            <input id="etf-code" autoComplete="off" inputMode="numeric" maxLength={6} placeholder="输入 6 位代码，如 510300" value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '')); setFormError('') }} required />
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
              <div className="number-input-wrap"><span>¥</span><input id="trade-price" type="number" step="0.0001" inputMode="decimal" placeholder="0.0000" value={priceInput} onChange={(event) => { setPriceInput(event.target.value); setFormError('') }} /></div>
            </div>
          </div>

          <div className="quantity-card">
            <div><span className="quantity-label">{side === 'buy' ? '自动计算买入数量' : '自动匹配持仓数量'}</span><small>{side === 'buy' ? '¥10,000 ÷ 成交价，向下取整到 100 份' : '同一代码当前可卖持仓'}</small></div>
            <strong className={quantity > 0 ? '' : 'muted'}>{quantity > 0 ? quantity.toLocaleString() : '—'}<small>份</small></strong>
          </div>

          <div className="entry-derived-grid" aria-label="表格派生字段预览">
            <div><span>持仓</span><strong>{previewDetails?.position.toLocaleString() ?? '—'}</strong></div>
            <div><span>成本基准</span><strong>{previewDetails ? `¥${priceFormat(previewDetails.costBasis)}` : '—'}</strong></div>
            <div><span>盈亏</span><strong className={previewDetails?.profit && previewDetails.profit > 0 ? 'positive-text' : previewDetails?.profit && previewDetails.profit < 0 ? 'negative-text' : ''}>{previewDetails ? `¥${money(previewDetails.profit)}` : '—'}</strong></div>
            <div><span>收益率%</span><strong>{previewDetails ? `${(previewDetails.returnRate * 100).toFixed(2)}%` : '—'}</strong></div>
          </div>

          <label className="field-label" htmlFor="strategy-note">策略 <span className="field-unit">选填</span></label>
          <textarea id="strategy-note" rows={4} maxLength={500} placeholder={side === 'buy' ? '为什么选择现在买入？预期是什么？' : '触发了什么卖出条件？这次复盘有什么收获？'} value={strategy} onChange={(event) => { setStrategy(event.target.value); setFormError('') }} />
          <div className="character-count">{strategy.length} / 500</div>
          {formError && <p className="entry-form-error" role="alert">{formError}</p>}
          <div className="form-actions"><button type="button" className="cancel-button" onClick={onCancel}>取消</button><button type="submit" className={`primary-button submit-button ${side}`}>{side === 'buy' ? '保存买入记录' : '确认卖出并闭环'}<Icon name="arrow" size={16} /></button></div>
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
