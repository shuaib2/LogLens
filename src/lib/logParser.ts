import type { LogEntry, LogLevel } from '../types/log'

export interface ParsedLogs {
  entries: LogEntry[]
  lineCount: number
  redactedCount: number
}

const timestampAtStart =
  /^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\]?\s*/
const timeAtStart = /^\[?(\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\]?\s*/
const severityAtStart =
  /^(?:\[[^\]]+\]\s*)?\[?(FATAL|PANIC|CRITICAL|ERROR|ERR|WARN(?:ING)?|INFO|DEBUG|TRACE)\]?(?:\s*(?::|\||-)\s*|\s+|$)/i
const metadataPattern =
  /\b(service_name|service|app|application|host|hostname|status|http_status|duration_ms|durationms|duration|latency_ms|region|request_id|requestid|level|severity|lvl|message|msg|timestamp|time)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,;]+))/gi

const secretName =
  '(?:[a-z0-9_-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|secret|password|passwd|token|authorization|private[_-]?key)[a-z0-9_-]*)'
const quotedSecretAssignment = new RegExp(
  `\\b(${secretName}["']?\\s*[:=]\\s*)(["'])(.*?)\\2`,
  'gi',
)
const plainSecretAssignment = new RegExp(
  `\\b(${secretName}["']?\\s*[:=]\\s*)(?!["'])(?:(?:Bearer|Basic)\\s+)?[^\\s,;]+`,
  'gi',
)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function redactSensitiveText(input: string) {
  let value = input
  let redactedCount = 0

  function replace(pattern: RegExp, replacement: string) {
    redactedCount += [...value.matchAll(pattern)].length
    value = value.replace(pattern, replacement)
  }

  replace(
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
    '[REDACTED_PRIVATE_KEY]',
  )
  replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]')
  replace(quotedSecretAssignment, '$1$2[REDACTED_SECRET]$2')
  replace(plainSecretAssignment, '$1[REDACTED_SECRET]')
  replace(
    /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
    'Bearer [REDACTED_TOKEN]',
  )
  replace(
    /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk_(?:live|test)_[A-Za-z0-9]{10,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
    '[REDACTED_TOKEN]',
  )
  replace(
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    '[REDACTED_TOKEN]',
  )

  return { value, redactedCount }
}

function normalizeLevel(value: string | undefined): LogLevel {
  switch (value?.toUpperCase()) {
    case 'FATAL':
    case 'PANIC':
    case 'CRITICAL':
      return 'FATAL'
    case 'ERROR':
    case 'ERR':
      return 'ERROR'
    case 'WARN':
    case 'WARNING':
      return 'WARN'
    case 'INFO':
      return 'INFO'
    case 'DEBUG':
      return 'DEBUG'
    case 'TRACE':
      return 'TRACE'
    default:
      return 'UNKNOWN'
  }
}

function firstValue(record: Record<string, unknown>, keys: string[]) {
  const entries = new Map(
    Object.entries(record).map(([key, value]) => [key.toLowerCase(), value]),
  )
  for (const key of keys) {
    const value = entries.get(key.toLowerCase())
    if (typeof value === 'string' || typeof value === 'number') {
      return String(value)
    }
  }
  return undefined
}

function numericValue(value: string | undefined) {
  if (!value) return undefined
  const match = value.match(/-?\d+(?:\.\d+)?/)
  if (!match) return undefined
  const number = Number(match[0])
  return Number.isFinite(number) ? number : undefined
}

function parseJsonLine(line: string, lineNumber: number): LogEntry | undefined {
  if (!line.trimStart().startsWith('{')) return undefined

  let value: unknown
  try {
    value = JSON.parse(line)
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }

  if (!isRecord(value)) return undefined

  const stack = firstValue(value, ['stack', 'stack_trace', 'stacktrace'])
  const status = numericValue(firstValue(value, ['status', 'status_code', 'http_status']))
  const durationMs = numericValue(
    firstValue(value, ['duration_ms', 'durationms', 'latency_ms', 'duration']),
  )

  return {
    id: `line-${lineNumber}`,
    timestamp: firstValue(value, ['timestamp', '@timestamp', 'time', 'ts']) ?? '',
    level: normalizeLevel(firstValue(value, ['level', 'severity', 'lvl'])),
    message: firstValue(value, ['message', 'msg', 'log']) ?? line,
    service: firstValue(value, ['service_name', 'service', 'app', 'application']),
    host: firstValue(value, ['host', 'hostname']),
    region: firstValue(value, ['region']),
    status,
    durationMs,
    requestId: firstValue(value, ['request_id', 'requestid', 'requestId']),
    stackTrace: stack?.split(/\r?\n/).filter((part) => part.length > 0),
    sourceLine: line,
    lineNumber,
  }
}

function parseTextLine(line: string, lineNumber: number): LogEntry {
  let remaining = line.trim()
  let timestamp = ''

  const datePrefix = remaining.match(timestampAtStart)
  const timePrefix = datePrefix ? undefined : remaining.match(timeAtStart)
  const timeMatch = datePrefix ?? timePrefix
  if (timeMatch) {
    timestamp = timeMatch[1].replace(/,(\d)/g, '.$1')
    remaining = remaining.slice(timeMatch[0].length)
  }

  const severityMatch = remaining.match(severityAtStart)
  if (severityMatch) remaining = remaining.slice(severityMatch[0].length)

  const fields: Record<string, string> = {}
  for (const match of remaining.matchAll(metadataPattern)) {
    const name = match[1].toLowerCase().replace(/[-_]/g, '')
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    fields[name] = value
  }

  const levelField = fields.level ?? fields.severity ?? fields.lvl
  const level = normalizeLevel(severityMatch?.[1] ?? levelField)
  timestamp ||= fields.timestamp ?? fields.time ?? ''
  const cleanedMessage = remaining
    .replace(metadataPattern, '')
    .replace(/^\s*[|,:-]+\s*/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  const message = fields.message ?? fields.msg ?? (cleanedMessage || remaining.trim())

  return {
    id: `line-${lineNumber}`,
    timestamp,
    level,
    message: message || line.trim(),
    service: fields.servicename ?? fields.service ?? fields.app ?? fields.application,
    host: fields.host ?? fields.hostname,
    region: fields.region,
    status: numericValue(fields.status ?? fields.httpstatus),
    durationMs: numericValue(
      fields.durationms ?? fields.duration ?? fields.latencyms,
    ),
    requestId: fields.requestid,
    sourceLine: line.trim(),
    lineNumber,
  }
}

function isStackTraceLine(line: string) {
  return /^\s*(?:at\s+|Caused by:|Suppressed:|\.{3}\s+\d+\s+more\b|Traceback \(most recent call last\):|File\s+["'].+,\s*line\s+\d+)/i.test(
    line,
  )
}

export function parseLogText(input: string): ParsedLogs {
  const redacted = redactSensitiveText(input)
  const lines = redacted.value.split(/\r\n?|\n/)
  const entries: LogEntry[] = []
  let lineCount = 0

  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue
    lineCount += 1

    if (isStackTraceLine(line) && entries.length > 0) {
      const previous = entries[entries.length - 1]
      previous.stackTrace = [...(previous.stackTrace ?? []), line.trim()]
      continue
    }

    const entry = parseJsonLine(line, index + 1) ?? parseTextLine(line, index + 1)
    entries.push(entry)
  }

  return {
    entries,
    lineCount,
    redactedCount: redacted.redactedCount,
  }
}
