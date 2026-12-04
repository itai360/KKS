# Working in this repository

## Git
- Work directly on `main`: commit there and push to `origin main` (production deploys from `main`). No feature
  branches unless asked.
- Never rebase or force-push; bring in someone else's branch with a merge commit.
- Before committing: `npm run typecheck`, `npm run build`, and `npx vitest run`.
