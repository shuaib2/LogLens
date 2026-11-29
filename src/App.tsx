import './App.css'

function App() {
  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="wordmark" href="/" aria-label="LogLens home">
          <span className="wordmark-icon" aria-hidden="true">
            L
          </span>
          LogLens
        </a>
        <span className="privacy-label">
          <span className="privacy-dot" aria-hidden="true" />
          Private by design
        </span>
      </header>

      <section className="workspace" aria-labelledby="page-title">
        <p className="eyebrow">YOUR LOG WORKSPACE</p>
        <h1 id="page-title">Make messy logs readable.</h1>
        <p className="intro">
          Review, understand, and share application logs without sending them
          anywhere.
        </p>

        <div className="log-panel">
          <label htmlFor="log-input">Paste your logs</label>
          <textarea
            id="log-input"
            placeholder="Paste log output here..."
            spellCheck={false}
          />
          <p className="panel-note">
            Log analysis is coming soon. This development scaffold does not
            upload or process log data.
          </p>
        </div>
      </section>
    </main>
  )
}

export default App
