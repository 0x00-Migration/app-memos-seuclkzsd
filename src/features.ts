// Routes of the features this app adds to Memos (README, "新功能"), under /acde/.
import type { IncomingMessage, ServerResponse } from 'node:http'

export interface Ctx {
  state: () => string
  dataDir: string
}

export async function handleFeature(_req: IncomingMessage, _res: ServerResponse, _url: URL, _ctx: Ctx): Promise<boolean> {
  return false
}
