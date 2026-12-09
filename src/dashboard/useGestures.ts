import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { RefObject } from "react"
import { covers } from "../grid/pack"
import type { Placement } from "../grid/pack"
import { pixelToCell } from "../grid/metrics"
import type { GridMetrics } from "../grid/metrics"
import type { DashboardDocument, Widget } from "../model/document"
import {
  canResize,
  defaultSize,
  ownsTouchGestures,
  screenLimits,
} from "../widgets/catalog"
import type { WidgetTypeId } from "../widgets/catalog"
import { defaultGallerySettings } from "../widgets/image-gallery/settings"
import { defaultTextSettings } from "../widgets/text/settings"
import { defaultVideoSettings } from "../widgets/video/settings"
import {
  createdRows,
  placeDragged,
  placeNew,
  placeResized,
  reconcileEdit,
  settleSlot,
  snapPreview,
} from "./layout"
import { clampZoomColumns, columnStep, columnsFromPinch, consumeWheel } from "./zoom"
import type { ZoomFrame } from "./zoom"

const HOLD_MS = 350
const PRESS_DRAG_MS = 200
const LAYOUT_GAP_MS = 90
const HANDLE_STILL_MS = 500
const PLUS_STILL_MS = 2000
const MOVE_CANCEL_PX = 10
const STILL_PX = 3
const SCROLL_EDGE_PX = 64
const ZOOM_IDLE_MS = 240
const PINCH_DEAD_PX = 12

type DragMode = {
  type: "drag"
  id: string
  pointerId: number
  clientX: number
  clientY: number
  originClientX: number
  originClientY: number
  offsetX: number
  offsetY: number
  width: number
  height: number
  slot: { x: number; y: number }
}

type ResizeMode = {
  type: "resize"
  id: string
  pointerId: number
  corner: "bl" | "br"
  anchor: { x: number; y: number; w: number; h: number }
  snapped: { x: number; y: number; w: number; h: number; legal: boolean }
  clientX: number
  clientY: number
}

type Mode = { type: "idle" } | { type: "zoom" } | DragMode | ResizeMode

type TouchPoint = { x: number; y: number; target: EventTarget | null }

type Pinch = {
  startDistance: number
  startColumns: number
  armed: boolean
  ids: [number, number]
}

type MenuState = {
  cell: { x: number; y: number }
  left: number
  top: number
}

type Pending =
  | {
      kind: "widget"
      pointerId: number
      id: string
      zone: "bl" | "br" | "top" | "belly"
      startX: number
      startY: number
      offsetX: number
      offsetY: number
      width: number
      height: number
    }
  | {
      kind: "press"
      pointerId: number
      id: string
      startX: number
      startY: number
      offsetX: number
      offsetY: number
      width: number
      height: number
    }
  | {
      kind: "empty"
      pointerId: number
      startX: number
      startY: number
      cell: { x: number; y: number }
    }
  | {
      kind: "swipe"
      pointerId: number
      id: string
      startX: number
      startY: number
    }

function closest(target: EventTarget | null, selector: string): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const found = target.closest(selector)
  return found instanceof HTMLElement ? found : null
}

