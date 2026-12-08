import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { withVisualChrome } from "../grid/metrics"
import type { GridMetrics } from "../grid/metrics"
import { approachCell } from "./zoom"

/**
 * One shared cell size and gap for the whole grid. A new column step retargets
 * both from wherever they are, so existing cells and cells just added on the
 * right stay on the same stride, and the frame around each cell shrinks with them.
 */
export function useVisualGrid(target: GridMetrics, zooming: boolean): GridMetrics {
  const targetRef = useRef(target)
  const zoomingRef = useRef(zooming)
  const cellRef = useRef(target.cell)
  const gapRef = useRef(target.gap)
  const widthRef = useRef(target.width)
  const frame = useRef(0)
  const [chrome, setChrome] = useState({ cell: target.cell, gap: target.gap })

  const settled = (cell: number, gap: number, goal: GridMetrics) =>
    Math.abs(cell - goal.cell) <= 0.2 && Math.abs(gap - goal.gap) <= 0.05

  useLayoutEffect(() => {
    targetRef.current = target
    zoomingRef.current = zooming
    const widthChanged = widthRef.current !== target.width
    widthRef.current = target.width

    const start = () => {
      if (frame.current) return
      let last = performance.now()
      const tick = (now: number) => {
        const dt = Math.min(40, now - last)
        last = now
        const goal = targetRef.current
        if (!zoomingRef.current && settled(cellRef.current, gapRef.current, goal)) {
          if (cellRef.current !== goal.cell || gapRef.current !== goal.gap) {
            cellRef.current = goal.cell
            gapRef.current = goal.gap
            setChrome({ cell: goal.cell, gap: goal.gap })
          }
          frame.current = 0
          return
        }
        const nextCell = approachCell(cellRef.current, goal.cell, dt)
        const nextGap = approachCell(gapRef.current, goal.gap, dt)
        cellRef.current = nextCell
        gapRef.current = nextGap
        setChrome({ cell: nextCell, gap: nextGap })
        frame.current = requestAnimationFrame(tick)
      }
      frame.current = requestAnimationFrame(tick)
    }

    if (zooming) {
      start()
      return
    }
    if (widthChanged || frame.current === 0) {
      cellRef.current = target.cell
      gapRef.current = target.gap
      setChrome({ cell: target.cell, gap: target.gap })
    }
  }, [target, zooming])

  useEffect(() => {
    const running = frame
    return () => {
      if (running.current) cancelAnimationFrame(running.current)
      running.current = 0
    }
  }, [])

  if (!zooming && settled(chrome.cell, chrome.gap, target)) return target
  return withVisualChrome(target, chrome.cell, chrome.gap)
}
