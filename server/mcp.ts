import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { z } from "zod"
import type { ValidationIssue } from "../shared/document.js"
import { dashboardJsonSchema } from "../shared/schema.js"
import {
  DashboardServiceError,
  type CreatedDashboard,
  type DashboardService,
  type DashboardView,
} from "./dashboard-service.js"
import type { RateLimitDecision } from "./rate-limit.js"

const MAX_BODY_BYTES = 1_000_000

const MCP_CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers":
    "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version",
} as const

const size = z.enum(["small", "medium", "wide", "full"])

const widgetInput = z.object({
  id: z.string().optional(),
  type: z.string(),
  w: z.number().optional(),
  h: z.number().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  size: size.optional(),
  settings: z.unknown().optional(),
})

const createDashboardInput = z.object({
  title: z.string().optional(),
  widgets: z.array(widgetInput),
})

const patchOperation = z.discriminatedUnion("op", [
  z.object({ op: z.literal("setTitle"), title: z.string() }),
  z.object({
    op: z.literal("add"),
    widget: widgetInput,
    position: z.enum(["top", "bottom"]).optional(),
    afterWidgetId: z.string().optional(),
  }),
  z.object({
    op: z.literal("update"),
    id: z.string(),
    settings: z.unknown().optional(),
    w: z.number().optional(),
    h: z.number().optional(),
    size: size.optional(),
  }),
  z.object({ op: z.literal("remove"), id: z.string() }),
  z.object({
    op: z.literal("move"),
    id: z.string(),
    x: z.number().optional(),
    y: z.number().optional(),
    position: z.enum(["top", "bottom"]).optional(),
    afterWidgetId: z.string().optional(),
  }),
  z.object({ op: z.literal("reorder"), ids: z.array(z.string()) }),
])

const getDashboardInput = z.object({
  id: z.string(),
  manageToken: z.string().optional(),
})

const patchDashboardInput = z.object({
  id: z.string(),
  manageToken: z.string(),
  operations: z.array(patchOperation).min(1),
})

const deleteDashboardInput = z.object({
  id: z.string(),
  manageToken: z.string(),
})

function toolResult(summary: string, value: object): CallToolResult {
  const structuredContent = value as Record<string, unknown>
  return {
    content: [{ type: "text", text: `${summary}\n${JSON.stringify(structuredContent)}` }],
    structuredContent,
  }
}

function toolError(
  code: string,
  error: string,
  extra?: { issues?: ValidationIssue[]; retryAfter?: number },
): CallToolResult {
  const body: Record<string, unknown> = { code, error }
  if (extra?.issues !== undefined) body.issues = extra.issues
  if (extra?.retryAfter !== undefined) body.retryAfter = extra.retryAfter
  if (code === "VALIDATION_ERROR") body.schemaUri = "dashboardy://schema"
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(body) }],
    structuredContent: body,
  }
}

function fromCaught(error: unknown): CallToolResult {
  if (error instanceof DashboardServiceError) {
    return toolError(
      error.code,
      error.message,
      error.issues === undefined ? undefined : { issues: error.issues },
    )
  }
  return toolError("INTERNAL_ERROR", "The server could not complete the request.")
}

async function run(work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work()
  } catch (error) {
    return fromCaught(error)
  }
}

function createdSummary(created: CreatedDashboard): string {
  return [
    `Created ${created.title}.`,
    `publicUrl ${created.publicUrl} is read-only.`,
    `editUrl ${created.editUrl} allows browser editing.`,
    "manageToken is required for patch_dashboard and delete_dashboard.",
    "The dashboard expires in 7 days.",
  ].join(" ")
}

function viewPayload(view: DashboardView): Record<string, unknown> {
  return {
    id: view.id,
    title: view.title,
    editable: view.editable,
    expiresAt: view.expiresAt,
    publicUrl: view.publicUrl,
    document: view.document,
  }
}

