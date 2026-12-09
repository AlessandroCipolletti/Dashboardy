# Dashboardy

A responsive grid dashboard for people and for AI agents. There is no login. Anyone with a dashboard id can view it. Editing needs the manage token returned when the dashboard was created, or the browser that created it in the workspace.

`/` is the public landing page. `/app` lists every live dashboard, newest first. `/app/d/:id` is read-only. `/app/d/:id?token=...` is the owner view and saves edits. A token in the address bar is not stored in the browser. Dashboards created through the API or MCP expire after 7 days. Dashboards created in the workspace do not expire.

## Requirements

- Docker, with Compose v2
- Node.js 22.13 or later and pnpm 10, for `pnpm test` and `pnpm run ci` on the host
- The [Filevora](https://github.com/AlessandroCipolletti/Filevora) repo checked out next to this one, at `../Filevora`

Local work runs in Docker. The stack is Vite, a Node API, a Filevora worker, PostgreSQL, Redis, and MinIO. Production is one public Node service that serves the built site and the API, plus a private worker, with Postgres, Redis, and an S3 bucket. See [Railway](docs/deployment-railway.md).

## Local start

Build the Filevora package once on the host. `pnpm run ci` typechecks against it.

```bash
cd ../Filevora
pnpm install
pnpm --filter filevora build
cd ../Dashboardy
cp .env.example .env
```

Edit `.env` and replace `FILEVORA_GEMINI_API_KEY` with a key from Google AI Studio. The placeholder lets the API start, and image processing still runs, but descriptions and semantic search fail until the key is real. Replace `FILEVORA_SIGNING_SECRET` with a random string of at least 16 characters if this stack is shared.

```bash
pnpm dev
```

`pnpm dev` is `docker compose up --build`. Open `http://127.0.0.1:5173`.

| Port             | What it is                                                             |
| ---------------- | ---------------------------------------------------------------------- |
| `127.0.0.1:5173` | Vite. It proxies `/api`, `/mcp`, and `/llms.txt` to the Node API.      |
| `127.0.0.1:8080` | Node API. Dashboards are `/api/v1/dashboards`. Files are `/api/files`. |
| `127.0.0.1:9000` | MinIO S3. `FILES_S3_ENDPOINT` is `http://localhost:9000`.              |
| `127.0.0.1:9001` | MinIO console                                                          |

The browser sends each image part to the API. Filevora writes the bytes to MinIO. The API and the worker call S3 at `http://localhost:9000`, and those containers forward their own `127.0.0.1:9000` to the MinIO service. When a session also returns a signed part URL, the browser uploads to that URL instead. Signed URLs use the same `localhost:9000` address, so port 9000 on the host has to be free before `pnpm dev`.

`pnpm dev:down` stops the containers and keeps the database, Redis, and MinIO volumes.

Dashboardy owns one PostgreSQL database. Dashboards live in the `dashboards` table. Filevora uses that same database (`DATABASE_URL` and `FILEVORA_DATABASE_URL`), Redis (`REDIS_URL`), and S3/MinIO for object bytes. Asset metadata lives in `filevora_*` tables. The gallery stores a Filevora asset id and shows `/api/files/public/{assetId}/optimized`.

The server decides whether an image gets a description: `FILEVORA_DESCRIBE_ASSETS=true` asks for one on every new asset, and the worker creates and saves it with the Gemini key. The browser never requests it. The progress feed reports processing first and then the description, and the settings form shows "describing" until the description is done. The image is usable as soon as processing ends, and a failed description does not remove it. After you change `.env`, run `docker compose up -d` so the containers pick up the new values. `docker compose restart` does not reload it.

A one-shot `migrate` container creates the Filevora tables before the API and worker start. Both of those run with `FILEVORA_AUTO_MIGRATE=false`. The API creates the `dashboards` table on the first dashboard request.

The API listens on port 8080 inside the stack, or on `PORT` when that variable is set. `pnpm build` writes the site to `dist/`. `pnpm build:server` compiles the API to `dist/server/server/index.js`, started with `node dist/server/server/index.js`. That process serves `dist/` when `index.html` is present. The dev stack runs the API through `tsx`, and Vite serves the site.

## Scripts

| Script              | What it does                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| `pnpm dev`          | Builds and starts the Docker Compose stack                                                           |
| `pnpm dev:down`     | Stops the stack and keeps the data volumes                                                           |
| `pnpm test`         | Layout and routing tests. No Docker                                                                  |
| `pnpm test:local`   | One Compose run against Postgres, Redis, and MinIO: layout, upload, and health                       |
| `pnpm typecheck`    | `tsc --noEmit`                                                                                       |
| `pnpm lint`         | ESLint                                                                                               |
| `pnpm format`       | Rewrites files with Prettier                                                                         |
| `pnpm format:check` | Checks Prettier without rewriting                                                                    |
| `pnpm knip`         | Unused files and exports                                                                             |
| `pnpm circular`     | Circular dependencies with madge                                                                     |
| `pnpm ci`           | Typecheck, lint, format:check, knip, circular, and `pnpm test`, in order                             |
| `pnpm build`        | Production build of the static app, with the `APP_BASE_PATH` prefix                                  |
| `pnpm build:server` | Compiles the API to `dist/server/`                                                                   |
| `pnpm deploy`       | Provision and deploy the Railway stack. See [docs/deployment-railway.md](docs/deployment-railway.md) |
| `pnpm wake`         | Restore one replica of the web service and the worker                                                |
| `pnpm hibernate`    | Stop web and worker. Postgres, Redis, and the bucket stay                                            |
| `pnpm dns`          | Print the CNAME and `_railway-verify` TXT records                                                    |

`ci` also runs on its own in two places:

- before a push, through the Husky hook `.husky/pre-push`
- on GitHub, on every push to the `main` branch (`.github/workflows/ci.yml`)

GitHub checks out Filevora, builds it, and links it beside this repo before `pnpm install`. `pnpm test:local` stays on your machine, where Docker is already the local stack.

## Agent API

`POST /api/v1/dashboards` creates a dashboard and returns `publicUrl`, `editUrl`, and `manageToken`. `GET /api/v1/dashboards` lists live dashboards, newest first. `GET`, `PUT`, `PATCH`, and `DELETE` use `/api/v1/dashboards/:id`. Writes need the manage token in `Authorization: Bearer`, `X-Manage-Token`, or, for GET only, `?token=`. `GET /api/v1/schema` is the JSON Schema. `GET /llms.txt` is the agent guide. `GET /api/health` returns `{ "ok": true }`.

Omit `x` and `y`. The server packs a 12-column layout. A later `PATCH` can set a title, add, update, remove, move, or reorder widgets.

The workspace creates dashboards with `POST /api/app/dashboards`. That route is for the browser and does not send CORS headers.

## MCP

A remote MCP client connects to `/mcp` over Streamable HTTP. The server is stateless. Tools: `list_widget_types`, `create_dashboard`, `get_dashboard`, `patch_dashboard`, `delete_dashboard`. The resource `dashboardy://schema` is the same JSON Schema. A client config looks like this, with the origin of the running site:

```json
{
  "mcpServers": {
    "dashboardy": { "url": "https://dashboardy.example.com/mcp" }
  }
}
```

## Widgets

Agents can use `text` (plain text), `image-gallery`, and `video`. A gallery slide is either a remote `http` or `https` URL, stored and shown as-is, or a Filevora `assetId` from an upload in the workspace. A video slide is an `http` or `https` URL, including YouTube. One document reflows on a narrow screen without overwriting the saved positions.

## Railway

`pnpm deploy`, `pnpm wake`, `pnpm hibernate`, and `pnpm dns` talk to Railway. Secrets stay in `.env.prod`, which is not committed. Setup, DNS, and cost controls are in [docs/deployment-railway.md](docs/deployment-railway.md).

## Grid

The page is an invisible grid with an even number of columns. An iPhone Pro Max shows four in portrait and eight in landscape; an iPad mini shows six and eight; a 9.7″ iPad shows eight in portrait. Larger iPads and desktops follow the same proportion. Cell count and cell size live in `src/grid/metrics.ts`.

The page has 12px of padding below 768px and 24px above it. Cells are 12px apart. Corner radius is about 14% of the side, so the proportions stay the same on every screen.

Cells stay transparent. During a drag or a resize they turn gray over 250ms. If the pointer rests for two seconds on an empty cell, that cell shows a plus and opens the widget menu. On touch, a press of about 350ms on an empty area opens the same menu.

This demo has six widgets, all in grayscale. Compact has only four fixed sizes. Wide runs from 3 columns up to the full row, and from 2 to 5 rows. Free and Square can grow up to the screen: the maximum width is the number of columns in the row, and the maximum height is the number of rows that fit on one screen. Horizontal stays wider than it is tall, and Vertical stays taller than it is wide. Packing no longer closes the gaps: each widget stays in the cell where it is dropped, even when empty rows sit around it. If the screen has fewer columns, widgets that do not fit wrap in reading order, from the top left, without rewriting the saved positions. A widget with no legal size on that grid — for example a banner at least ten columns wide, opened on a phone — is not drawn, and the widgets after it take the space. It stays in the document: on a large enough screen it returns to where it was. Moves start together and can cross. Below the last widget there is at most one empty screen. During a drag the page does not scroll and does not grow.

A widget’s inner padding equals the grid gap. The padding background is the page background; the body uses the gray of its type. The outer shadow is short and built from several layers.

With a mouse, a drag starts at once from the widget body, which lifts slightly. If the pointer rests for half a second in the padding, the curved bottom corners and the delete button appear. Resize snaps to the allowed sizes and, on release, the widget keeps the size already shown. If the new footprint covers other widgets, those move to the right or onto the row below.

On touch, a press of about 350ms in the center drags, a press on the bottom edge resizes, and a press on the top edge shows the controls.
