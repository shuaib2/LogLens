export type LogLevel =
  | 'FATAL'
  | 'ERROR'
  | 'WARN'
  | 'INFO'
  | 'DEBUG'
  | 'TRACE'
  | 'UNKNOWN'

export interface LogEntry {
  id: string
  timestamp: string
  level: LogLevel
  message: string
  durationMs?: number
  host?: string
  service?: string
  status?: number
  region?: string
  requestId?: string
  stackTrace?: string[]
  sourceLine?: string
  lineNumber?: number
}
