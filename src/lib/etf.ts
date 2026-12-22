export type EtfLookupResult = {
  code: string
  name: string
}

export function getEtfSymbol(rawCode: string): string {
  const code = rawCode.trim()
  if (!/^\d{6}$/.test(code)) throw new Error('请输入 6 位 ETF 代码')
  const market = /^[569]/.test(code) ? 'sh' : 'sz'
  return `${market}${code}`
}

export async function lookupEtf(
  rawCode: string,
  signal?: AbortSignal
): Promise<EtfLookupResult> {
  const code = rawCode.trim()
  const symbol = getEtfSymbol(code)
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 8000)
  const abortLookup = () => controller.abort()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener('abort', abortLookup, { once: true })
  let response: Response
  try {
    response = await fetch(`https://qt.gtimg.cn/q=${symbol}`, {
      signal: controller.signal,
      cache: 'no-store'
    })
  } catch (error) {
    if (signal?.aborted) throw error
    if (controller.signal.aborted) {
      throw new Error('ETF 名称查询超时，请检查网络后重试')
    }
    throw new Error('暂时无法查询 ETF，请检查网络后重试')
  } finally {
    window.clearTimeout(timeout)
    signal?.removeEventListener('abort', abortLookup)
  }
  if (!response.ok) {
    throw new Error('暂时无法查询 ETF，请检查网络后重试')
  }

  const body = new TextDecoder('gbk').decode(await response.arrayBuffer())
  const quote = body.match(/="([^"]*)"/)?.[1]
  const fields = quote?.split('~')
  const name = fields?.[1]?.trim()
  const returnedCode = fields?.[2]
  if (!name || returnedCode !== code || name === '未知') {
    throw new Error('没有查到该 ETF，请确认代码后重试')
  }

  return { code, name }
}