export function useGestures(input: {
  canvasRef: RefObject<HTMLDivElement | null>
  metricsRef: RefObject<GridMetrics>
  widgetsRef: RefObject<Widget[]>
  authoredRef: RefObject<Widget[]>
  placementsRef: RefObject<Map<string, Placement>>
  commit: (recipe: (document: DashboardDocument) => DashboardDocument) => void
  readOnly: boolean
  openSettingsRef: RefObject<(id: string) => void>
  zoomFrameRef: RefObject<ZoomFrame>
  zoomOffsetRef: RefObject<number>
  applyZoomRef: RefObject<(offset: number) => void>
  settingsOpenRef: RefObject<boolean>
}) {
  const {
    canvasRef,
    metricsRef,
    widgetsRef,
    authoredRef,
    placementsRef,
    commit,
    readOnly,
    openSettingsRef,
    zoomFrameRef,
    zoomOffsetRef,
    applyZoomRef,
    settingsOpenRef,
  } = input
  const [mode, setMode] = useState<Mode>({ type: "idle" })
  const [handlesFor, setHandlesFor] = useState<string | null>(null)
  const [selectedId, setSelected] = useState<string | null>(null)
  const [plusCell, setPlusCell] = useState<{ x: number; y: number } | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)

  const modeRef = useRef(mode)
  const handlesRef = useRef(handlesFor)
  const plusRef = useRef(plusCell)
  const menuRef = useRef(menu)
  const commitRef = useRef(commit)
  const readOnlyRef = useRef(readOnly)

  useLayoutEffect(() => {
    modeRef.current = mode
    handlesRef.current = handlesFor
    plusRef.current = plusCell
    menuRef.current = menu
    commitRef.current = commit
    readOnlyRef.current = readOnly
  }, [commit, handlesFor, menu, mode, plusCell, readOnly])

  const pendingRef = useRef<Pending | null>(null)
  const holdTimer = useRef<number | null>(null)
  const layoutTimer = useRef<number | null>(null)
  const layoutGate = useRef(0)
  const latestPointer = useRef({ x: 0, y: 0 })
  const handleTimer = useRef<number | null>(null)
  const plusTimer = useRef<number | null>(null)
  const hoverPoint = useRef({ clientX: -1000, clientY: -1000 })
  const touchesRef = useRef(new Map<number, TouchPoint>())
  const pinchRef = useRef<Pinch | null>(null)
  const wheelAccumRef = useRef(0)
  const zoomEndTimer = useRef<number | null>(null)

  const updateMode = (next: Mode) => {
    modeRef.current = next
    setMode(next)
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const touches = touchesRef.current

    const clearHold = () => {
      if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
      holdTimer.current = null
      pendingRef.current = null
    }

    const clearHandleTimer = () => {
      if (handleTimer.current !== null) window.clearTimeout(handleTimer.current)
      handleTimer.current = null
    }

    const clearPlusTimer = () => {
      if (plusTimer.current !== null) window.clearTimeout(plusTimer.current)
      plusTimer.current = null
    }

    const hidePlus = () => {
      clearPlusTimer()
      if (plusRef.current) setPlusCell(null)
    }

    const localPoint = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect()
      return { x: clientX - rect.left, y: clientY - rect.top }
    }

    const emptyCellAt = (clientX: number, clientY: number) => {
      const point = localPoint(clientX, clientY)
      const cell = pixelToCell(metricsRef.current, point.x, point.y)
      if (!cell.inside) return null
      for (const placement of placementsRef.current.values()) {
        if (covers(placement, cell.x, cell.y)) return null
      }
      return { x: cell.x, y: cell.y }
    }

    const openMenu = (
      cell: { x: number; y: number },
      clientX: number,
      clientY: number,
    ) => {
      setMenu({
        cell,
        left: clientX,
        top: clientY + 10,
      })
      plusRef.current = null
      setPlusCell(null)
      setHandlesFor(null)
    }

    const startDrag = (
      pointerId: number,
      id: string,
      clientX: number,
      clientY: number,
      offsetX: number,
      offsetY: number,
      width: number,
      height: number,
    ) => {
      clearHold()
      hidePlus()
      clearHandleTimer()
      setHandlesFor(null)
      setSelected(null)
      setMenu(null)
      layoutGate.current = 0
      if (layoutTimer.current !== null) window.clearTimeout(layoutTimer.current)
      layoutTimer.current = null
      const placement = placementsRef.current.get(id)
      latestPointer.current = { x: clientX, y: clientY }
      updateMode({
        type: "drag",
        id,
        pointerId,
        clientX,
        clientY,
        originClientX: clientX,
        originClientY: clientY,
        offsetX,
        offsetY,
        width,
        height,
        slot: { x: placement?.x ?? 0, y: placement?.y ?? 0 },
      })
      kickEdgeScroll()
    }

    const startResize = (
      pointerId: number,
      id: string,
      corner: "bl" | "br",
      clientX: number,
      clientY: number,
    ) => {
      const placement = placementsRef.current.get(id)
      if (!placement) return
      clearHold()
      hidePlus()
      setMenu(null)
      setHandlesFor(id)
      layoutGate.current = 0
      if (layoutTimer.current !== null) window.clearTimeout(layoutTimer.current)
      layoutTimer.current = null
      const anchor = { x: placement.x, y: placement.y, w: placement.w, h: placement.h }
      updateMode({
        type: "resize",
        id,
        pointerId,
        corner,
        anchor,
        snapped: { ...anchor, legal: true },
        clientX,
        clientY,
      })
    }

    const revealChrome = (id: string) => {
      clearHold()
      hidePlus()
      setHandlesFor(id)
    }

    const beginHold = (pending: Pending, action: () => void) => {
      pendingRef.current = pending
      holdTimer.current = window.setTimeout(() => {
        if (pendingRef.current?.pointerId !== pending.pointerId) return
        action()
      }, HOLD_MS)
    }

    const armHandle = (id: string) => {
      clearHandleTimer()
      handleTimer.current = window.setTimeout(() => {
        if (modeRef.current.type !== "idle" || borderHover !== id) return
        handlesRef.current = id
        setHandlesFor(id)
      }, HANDLE_STILL_MS)
    }

    const armPlus = () => {
      clearPlusTimer()
      if (plusRef.current) setPlusCell(null)
      plusTimer.current = window.setTimeout(() => {
        if (modeRef.current.type !== "idle" || menuRef.current) return
        const point = hoverPoint.current
        const cell = emptyCellAt(point.clientX, point.clientY)
        if (cell) setPlusCell(cell)
      }, PLUS_STILL_MS)
    }

    let borderHover: string | null = null

    const borderWidgetAt = (event: PointerEvent): string | null => {
      const widget = closest(event.target, "[data-widget-id]")
      if (!widget?.dataset.widgetId) return null
      if (closest(event.target, "[data-corner], [data-delete]"))
        return widget.dataset.widgetId
      const rect = widget.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      const band = Math.max(22, metricsRef.current.radius)
      const onOuterBorder =
        x <= band || y <= band || x >= rect.width - band || y >= rect.height - band
      return onOuterBorder ? widget.dataset.widgetId : null
    }

    const trackMouse = (event: PointerEvent) => {
      if (readOnlyRef.current) return
      if (event.pointerType !== "mouse" || modeRef.current.type !== "idle") return
      const previous = hoverPoint.current
      const distance = Math.hypot(
        event.clientX - previous.clientX,
        event.clientY - previous.clientY,
      )
      hoverPoint.current = { clientX: event.clientX, clientY: event.clientY }
      if (menuRef.current) return

      const widgetId = borderWidgetAt(event)
      if (widgetId) {
        hidePlus()
        if (handlesRef.current === widgetId) return
        if (borderHover !== widgetId) {
          borderHover = widgetId
          if (handlesRef.current) {
            handlesRef.current = null
            setHandlesFor(null)
          }
          armHandle(widgetId)
        }
        return
      }

      borderHover = null
      clearHandleTimer()
      if (handlesRef.current) {
        handlesRef.current = null
        setHandlesFor(null)
      }
      if (distance < STILL_PX) return
      const cell = emptyCellAt(event.clientX, event.clientY)
      const plus = plusRef.current
      if (plus && cell && cell.x === plus.x && cell.y === plus.y) return
      if (plus) {
        plusRef.current = null
        setPlusCell(null)
        clearPlusTimer()
      }
      if (!cell) {
        clearPlusTimer()
        return
      }
      armPlus()
    }

    const onPointerDown = (event: PointerEvent) => {
      if (closest(event.target, ".add-menu")) return
      if (menuRef.current) {
        menuRef.current = null
        setMenu(null)
        return
      }
      if (pinchRef.current) return
      if (
        event.pointerType === "touch" &&
        touchesRef.current.size >= 2 &&
        sameOwnedWidget(touchesRef.current)
      )
        return
      if (modeRef.current.type !== "idle") return

      if (readOnlyRef.current) {
        if (
          closest(event.target, "[data-gallery-nav], video, button, a, input, textarea")
        )
          return
        if (event.pointerType === "mouse") return
        const widgetEl = closest(event.target, "[data-widget-id]")
        if (!widgetEl?.dataset.widgetId) return
        const id = widgetEl.dataset.widgetId
        const rect = widgetEl.getBoundingClientRect()
        beginHold(
          {
            kind: "widget",
            pointerId: event.pointerId,
            id,
            zone: "belly",
            startX: event.clientX,
            startY: event.clientY,
            offsetX: event.clientX - rect.left,
            offsetY: event.clientY - rect.top,
            width: rect.width,
            height: rect.height,
          },
          () => clearHold(),
        )
        return
      }

      const plus = closest(event.target, "[data-plus]")
      if (plus?.dataset.plus) {
        event.preventDefault()
        const [rawX, rawY] = plus.dataset.plus.split(",")
        const x = Number(rawX)
        const y = Number(rawY)
        if (Number.isInteger(x) && Number.isInteger(y))
          openMenu({ x, y }, event.clientX, event.clientY)
        return
      }

      const remove = closest(event.target, "[data-delete]")
      if (remove?.dataset.delete) {
        event.preventDefault()
        const id = remove.dataset.delete
        commitRef.current((current) => ({
          ...current,
          widgets: current.widgets.filter((widget) => widget.id !== id),
        }))
        setHandlesFor(null)
        setSelected(null)
        return
      }

      const settingsButton = closest(event.target, "[data-settings]")
      if (settingsButton?.dataset.settings) {
        event.preventDefault()
        openSettingsRef.current(settingsButton.dataset.settings)
        return
      }

      if (closest(event.target, "[data-gallery-nav], .settings-layer")) return

      const cornerEl = closest(event.target, "[data-corner]")
      const widgetEl = closest(event.target, "[data-widget-id]")
      if (cornerEl && widgetEl?.dataset.widgetId && event.pointerType === "mouse") {
        event.preventDefault()
        if (cornerEl.dataset.locked === "true") return
        const corner = cornerEl.dataset.corner === "bl" ? "bl" : "br"
        startResize(
          event.pointerId,
          widgetEl.dataset.widgetId,
          corner,
          event.clientX,
          event.clientY,
        )
        return
      }

      if (widgetEl?.dataset.widgetId) {
        const id = widgetEl.dataset.widgetId
        const rect = widgetEl.getBoundingClientRect()
        const offsetX = event.clientX - rect.left
        const offsetY = event.clientY - rect.top
        if (event.pointerType === "mouse") {
          if (event.button !== 0) return
          event.preventDefault()
          const press: Pending = {
            kind: "press",
            pointerId: event.pointerId,
            id,
            startX: event.clientX,
            startY: event.clientY,
            offsetX,
            offsetY,
            width: rect.width,
            height: rect.height,
          }
          pendingRef.current = press
          if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
          holdTimer.current = window.setTimeout(() => {
            const pending = pendingRef.current
            if (
              !pending ||
              pending.kind !== "press" ||
              pending.pointerId !== press.pointerId
            )
              return
            startDrag(
              pending.pointerId,
              pending.id,
              pending.startX,
              pending.startY,
              pending.offsetX,
              pending.offsetY,
              pending.width,
              pending.height,
            )
          }, PRESS_DRAG_MS)
          return
        }

        const metrics = metricsRef.current
        const band = Math.max(metrics.gap + 18, metrics.radius, 36)
        const zone: "bl" | "br" | "top" | "belly" =
          offsetY >= rect.height - band
            ? offsetX < rect.width / 2
              ? "bl"
              : "br"
            : offsetY <= band
              ? "top"
              : "belly"
        beginHold(
          {
            kind: "widget",
            pointerId: event.pointerId,
            id,
            zone,
            startX: event.clientX,
            startY: event.clientY,
            offsetX,
            offsetY,
            width: rect.width,
            height: rect.height,
          },
          () => {
            const pending = pendingRef.current
            if (!pending || pending.kind !== "widget") return
            if (pending.zone === "top") {
              revealChrome(pending.id)
              return
            }
            if (pending.zone === "belly") {
              startDrag(
                pending.pointerId,
                pending.id,
                pending.startX,
                pending.startY,
                pending.offsetX,
                pending.offsetY,
                pending.width,
                pending.height,
              )
              return
            }
            const widget = widgetsRef.current.find((item) => item.id === pending.id)
            if (
              !widget ||
              !canResize(
                widget.type,
                screenLimits(metricsRef.current, window.innerHeight),
              )
            ) {
              revealChrome(pending.id)
              return
            }
            startResize(
              pending.pointerId,
              pending.id,
              pending.zone,
              pending.startX,
              pending.startY,
            )
          },
        )
        return
      }

      if (event.pointerType === "mouse") {
        setSelected(null)
        return
      }
      const cell = emptyCellAt(event.clientX, event.clientY)
      if (!cell) return
      beginHold(
        {
          kind: "empty",
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          cell,
        },
        () => {
          const pending = pendingRef.current
          if (!pending || pending.kind !== "empty") return
          clearHold()
          openMenu(pending.cell, pending.startX, pending.startY)
        },
      )
    }

    const clearLayoutTimer = () => {
      if (layoutTimer.current !== null) window.clearTimeout(layoutTimer.current)
      layoutTimer.current = null
    }

    const publishLayout = (): boolean => {
      const active = modeRef.current
      const point = latestPointer.current
      if (active.type === "drag") {
        const metrics = metricsRef.current
        const local = localPoint(point.x, point.y)
        const maxLeft = Math.max(0, metrics.width - active.width)
        const left = Math.min(Math.max(0, local.x - active.offsetX), maxLeft)
        const top = Math.max(0, local.y - active.offsetY)
        const placement = placementsRef.current.get(active.id)
        const rows = createdRows(widgetsRef.current, metrics, window.innerHeight)
        const slot = settleSlot(
          active.slot,
          left,
          top,
          metrics,
          Math.max(0, metrics.columns - (placement?.w ?? 1)),
          Math.max(0, rows - (placement?.h ?? 1)),
        )
        if (slot.x === active.slot.x && slot.y === active.slot.y) return false
        updateMode({ ...active, clientX: point.x, clientY: point.y, slot })
        return true
      }
      if (active.type !== "resize") return false
      const widget = widgetsRef.current.find((item) => item.id === active.id)
      const local = localPoint(point.x, point.y)
      const snapped = widget
        ? snapPreview(
            active.corner,
            active.anchor,
            local,
            metricsRef.current,
            widget.type,
            active.snapped,
            screenLimits(metricsRef.current, window.innerHeight).rows,
            localPoint(active.clientX, active.clientY),
          )
        : active.snapped
      if (
        snapped.x === active.snapped.x &&
        snapped.y === active.snapped.y &&
        snapped.w === active.snapped.w &&
        snapped.h === active.snapped.h
      ) {
        return false
      }
      updateMode({ ...active, clientX: point.x, clientY: point.y, snapped })
      return true
    }

    const scheduleLayout = () => {
      const now = performance.now()
      const elapsed = now - layoutGate.current
      if (layoutGate.current === 0 || elapsed >= LAYOUT_GAP_MS) {
        clearLayoutTimer()
        if (publishLayout()) layoutGate.current = performance.now()
        return
      }
      if (layoutTimer.current !== null) return
      layoutTimer.current = window.setTimeout(() => {
        layoutTimer.current = null
        if (publishLayout()) layoutGate.current = performance.now()
      }, LAYOUT_GAP_MS - elapsed)
    }

    const flushLayout = () => {
      clearLayoutTimer()
      publishLayout()
      layoutGate.current = 0
    }

    let scrollFrame: number | null = null
    const stopEdgeScroll = () => {
      if (scrollFrame === null) return
      window.cancelAnimationFrame(scrollFrame)
      scrollFrame = null
    }
    const edgeScroll = () => {
      scrollFrame = null
      const active = modeRef.current
      if (active.type !== "drag") return
      const pointerY = latestPointer.current.y
      const intoBottom = pointerY - (window.innerHeight - SCROLL_EDGE_PX)
      const intoTop = SCROLL_EDGE_PX - pointerY
      const roomBelow =
        document.documentElement.scrollHeight - window.innerHeight - window.scrollY
      const roomAbove = window.scrollY
      let delta = 0
      if (intoBottom > 0 && roomBelow > 0.5 && intoBottom >= intoTop) {
        const depth = Math.min(1, intoBottom / SCROLL_EDGE_PX)
        delta = Math.min(roomBelow, 3 + depth * 13)
      } else if (intoTop > 0 && roomAbove > 0.5) {
        const depth = Math.min(1, intoTop / SCROLL_EDGE_PX)
        delta = -Math.min(roomAbove, 3 + depth * 13)
      }
      if (delta === 0) return
      window.scrollBy(0, delta)
      scheduleLayout()
      scrollFrame = window.requestAnimationFrame(edgeScroll)
    }
    const kickEdgeScroll = () => {
      if (scrollFrame !== null) return
      scrollFrame = window.requestAnimationFrame(edgeScroll)
    }

    const emitSwipe = (id: string, phase: "move" | "end", dx: number) => {
      canvas
        .querySelector<HTMLElement>(`[data-gallery="${CSS.escape(id)}"]`)
        ?.dispatchEvent(new CustomEvent("gallery-swipe", { detail: { phase, dx } }))
    }

    const onPointerMove = (event: PointerEvent) => {
      const pending = pendingRef.current
      if (pending?.kind === "press" && pending.pointerId === event.pointerId) {
        event.preventDefault()
        const distance = Math.hypot(
          event.clientX - pending.startX,
          event.clientY - pending.startY,
        )
        if (distance > MOVE_CANCEL_PX) {
          startDrag(
            pending.pointerId,
            pending.id,
            event.clientX,
            event.clientY,
            pending.offsetX,
            pending.offsetY,
            pending.width,
            pending.height,
          )
        }
        return
      }
      if (pending && pending.pointerId === event.pointerId) {
        if (pending.kind === "swipe") {
          event.preventDefault()
          emitSwipe(pending.id, "move", event.clientX - pending.startX)
          return
        }
        if (pending.kind === "empty") {
          const cell = emptyCellAt(event.clientX, event.clientY)
          const same = cell && cell.x === pending.cell.x && cell.y === pending.cell.y
          if (same) event.preventDefault()
          else clearHold()
        } else if (pending.kind === "widget" && pending.zone === "belly") {
          const dx = event.clientX - pending.startX
          const dy = event.clientY - pending.startY
          const gallery = closest(event.target, "[data-gallery]")
          const slides = Number(gallery?.dataset.slides ?? "0")
          if (
            event.pointerType !== "mouse" &&
            gallery?.dataset.gallery === pending.id &&
            slides >= 2 &&
            Math.abs(dx) > MOVE_CANCEL_PX &&
            Math.abs(dx) > Math.abs(dy)
          ) {
            event.preventDefault()
            if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
            holdTimer.current = null
            pendingRef.current = {
              kind: "swipe",
              pointerId: pending.pointerId,
              id: pending.id,
              startX: pending.startX,
              startY: pending.startY,
            }
            emitSwipe(pending.id, "move", dx)
            return
          }
          if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) clearHold()
        } else {
          const distance = Math.hypot(
            event.clientX - pending.startX,
            event.clientY - pending.startY,
          )
          if (distance > MOVE_CANCEL_PX) clearHold()
        }
      }

      const active = modeRef.current
      if (active.type === "resize" && active.pointerId === event.pointerId) {
        event.preventDefault()
        latestPointer.current = { x: event.clientX, y: event.clientY }
        scheduleLayout()
        return
      }
      if (active.type === "drag" && active.pointerId === event.pointerId) {
        event.preventDefault()
        latestPointer.current = { x: event.clientX, y: event.clientY }
        updateMode({ ...active, clientX: event.clientX, clientY: event.clientY })
        scheduleLayout()
        kickEdgeScroll()
        return
      }
      trackMouse(event)
    }

    const finish = (event: PointerEvent, commitGesture: boolean) => {
      const moving = modeRef.current
      if (
        (moving.type === "drag" || moving.type === "resize") &&
        moving.pointerId === event.pointerId
      ) {
        latestPointer.current = { x: event.clientX, y: event.clientY }
        flushLayout()
      }
      const pending = pendingRef.current
      if (pending?.kind === "swipe" && pending.pointerId === event.pointerId) {
        emitSwipe(pending.id, "end", commitGesture ? event.clientX - pending.startX : 0)
        clearHold()
        return
      }
      if (pending && pending.pointerId === event.pointerId) {
        if (commitGesture && !readOnlyRef.current && pending.kind === "press") {
          setSelected(pending.id)
        }
        if (commitGesture && !readOnlyRef.current && pending.kind === "widget") {
          const distance = Math.hypot(
            event.clientX - pending.startX,
            event.clientY - pending.startY,
          )
          if (distance <= MOVE_CANCEL_PX) setSelected(pending.id)
        }
        clearHold()
      }
      const active = modeRef.current
      if (active.type !== "drag" && active.type !== "resize") return
      if (active.pointerId !== event.pointerId) return

      if (commitGesture && active.type === "drag") {
        const distance = Math.hypot(
          event.clientX - active.originClientX,
          event.clientY - active.originClientY,
        )
        const moving = widgetsRef.current.find((widget) => widget.id === active.id)
        if (moving && distance > MOVE_CANCEL_PX) {
          const metrics = metricsRef.current
          const adapted = widgetsRef.current
          const edited = placeDragged(
            adapted,
            active.id,
            active.slot.x,
            active.slot.y,
            screenLimits(metrics, window.innerHeight),
            createdRows(adapted, metrics, window.innerHeight),
          )
          const saved = reconcileEdit(authoredRef.current, adapted, edited)
          if (saved.some((widget, index) => widget !== authoredRef.current[index])) {
            commitRef.current((current) => ({
              ...current,
              widgets: reconcileEdit(current.widgets, adapted, edited),
            }))
          }
        }
      }

      if (commitGesture && active.type === "resize") {
        const widget = widgetsRef.current.find((item) => item.id === active.id)
        if (widget) {
          if (active.snapped.legal) {
            const adapted = widgetsRef.current
            const edited = placeResized(
              adapted,
              active.id,
              active.snapped,
              screenLimits(metricsRef.current, window.innerHeight),
            )
            const saved = reconcileEdit(authoredRef.current, adapted, edited)
            if (saved.some((widget, index) => widget !== authoredRef.current[index])) {
              commitRef.current((current) => ({
                ...current,
                widgets: reconcileEdit(current.widgets, adapted, edited),
              }))
            }
          }
        }
      }

      updateMode({ type: "idle" })
      stopEdgeScroll()
      if (active.type === "drag") setHandlesFor(null)
      if (active.type === "resize") {
        setSelected(null)
        setHandlesFor(null)
      }
    }

    const onDoubleClick = (event: MouseEvent) => {
      if (readOnlyRef.current) return
      if (modeRef.current.type !== "idle") return
      if (closest(event.target, "[data-widget-id], .add-menu, .settings-layer")) return
      const cell = emptyCellAt(event.clientX, event.clientY)
      if (!cell) return
      event.preventDefault()
      openMenu(cell, event.clientX, event.clientY)
    }
    const onPointerUp = (event: PointerEvent) => finish(event, true)
    const onPointerCancel = (event: PointerEvent) => finish(event, false)
    const onContextMenu = (event: Event) => {
      if (!readOnlyRef.current) event.preventDefault()
    }
    const widgetIdOf = (target: EventTarget | null): string | null => {
      return closest(target, "[data-widget-id]")?.dataset.widgetId ?? null
    }

    const sameOwnedWidget = (points: Map<number, TouchPoint>): boolean => {
      const ids = [...points.values()].map((point) => widgetIdOf(point.target))
      const [first, second] = ids
      if (!first || first !== second) return false
      const widget = widgetsRef.current.find((item) => item.id === first)
      return widget ? ownsTouchGestures(widget.type) : false
    }

    const editableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false
      if (target.isContentEditable) return true
      const tag = target.tagName
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
    }

    const zoomBlocked = (): boolean =>
      modeRef.current.type === "drag" ||
      modeRef.current.type === "resize" ||
      settingsOpenRef.current ||
      menuRef.current !== null

    const scheduleZoomEnd = () => {
      if (zoomEndTimer.current !== null) window.clearTimeout(zoomEndTimer.current)
      zoomEndTimer.current = window.setTimeout(() => {
        zoomEndTimer.current = null
        if (pinchRef.current?.armed) return
        wheelAccumRef.current = 0
        if (modeRef.current.type === "zoom") updateMode({ type: "idle" })
      }, ZOOM_IDLE_MS)
    }

    const beginZoom = (): boolean => {
      if (zoomBlocked()) return false
      const pending = pendingRef.current
      if (pending?.kind === "swipe") emitSwipe(pending.id, "end", 0)
      clearHold()
      hidePlus()
      plusRef.current = null
      setSelected(null)
      setHandlesFor(null)
      handlesRef.current = null
      if (modeRef.current.type !== "zoom") updateMode({ type: "zoom" })
      return true
    }

    const stepZoom = (delta: number) => {
      const frame = zoomFrameRef.current
      const next = columnStep(zoomOffsetRef.current, frame.base, frame, delta)
      if (next !== zoomOffsetRef.current) applyZoomRef.current(next)
    }

    const zoomKeyDelta = (event: KeyboardEvent): number | null => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return null
      if (event.key === "+" || event.key === "=" || event.code === "NumpadAdd") return -1
      if (event.key === "-" || event.code === "NumpadSubtract") return 1
      return null
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const delta = zoomKeyDelta(event)
      if (delta !== null) {
        event.preventDefault()
        event.stopPropagation()
        if (editableTarget(event.target) || zoomBlocked()) return
        if (!beginZoom()) return
        stepZoom(delta)
        scheduleZoomEnd()
        return
      }
      if (event.key !== "Escape" || !menuRef.current) return
      menuRef.current = null
      setMenu(null)
    }

    const wheelPixels = (event: WheelEvent): number => {
      if (event.deltaMode === 1) return event.deltaY * 16
      if (event.deltaMode === 2) return event.deltaY * window.innerHeight
      return event.deltaY
    }

    const hitTarget = (event: PointerEvent): Element | null => {
      const underFinger = document.elementFromPoint(event.clientX, event.clientY)
      if (underFinger instanceof Element) return underFinger
      return event.target instanceof Element ? event.target : null
    }

    const onCanvas = (target: EventTarget | null): boolean =>
      target instanceof Node && canvas.contains(target)

    const onWheel = (event: WheelEvent) => {
      const zoomWheel = event.ctrlKey || event.metaKey
      if (!zoomWheel) {
        if (modeRef.current.type !== "idle") event.preventDefault()
        return
      }
      const overCanvas = onCanvas(event.target)
      if (!overCanvas && modeRef.current.type !== "zoom") return
      event.preventDefault()
      if (closest(event.target, ".settings-layer, .add-menu")) return
      if (zoomBlocked() || !beginZoom()) return
      const consumed = consumeWheel(wheelAccumRef.current, wheelPixels(event))
      wheelAccumRef.current = consumed.accum
      if (consumed.steps !== 0) stepZoom(consumed.steps)
      scheduleZoomEnd()
    }

    const pinchPoints = (pinch: Pinch): [TouchPoint, TouchPoint] | null => {
      const a = touchesRef.current.get(pinch.ids[0])
      const b = touchesRef.current.get(pinch.ids[1])
      if (!a || !b) return null
      return [a, b]
    }

    const onTouchDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return
      const target = hitTarget(event)
      if (!onCanvas(target) || closest(target, ".settings-layer, .add-menu")) return
      touchesRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
        target,
      })
      if (touchesRef.current.size !== 2 || pinchRef.current) return
      if (zoomBlocked() || sameOwnedWidget(touchesRef.current)) return
      const pending = pendingRef.current
      if (pending?.kind === "swipe") emitSwipe(pending.id, "end", 0)
      clearHold()
      const ids = [...touchesRef.current.keys()]
      const first = touchesRef.current.get(ids[0] ?? -1)
      const second = touchesRef.current.get(ids[1] ?? -1)
      if (
        ids.length !== 2 ||
        !first ||
        !second ||
        ids[0] === undefined ||
        ids[1] === undefined
      )
        return
      const frame = zoomFrameRef.current
      pinchRef.current = {
        startDistance: Math.max(Math.hypot(first.x - second.x, first.y - second.y), 1),
        startColumns: clampZoomColumns(frame.base, zoomOffsetRef.current, frame),
        armed: false,
        ids: [ids[0], ids[1]],
      }
    }

    const onTouchMove = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return
      const point = touchesRef.current.get(event.pointerId)
      if (point) {
        point.x = event.clientX
        point.y = event.clientY
      }
      const pinch = pinchRef.current
      const pair = pinch ? pinchPoints(pinch) : null
      if (!pinch || !pair) return
      const [a, b] = pair
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      if (!pinch.armed) {
        if (Math.abs(distance - pinch.startDistance) < PINCH_DEAD_PX) return
        if (!beginZoom()) {
          pinchRef.current = null
          return
        }
        pinch.armed = true
      }
      event.preventDefault()
      const frame = zoomFrameRef.current
      const columns = columnsFromPinch(
        pinch.startColumns,
        pinch.startDistance,
        distance,
        frame,
      )
      const next = columns - frame.base
      if (next !== zoomOffsetRef.current) applyZoomRef.current(next)
    }

    const onTouchEnd = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return
      touchesRef.current.delete(event.pointerId)
      const pinch = pinchRef.current
      if (!pinch) return
      if (touchesRef.current.has(pinch.ids[0]) && touchesRef.current.has(pinch.ids[1]))
        return
      pinchRef.current = null
      if (pinch.armed) scheduleZoomEnd()
    }

    const preventCanvasGesture = (event: Event) => {
      event.preventDefault()
    }
    canvas.addEventListener("pointerdown", onPointerDown)
    canvas.addEventListener("dblclick", onDoubleClick)
    canvas.addEventListener("contextmenu", onContextMenu)
    canvas.addEventListener("gesturestart", preventCanvasGesture)
    canvas.addEventListener("gesturechange", preventCanvasGesture)
    window.addEventListener("pointerdown", onTouchDown, true)
    window.addEventListener("pointermove", onTouchMove, true)
    window.addEventListener("pointerup", onTouchEnd, true)
    window.addEventListener("pointercancel", onTouchEnd, true)
    window.addEventListener("pointermove", onPointerMove, { passive: false })
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("pointercancel", onPointerCancel)
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("wheel", onWheel, { passive: false })

    return () => {
      clearHold()
      clearLayoutTimer()
      stopEdgeScroll()
      clearHandleTimer()
      clearPlusTimer()
      if (zoomEndTimer.current !== null) window.clearTimeout(zoomEndTimer.current)
      touches.clear()
      pinchRef.current = null
      canvas.removeEventListener("pointerdown", onPointerDown)
      canvas.removeEventListener("dblclick", onDoubleClick)
      canvas.removeEventListener("contextmenu", onContextMenu)
      canvas.removeEventListener("gesturestart", preventCanvasGesture)
      canvas.removeEventListener("gesturechange", preventCanvasGesture)
      window.removeEventListener("pointerdown", onTouchDown, true)
      window.removeEventListener("pointermove", onTouchMove, true)
      window.removeEventListener("pointerup", onTouchEnd, true)
      window.removeEventListener("pointercancel", onTouchEnd, true)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("pointercancel", onPointerCancel)
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("wheel", onWheel)
    }
  }, [
    applyZoomRef,
    authoredRef,
    canvasRef,
    metricsRef,
    openSettingsRef,
    placementsRef,
    settingsOpenRef,
    widgetsRef,
    zoomFrameRef,
    zoomOffsetRef,
  ])

  const closeMenu = () => setMenu(null)

  const chooseType = (type: WidgetTypeId) => {
    const cell = menuRef.current?.cell
    if (!cell) return
    setMenu(null)
    commitRef.current((current) => {
      const screen = screenLimits(metricsRef.current, window.innerHeight)
      const size = defaultSize(type, screen)
      const widget = {
        id: crypto.randomUUID(),
        type,
        w: size.w,
        h: size.h,
        x: cell.x,
        y: cell.y,
        ...(type === "image-gallery"
          ? { settings: defaultGallerySettings() }
          : type === "video"
            ? { settings: defaultVideoSettings() }
            : type === "text"
              ? { settings: defaultTextSettings() }
              : {}),
      }
      const adapted = widgetsRef.current
      const edited = placeNew(adapted, widget, screen)
      return { ...current, widgets: reconcileEdit(current.widgets, adapted, edited) }
    })
  }

  return { mode, handlesFor, selectedId, plusCell, menu, closeMenu, chooseType }
}
