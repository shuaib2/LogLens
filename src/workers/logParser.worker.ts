import { parseLogText } from '../lib/logParser'
import type { ParsedLogs } from '../lib/logParser'

declare const self: {
  onmessage: ((event: MessageEvent<string>) => void) | null
  postMessage: (message: ParsedLogs) => void
}

self.onmessage = (event) => {
  self.postMessage(parseLogText(event.data))
}
