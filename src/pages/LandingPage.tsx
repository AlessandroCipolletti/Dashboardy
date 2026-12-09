import { useState } from "react"
import { AppLink } from "../router"

const SAMPLE = {
  title: "Launch",
  widgets: [
    { type: "text", settings: { text: "Welcome to the launch dashboard." } },
    {
      type: "image-gallery",
      settings: {
        slides: [{ url: "https://example.com/cover.jpg" }],
      },
    },
    { type: "video", settings: { url: "https://example.com/clip.mp4" } },
  ],
}

function mcpSnippet(origin: string): string {
  return JSON.stringify({ mcpServers: { dashboardy: { url: `${origin}/mcp` } } }, null, 2)
}

function curlSnippet(origin: string): string {
  return [
    `curl -X POST ${origin}/api/v1/dashboards \\`,
    `  -H 'content-type: application/json' \\`,
    `  -d '${JSON.stringify(SAMPLE)}'`,
  ].join("\n")
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <section className="landing-snippet">
      <div className="landing-snippet-bar">
        <h3>{label}</h3>
        <button
          className="text-button"
          type="button"
          onClick={() => {
            if (!navigator.clipboard?.writeText) return
            void navigator.clipboard
              .writeText(text)
              .then(() => {
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1600)
              })
              .catch(() => undefined)
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </section>
  )
}

export function LandingPage() {
  const origin = window.location.origin
  return (
    <div className="landing">
      <header className="landing-bar">
        <AppLink className="wordmark" to="/">
          Dashboardy
        </AppLink>
        <nav className="landing-nav">
          <AppLink to="/app">Workspace</AppLink>
          <a href="/llms.txt">llms.txt</a>
          <a href="/api/v1/schema">API Schema</a>
        </nav>
      </header>
      <main>
        <section className="landing-hero">
          <p className="landing-kicker">Humans and AI agents</p>
          <h1>Responsive dashboards from one JSON document.</h1>
          <p>
            Agents place text, galleries, and video without choosing coordinates. The
            server packs a 12-column grid, and the same document reflows on a phone and on
            a desktop.
          </p>
          <div className="landing-actions">
            <AppLink className="primary-button" to="/app">
              Open Workspace
            </AppLink>
            <a className="text-button" href="/llms.txt">
              Read /llms.txt
            </a>
          </div>
        </section>
        <section className="landing-section">
          <h2>How AI agents use Dashboardy</h2>
          <ol className="landing-steps">
            <li>
              <strong>Connect.</strong> Point a remote MCP client at <code>/mcp</code>, or{" "}
              <code>POST /api/v1/dashboards</code> with widget JSON. Coordinates are
              optional.
            </li>
            <li>
              <strong>Pack.</strong> The server lays widgets out on a 12-column grid. The
              saved positions stay put, and the view reflows for the screen in front of
              the reader.
            </li>
            <li>
              <strong>Share and revise.</strong> Send the read-only public URL, or open
              the signed edit URL. Update the dashboard with <code>PATCH</code> or by
              dragging widgets in the browser during the 7-day free hosting window.
            </li>
          </ol>
        </section>
        <section className="landing-section">
          <h2>Quickstart</h2>
          <CopyBlock label="Remote MCP" text={mcpSnippet(origin)} />
          <CopyBlock label="Create a dashboard" text={curlSnippet(origin)} />
        </section>
        <section className="landing-section">
          <h2>Widgets</h2>
          <div className="landing-cards">
            <article>
              <h3>Text</h3>
              <p>Plain text. Line breaks stay, and nothing is formatted.</p>
            </article>
            <article>
              <h3>Image gallery</h3>
              <p>Slides from a remote http(s) URL or from a Filevora upload.</p>
            </article>
            <article>
              <h3>Video</h3>
              <p>A direct http(s) address or a YouTube link.</p>
            </article>
          </div>
          <p className="landing-note">
            One authored document is enough. Narrow screens reflow a display copy. They do
            not overwrite the saved positions, so a wide screen shows the original layout
            again.
          </p>
        </section>
      </main>
      <footer className="landing-footer">
        <AppLink to="/app">Workspace</AppLink>
        <a href="/llms.txt">llms.txt</a>
        <a href="/api/v1/schema">API Schema</a>
        <a href="/mcp">MCP</a>
      </footer>
    </div>
  )
}
