import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { withCell } from "../grid/metrics"
import type { GridMetrics } from "../grid/metrics"
import { approachCell } from "./zoom"

/**
 * One shared cell size for the whole grid. A new column step retargets this
 * size from wherever it is, so existing cells and cells just added on the
 * right stay on the same stride.
 */
export function useVisualGrid(target: GridMetrics, zooming: boolean): GridMetrics {
  const targetRef = useRef(target)
  const zoomingRef = useRef(zooming)
  const cellRef = useRef(target.cell)
  const widthRef = useRef(target.width)
  const frame = useRef(0)
  const [cell, setCell] = useState(target.cell)

  const start = () => {
    if (frame.current) return
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(40, now - last)
      last = now
      const goal = targetRef.current.cell
      if (!zoomingRef.current && Math.abs(cellRef.current - goal) <= 0.2) {
        if (cellRef.current !== goal) {
          cellRef.current = goal
          setCell(goal)
        }
        frame.current = 0
        return
      }
      const next = approachCell(cellRef.current, goal, dt)
      cellRef.current = next
      setCell(next)
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
  }

  useLayoutEffect(() => {
    targetRef.current = target
    zoomingRef.current = zooming
    const widthChanged = widthRef.current !== target.width
    widthRef.current = target.width
    if (zooming) {
      start()
      return
    }
    if (widthChanged || frame.current === 0) {
      cellRef.current = target.cell
      setCell(target.cell)
    }
  }, [target, zooming])

  useEffect(() => {
    const running = frame
    return () => {
      if (running.current) cancelAnimationFrame(running.current)
      running.current = 0
    }
  }, [])

  if (!zooming && Math.abs(cell - target.cell) <= 0.2) return target
  return withCell(target, cell)
}
