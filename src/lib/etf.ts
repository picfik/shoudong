export type EtfLookupResult = {
  code: string
  name: string
}

export async function lookupEtf(
  rawCode: string,
  signal?: AbortSignal
): Promise<EtfLookupResult> {
  const code = rawCode.trim()
  if (!/^\d{6}$/.test(code)) {
    throw new Error('请输入 6 位 ETF 代码')
  }

  const market = /^[569]/.test(code) ? 'sh' : 'sz'
  const symbol = `${market}${code}`
  const response = await fetch(`https://qt.gtimg.cn/q=${symbol}`, { signal })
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
