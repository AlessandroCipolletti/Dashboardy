import { dashboardJsonSchema } from "../shared/schema.js"
import { preflight, withCors } from "./cors.js"
import { resolvePublicOrigin } from "./dashboard-service.js"

function llmsText(origin: string): string {
  const schema = dashboardJsonSchema()
  const examples = Object.values(schema.widgets).map((widget) => widget.example)
  const widgetSections = Object.entries(schema.widgets)
    .map(([id, widget]) =>
      [
        `### ${id}`,
        "",
        widget.description,
        "",
        "```json",
        JSON.stringify(widget.example, null, 2),
        "```",
      ].join("\n"),
    )
    .join("\n\n")
  const createBody = { title: "Launch", widgets: examples }
  const patchBody = {
    operations: [
      { op: "setTitle", title: "Launch week" },
      {
        op: "add",
        widget: { type: "text", settings: { text: "Notes" } },
        position: "bottom",
      },
      { op: "update", id: "w-1", settings: { text: "Updated notes" } },
      { op: "move", id: "w-1", position: "top" },
      { op: "remove", id: "w-2" },
      { op: "reorder", ids: ["w-1"] },
    ],
  }
  return [
    "# Dashboardy",
    "",
    "Dashboardy is a responsive grid dashboard for people and for AI agents. Send one JSON document. The server packs widgets on a 12-column grid when you omit x and y, and the same document reflows on phones and desktops. Dashboards created through this API or through MCP stay online for 7 days and are then deleted. Dashboards created in the browser do not expire.",
    "",
    "Keep the manageToken that comes back from create. publicUrl is the read-only link. editUrl opens the same dashboard in the browser for the owner. Follow-up edits through REST or MCP send that manageToken. It is not stored in the dashboard JSON.",
    "",
    "## MCP",
    "",
    `Remote MCP endpoint: ${origin}/mcp`,
    "",
    "Tools: list_widget_types, create_dashboard, get_dashboard, patch_dashboard, delete_dashboard.",
    "",
    "Resource: dashboardy://schema",
    "",
    "## REST",
    "",
    `Schema: ${origin}/api/v1/schema`,
    `Create (agent, expires in 7 days): POST ${origin}/api/v1/dashboards`,
    `List: GET ${origin}/api/v1/dashboards`,
    `Read: GET ${origin}/api/v1/dashboards/{id}`,
    `Replace: PUT ${origin}/api/v1/dashboards/{id} with the same JSON as create, or with the object returned by GET`,
    `Patch: PATCH ${origin}/api/v1/dashboards/{id}`,
    `Delete: DELETE ${origin}/api/v1/dashboards/{id}`,
    "",
    "Send the manage token as `Authorization: Bearer <manageToken>` or `X-Manage-Token`. A read may also pass `?token=`. Writes without a token return 401. A wrong token returns 403. An expired dashboard returns 410 until it is deleted.",
    "",
    "Validation errors return `{ error, code, issues, schemaUrl }`. `issues[].path` points at the field to fix. Widget types for agents are text, image-gallery, and video. Sizes are small, medium, wide, and full. Omit x and y unless you need a specific free cell.",
    "",
    "## Widgets",
    "",
    widgetSections,
    "",
    "## Create example",
    "",
    "```json",
    JSON.stringify(createBody, null, 2),
    "```",
    "",
    "## PATCH example",
    "",
    "Operations run in order and roll back together when one of them fails. `add` places a widget at the bottom, at the top, or after another widget. `update` replaces settings or size. `move` uses x and y, position, or afterWidgetId. `reorder` packs the 12-column grid in the given order and appends any id you leave out.",
    "",
    "```json",
    JSON.stringify(patchBody, null, 2),
    "```",
    "",
  ].join("\n")
}

export function createDiscoveryHandler(env: NodeJS.ProcessEnv) {
  const schema = JSON.stringify(dashboardJsonSchema())
  return async (request: Request): Promise<Response> => {
    const pathname = new URL(request.url).pathname
    if (request.method === "OPTIONS") return preflight()
    if (pathname === "/api/v1/schema" && request.method === "GET") {
      return withCors(
        new Response(schema, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=300",
          },
        }),
      )
    }
    if (pathname === "/llms.txt" && request.method === "GET") {
      return withCors(
        new Response(llmsText(resolvePublicOrigin(request, env)), {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        }),
      )
    }
    return withCors(
      new Response(
        JSON.stringify({ error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" }),
        {
          status: 405,
          headers: { "content-type": "application/json; charset=utf-8" },
        },
      ),
    )
  }
}
