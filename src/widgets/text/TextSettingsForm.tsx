import { useState } from "react"
import { TEXT_MAX_BYTES, byteLength, type TextSettings } from "./settings"

function clipUtf8(value: string, maxBytes: number): string {
  if (byteLength(value) <= maxBytes) return value
  let low = 0
  let high = value.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (byteLength(value.slice(0, mid)) <= maxBytes) low = mid
    else high = mid - 1
  }
  return value.slice(0, low)
}

export function TextSettingsForm({
  initial,
  onChange,
}: {
  initial: TextSettings
  onChange: (next: TextSettings) => void
}) {
  const [text, setText] = useState(initial.text)
  const bytes = byteLength(text)

  return (
    <section className="settings-section text-settings">
      <header>
        <h3>Text</h3>
        <p>Plain text only. Line breaks stay as you type them.</p>
      </header>
      <textarea
        aria-label="Widget text"
        placeholder="Write plain text..."
        value={text}
        onChange={(event) => {
          const next = clipUtf8(event.target.value, TEXT_MAX_BYTES)
          setText(next)
          onChange({ text: next })
        }}
      />
      <p className="text-settings-count">
        {text.length.toLocaleString("en-US")} characters · {bytes.toLocaleString("en-US")}{" "}
        / {TEXT_MAX_BYTES.toLocaleString("en-US")} bytes
      </p>
    </section>
  )
}
