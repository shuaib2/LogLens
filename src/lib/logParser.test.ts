import { describe, expect, it } from 'vitest'
import { parseLogText } from './logParser'

describe('parseLogText', () => {
  it('parses timestamps, severity, and key-value fields from plain text', () => {
    const result = parseLogText(
      '2026-11-29T14:17:58.455Z WARN upstream retry service=api host=api-01 status=502 duration_ms=48 region=fra request_id=req-1',
    )

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]).toMatchObject({
      timestamp: '2026-11-29T14:17:58.455Z',
      level: 'WARN',
      message: 'upstream retry',
      service: 'api',
      host: 'api-01',
      status: 502,
      durationMs: 48,
      region: 'fra',
      requestId: 'req-1',
    })
  })

  it('parses structured JSON log records', () => {
    const result = parseLogText(
      '{"timestamp":"2026-11-29T14:17:58Z","level":"error","message":"origin unavailable","service":"gateway","status":503}',
    )

    expect(result.entries[0]).toMatchObject({
      timestamp: '2026-11-29T14:17:58Z',
      level: 'ERROR',
      message: 'origin unavailable',
      service: 'gateway',
      status: 503,
    })
  })

  it('parses timestamp and severity key-value records', () => {
    const result = parseLogText(
      'timestamp=2026-11-29T14:17:58Z level=error message="permission denied" service=auth',
    )

    expect(result.entries[0]).toMatchObject({
      timestamp: '2026-11-29T14:17:58Z',
      level: 'ERROR',
      message: 'permission denied',
      service: 'auth',
    })
  })

  it('retains unknown lines and attaches stack frames to the preceding event', () => {
    const result = parseLogText(
      'unexpected upstream response\n    at fetchOrigin (src/network.ts:42:9)\nCaused by: socket closed',
    )

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]).toMatchObject({
      level: 'UNKNOWN',
      message: 'unexpected upstream response',
      stackTrace: [
        'at fetchOrigin (src/network.ts:42:9)',
        'Caused by: socket closed',
      ],
    })
    expect(result.lineCount).toBe(3)
  })

  it('redacts email addresses and labeled secrets before returning entries', () => {
    const result = parseLogText(
      '2026-11-29T14:17:58Z ERROR login failed for alex@example.com access_token=secret-value Authorization: Bearer bearer-value',
    )
    const serialized = JSON.stringify(result.entries)

    expect(result.redactedCount).toBe(3)
    expect(serialized).toContain('[REDACTED_EMAIL]')
    expect(serialized).toContain('[REDACTED_SECRET]')
    expect(serialized).not.toContain('alex@example.com')
    expect(serialized).not.toContain('secret-value')
    expect(serialized).not.toContain('bearer-value')
  })

  it('redacts quoted JSON secrets and JWT-shaped tokens', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signed-signature-value'
    const result = parseLogText(
      `{"timestamp":"2026-11-29T14:17:58Z","level":"error","message":"contact pat@example.com with ${jwt}","api_key":"quoted secret value","authorization":"Bearer top-secret-bearer"}`,
    )
    const serialized = JSON.stringify(result.entries)

    expect(result.redactedCount).toBe(4)
    expect(serialized).toContain('[REDACTED_EMAIL]')
    expect(serialized).toContain('[REDACTED_SECRET]')
    expect(serialized).toContain('[REDACTED_TOKEN]')
    expect(serialized).not.toContain('quoted secret value')
    expect(serialized).not.toContain('top-secret-bearer')
    expect(serialized).not.toContain(jwt)
  })

  it('redacts multi-line private key blocks', () => {
    const result = parseLogText(
      '-----BEGIN PRIVATE KEY-----\nprivate-key-material\n-----END PRIVATE KEY-----',
    )

    expect(result.redactedCount).toBe(1)
    expect(JSON.stringify(result.entries)).toContain('[REDACTED_PRIVATE_KEY]')
    expect(JSON.stringify(result.entries)).not.toContain('private-key-material')
  })

  it('keeps malformed JSON as a readable unknown log line', () => {
    const result = parseLogText('{"level":"error",')

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]).toMatchObject({
      level: 'UNKNOWN',
      message: '{"level":"error",',
    })
  })

  it('ignores blank lines without losing the source line number', () => {
    const result = parseLogText('\n\nnot a structured log\n')

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]).toMatchObject({
      level: 'UNKNOWN',
      lineNumber: 3,
    })
    expect(result.lineCount).toBe(1)
  })
})
