# LogLens

Make messy logs readable.

LogLens is a free, browser-based workspace for reviewing and sharing application
logs. It is designed to process log data locally, so sensitive information stays
in your browser.

## Project status

LogLens is in early development. The initial project setup is in place; log
parsing, grouping, redaction, and sharing features are planned next.

## Development

Requirements: Node.js and npm.

```sh
npm install
npm run dev
```

Create a production build with `npm run build`.

## Privacy

LogLens is being built around local processing. Do not paste production secrets
into the current development scaffold.

## Technology

- React
- TypeScript
- Vite
