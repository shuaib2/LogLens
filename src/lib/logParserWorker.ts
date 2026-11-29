import type { ParsedLogs } from './logParser'

function createAbortError() {
  const error = new Error('Log analysis was cancelled.')
  error.name = 'AbortError'
  return error
}

export function parseLogTextInWorker(
  input: string,
  signal: AbortSignal,
): Promise<ParsedLogs> {
  return new Promise((resolvePromise, rejectPromise) => {
    if (signal.aborted) {
      rejectPromise(createAbortError())
      return
    }

    const worker = new Worker(
      new URL('../workers/logParser.worker.ts', import.meta.url),
      { type: 'module' },
    )
    let settled = false

    function cleanup() {
      signal.removeEventListener('abort', handleAbort)
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
    }

    function resolve(result: ParsedLogs) {
      if (settled) return
      settled = true
      cleanup()
      resolvePromise(result)
    }

    function reject(error: Error) {
      if (settled) return
      settled = true
      cleanup()
      rejectPromise(error)
    }

    function handleAbort() {
      reject(createAbortError())
    }

    worker.onmessage = (event: MessageEvent<ParsedLogs>) => resolve(event.data)
    worker.onerror = (event) => {
      event.preventDefault()
      reject(new Error(event.message || 'The background log analysis failed.'))
    }
    worker.onmessageerror = () => {
      reject(new Error('The background analysis returned unreadable data.'))
    }

    signal.addEventListener('abort', handleAbort, { once: true })
    try {
      worker.postMessage(input)
    } catch (error) {
      reject(
        error instanceof Error
          ? error
          : new Error('Could not send logs to the background analyzer.'),
      )
    }
  })
}
