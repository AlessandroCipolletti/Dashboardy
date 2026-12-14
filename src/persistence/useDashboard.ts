import { useCallback, useEffect, useRef, useState } from "react"
import { apiUrl } from "../api"
import { isDocument, type DashboardDocument } from "../model/document"

export type SaveState = "saved" | "saving" | "failed"

type ReadyDashboard = {
  status: "ready"
  title: string
  source: "agent" | "ui"
  expiresAt: number | null
  editable: boolean
  document: DashboardDocument
  saveState: SaveState
}

type DashboardState =
  | { status: "loading" }
  | { status: "not-found" }
  | { status: "expired" }
  | { status: "error"; message: string }
  | ReadyDashboard

type Snapshot = { title: string; document: DashboardDocument }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readReady(value: unknown): Omit<ReadyDashboard, "status" | "saveState"> | null {
  if (!isRecord(value) || !isDocument(value.document)) return null
  if (typeof value.title !== "string") return null
  if (value.source !== "agent" && value.source !== "ui") return null
  if (typeof value.editable !== "boolean") return null
  if (value.expiresAt !== null && typeof value.expiresAt !== "number") return null
  return {
    title: value.title,
    source: value.source,
    expiresAt: value.expiresAt,
    editable: value.editable,
    document: value.document,
  }
}

function authHeaders(token: string | null): Record<string, string> {
  if (!token) return {}
  return { authorization: `Bearer ${token}` }
}

export function useDashboard(id: string, token: string | null) {
  const [state, setState] = useState<DashboardState>({ status: "loading" })
  const stateRef = useRef(state)
  const latest = useRef<Snapshot | null>(null)
  const dirty = useRef(false)
  const generation = useRef(0)
  const timer = useRef<number | null>(null)
  const editable = useRef(false)
  const requestKey = `${id}\0${token ?? ""}`
  const [requestKeySeen, setRequestKeySeen] = useState(requestKey)
  if (requestKeySeen !== requestKey) {
    setRequestKeySeen(requestKey)
    setState({ status: "loading" })
  }

  const publish = useCallback((next: DashboardState) => {
    stateRef.current = next
    if (next.status === "ready") editable.current = next.editable
    setState(next)
  }, [])

  const flush = useCallback(
    async (ticket: number) => {
      const snapshot = latest.current
      if (!snapshot || !editable.current) return
      try {
        const response = await fetch(
          apiUrl(`/api/v1/dashboards/${encodeURIComponent(id)}`),
          {
            method: "PUT",
            keepalive: true,
            headers: {
              "content-type": "application/json",
              ...authHeaders(token),
            },
            body: JSON.stringify({
              title: snapshot.title,
              document: { widgets: snapshot.document.widgets },
            }),
          },
        )
        if (!response.ok) throw new Error(`Save failed (${response.status})`)
        if (generation.current === ticket) {
          dirty.current = false
          const current = stateRef.current
          if (current.status === "ready") publish({ ...current, saveState: "saved" })
        }
      } catch {
        if (generation.current === ticket) {
          const current = stateRef.current
          if (current.status === "ready") publish({ ...current, saveState: "failed" })
        }
      }
    },
    [id, publish, token],
  )

  const schedule = useCallback(
    (snapshot: Snapshot) => {
      latest.current = snapshot
      dirty.current = true
      if (timer.current !== null) window.clearTimeout(timer.current)
      const ticket = generation.current + 1
      generation.current = ticket
      timer.current = window.setTimeout(() => {
        timer.current = null
        void flush(ticket)
      }, 300)
    },
    [flush],
  )

  useEffect(() => {
    let cancelled = false
    generation.current += 1
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    latest.current = null
    dirty.current = false
    editable.current = false
    stateRef.current = { status: "loading" }
    void (async () => {
      try {
        const response = await fetch(
          apiUrl(`/api/v1/dashboards/${encodeURIComponent(id)}`),
          {
            headers: authHeaders(token),
          },
        )
        if (cancelled) return
        if (response.status === 404) {
          publish({ status: "not-found" })
          return
        }
        if (response.status === 410) {
          publish({ status: "expired" })
          return
        }
        if (!response.ok) {
          publish({
            status: "error",
            message: `The dashboard could not be loaded (${response.status}).`,
          })
          return
        }
        const ready = readReady(await response.json())
        if (cancelled) return
        if (!ready) {
          publish({ status: "error", message: "The dashboard response was not valid." })
          return
        }
        latest.current = { title: ready.title, document: ready.document }
        publish({ status: "ready", ...ready, saveState: "saved" })
      } catch {
        if (!cancelled) {
          publish({ status: "error", message: "The dashboard could not be loaded." })
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [id, publish, token])

  const flushNow = useCallback(async () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    if (!dirty.current || !editable.current || !latest.current) return
    const ticket = generation.current + 1
    generation.current = ticket
    await flush(ticket)
  }, [flush])

  useEffect(() => {
    const send = () => {
      const snapshot = latest.current
      if (!dirty.current || !snapshot || !editable.current) return
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
      dirty.current = false
      void fetch(apiUrl(`/api/v1/dashboards/${encodeURIComponent(id)}`), {
        method: "PUT",
        keepalive: true,
        headers: {
          "content-type": "application/json",
          ...authHeaders(token),
        },
        body: JSON.stringify({
          title: snapshot.title,
          document: { widgets: snapshot.document.widgets },
        }),
      })
    }
    const onVisibility = () => {
      if (document.hidden) send()
    }
    window.addEventListener("pagehide", send)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.removeEventListener("pagehide", send)
      document.removeEventListener("visibilitychange", onVisibility)
      send()
    }
  }, [id, token])

  const commit = useCallback(
    (recipe: (current: DashboardDocument) => DashboardDocument) => {
      const current = stateRef.current
      if (current.status !== "ready" || !current.editable) return
      const document: DashboardDocument = {
        ...recipe(current.document),
        version: 1,
        updatedAt: Date.now(),
      }
      const next: ReadyDashboard = { ...current, document, saveState: "saving" }
      publish(next)
      schedule({ title: current.title, document })
    },
    [publish, schedule],
  )

  const rename = useCallback(
    (nextTitle: string) => {
      const current = stateRef.current
      if (current.status !== "ready" || !current.editable) return
      const title = nextTitle
      const next: ReadyDashboard = { ...current, title, saveState: "saving" }
      publish(next)
      schedule({ title, document: current.document })
    },
    [publish, schedule],
  )

  return { state, commit, rename, flushNow }
}
