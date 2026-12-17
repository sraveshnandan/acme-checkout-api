import React, { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const scenarios = [
  ["success", "Healthy checkout"],
  ["database", "Database timeout"],
  ["dependency", "Dependency outage"],
  ["validation", "Validation failure"],
  ["auth", "Auth rejection"],
  ["network", "Network failure"],
  ["critical", "Critical invariant"],
];

async function readJson(url, options) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

function App() {
  const [health, setHealth] = useState(null);
  const [scenario, setScenario] = useState("database");
  const [busy, setBusy] = useState(false);
  const [feed, setFeed] = useState([]);

  const selectedLabel = useMemo(
    () => scenarios.find(([value]) => value === scenario)?.[1] || "Scenario",
    [scenario],
  );

  async function refreshHealth() {
    const { response, body } = await readJson("/health");
    setHealth({ ok: response.ok, ...body });
  }

  useEffect(() => {
    void refreshHealth();
  }, []);

  function addFeed(entry) {
    setFeed((current) => [entry, ...current].slice(0, 8));
  }

  async function runCheckout() {
    setBusy(true);
    const started = performance.now();
    const { response, body } = await readJson(`/api/checkout?scenario=${encodeURIComponent(scenario)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cart: [{ sku: "acme-pro", quantity: 1 }], total: 129 }),
    });
    addFeed({
      label: selectedLabel,
      status: response.ok ? "success" : "failure",
      statusCode: response.status,
      requestId: response.headers.get("x-request-id") || body.requestId || "unknown",
      duration: `${Math.round(performance.now() - started)}ms`,
    });
    setBusy(false);
  }

  async function runBurst() {
    setBusy(true);
    const { response, body } = await readJson(`/api/fail/burst?count=5&kind=${encodeURIComponent(scenario === "success" ? "database" : scenario)}`);
    addFeed({
      label: `${scenario === "success" ? "Database timeout" : selectedLabel} burst`,
      status: response.ok || response.status === 202 ? "accepted" : "failure",
      statusCode: response.status,
      requestId: response.headers.get("x-request-id") || body.requestId || "unknown",
      duration: `${body.count || 0} events · ${body.telemetry || "unknown"}`,
    });
    setBusy(false);
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brandmark">A</div>
        <div>
          <p className="brand">Acme Checkout</p>
          <p className="subbrand">Operations console</p>
        </div>
        <div className="environment"><span className="pulse" /> STAGING</div>
      </header>

      <section className="hero">
        <div>
          <p className="eyebrow">Live service surface</p>
          <h1>Checkout reliability, in plain sight.</h1>
          <p className="lede">Use this console to exercise the API and watch XecureCode receive, classify, and correlate each failure.</p>
        </div>
        <button className="quietButton" onClick={refreshHealth}>Refresh health</button>
      </section>

      <section className="metrics" aria-label="Service status">
        <div><span>Service</span><strong>{health?.service || "Loading"}</strong></div>
        <div><span>Release</span><strong>{health?.release || "—"}</strong></div>
        <div><span>Uptime</span><strong>{health ? `${health.uptimeSeconds}s` : "—"}</strong></div>
        <div><span>Telemetry</span><strong className={health?.telemetry === "enabled" ? "good" : "warn"}>{health?.telemetry || "checking"}</strong></div>
      </section>

      <section className="workspace">
        <div className="panel controls">
          <div className="panelHeading"><div><p className="eyebrow">Scenario lab</p><h2>Exercise a checkout</h2></div><span className="tag">SDK wired</span></div>
          <label htmlFor="scenario">Failure scenario</label>
          <select id="scenario" value={scenario} onChange={(event) => setScenario(event.target.value)}>
            {scenarios.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <p className="hint">The request is real. Failures are deterministic and limited to this staging service.</p>
          <div className="actions">
            <button className="primaryButton" disabled={busy} onClick={runCheckout}>{busy ? "Running…" : "Run checkout"}</button>
            <button className="secondaryButton" disabled={busy} onClick={runBurst}>Send 5-event burst</button>
          </div>
          <div className="routeNote"><code>POST /api/checkout</code><span>·</span><span>request IDs included</span></div>
        </div>

        <div className="panel feedPanel">
          <div className="panelHeading"><div><p className="eyebrow">Request feed</p><h2>Latest activity</h2></div><span className="count">{feed.length} records</span></div>
          {feed.length === 0 ? <div className="empty"><span className="emptyDot" />Run a scenario to create an observable request.</div> : <div className="feed">{feed.map((entry, index) => <article className="feedItem" key={`${entry.requestId}-${index}`}><div className={`statusDot ${entry.status}`} /><div className="feedBody"><strong>{entry.label}</strong><span>{entry.statusCode} · {entry.duration}</span><code>{entry.requestId}</code></div></article>)}</div>}
        </div>
      </section>

      <footer><span>Acme Checkout API</span><span>Events are delivered to XecureCode asynchronously.</span></footer>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<StrictMode><App /></StrictMode>);
