export function TextWidget({
  text,
  readOnly = false,
}: {
  text: string
  readOnly?: boolean
}) {
  const empty = text.trim() === ""
  return (
    <div className={readOnly ? "text-widget is-readonly" : "text-widget"}>
      {empty && !readOnly ? (
        <span className="text-widget-empty">Empty text widget</span>
      ) : (
        text
      )}
    </div>
  )
}