function buildServer(
  request: Request,
  deps: {
    service: DashboardService
    resolveOrigin: (request: Request) => string
    checkCreateRateLimit: (request: Request) => RateLimitDecision
  },
): McpServer {
  const server = new McpServer(
    { name: "dashboardy", version: "0.1.0" },
    {
      instructions:
        "Create a dashboard with create_dashboard. publicUrl is read-only. editUrl edits the dashboard in a browser. manageToken is required for patch_dashboard and delete_dashboard. Agent dashboards expire in 7 days. Omit widget coordinates; the server packs a 12-column layout.",
    },
  )
  const origin = () => deps.resolveOrigin(request)

  server.registerTool(
    "list_widget_types",
    {
      title: "List widget types",
      description:
        "List the widgets an agent can place, with size constraints, semantic sizes (small, medium, wide, full), and a minimal example of each.",
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const widgets = dashboardJsonSchema().widgets
      return toolResult("Agents can place text, image-gallery, and video widgets.", {
        widgets,
      })
    },
  )

  server.registerTool(
    "create_dashboard",
    {
      title: "Create dashboard",
      description:
        "Create a public dashboard that expires in 7 days. Omit x and y; the server packs widgets on a 12-column grid. Keep manageToken for later edits.",
      inputSchema: createDashboardInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) =>
      run(async () => {
        const decision = deps.checkCreateRateLimit(request)
        if (!decision.ok) {
          return toolError(
            "RATE_LIMITED",
            "Too many dashboards were created from this address.",
            { retryAfter: decision.retryAfter },
          )
        }
        const created = await deps.service.createAgentDashboard(args, origin())
        return toolResult(createdSummary(created), {
          id: created.id,
          title: created.title,
          publicUrl: created.publicUrl,
          editUrl: created.editUrl,
          manageToken: created.manageToken,
          expiresAt: created.expiresAt,
          document: created.document,
        })
      }),
  )

  server.registerTool(
    "get_dashboard",
    {
      title: "Get dashboard",
      description:
        "Read a dashboard, including widget ids and coordinates. Pass manageToken to see whether this caller can edit it.",
      inputSchema: getDashboardInput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      run(async () => {
        const view = await deps.service.getDashboard(
          args.id,
          args.manageToken ?? null,
          origin(),
        )
        const editable = view.editable ? "editable" : "read-only"
        return toolResult(`Dashboard ${view.title} is ${editable}.`, viewPayload(view))
      }),
  )

  server.registerTool(
    "patch_dashboard",
    {
      title: "Patch dashboard",
      description:
        "Apply setTitle, add, update, remove, move, or reorder operations atomically. Requires the manageToken from create_dashboard.",
      inputSchema: patchDashboardInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) =>
      run(async () => {
        const view = await deps.service.patchDashboard(
          args.id,
          args.manageToken,
          args.operations,
          origin(),
        )
        return toolResult(`Updated ${view.title}.`, {
          id: view.id,
          title: view.title,
          publicUrl: view.publicUrl,
          expiresAt: view.expiresAt,
          document: view.document,
        })
      }),
  )

  server.registerTool(
    "delete_dashboard",
    {
      title: "Delete dashboard",
      description:
        "Delete a dashboard. Requires the manageToken returned by create_dashboard.",
      inputSchema: deleteDashboardInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      run(async () => {
        const deleted = await deps.service.deleteDashboard(args.id, args.manageToken)
        return toolResult(`Deleted dashboard ${deleted.id}.`, {
          ok: true,
          id: deleted.id,
        })
      }),
  )

  server.registerResource(
    "schema",
    "dashboardy://schema",
    {
      title: "Dashboardy schema",
      description:
        "Live JSON Schema for dashboard create and patch payloads, including the widget catalog.",
      mimeType: "application/json",
    },
    async () => ({
      contents: [
        {
          uri: "dashboardy://schema",
          mimeType: "application/json",
          text: JSON.stringify(dashboardJsonSchema()),
        },
      ],
    }),
  )

  return server
}

function methodNotAllowed(): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null,
    }),
    {
      status: 405,
      headers: {
        ...MCP_CORS,
        allow: "POST, OPTIONS",
        "content-type": "application/json",
      },
    },
  )
}

function withMcpCors(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [key, value] of Object.entries(MCP_CORS)) headers.set(key, value)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export function createMcpHandler(deps: {
  service: DashboardService
  resolveOrigin: (request: Request) => string
  checkCreateRateLimit: (request: Request) => RateLimitDecision
}): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: MCP_CORS })
    }
    if (request.method !== "POST") return methodNotAllowed()
    // A stateless transport serves one request. Build both per call so nothing
    // is remembered between requests.
    const server = buildServer(request, deps)
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: MAX_BODY_BYTES,
    })
    await server.connect(transport)
    try {
      return withMcpCors(await transport.handleRequest(request))
    } finally {
      await server.close().catch(() => undefined)
    }
  }
}
