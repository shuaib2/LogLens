import {
  Activity,
  AlertCircle,
  ArrowDownToLine,
  Bell,
  Braces,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Database,
  FileText,
  Filter,
  Globe,
  Hash,
  Layers,
  LoaderCircle,
  LockKeyhole,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react'
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { demoLogs } from './data/demoLogs'
import { parseLogTextInWorker } from './lib/logParserWorker'
import type { LogEntry, LogLevel } from './types/log'
import './App.css'

type QueryMode = 'search' | 'logs'
type Grouping = 'None' | 'Severity' | 'Service'

const fieldGroups = [
  {
    title: 'CORE FIELDS',
    fields: [
      { name: '_msg', kind: 'text' },
      { name: 'level', kind: 'text' },
      { name: '_time', kind: 'date' },
    ],
  },
  {
    title: 'CONTEXT FIELDS',
    fields: [
      { name: 'service_name', kind: 'text' },
      { name: 'host', kind: 'text' },
    ],
  },
  {
    title: 'FILTERABLE FIELDS',
    fields: [
      { name: 'duration_ms', kind: 'number' },
      { name: 'region', kind: 'text' },
      { name: 'status', kind: 'number' },
      { name: 'request_id', kind: 'text' },
    ],
  },
  {
    title: 'SYSTEM FIELDS',
    fields: [
      { name: '_stream', kind: 'text' },
      { name: '_stream_id', kind: 'text' },
    ],
  },
]

const logFields: Record<string, (log: LogEntry) => string> = {
  _msg: (log) => log.message,
  _time: (log) => log.timestamp,
  _stream: (log) => log.service ?? '',
  _stream_id: (log) => log.requestId ?? '',
  duration_ms: (log) => (log.durationMs === undefined ? '' : String(log.durationMs)),
  host: (log) => log.host ?? '',
  level: (log) => log.level,
  region: (log) => log.region ?? '',
  request_id: (log) => log.requestId ?? '',
  service_name: (log) => log.service ?? '',
  status: (log) => (log.status === undefined ? '' : String(log.status)),
}

const severityOrder: Record<LogLevel, number> = {
  FATAL: 0,
  ERROR: 1,
  WARN: 2,
  INFO: 3,
  DEBUG: 4,
  TRACE: 5,
  UNKNOWN: 6,
}

function fieldIcon(kind: string) {
  if (kind === 'date') return CalendarDays
  if (kind === 'number') return Hash
  return Terminal
}

function getFieldValue(log: LogEntry, field: string) {
  return logFields[field]?.(log) ?? ''
}

function getFieldQuery(field: string, logs: LogEntry[]) {
  const queryField =
    field === '_stream' ? 'service_name' : field === '_stream_id' ? 'request_id' : field
  const value = logs.map((log) => getFieldValue(log, field)).find(Boolean)
  if (!value) return ''
  return ['level', 'duration_ms', 'status'].includes(field)
    ? `${queryField}=${value}`
    : `${queryField}:${value}`
}

function getHistogram(logs: LogEntry[]) {
  const bucketCount = 36
  const defaultWindow = 3 * 60 * 60 * 1000
  const times = logs
    .map((log) => Date.parse(log.timestamp))
    .filter((time) => Number.isFinite(time))
  const counts = Array.from({ length: bucketCount }, () => 0)

  if (times.length === 0) {
    return { counts, labels: ['—', '—', '—', '—', '—'], granularity: '5m' }
  }

  const { earliest, end } = times.reduce(
    (range, time) => ({
      earliest: Math.min(range.earliest, time),
      end: Math.max(range.end, time),
    }),
    { earliest: Number.POSITIVE_INFINITY, end: Number.NEGATIVE_INFINITY },
  )
  const start = Math.min(earliest, end - defaultWindow)
  const span = Math.max(end - start, 1)
  const bucketSize = span / bucketCount
  for (const time of times) {
    const bucket = Math.min(
      bucketCount - 1,
      Math.max(0, Math.floor((time - start) / bucketSize)),
    )
    counts[bucket] += 1
  }

  const labels = [0, 0.25, 0.5, 0.75, 1].map((position) =>
    new Date(start + span * position).toISOString().slice(11, 16),
  )
  const minutesPerBucket = Math.round(bucketSize / 60000)
  const granularity =
    minutesPerBucket >= 60 && minutesPerBucket % 60 === 0
      ? `${minutesPerBucket / 60}h`
      : `${minutesPerBucket}m`

  return { counts, labels, granularity }
}

function matchesField(log: LogEntry, field: string, operator: string, expected: string) {
  const actual = getFieldValue(log, field)
  if (!actual) return false

  if (['>', '>=', '<', '<='].includes(operator)) {
    const actualNumber = Number(actual)
    const expectedNumber = Number(expected)
    if (Number.isNaN(actualNumber) || Number.isNaN(expectedNumber)) return false
    if (operator === '>') return actualNumber > expectedNumber
    if (operator === '>=') return actualNumber >= expectedNumber
    if (operator === '<') return actualNumber < expectedNumber
    return actualNumber <= expectedNumber
  }

  if (operator === '=') return actual.toLowerCase() === expected.toLowerCase()
  return actual.toLowerCase().includes(expected.toLowerCase())
}

function matchesQuery(log: LogEntry, query: string, mode: QueryMode) {
  const value = query.trim()
  if (!value) return true

  if (mode === 'search') {
    const fieldFilter = value.match(/^([a-z_]+)\s*(>=|<=|=|:|>|<)\s*["']?(.+?)["']?$/i)
    if (fieldFilter && logFields[fieldFilter[1].toLowerCase()]) {
      return matchesField(
        log,
        fieldFilter[1].toLowerCase(),
        fieldFilter[2],
        fieldFilter[3].trim(),
      )
    }

    const words = value.toLowerCase().split(/\s+/)
    const searchable = Object.values(logFields)
      .map((getValue) => getValue(log).toLowerCase())
      .join(' ')
    return words.every((word) => searchable.includes(word))
  }

  const levelFilter = value.match(/\b(?:level|lvl|severity)\s*=\s*["']?([a-z]+)["']?/i)
  if (levelFilter && log.level.toLowerCase() !== levelFilter[1].toLowerCase()) {
    return false
  }

  const textFilter = value.match(/\|=\s*["']([^"']+)["']/i)
  if (textFilter) {
    const searchable = [log.message, log.host, log.service, log.region]
      .join(' ')
      .toLowerCase()
    if (!searchable.includes(textFilter[1].toLowerCase())) return false
  }

  const remainingQuery = value
    .replace(/\b(?:level|lvl|severity)\s*=\s*["']?[a-z]+["']?/i, '')
    .replace(/\|=\s*["'][^"']+["']/i, '')
    .trim()

  if (!remainingQuery) return true
  const searchable = Object.values(logFields)
    .map((getValue) => getValue(log).toLowerCase())
    .join(' ')
  return remainingQuery
    .replace(/["'|]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .every((word) => searchable.includes(word))
}

function levelClass(level: LogLevel) {
  return `level-badge level-${level.toLowerCase()}`
}

function formatTimestamp(timestamp: string) {
  return timestamp ? timestamp.replace('T', ' ').replace('Z', '') : '—'
}

function downloadCsv(logs: LogEntry[], dataSource: 'sample' | 'pasted') {
  const columns = [
    'timestamp',
    'level',
    'message',
    'service',
    'duration_ms',
    'host',
    'status',
    'region',
    'request_id',
  ]
  const rows = logs.map((log) => [
    log.timestamp,
    log.level,
    log.message,
    log.service ?? '',
    log.durationMs ?? '',
    log.host ?? '',
    log.status ?? '',
    log.region ?? '',
    log.requestId ?? '',
  ])
  const csv = [columns, ...rows]
    .map((row) =>
      row
        .map((value) => {
          const text = String(value ?? '')
          const safeText = /^[\t\r ]*[=+\-@]/.test(text) ? `'${text}` : text
          return `"${safeText.replace(/"/g, '""')}"`
        })
        .join(','),
    )
    .join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `loglens-${dataSource}-logs.csv`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function App() {
  const [query, setQuery] = useState('level=ERROR')
  const [appliedQuery, setAppliedQuery] = useState('level=ERROR')
  const [logs, setLogs] = useState<LogEntry[]>(demoLogs)
  const [dataSource, setDataSource] = useState<'sample' | 'pasted'>('sample')
  const [pasteDialogOpen, setPasteDialogOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [parseError, setParseError] = useState('')
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [parsedLineCount, setParsedLineCount] = useState(0)
  const [redactedCount, setRedactedCount] = useState(0)
  const [queryMode, setQueryMode] = useState<QueryMode>('search')
  const [fieldSearch, setFieldSearch] = useState('')
  const [resultSearch, setResultSearch] = useState('')
  const [grouping, setGrouping] = useState<Grouping>('None')
  const [expandedLog, setExpandedLog] = useState<string | null>(null)
  const [fieldsVisible, setFieldsVisible] = useState(true)
  const parseAbortController = useRef<AbortController | null>(null)

  const closePasteDialog = useCallback(() => {
    parseAbortController.current?.abort()
    parseAbortController.current = null
    setIsAnalyzing(false)
    setPasteDialogOpen(false)
    setPasteText('')
    setParseError('')
  }, [])

  useEffect(() => {
    if (!pasteDialogOpen) return

    function handleEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      closePasteDialog()
    }

    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [closePasteDialog, pasteDialogOpen])

  const filteredLogs = useMemo(() => {
    const queryResults = logs.filter((log) =>
      matchesQuery(log, appliedQuery, queryMode),
    )
    const resultTerm = resultSearch.trim().toLowerCase()
    if (!resultTerm) return queryResults
    return queryResults.filter((log) =>
      Object.values(logFields)
        .map((getValue) => getValue(log).toLowerCase())
        .join(' ')
        .includes(resultTerm),
    )
  }, [appliedQuery, logs, queryMode, resultSearch])

  const groupedLogs = useMemo(() => {
    if (grouping === 'None') return [{ name: '', logs: filteredLogs }]

    const groups = new Map<string, LogEntry[]>()
    for (const log of filteredLogs) {
      const name =
        grouping === 'Severity' ? log.level : log.service ?? 'Unknown service'
      const existing = groups.get(name) ?? []
      existing.push(log)
      groups.set(name, existing)
    }

    return [...groups.entries()]
      .sort(([left], [right]) =>
        grouping === 'Severity'
          ? severityOrder[left as LogLevel] - severityOrder[right as LogLevel]
          : left.localeCompare(right),
      )
      .map(([name, logs]) => ({ name, logs }))
  }, [filteredLogs, grouping])

  const histogram = useMemo(() => getHistogram(filteredLogs), [filteredLogs])
  const histogramMaximum = Math.max(1, ...histogram.counts)

  const visibleFieldGroups = fieldGroups
    .map((group) => ({
      ...group,
      fields: group.fields.filter((field) =>
        field.name.toLowerCase().includes(fieldSearch.toLowerCase()),
      ),
    }))
    .filter((group) => group.fields.length > 0)

  async function analyzePastedLogs(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isAnalyzing || !pasteText.trim()) return

    const controller = new AbortController()
    parseAbortController.current = controller
    setIsAnalyzing(true)
    setParseError('')

    try {
      const parsed = await parseLogTextInWorker(pasteText, controller.signal)
      if (parsed.entries.length === 0) {
        setParseError('Paste at least one non-empty log line to analyze.')
        return
      }

      setLogs(parsed.entries)
      setDataSource('pasted')
      setParsedLineCount(parsed.lineCount)
      setRedactedCount(parsed.redactedCount)
      setQuery('')
      setAppliedQuery('')
      setQueryMode('search')
      setResultSearch('')
      setGrouping('None')
      setExpandedLog(null)
      closePasteDialog()
    } catch (error) {
      if (controller.signal.aborted) return
      const message =
        error instanceof Error ? error.message : 'Unexpected analysis error.'
      setParseError(`Could not analyze logs: ${message}`)
    } finally {
      if (parseAbortController.current === controller) {
        parseAbortController.current = null
        setIsAnalyzing(false)
      }
    }
  }

  function restoreSampleData() {
    setLogs(demoLogs)
    setDataSource('sample')
    setParsedLineCount(0)
    setRedactedCount(0)
    setQuery('level=ERROR')
    setAppliedQuery('level=ERROR')
    setResultSearch('')
    setGrouping('None')
    setExpandedLog(null)
  }

  function runQuery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAppliedQuery(query)
    setExpandedLog(null)
  }

  function applyFieldQuery(value: string) {
    if (!value) return
    setQuery(value)
    setAppliedQuery(value)
    setQueryMode('search')
    setExpandedLog(null)
  }

  return (
    <>
    <div className="app-shell">
      <aside className="icon-rail" aria-label="Primary navigation">
        <a className="rail-brand" href="#workspace" aria-label="LogLens home">
          <span className="brand-glyph">L</span>
        </a>
        <nav className="rail-nav">
          <a className="rail-link" href="#query" aria-label="Search">
            <Search size={17} />
          </a>
          <a className="rail-link active" href="#results" aria-label="Logs">
            <Activity size={17} />
          </a>
          <button className="rail-link" type="button" disabled title="Alerts coming soon">
            <Bell size={17} />
            <span className="sr-only">Alerts coming soon</span>
          </button>
          <button className="rail-link" type="button" disabled title="Saved views coming soon">
            <Layers size={17} />
            <span className="sr-only">Saved views coming soon</span>
          </button>
        </nav>
        <div className="rail-bottom">
          <button className="rail-link" type="button" disabled title="Settings coming soon">
            <Settings size={17} />
            <span className="sr-only">Settings coming soon</span>
          </button>
          <div className="rail-avatar" aria-label="LogLens demo workspace">
            LL
          </div>
        </div>
      </aside>

      {fieldsVisible && (
        <aside className="fields-panel" aria-label="Log fields">
          <div className="fields-heading">
            <h2>Fields</h2>
            <span className="field-total">{fieldGroups.reduce((total, group) => total + group.fields.length, 0)}</span>
            <button
              className="icon-button panel-toggle"
              type="button"
              onClick={() => setFieldsVisible(false)}
              aria-label="Hide fields panel"
              title="Hide fields"
            >
              <PanelLeftClose size={15} />
            </button>
          </div>
          <label className="field-search">
            <Search size={13} />
            <input
              type="search"
              value={fieldSearch}
              onChange={(event) => setFieldSearch(event.target.value)}
              placeholder="Search fields..."
              aria-label="Search log fields"
            />
          </label>

          <div className="fields-scroll">
            {visibleFieldGroups.map((group) => (
              <section className="field-group" key={group.title}>
                <h3>{group.title}</h3>
                {group.title === 'CORE FIELDS' && (
                  <p className="field-description">
                    Primary timestamp, message, and severity fields for reading logs quickly.
                  </p>
                )}
                {group.title === 'CONTEXT FIELDS' && (
                  <p className="field-description">
                    Operational details such as service, host, and region.
                  </p>
                )}
                {group.fields.map((field) => {
                  const FieldIcon = fieldIcon(field.kind)
                  const uniqueValues = new Set(
                    logs.map((log) => getFieldValue(log, field.name)).filter(Boolean),
                  ).size
                  return (
                    <button
                      className="field-row"
                      key={field.name}
                      type="button"
                      title={`Filter by ${field.name}`}
                      onClick={() =>
                        applyFieldQuery(getFieldQuery(field.name, logs))
                      }
                    >
                      <FieldIcon size={13} className={`field-icon field-${field.kind}`} />
                      <span>{field.name}</span>
                      <span className="field-count">{uniqueValues}</span>
                    </button>
                  )
                })}
              </section>
            ))}
            {visibleFieldGroups.length === 0 && (
              <p className="fields-empty">No fields match “{fieldSearch}”.</p>
            )}
          </div>
          <div className="fields-footer">
            <span className="field-footer-dot" />
            Click a field to filter
          </div>
        </aside>
      )}

      <main className="main-panel" id="workspace">
        <header className="global-bar">
          {!fieldsVisible && (
            <button
              className="icon-button show-fields"
              type="button"
              onClick={() => setFieldsVisible(true)}
              aria-label="Show fields panel"
              title="Show fields"
            >
              <PanelLeftOpen size={15} />
            </button>
          )}
          <div className="breadcrumbs">
            <span className="workspace-name">Demo workspace</span>
            <ChevronDown size={13} className="breadcrumb-chevron" />
            <span className="breadcrumb-divider">/</span>
            <span className="project-name">Edge services</span>
            <ChevronDown size={13} className="breadcrumb-chevron" />
          </div>
          <div className="global-actions">
            <span className="dataset-chip">
              <Database size={12} />
              {dataSource === 'sample' ? 'Sample dataset' : 'Pasted logs'}
            </span>
            <span className="top-divider" />
            <span className="local-chip">
              <span className="local-dot" />
              Local only
            </span>
            <span className="top-divider" />
            <span className="top-time">
              <Clock3 size={13} />
              {dataSource === 'sample' ? 'Last 3h' : 'Full log range'}
              <ChevronDown size={12} />
            </span>
            <span className="icon-button top-help" title="Privacy-first demo">
              <ShieldCheck size={15} />
            </span>
          </div>
        </header>

        <div className="query-workspace" id="query">
          <div className="query-toolbar">
            <div className="query-tabs" role="tablist" aria-label="Query mode">
              <button
                className={`query-tab ${queryMode === 'search' ? 'selected' : ''}`}
                type="button"
                role="tab"
                aria-selected={queryMode === 'search'}
                onClick={() => setQueryMode('search')}
              >
                <Search size={14} />
                Search
              </button>
              <button
                className={`query-tab ${queryMode === 'logs' ? 'selected' : ''}`}
                type="button"
                role="tab"
                aria-selected={queryMode === 'logs'}
                onClick={() => setQueryMode('logs')}
              >
                <Braces size={14} />
                LogsQL
              </button>
              <button className="query-tab muted-tab" type="button" disabled title="Assistant coming soon">
                <Sparkles size={13} />
                Assistant
                <span className="soon-label">SOON</span>
              </button>
            </div>
            <span className="query-source">
              Source <strong>{dataSource === 'sample' ? 'edge-gateway' : 'local paste'}</strong>
            </span>
            <span className="query-toolbar-spacer" />
            <button
              className="paste-button"
              type="button"
              onClick={() => {
                setParseError('')
                setPasteDialogOpen(true)
              }}
            >
              <FileText size={14} />
              Paste logs
            </button>
            <button className="quiet-button" type="button" disabled title="Saved queries coming soon">
              <Layers size={14} />
              Saved queries
              <ChevronDown size={12} />
            </button>
          </div>

          <form className="query-form" onSubmit={runQuery}>
            <div className="query-mode-icon">
              {queryMode === 'search' ? <Search size={15} /> : <Braces size={15} />}
            </div>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="Log query"
              placeholder={
                queryMode === 'search'
                  ? 'Search messages or use field:value'
                  : 'level="ERROR" |= "timeout"'
              }
              spellCheck={false}
            />
            {query && (
              <button
                className="clear-query"
                type="button"
                onClick={() => {
                  setQuery('')
                  setAppliedQuery('')
                }}
                aria-label="Clear query"
                title="Clear query"
              >
                <X size={14} />
              </button>
            )}
            <button className="run-button" type="submit">
              <Play size={13} fill="currentColor" />
              Run
              <kbd>↵</kbd>
            </button>
          </form>
        </div>

        <div className="main-scroll">
          <section className="histogram-panel" aria-labelledby="histogram-title">
            <div className="panel-title-row">
              <div className="panel-title">
                <ChevronDown size={14} className="collapse-chevron" />
                <h2 id="histogram-title">Event volume</h2>
                <span className="panel-meta">{histogram.granularity} buckets</span>
              </div>
              <div className="chart-controls">
                <span className="chart-legend">
                  <span className="legend-dot" />
                  Events
                </span>
                <span className="chart-divider" />
                <span className="chart-granularity">{histogram.granularity}</span>
                <button className="icon-button chart-menu" type="button" disabled title="Chart settings coming soon">
                  <Filter size={14} />
                </button>
              </div>
            </div>
            <div
              className="histogram"
              role="img"
              aria-label={`${dataSource === 'sample' ? 'Sample' : 'Pasted'} event volume`}
            >
              <div className="chart-y-labels">
                <span>{histogramMaximum}</span>
                <span>{Math.ceil(histogramMaximum / 2)}</span>
                <span>0</span>
              </div>
              <div className="chart-plot">
                <div className="chart-gridline grid-top" />
                <div className="chart-gridline grid-middle" />
                <div className="chart-gridline grid-bottom" />
                <div className="chart-bars">
                  {histogram.counts.map((count, index) => (
                    <div className="chart-bar-slot" key={`${index}-${count}`}>
                      <span
                        className="chart-bar"
                        style={{
                          height: `${(count / histogramMaximum) * 100}%`,
                          opacity: count === 0 ? 0.18 : undefined,
                        }}
                        title={`${count} events`}
                      />
                    </div>
                  ))}
                </div>
                <div className="chart-x-labels">
                  {histogram.labels.map((label, index) => (
                    <span key={`${label}-${index}`}>{label}</span>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="results-panel" id="results" aria-label="Log results">
            <div className="results-heading">
              <div className="results-summary">
                <span className="results-count">{filteredLogs.length}</span>
                <span>events</span>
                <span className="summary-separator">·</span>
                <span className="result-sample-label">
                  {dataSource === 'sample'
                    ? 'sample data'
                    : `${parsedLineCount} lines · ${redactedCount} redactions`}
                </span>
                {dataSource === 'pasted' && (
                  <button
                    className="restore-sample-button"
                    type="button"
                    onClick={restoreSampleData}
                  >
                    Use sample
                  </button>
                )}
              </div>
              <div className="results-controls">
                <label className="group-control">
                  <span>Group by:</span>
                  <select
                    value={grouping}
                    onChange={(event) => setGrouping(event.target.value as Grouping)}
                    aria-label="Group logs by"
                  >
                    <option value="None">No grouping</option>
                    <option value="Severity">Severity</option>
                    <option value="Service">Service</option>
                  </select>
                  <ChevronDown size={12} />
                </label>
                <span className="top-divider" />
                <button
                  className="icon-button export-button"
                  type="button"
                  onClick={() => downloadCsv(filteredLogs, dataSource)}
                  title="Download redacted results as CSV"
                  aria-label="Download redacted results as CSV"
                >
                  <ArrowDownToLine size={15} />
                </button>
              </div>
            </div>

            <div className="table-toolbar">
              <div className="table-summary">
                <span className="sample-status">
                  <span className="status-pulse" />
                  {dataSource === 'sample' ? 'Sample' : 'Pasted'}
                </span>
                <span className="toolbar-separator">/</span>
                <span>{filteredLogs.length} rows</span>
              </div>
              <div className="table-actions">
                <span className="timezone-control">UTC</span>
                <button className="page-size-control" type="button" disabled title="Rows per page">
                  50 <ChevronDown size={12} />
                </button>
                <span className="pagination">
                  <button className="icon-button" type="button" disabled aria-label="Previous page">
                    <ChevronLeft size={14} />
                  </button>
                  <span>1 / 1</span>
                  <button className="icon-button" type="button" disabled aria-label="Next page">
                    <ChevronRight size={14} />
                  </button>
                </span>
                <label className="table-search">
                  <Search size={13} />
                  <input
                    type="search"
                    value={resultSearch}
                    onChange={(event) => setResultSearch(event.target.value)}
                    placeholder="Search results..."
                    aria-label="Search within results"
                  />
                  {resultSearch && (
                    <button
                      type="button"
                      className="table-search-clear"
                      onClick={() => setResultSearch('')}
                      aria-label="Clear result search"
                    >
                      <X size={12} />
                    </button>
                  )}
                </label>
              </div>
            </div>

            <div className="table-scroll">
              <table className="log-table">
                <thead>
                  <tr>
                    <th className="expand-column" aria-label="Expand row" />
                    <th className="time-column">
                      <span>_time</span>
                      <span className="sort-indicator">↓</span>
                    </th>
                    <th className="level-column">
                      <span className="header-dot" />
                      level
                    </th>
                    <th className="message-column">_msg</th>
                    <th className="service-column">service_name</th>
                    <th className="duration-column">duration_ms</th>
                    <th className="host-column">host</th>
                    <th className="status-column">status</th>
                    <th className="region-column">region</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLogs.length === 0 && (
                    <tr>
                      <td className="empty-results" colSpan={9}>
                        <Search size={17} />
                        <span>No events match this query.</span>
                        <button
                          type="button"
                          onClick={() => {
                            setQuery('')
                            setAppliedQuery('')
                            setResultSearch('')
                          }}
                        >
                          Clear filters
                        </button>
                      </td>
                    </tr>
                  )}
                  {groupedLogs.map((group) => (
                    <Fragment key={group.name || 'all-events'}>
                      {group.name && (
                        <tr className="group-row" key={`group-${group.name}`}>
                          <td colSpan={9}>
                            <span className={`group-dot ${group.name.toLowerCase()}`} />
                            <span>{group.name}</span>
                            <span className="group-count">{group.logs.length} events</span>
                          </td>
                        </tr>
                      )}
                      {group.logs.map((log) => (
                        <Fragment key={log.id}>
                          <tr
                            className={`log-row ${expandedLog === log.id ? 'row-expanded' : ''}`}
                          >
                            <td className="expand-column">
                              <button
                                className={`row-expander ${expandedLog === log.id ? 'is-open' : ''}`}
                                type="button"
                                onClick={() =>
                                  setExpandedLog(expandedLog === log.id ? null : log.id)
                                }
                                aria-label={`${expandedLog === log.id ? 'Collapse' : 'Expand'} log ${log.id}`}
                                aria-expanded={expandedLog === log.id}
                              >
                                <ChevronRight size={13} />
                              </button>
                            </td>
                            <td className="time-column mono-cell">
                              {formatTimestamp(log.timestamp)}
                            </td>
                            <td className="level-column">
                              <span className={levelClass(log.level)}>{log.level}</span>
                            </td>
                            <td className="message-column message-cell" title={log.message}>
                              {log.message}
                            </td>
                            <td className="service-column mono-cell">{log.service ?? '—'}</td>
                            <td className="duration-column mono-cell">{log.durationMs ?? '—'}</td>
                            <td className="host-column mono-cell">{log.host ?? '—'}</td>
                            <td className="status-column">
                              {log.status === undefined ? (
                                '—'
                              ) : (
                                <span className={`status-pill status-${Math.floor(log.status / 100)}xx`}>
                                  {log.status}
                                </span>
                              )}
                            </td>
                            <td className="region-column region-cell">
                              {log.region ? (
                                <>
                                  <Globe size={12} />
                                  {log.region}
                                </>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                          {expandedLog === log.id && (
                            <tr className="detail-row">
                              <td />
                              <td colSpan={8}>
                                <div className="detail-content">
                                  <div className="detail-primary">
                                    <div className="detail-heading">
                                      <AlertCircle size={14} />
                                      <span>Event details</span>
                                      <code>{log.requestId ?? '—'}</code>
                                    </div>
                                    <p>{log.message}</p>
                                    {log.sourceLine && (
                                      <p className="source-line">
                                        Line {log.lineNumber}: {log.sourceLine}
                                      </p>
                                    )}
                                    {log.stackTrace && (
                                      <pre className="stack-trace">
                                        {log.stackTrace.join('\n')}
                                      </pre>
                                    )}
                                  </div>
                                  <dl className="detail-metadata">
                                    <div>
                                      <dt>Service</dt>
                                      <dd>{log.service ?? '—'}</dd>
                                    </div>
                                    <div>
                                      <dt>Host</dt>
                                      <dd>{log.host ?? '—'}</dd>
                                    </div>
                                    <div>
                                      <dt>Region</dt>
                                      <dd>{log.region ?? '—'}</dd>
                                    </div>
                                    <div>
                                      <dt>Duration</dt>
                                      <dd>{log.durationMs === undefined ? '—' : `${log.durationMs} ms`}</dd>
                                    </div>
                                  </dl>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="results-footer">
              <span>
                Showing <strong>{filteredLogs.length}</strong> of{' '}
                <strong>{logs.length}</strong>{' '}
                {dataSource === 'sample' ? 'sample events' : 'parsed events'}
              </span>
              <span className="footer-privacy">
                <LockKeyhole size={12} />
                Data stays in this browser
              </span>
            </footer>
          </section>
        </div>
      </main>
    </div>
    {pasteDialogOpen &&
      createPortal(
        <div
          className="paste-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closePasteDialog()
          }}
        >
          <section
            className="paste-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="paste-dialog-title"
            aria-busy={isAnalyzing}
          >
            <header className="paste-dialog-header">
              <div className="paste-dialog-heading">
                <span className="paste-dialog-icon">
                  <FileText size={17} />
                </span>
                <div>
                  <h2 id="paste-dialog-title">Analyze pasted logs</h2>
                  <p>Parse and inspect logs locally in this browser.</p>
                </div>
              </div>
              <button
                className="icon-button"
                type="button"
                onClick={closePasteDialog}
                aria-label="Close paste logs dialog"
              >
                <X size={16} />
              </button>
            </header>
            <form className="paste-form" onSubmit={analyzePastedLogs}>
              <label htmlFor="paste-log-input">Log input</label>
              <textarea
                id="paste-log-input"
                autoFocus
                value={pasteText}
                onChange={(event) => {
                  setPasteText(event.target.value)
                  setParseError('')
                }}
                disabled={isAnalyzing}
                placeholder={'Paste plain-text or JSON logs here…\n\n2026-11-29T14:17:58Z ERROR upstream request failed'}
                spellCheck={false}
                aria-describedby="paste-privacy-note"
              />
              {parseError && (
                <p className="paste-error" role="alert">
                  {parseError}
                </p>
              )}
              {isAnalyzing && (
                <p className="analysis-status" role="status">
                  Analyzing locally in the background…
                </p>
              )}
              <div className="paste-dialog-meta">
                <span>
                  {pasteText.split(/\r\n?|\n/).filter((line) => line.trim()).length} non-empty lines
                </span>
                <span className="paste-privacy" id="paste-privacy-note">
                  <LockKeyhole size={12} />
                  Never uploaded
                </span>
              </div>
              <p className="redaction-disclaimer">
                Common emails and labeled secrets are masked before results appear.
                Redaction is best-effort; review output before sharing.
              </p>
              <footer className="paste-dialog-actions">
                <button className="cancel-button" type="button" onClick={closePasteDialog}>
                  Cancel
                </button>
                <button
                  className="run-button analyze-button"
                  type="submit"
                  disabled={!pasteText.trim() || isAnalyzing}
                >
                  {isAnalyzing ? (
                    <LoaderCircle size={13} className="analysis-spinner" />
                  ) : (
                    <Play size={13} fill="currentColor" />
                  )}
                  {isAnalyzing ? 'Analyzing…' : 'Analyze logs'}
                </button>
              </footer>
            </form>
          </section>
        </div>,
        document.body,
      )}
    </>
  )
}

export default App
