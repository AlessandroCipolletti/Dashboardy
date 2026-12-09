import {
  validateCreateInput,
  validateDocument,
  type DashboardDocument,
  type ValidationIssue,
} from "../shared/document.js"
import { applyPatchOperations } from "../shared/patch.js"
import { autoLayoutWidgets } from "../shared/pack.js"
import {
  generateDashboardId,
  generateManageToken,
  hashManageToken,
  verifyManageToken,
  type DashboardRecord,
  type DashboardSource,
  type DashboardStore,
  type DashboardSummary,
} from "./dashboard-store.js"

export const AGENT_DASHBOARD_TTL_MS = 7 * 24 * 60 * 60 * 1000

export class DashboardServiceError extends Error {
  readonly status: number
  readonly code: string
  readonly issues?: ValidationIssue[]

  constructor(status: number, code: string, message: string, issues?: ValidationIssue[]) {
    super(message)
    this.name = "DashboardServiceError"
    this.status = status
    this.code = code
    if (issues !== undefined) this.issues = issues
  }
}

export type CreatedDashboard = {
  id: string
  title: string
  source: DashboardSource
  publicUrl: string
  editUrl: string
  manageToken: string
  expiresAt: number | null
  document: DashboardDocument
}

export type DashboardView = {
  id: string
  title: string
  source: DashboardSource
  createdAt: number
  updatedAt: number
  expiresAt: number | null
  editable: boolean
  publicUrl: string
  document: DashboardDocument
}

export type DashboardListItem = DashboardSummary & { publicUrl: string }

export function resolvePublicOrigin(request: Request, env: NodeJS.ProcessEnv): string {
  const configured = configuredOrigin(env.PUBLIC_BASE_URL ?? "")
  if (configured !== null) return configured
  const forwarded = forwardedOrigin(request)
  if (forwarded !== null) return forwarded
  return new URL(request.url).origin
}

export function publicUrl(origin: string, id: string): string {
  return `${origin}/app/d/${encodeURIComponent(id)}`
}

export function editUrl(origin: string, id: string, manageToken: string): string {
  return `${publicUrl(origin, id)}?token=${encodeURIComponent(manageToken)}`
}

function firstHop(value: string | null): string {
  if (!value) return ""
  return value.split(",")[0]?.trim() ?? ""
}

function configuredOrigin(value: string): string | null {
  const trimmed = value.trim()
  if (trimmed === "") return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    if (url.username !== "" || url.password !== "" || url.hostname === "") return null
    const path = url.pathname.replace(/\/+$/, "")
    return `${url.origin}${path === "/" ? "" : path}`
  } catch {
    return null
  }
}

function unsafeHost(host: string): boolean {
  for (let index = 0; index < host.length; index += 1) {
    const code = host.charCodeAt(index)
    if (code <= 0x20 || "/?#\\@".includes(host[index] ?? "")) return true
  }
  return false
}

function isHost(host: string): boolean {
  if (host === "" || unsafeHost(host)) return false
  try {
    const url = new URL(`http://${host}`)
    return (
      url.hostname !== "" &&
      url.username === "" &&
      (url.pathname === "" || url.pathname === "/") &&
      url.search === "" &&
      url.hash === ""
    )
  } catch {
    return false
  }
}

