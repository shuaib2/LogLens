import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ParsedLogs } from './logParser'
import { parseLogTextInWorker } from './logParserWorker'

class MockWorker {
  static latest: MockWorker | undefined

  onmessage: ((event: MessageEvent<ParsedLogs>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: (() => void) | null = null
  postedMessage: string | undefined
  terminated = false

  constructor(
    _url: URL,
    _options: WorkerOptions,
  ) {
    MockWorker.latest = this
  }

  postMessage(message: string) {
    this.postedMessage = message
  }

  terminate() {
    this.terminated = true
  }
}

afterEach(() => {
  MockWorker.latest = undefined
  vi.unstubAllGlobals()
})

describe('parseLogTextInWorker', () => {
  it('sends the input to a worker and resolves its parsed result', async () => {
    vi.stubGlobal('Worker', MockWorker)
    const controller = new AbortController()
    const result: ParsedLogs = { entries: [], lineCount: 0, redactedCount: 0 }

    const promise = parseLogTextInWorker('example log', controller.signal)
    const worker = MockWorker.latest

    expect(worker?.postedMessage).toBe('example log')
    worker?.onmessage?.({ data: result } as MessageEvent<ParsedLogs>)

    await expect(promise).resolves.toEqual(result)
    expect(worker?.terminated).toBe(true)
  })

  it('rejects worker errors and terminates the worker', async () => {
    vi.stubGlobal('Worker', MockWorker)
    const controller = new AbortController()

    const promise = parseLogTextInWorker('example log', controller.signal)
    const worker = MockWorker.latest
    const errorEvent = {
      message: 'worker crashed',
      preventDefault: vi.fn(),
    } as unknown as ErrorEvent
    worker?.onerror?.(errorEvent)

    await expect(promise).rejects.toThrow('worker crashed')
    expect(errorEvent.preventDefault).toHaveBeenCalledOnce()
    expect(worker?.terminated).toBe(true)
  })

  it('terminates the worker when the request is cancelled', async () => {
    vi.stubGlobal('Worker', MockWorker)
    const controller = new AbortController()

    const promise = parseLogTextInWorker('example log', controller.signal)
    const worker = MockWorker.latest
    controller.abort()

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(worker?.terminated).toBe(true)
  })
})
