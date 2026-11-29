# LogLens

Make messy logs readable.

LogLens is a free, browser-based workspace for reviewing and sharing application
logs. It is designed to process log data locally, so sensitive information stays
in your browser.

## Project status

LogLens is in early development. The current dashboard uses synthetic sample
events to demonstrate searching, grouping, event details, and CSV export. It
does not yet accept or analyze pasted application logs.

Log parsing, stack-trace handling, and sensitive-data redaction are planned
before real log input is enabled.

## Development

Requirements: Node.js and npm.

```sh
npm install
npm run dev
```

Create a production build with `npm run build`.

## Privacy

LogLens is being built around local processing. The current dashboard operates
on bundled demo data only; do not use it to inspect production logs yet.

## Technology

- React
- TypeScript
- Vite
