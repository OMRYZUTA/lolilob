# Contributing

Thanks for helping improve Lolilob. Small, focused changes are easiest to review.

## Before you start

- Check existing issues and pull requests before opening a duplicate.
- For a large change, open an issue first so its direction can be discussed.
- Do not include credentials, private conversation, personal data or unrelated history in a change.
- Keep photo and model attribution intact. New assets need a clear license and source.

## Development

Use Node.js 22 or newer.

```sh
npm install
npm run dev:server
npm run dev
```

The Vite client and local websocket server use separate terminals. For the production build, run `npm run build` and `npm start`.

## Checks

Run these before opening a pull request:

```sh
npm run typecheck
npm test
npx playwright test --project=chromium
npx playwright test --project=webkit
```

Add a focused test when changing behavior. E2E tests should exercise a real browser journey and use only disposable local data.

## Pull requests

Describe the user-visible behavior, why it changes, and how you checked it. Include screenshots for visual changes. Keep each pull request focused and update documentation when behavior or setup changes. Be kind and constructive; participation follows the [Code of Conduct](CODE_OF_CONDUCT.md).
