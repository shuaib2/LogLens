# LogLens

Make messy logs readable.

LogLens is a free, browser-based workspace for reviewing and sharing application
logs. It is designed to process log data locally, so sensitive information stays
in your browser.

## Project status

LogLens is in early development. The dashboard includes synthetic sample events
and a local paste-and-analyze flow for plain-text and JSON logs. It recognizes
common timestamps and severity labels, retains unrecognized lines, and attaches
stack-trace lines to their preceding event. Parsing and redaction run in a
cancellable Web Worker to keep the interface responsive during larger analyses.

## Development

Requirements: Node.js and npm.

```sh
npm install
npm run dev
```

Run parser tests with `npm test`, lint with `npm run lint`, and create a
production build with `npm run build`.

## Privacy

Pasted logs are processed in the browser and are not uploaded. Common email
addresses, labeled secrets, bearer tokens, JWTs, and private-key blocks are
redacted before results are displayed or exported. Redaction is best-effort;
review the output before sharing and do not rely on it as the only protection
for production secrets.

## Technology

- React
- TypeScript
- Vite
- Web Workers
- Vitest