function forwardedOrigin(request: Request): string | null {
  const host =
    firstHop(request.headers.get("x-forwarded-host")) ||
    request.headers.get("host")?.trim() ||
    ""
  if (!isHost(host)) return null
  const forwarded = firstHop(request.headers.get("x-forwarded-proto")).replace(/:$/, "")
  const requestProto = new URL(request.url).protocol.replace(/:$/, "")
  const proto = forwarded === "http" || forwarded === "https" ? forwarded : requestProto
  if (proto !== "http" && proto !== "https") return null
  return `${proto}://${new URL(`${proto}://${host}`).host}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Accepts a create body or the dashboard object returned by GET. */
function replacementInput(input: unknown): unknown {
  if (!isRecord(input) || Array.isArray(input.widgets)) return input
  if (!isRecord(input.document) || !Array.isArray(input.document.widgets)) return input
  return { title: input.title, widgets: input.document.widgets }
}

function validationError(issues: ValidationIssue[]): DashboardServiceError {
  return new DashboardServiceError(
    400,
    "VALIDATION_ERROR",
    "The dashboard is not valid.",
    issues,
  )
}

function expiredError(): DashboardServiceError {
  return new DashboardServiceError(
    410,
    "DASHBOARD_EXPIRED",
    "This dashboard has expired.",
  )
}

function missingError(): DashboardServiceError {
  return new DashboardServiceError(404, "NOT_FOUND", "Dashboard not found.")
}

function isDuplicateId(error: unknown): boolean {
  if (error instanceof Error && error.message === "Dashboard id already exists.")
    return true
  return isRecord(error) && error.code === "23505"
}

export function createDashboardService(
  store: DashboardStore,
  options?: { now?: () => number },
) {
  const clock = (): number => options?.now?.() ?? Date.now()

  const readDocument = (record: DashboardRecord): DashboardDocument => {
    let parsed: unknown
    try {
      parsed = JSON.parse(record.document) as unknown
    } catch {
      throw new DashboardServiceError(
        500,
        "INTERNAL_ERROR",
        "The stored dashboard could not be read.",
      )
    }
    const result = validateDocument(parsed, "ui")
    if (!result.ok) {
      throw new DashboardServiceError(
        500,
        "INTERNAL_ERROR",
        "The stored dashboard could not be read.",
      )
    }
    return result.value
  }

  const requireRecord = async (id: string): Promise<DashboardRecord> => {
    const record = await store.get(id)
    if (!record) throw missingError()
    return record
  }

  const isExpired = (record: DashboardRecord, now: number): boolean =>
    record.expiresAt !== null && record.expiresAt <= now

  const authorizeWrite = (record: DashboardRecord, token: string | null, now: number) => {
    if (token === null || token === "") {
      throw new DashboardServiceError(401, "UNAUTHORIZED", "A manage token is required.")
    }
    if (!verifyManageToken(token, record.manageTokenHash)) {
      throw new DashboardServiceError(403, "FORBIDDEN", "The manage token is not valid.")
    }
    if (isExpired(record, now)) throw expiredError()
  }

  const toView = (
    record: DashboardRecord,
    origin: string,
    document: DashboardDocument,
    editable: boolean,
  ): DashboardView => ({
    id: record.id,
    title: record.title,
    source: record.source,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
    editable,
    publicUrl: publicUrl(origin, record.id),
    document,
  })

  const createDashboard = async (
    input: unknown,
    origin: string,
    source: DashboardSource,
  ): Promise<CreatedDashboard> => {
    const mode = source === "agent" ? "agent" : "ui"
    const validated = validateCreateInput(input, mode)
    if (!validated.ok) throw validationError(validated.issues)
    const now = clock()
    const document: DashboardDocument = {
      version: 1,
      updatedAt: now,
      widgets: autoLayoutWidgets(validated.value.widgets),
    }
    const manageToken = generateManageToken()
    const expiresAt = source === "agent" ? now + AGENT_DASHBOARD_TTL_MS : null
    const record = {
      title: validated.value.title,
      source,
      manageTokenHash: hashManageToken(manageToken),
      document: JSON.stringify(document),
      createdAt: now,
      updatedAt: now,
      expiresAt,
    }
    let id = ""
    for (let attempt = 0; attempt < 3; attempt += 1) {
      id = generateDashboardId()
      try {
        await store.create({ id, ...record })
        break
      } catch (error) {
        if (attempt === 2 || !isDuplicateId(error)) throw error
      }
    }
    return {
      id,
      title: validated.value.title,
      source,
      publicUrl: publicUrl(origin, id),
      editUrl: editUrl(origin, id, manageToken),
      manageToken,
      expiresAt,
      document,
    }
  }

  return {
    async listDashboards(origin: string): Promise<DashboardListItem[]> {
      const rows = await store.listActive(clock())
      return rows.map((row) => ({ ...row, publicUrl: publicUrl(origin, row.id) }))
    },
    createAgentDashboard(input: unknown, origin: string) {
      return createDashboard(input, origin, "agent")
    },
    createUiDashboard(input: unknown, origin: string) {
      return createDashboard(input, origin, "ui")
    },
    async getDashboard(
      id: string,
      token: string | null,
      origin: string,
    ): Promise<DashboardView> {
      const now = clock()
      const record = await requireRecord(id)
      if (isExpired(record, now)) throw expiredError()
      const editable =
        token !== null && token !== "" && verifyManageToken(token, record.manageTokenHash)
      return toView(record, origin, readDocument(record), editable)
    },
    async replaceDashboard(
      id: string,
      token: string | null,
      input: unknown,
      origin: string,
    ): Promise<DashboardView> {
      const now = clock()
      const record = await requireRecord(id)
      authorizeWrite(record, token, now)
      const mode = record.source === "agent" ? "agent" : "ui"
      const validated = validateCreateInput(replacementInput(input), mode)
      if (!validated.ok) throw validationError(validated.issues)
      const document: DashboardDocument = {
        version: 1,
        updatedAt: now,
        widgets: autoLayoutWidgets(validated.value.widgets),
      }
      const saved = await store.update(id, {
        title: validated.value.title,
        document: JSON.stringify(document),
        updatedAt: now,
      })
      if (!saved) throw missingError()
      return toView(
        { ...record, title: validated.value.title, updatedAt: now },
        origin,
        document,
        true,
      )
    },
    async patchDashboard(
      id: string,
      token: string | null,
      operations: unknown,
      origin: string,
    ): Promise<DashboardView> {
      const now = clock()
      const record = await requireRecord(id)
      authorizeWrite(record, token, now)
      const mode = record.source === "agent" ? "agent" : "ui"
      const patched = applyPatchOperations(
        { title: record.title, document: readDocument(record) },
        operations,
        { mode, now },
      )
      if (!patched.ok) throw validationError(patched.issues)
      const saved = await store.update(id, {
        title: patched.title,
        document: JSON.stringify(patched.document),
        updatedAt: now,
      })
      if (!saved) throw missingError()
      return toView(
        { ...record, title: patched.title, updatedAt: now },
        origin,
        patched.document,
        true,
      )
    },
    async deleteDashboard(id: string, token: string | null): Promise<{ id: string }> {
      const now = clock()
      const record = await requireRecord(id)
      authorizeWrite(record, token, now)
      const removed = await store.delete(id)
      if (!removed) throw missingError()
      return { id: record.id }
    },
  }
}

export type DashboardService = ReturnType<typeof createDashboardService>
