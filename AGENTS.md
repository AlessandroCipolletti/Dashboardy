# Agents working in this repository

Dashboardy is a grid dashboard with a Node API, Vite frontend, and Filevora for files. There is no login; editing uses a manage token. This file is for changing Dashboardy itself.

## Commands

From the repository root, with pnpm and Node `>=22.13` (local checks) and Docker for the dev stack:

```bash
pnpm install
pnpm run ci
pnpm run verify
pnpm dev
```

`pnpm run ci` typechecks, lints, checks formatting, runs knip, and checks circular imports. It does not run tests. Husky **pre-commit** runs `pnpm run ci`. GitHub Actions runs the same script on push and pull request to `main`.

`pnpm run verify` runs `pnpm run ci` and `pnpm test`. Run verify before opening a pull request.

`pnpm dev` is `docker compose up --build`. See `README.md` and `../LOCAL_DEV_PORTS.md` for ports.

Production Railway helpers:

```bash
pnpm run deploy
pnpm wake
pnpm hibernate
pnpm dns
```

See `docs/deployment-railway.md` and `scripts/deploy/railway.mjs`.

## Git and collaboration

- Direct pushes to `main` are for the repository owner only. Other contributors use pull requests.
- On GitHub, protect `main`: require a pull request before merge and restrict who can push (owner only).

## Safety

- Never log `FILEVORA_SIGNING_SECRET`, Gemini keys, or manage tokens.
- Do not commit `.env` or `.env.prod`.
