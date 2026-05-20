import { useState, useRef } from "react";

// ─── Brand tokens ──────────────────────────────────────────────────────────
const G      = "#00D46A";
const BG     = "#080E0A";
const CARD   = "#0D1510";
const BORDER = "#1A2E24";
const MUTED  = "#4A6B58";
const TEXT   = "#E8F5EE";
const TEXT2  = "#8BADA0";

// ─── API helper ────────────────────────────────────────────────────────────
// All calls go to /api/claude (Vercel serverless proxy).
// The password is stored in localStorage after the first successful call.
async function callClaude(body, password) {
  const res = await fetch("/api/claude", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-access-password": password,
    },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new Error("UNAUTHORIZED");
  if (!res.ok) throw new Error("API error " + res.status);
  return res.json();
}

// ─── ICP scoring prompt ────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are a B2B sales intelligence analyst for RetailIQ Consulting, a retail media infrastructure company that operates in developing markets (primarily Latin America and the Caribbean).

Your job is to research a company and score it against three Ideal Customer Profiles (ICPs). Use web search to find information about the company before scoring.

--- ICP DEFINITIONS ---

ICP-A: Direct Retailer
A mid-to-large e-commerce retailer with traffic or first-party data (loyalty/CRM), and a supplier base willing to pay for on-site advertising. No existing retail media solution.

Scoring criteria (0=No, 1=Partial, 2=Yes):
1. Monthly traffic (x3): 0=<100K UV/mo, 1=100K-500K UV/mo, 2=>500K UV/mo
2. Data/loyalty asset (x2): 0=No CRM or loyalty, 1=Basic CRM or email list, 2=Loyalty program >=100K members
3. Brand/supplier relationships (x2): 0=No direct brand contacts, 1=Some brand relationships, 2=Active supplier network with co-op budget
4. Platform compatibility (x2): 0=Custom/proprietary stack, 1=Other platform, 2=Shopify or VTEX
5. E-commerce team maturity (x1): 0=No dedicated team, 1=Small operational team, 2=Dedicated team with revenue targets
6. Market fit (x1): 0=Outside target markets, 1=Secondary market, 2=Primary LatAm/Caribbean market
7. Revenue model openness (x1): 0=Requires upfront fee, 1=Open to discussion, 2=Receptive to revenue-share

ICP-B: Platform Operator
A SaaS or managed e-commerce platform hosting 50+ merchant storefronts. The platform CONTROLS and OPERATES the merchant stores on its own infrastructure (not just builds them). Key test: does the platform OWN the infrastructure after go-live?

Scoring criteria (0=No, 1=Partial, 2=Yes):
1. Merchant base size (x3): 0=<50 merchants, 1=50-200 merchants, 2=>200 merchants
2. Frontend control (x3): 0=No frontend access, 1=Partial control, 2=Full frontend control of merchant stores
3. Merchant revenue model maturity (x2): 0=Micro-SMBs only, 1=Mixed base, 2=Significant branded merchants with ad budgets
4. Geographic spread (x2): 0=Single small market, 1=Multi-country or medium market, 2=Multi-country LatAm
5. API architecture (x2): 0=Monolithic/no API, 1=Partial API, 2=Open API
6. Partnership appetite (x1): 0=No interest in third-party layers, 1=Open but no program, 2=Active partner program
7. Retention pressure (x1): 0=Low churn, 1=Moderate churn, 2=High churn or active need to add value

ICP-C: Channel Partner / Agency
A digital or e-commerce agency with an established RETAILER client base that can introduce RetailIQ to those retailers. Key test: does the agency have ongoing influence over retailer clients platform and tooling decisions?

Scoring criteria (0=No, 1=Partial, 2=Yes):
1. Retail client portfolio (x3): 0=No retail clients, 1=1-5 retail e-commerce clients, 2=>5 active retail e-commerce clients
2. Orientation fit (x3): 0=Creative-only agency, 1=Performance/digital with some retail exposure, 2=E-commerce specialist (VTEX/Shopify partner) or retail media agency
3. Demand-side access (x2): 0=No brand advertiser relationships, 1=Some brand relationships but no media mandate, 2=Manages media budgets for retail-category brands
4. Geographic coverage (x2): 0=Outside target markets, 1=One target market, 2=Multi-market presence in LatAm
5. Revenue model compatibility (x2): 0=Commission/retainer only, 1=Open to hybrid models, 2=Actively seeking rev-share partnerships
6. Tech posture (x1): 0=No appetite for third-party infrastructure, 1=Willing to white-label or co-brand, 2=Actively building/selling adtech solutions
7. Client decision-making influence (x1): 0=Execution-only role, 1=Some advisory role, 2=Trusted strategic partner with buying influence

--- CRITICAL DISTINCTIONS ---
- Fenicio (Uruguay) = ICP-B: They HOST and OPERATE e-commerce stores for 500+ clients on their own platform. They control the infrastructure.
- Triciclo (Mexico) = ICP-C: They BUILD Shopify stores for clients, then the client owns their own Shopify account. Triciclo is the introducer, not the operator.
- A company can score above threshold for multiple ICPs. Always report the PRIMARY fit first.

--- OUTPUT FORMAT ---
Respond ONLY with a valid JSON object, no markdown, no backticks, no preamble:
{
  "company_name": "...",
  "country": "...",
  "category": "...",
  "description": "2-sentence summary of what the company does",
  "primary_icp": "A" or "B" or "C" or "NONE",
  "disqualified": true or false,
  "disqualification_reason": "..." or null,
  "scores": {
    "A": { "total": 0, "tier": "Tier 1" or "Tier 2" or "Disqualified", "criteria": [{"name":"...","weight":1,"score":0,"points":0,"note":"max 12 words"}] },
    "B": { "total": 0, "tier": "Tier 1" or "Tier 2" or "Disqualified", "criteria": [] },
    "C": { "total": 0, "tier": "Tier 1" or "Tier 2" or "Disqualified", "criteria": [] }
  },
  "recommended_action": "1-2 sentence recommended sales action",
  "key_contact_hint": "Suggested title or contact to look for",
  "confidence": "high" or "medium" or "low",
  "confidence_note": "..." or null
}

Tier thresholds: Tier 1 = 18-24, Tier 2 = 12-17, Disqualified less than 12.
CRITICAL: Keep every note field under 12 words. No quotes or special characters inside note strings.`;

// ─── Scan function ─────────────────────────────────────────────────────────
async function scanCompany(input, password) {
  // Step 1: research with web search
  const d1 = await callClaude({
    model: "claude-sonnet-4-20250514",
    max_tokens: 1000,
    tools: [{ type: "web_search_20250305", name: "web_search" }],
    messages: [{
      role: "user",
      content: "Research the company: " + input + ". Find: what they do, business model, geography, e-commerce platform (Shopify/VTEX/other/none), whether they HOST merchant stores on their own infrastructure or BUILD stores for clients, merchant or client base size, loyalty/CRM programs, monthly web traffic, and whether they are a retailer, a platform operator, or an agency. Summarize in plain text."
    }]
  }, password);
  const research = d1.content.filter(b => b.type === "text").map(b => b.text).join(" ");

  // Step 2: score as JSON only
  const scoringPrompt = SYSTEM_PROMPT + "\n\nCRITICAL: Your entire response must be a single valid JSON object. No preamble, no explanation, no markdown, no backticks. Begin with { and end with }.";
  const d2 = await callClaude({
    model: "claude-sonnet-4-20250514",
    max_tokens: 4000,
    system: scoringPrompt,
    messages: [{ role: "user", content: "Score this company against all three RetailIQ ICPs and return the JSON object.\n\nCompany queried: " + input + "\n\nResearch findings:\n" + research }]
  }, password);
  const raw = d2.content.filter(b => b.type === "text").map(b => b.text).join("");
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s === -1 || e === -1) throw new Error("No JSON found. Got: " + raw.slice(0, 120));
  return JSON.parse(raw.slice(s, e + 1));
}

// ─── Prospects function ────────────────────────────────────────────────────
const PROSPECT_SYSTEM = `You are a retail market intelligence analyst. Identify active e-commerce retailers in a given country that could be prospects for a retail media advertising platform.

Return ONLY a valid JSON array. No preamble, no markdown, no backticks. Start with [ and end with ].

Each item: {"name":"...","url":"https://...","category":"...","size":"Large|Mid|Small","platform":"Shopify|VTEX|Custom|Unknown","notes":"One short sentence under 15 words"}

Rules: only active e-commerce sites; exclude pure marketplaces; exclude brands without retail ops; 10-20 results; no quotes inside note strings.`;

async function fetchProspects(market, password) {
  const d1 = await callClaude({
    model: "claude-sonnet-4-20250514",
    max_tokens: 1000,
    tools: [{ type: "web_search_20250305", name: "web_search" }],
    messages: [{
      role: "user",
      content: "Find the top e-commerce retailers in " + market + " with their own online store. Include supermarkets, department stores, electronics, pharmacies, fashion, home goods. List names, websites, and brief description."
    }]
  }, password);
  const research = d1.content.filter(b => b.type === "text").map(b => b.text).join(" ");

  const d2 = await callClaude({
    model: "claude-sonnet-4-20250514",
    max_tokens: 3000,
    system: PROSPECT_SYSTEM,
    messages: [{ role: "user", content: "Market: " + market + "\n\nResearch:\n" + research + "\n\nReturn the JSON array." }]
  }, password);
  const raw = d2.content.filter(b => b.type === "text").map(b => b.text).join("");
  const s = raw.indexOf("[");
  const e = raw.lastIndexOf("]");
  if (s === -1 || e === -1) throw new Error("No JSON array found");
  return JSON.parse(raw.slice(s, e + 1));
}

// ─── Login screen ──────────────────────────────────────────────────────────
function Login({ onAuth }) {
  const [pw, setPw] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const attempt = async () => {
    if (!pw.trim()) return;
    setLoading(true);
    setError(null);
    try {
      // Test call: minimal API call to verify password
      await callClaude({
        model: "claude-sonnet-4-20250514",
        max_tokens: 10,
        messages: [{ role: "user", content: "ping" }]
      }, pw.trim());
      localStorage.setItem("riq_pw", pw.trim());
      onAuth(pw.trim());
    } catch (e) {
      if (e.message === "UNAUTHORIZED") {
        setError("Incorrect password. Contact Pablo or Martin for access.");
      } else {
        setError("Connection error: " + e.message);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: BG, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Mono', monospace" }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Syne:wght@700;800&display=swap');`}</style>
      <div style={{ width: 380, padding: 40, background: CARD, border: "1px solid " + BORDER, borderRadius: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 32 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 3, width: 32, height: 32 }}>
            {[0,1,2,3].map(i => <div key={i} style={{ borderRadius: 2, background: i === 1 ? G : BORDER }} />)}
          </div>
          <div>
            <div style={{ fontFamily: "Syne, sans-serif", fontSize: 18, fontWeight: 800, color: TEXT }}>RetailIQ</div>
            <div style={{ fontSize: 11, color: MUTED }}>ICP Scanner</div>
          </div>
        </div>
        <div style={{ fontSize: 13, color: TEXT2, marginBottom: 24, lineHeight: 1.6 }}>
          Internal tool. Enter your access password to continue.
        </div>
        <input
          type="password"
          value={pw}
          onChange={e => setPw(e.target.value)}
          onKeyDown={e => e.key === "Enter" && attempt()}
          placeholder="Access password"
          autoFocus
          style={{ width: "100%", background: BG, border: "1px solid " + BORDER, borderRadius: 8, padding: "12px 14px", color: TEXT, fontSize: 14, fontFamily: "inherit", outline: "none", boxSizing: "border-box", marginBottom: 12 }}
        />
        {error && (
          <div style={{ fontSize: 12, color: "#FF7B7B", marginBottom: 12, lineHeight: 1.5 }}>{error}</div>
        )}
        <button
          onClick={attempt}
          disabled={loading || !pw.trim()}
          style={{ width: "100%", background: loading ? BORDER : G, color: loading ? MUTED : BG, border: "none", borderRadius: 8, padding: "12px", fontSize: 14, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer", fontFamily: "inherit" }}
        >
          {loading ? "Verifying..." : "Enter"}
        </button>
      </div>
    </div>
  );
}

// ─── Helpers ───────────────────────────────────────────────────────────────
const ICP_COLORS  = { A: "#00D46A", B: "#3B9EFF", C: "#FF9F3B", NONE: "#4A6B58" };
const ICP_LABELS  = { A: "Direct Retailer", B: "Platform Operator", C: "Channel Partner", NONE: "No fit" };
const TIER_COLORS = { "Tier 1": "#00D46A", "Tier 2": "#FFD23B", "Disqualified": "#4A6B58" };
const SIZE_COLORS = { Large: "#00D46A", Mid: "#FFD23B", Small: "#8BADA0" };
const PLAT_COLORS = { Shopify: "#96BF48", VTEX: "#F0174B", Custom: "#3B9EFF", Unknown: "#4A6B58" };

function ScoreBar({ value, max = 24 }) {
  const pct = Math.round((value / max) * 100);
  const color = value >= 18 ? G : value >= 12 ? "#FFD23B" : MUTED;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <div style={{ flex: 1, height: 6, background: BORDER, borderRadius: 3, overflow: "hidden" }}>
        <div style={{ width: pct + "%", height: "100%", background: color, borderRadius: 3, transition: "width 0.8s ease" }} />
      </div>
      <span style={{ fontFamily: "monospace", fontSize: 13, color: TEXT2, minWidth: 40, textAlign: "right" }}>{value}/{max}</span>
    </div>
  );
}

function CriteriaRow({ c }) {
  const pts = c.score * c.weight;
  const maxPts = 2 * c.weight;
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "8px 0", borderBottom: "1px solid " + BORDER }}>
      <div style={{ display: "flex", gap: 4, flexShrink: 0, paddingTop: 2 }}>
        {Array.from({ length: maxPts }).map((_, i) => (
          <div key={i} style={{ width: 8, height: 8, borderRadius: "50%", background: i < pts ? G : BORDER }} />
        ))}
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 12, color: TEXT2, marginBottom: 2 }}>{c.name} <span style={{ color: MUTED }}>x{c.weight}</span></div>
        <div style={{ fontSize: 11, color: MUTED, lineHeight: 1.4 }}>{c.note}</div>
      </div>
      <div style={{ fontFamily: "monospace", fontSize: 13, color: pts > 0 ? TEXT : MUTED, flexShrink: 0 }}>{pts}pt</div>
    </div>
  );
}

function ResultCard({ result, compact = false }) {
  const [openICP, setOpenICP] = useState(result.primary_icp !== "NONE" ? result.primary_icp : null);
  const color = ICP_COLORS[result.primary_icp] || ICP_COLORS.NONE;
  return (
    <div style={{ background: CARD, border: "1px solid " + BORDER, borderRadius: 12, overflow: "hidden" }}>
      <div style={{ padding: "18px 20px", borderBottom: "1px solid " + BORDER, display: "flex", alignItems: "flex-start", gap: 14 }}>
        <div style={{ width: 44, height: 44, borderRadius: 8, background: color + "20", border: "1px solid " + color + "40", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <span style={{ fontSize: 18, fontWeight: 900, color, fontFamily: "monospace" }}>{result.primary_icp}</span>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: TEXT, marginBottom: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{result.company_name}</div>
          <div style={{ fontSize: 12, color: TEXT2 }}>{result.country} · {result.category}</div>
        </div>
        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color, background: color + "15", padding: "3px 10px", borderRadius: 20, border: "1px solid " + color + "30" }}>
            {ICP_LABELS[result.primary_icp]}
          </div>
          {result.confidence !== "high" && (
            <div style={{ fontSize: 11, color: MUTED, marginTop: 4 }}>warning {result.confidence} confidence</div>
          )}
        </div>
      </div>
      {!compact && (
        <div style={{ padding: "14px 20px", borderBottom: "1px solid " + BORDER }}>
          <p style={{ margin: 0, fontSize: 13, color: TEXT2, lineHeight: 1.6 }}>{result.description}</p>
        </div>
      )}
      <div style={{ padding: "14px 20px", borderBottom: "1px solid " + BORDER, display: "flex", gap: 12 }}>
        {["A", "B", "C"].map(icp => {
          const s = result.scores[icp];
          const active = icp === result.primary_icp;
          return (
            <div key={icp} onClick={() => setOpenICP(openICP === icp ? null : icp)}
              style={{ flex: 1, background: active ? ICP_COLORS[icp] + "12" : "transparent", border: "1px solid " + (active ? ICP_COLORS[icp] + "40" : BORDER), borderRadius: 8, padding: "10px 12px", cursor: "pointer" }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: active ? ICP_COLORS[icp] : TEXT2 }}>ICP-{icp}</span>
                <span style={{ fontSize: 11, fontWeight: 700, color: TIER_COLORS[s.tier] || MUTED }}>{s.tier}</span>
              </div>
              <ScoreBar value={s.total} />
            </div>
          );
        })}
      </div>
      {openICP && (
        <div style={{ padding: "0 20px 4px" }}>
          <div style={{ fontSize: 11, color: MUTED, padding: "10px 0 6px", textTransform: "uppercase", letterSpacing: 1 }}>ICP-{openICP} breakdown</div>
          {result.scores[openICP].criteria.map((c, i) => <CriteriaRow key={i} c={c} />)}
        </div>
      )}
      {!compact && (
        <div style={{ padding: "12px 20px", display: "flex", gap: 20 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 11, color: MUTED, marginBottom: 3, textTransform: "uppercase", letterSpacing: 1 }}>Recommended action</div>
            <div style={{ fontSize: 13, color: TEXT, lineHeight: 1.5 }}>{result.recommended_action}</div>
          </div>
          <div style={{ flexShrink: 0, maxWidth: 180 }}>
            <div style={{ fontSize: 11, color: MUTED, marginBottom: 3, textTransform: "uppercase", letterSpacing: 1 }}>Contact target</div>
            <div style={{ fontSize: 13, color: TEXT2 }}>{result.key_contact_hint}</div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Single scan ───────────────────────────────────────────────────────────
function SingleScan({ password }) {
  const [input, setInput]   = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult]   = useState(null);
  const [error, setError]     = useState(null);

  const run = async () => {
    if (!input.trim()) return;
    setLoading(true); setResult(null); setError(null);
    try {
      setResult(await scanCompany(input.trim(), password));
    } catch (e) {
      setError("Scan failed: " + e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", gap: 12 }}>
        <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === "Enter" && run()}
          placeholder="Company name or URL  (e.g. Fenicio, https://triciclo.mx)"
          style={{ flex: 1, background: CARD, border: "1px solid " + BORDER, borderRadius: 8, padding: "12px 16px", color: TEXT, fontSize: 14, fontFamily: "inherit", outline: "none" }} />
        <button onClick={run} disabled={loading || !input.trim()}
          style={{ background: loading ? BORDER : G, color: loading ? MUTED : BG, border: "none", borderRadius: 8, padding: "12px 24px", fontSize: 14, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer", whiteSpace: "nowrap" }}>
          {loading ? "Scanning..." : "Scan"}
        </button>
      </div>
      {loading && (
        <div style={{ background: CARD, border: "1px solid " + BORDER, borderRadius: 12, padding: 28, textAlign: "center" }}>
          <div style={{ fontSize: 13, color: MUTED, marginBottom: 10 }}>Researching and scoring against ICP profiles...</div>
          <div style={{ display: "flex", justifyContent: "center", gap: 6 }}>
            {["A","B","C"].map((l, i) => (
              <div key={l} style={{ width: 32, height: 32, borderRadius: 6, background: ICP_COLORS[l] + "20", border: "1px solid " + ICP_COLORS[l] + "40", display: "flex", alignItems: "center", justifyContent: "center", animation: "pulse 1.2s ease-in-out " + (i * 0.2) + "s infinite" }}>
                <span style={{ fontSize: 13, fontWeight: 800, color: ICP_COLORS[l], fontFamily: "monospace" }}>{l}</span>
              </div>
            ))}
          </div>
          <style>{`@keyframes pulse { 0%,100%{opacity:0.3} 50%{opacity:1} }`}</style>
        </div>
      )}
      {error && <div style={{ background: "#2A0A0A", border: "1px solid #5A1A1A", borderRadius: 8, padding: 16, fontSize: 13, color: "#FF7B7B" }}>{error}</div>}
      {result && <ResultCard result={result} />}
    </div>
  );
}

// ─── Bulk scan ─────────────────────────────────────────────────────────────
function BulkScan({ password }) {
  const [raw, setRaw]         = useState("");
  const [results, setResults] = useState([]);
  const [current, setCurrent] = useState(null);
  const [running, setRunning] = useState(false);
  const [done, setDone]       = useState(0);
  const [errors, setErrors]   = useState([]);
  const abortRef              = useRef(false);
  const lines = raw.split("\n").map(l => l.trim()).filter(Boolean);

  const run = async () => {
    if (!lines.length) return;
    abortRef.current = false;
    setRunning(true); setResults([]); setErrors([]); setDone(0);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (abortRef.current) break;
      const inp = lines[i];
      setCurrent(inp);
      try {
        const r = await scanCompany(inp, password);
        out.push(r);
        setResults([...out]);
      } catch (e) {
        setErrors(prev => [...prev, inp + ": " + e.message]);
      }
      setDone(i + 1);
    }
    setCurrent(null); setRunning(false);
  };

  const exportCSV = () => {
    const cols = ["company_name","country","category","primary_icp","score_A","tier_A","score_B","tier_B","score_C","tier_C","recommended_action"];
    const rows = results.map(r => [r.company_name,r.country,r.category,r.primary_icp,r.scores.A.total,r.scores.A.tier,r.scores.B.total,r.scores.B.tier,r.scores.C.total,r.scores.C.tier,'"'+r.recommended_action+'"']);
    const csv  = [cols.join(","), ...rows.map(r => r.join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "RetailIQ_ICP_Scan_Results.csv";
    a.click();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <div style={{ fontSize: 12, color: MUTED, marginBottom: 8 }}>One company name or URL per line ({lines.length} loaded)</div>
        <textarea value={raw} onChange={e => setRaw(e.target.value)}
          placeholder={"Fenicio\nhttps://triciclo.mx\nComandato Ecuador\nGollo Costa Rica\nHiraoka Peru"}
          style={{ width: "100%", height: 160, background: CARD, border: "1px solid " + BORDER, borderRadius: 8, padding: "12px 16px", color: TEXT, fontSize: 13, fontFamily: "inherit", outline: "none", resize: "vertical", boxSizing: "border-box" }} />
      </div>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <button onClick={run} disabled={running || !lines.length}
          style={{ background: running ? BORDER : G, color: running ? MUTED : BG, border: "none", borderRadius: 8, padding: "11px 22px", fontSize: 14, fontWeight: 700, cursor: running ? "not-allowed" : "pointer" }}>
          {running ? "Scanning " + done + "/" + lines.length + "..." : "Scan " + lines.length + " companies"}
        </button>
        {running && <button onClick={() => { abortRef.current = true; }} style={{ background: "transparent", color: "#FF7B7B", border: "1px solid #5A1A1A", borderRadius: 8, padding: "11px 18px", fontSize: 13, cursor: "pointer" }}>Stop</button>}
        {results.length > 0 && !running && <button onClick={exportCSV} style={{ background: "transparent", color: G, border: "1px solid " + G + "40", borderRadius: 8, padding: "11px 18px", fontSize: 13, cursor: "pointer", marginLeft: "auto" }}>Export CSV</button>}
      </div>
      {running && current && (
        <div style={{ background: CARD, border: "1px solid " + BORDER, borderRadius: 8, padding: "12px 16px", fontSize: 13, color: MUTED }}>
          <div style={{ height: 3, background: BORDER, borderRadius: 2, marginBottom: 10, overflow: "hidden" }}>
            <div style={{ width: ((done / lines.length) * 100) + "%", height: "100%", background: G, borderRadius: 2, transition: "width 0.4s" }} />
          </div>
          Scanning: <span style={{ color: TEXT }}>{current}</span>
        </div>
      )}
      {errors.length > 0 && (
        <div style={{ background: "#2A0A0A", border: "1px solid #5A1A1A", borderRadius: 8, padding: 14 }}>
          {errors.map((e, i) => <div key={i} style={{ fontSize: 12, color: "#FF7B7B" }}>{e}</div>)}
        </div>
      )}
      {results.length > 0 && (
        <div>
          <div style={{ fontSize: 12, color: MUTED, marginBottom: 10 }}>{results.length} results · click a row to expand</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 100px 120px 70px 70px 70px", gap: 12, padding: "8px 14px", fontSize: 11, color: MUTED, textTransform: "uppercase", letterSpacing: 0.8 }}>
            <span>Company</span><span>Country</span><span>Category</span><span>ICP-A</span><span>ICP-B</span><span>ICP-C</span>
          </div>
          {results.map((r, i) => <BulkRow key={i} result={r} />)}
        </div>
      )}
    </div>
  );
}

function BulkRow({ result }) {
  const [open, setOpen] = useState(false);
  const col = ICP_COLORS[result.primary_icp] || ICP_COLORS.NONE;
  const Pill = ({ icp }) => {
    const s = result.scores[icp];
    const c = TIER_COLORS[s.tier] || MUTED;
    const active = icp === result.primary_icp;
    return <span style={{ fontFamily: "monospace", fontSize: 12, color: c, background: c + (active ? "25" : "10"), padding: "2px 7px", borderRadius: 4, fontWeight: active ? 700 : 400 }}>{s.total}</span>;
  };
  return (
    <div>
      <div onClick={() => setOpen(!open)}
        style={{ display: "grid", gridTemplateColumns: "1fr 100px 120px 70px 70px 70px", gap: 12, padding: "10px 14px", background: open ? CARD : "transparent", border: "1px solid " + (open ? col + "40" : "transparent"), borderRadius: 8, cursor: "pointer", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 24, height: 24, borderRadius: 5, background: col + "20", border: "1px solid " + col + "40", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <span style={{ fontSize: 11, fontWeight: 900, color: col, fontFamily: "monospace" }}>{result.primary_icp}</span>
          </div>
          <span style={{ fontSize: 13, color: TEXT, fontWeight: 600 }}>{result.company_name}</span>
        </div>
        <span style={{ fontSize: 12, color: TEXT2 }}>{result.country}</span>
        <span style={{ fontSize: 12, color: TEXT2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{result.category}</span>
        <Pill icp="A" /><Pill icp="B" /><Pill icp="C" />
      </div>
      {open && <div style={{ margin: "4px 0 8px", paddingLeft: 12 }}><ResultCard result={result} compact={false} /></div>}
    </div>
  );
}

// ─── Prospects ────────────────────────────────────────────────────────────
function Prospects({ password }) {
  const [market, setMarket]   = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const [error, setError]     = useState(null);
  const [selected, setSelected] = useState([]);

  const run = async () => {
    if (!market.trim()) return;
    setLoading(true); setResults([]); setError(null); setSelected([]);
    try { setResults(await fetchProspects(market.trim(), password)); }
    catch(e) { setError("Failed: " + e.message); }
    finally { setLoading(false); }
  };

  const toggle    = name => setSelected(prev => prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name]);
  const toggleAll = () => setSelected(selected.length === results.length ? [] : results.map(r => r.name));

  const sendToBulk = () => {
    const list = (selected.length ? results.filter(r => selected.includes(r.name)) : results).map(r => r.name + " " + market).join("\n");
    navigator.clipboard.writeText(list).catch(() => {});
    alert("Copied " + (selected.length || results.length) + " companies. Paste into Bulk Scan.");
  };

  const exportCSV = () => {
    const cols = ["name","url","category","size","platform","notes"];
    const rows = results.map(r => cols.map(c => '"' + (r[c] || "").replace(/"/g, "'") + '"').join(","));
    const csv  = [cols.join(","), ...rows].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "RetailIQ_Prospects_" + market.replace(/\s+/g, "_") + ".csv";
    a.click();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", gap: 12 }}>
        <input value={market} onChange={e => setMarket(e.target.value)} onKeyDown={e => e.key === "Enter" && run()}
          placeholder="Enter a market  (e.g. Colombia, Bolivia, Guatemala)"
          style={{ flex: 1, background: CARD, border: "1px solid " + BORDER, borderRadius: 8, padding: "12px 16px", color: TEXT, fontSize: 14, fontFamily: "inherit", outline: "none" }} />
        <button onClick={run} disabled={loading || !market.trim()}
          style={{ background: loading ? BORDER : G, color: loading ? MUTED : BG, border: "none", borderRadius: 8, padding: "12px 24px", fontSize: 14, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer", whiteSpace: "nowrap" }}>
          {loading ? "Searching..." : "Find prospects"}
        </button>
      </div>
      {loading && (
        <div style={{ background: CARD, border: "1px solid " + BORDER, borderRadius: 12, padding: 28, textAlign: "center" }}>
          <div style={{ fontSize: 13, color: MUTED, marginBottom: 8 }}>Searching for e-commerce retailers in {market}...</div>
          <div style={{ fontSize: 11, color: MUTED }}>This takes about 30 seconds</div>
        </div>
      )}
      {error && <div style={{ background: "#2A0A0A", border: "1px solid #5A1A1A", borderRadius: 8, padding: 16, fontSize: 13, color: "#FF7B7B" }}>{error}</div>}
      {results.length > 0 && (
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <span style={{ fontSize: 12, color: MUTED }}>{results.length} prospects found in {market}</span>
            <button onClick={toggleAll} style={{ background: "transparent", color: TEXT2, border: "1px solid " + BORDER, borderRadius: 6, padding: "5px 12px", fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>
              {selected.length === results.length ? "Deselect all" : "Select all"}
            </button>
            <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
              <button onClick={sendToBulk} style={{ background: G + "15", color: G, border: "1px solid " + G + "40", borderRadius: 6, padding: "6px 14px", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
                {selected.length ? "Send " + selected.length + " to Bulk Scan" : "Send all to Bulk Scan"}
              </button>
              <button onClick={exportCSV} style={{ background: "transparent", color: TEXT2, border: "1px solid " + BORDER, borderRadius: 6, padding: "6px 14px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Export CSV</button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 16, marginBottom: 10 }}>
            {Object.entries(SIZE_COLORS).map(([k, c]) => <span key={k} style={{ fontSize: 11, color: TEXT2 }}><span style={{ color: c }}>o</span> {k}</span>)}
            <span style={{ color: BORDER }}>|</span>
            {Object.entries(PLAT_COLORS).map(([k, c]) => <span key={k} style={{ fontSize: 10, fontWeight: 700, background: c + "30", color: c, padding: "1px 6px", borderRadius: 3 }}>{k}</span>)}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {results.map((r, i) => {
              const sel = selected.includes(r.name);
              return (
                <div key={i} onClick={() => toggle(r.name)}
                  style={{ display: "grid", gridTemplateColumns: "24px 1fr 120px 70px 80px", gap: 12, padding: "10px 14px", background: sel ? G + "10" : CARD, border: "1px solid " + (sel ? G + "40" : BORDER), borderRadius: 8, cursor: "pointer", alignItems: "center" }}>
                  <div style={{ width: 16, height: 16, borderRadius: 4, border: "1px solid " + (sel ? G : BORDER), background: sel ? G : "transparent", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    {sel && <span style={{ fontSize: 10, color: BG, fontWeight: 900 }}>v</span>}
                  </div>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: TEXT }}>{r.name}</span>
                      <a href={r.url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ fontSize: 11, color: MUTED, textDecoration: "none" }}>
                        {r.url ? r.url.replace(/^https?:\/\//, "").replace(/\/$/, "") : ""} up
                      </a>
                    </div>
                    <div style={{ fontSize: 11, color: MUTED }}>{r.notes}</div>
                  </div>
                  <span style={{ fontSize: 11, color: TEXT2 }}>{r.category}</span>
                  <span style={{ fontSize: 11, color: SIZE_COLORS[r.size] || MUTED }}>o {r.size}</span>
                  <span style={{ fontSize: 10, fontWeight: 700, background: (PLAT_COLORS[r.platform] || MUTED) + "25", color: PLAT_COLORS[r.platform] || MUTED, padding: "3px 8px", borderRadius: 4, textAlign: "center" }}>{r.platform}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main app ─────────────────────────────────────────────────────────────
export default function App() {
  const [password, setPassword] = useState(() => localStorage.getItem("riq_pw") || null);
  const [tab, setTab] = useState("single");

  if (!password) return <Login onAuth={setPassword} />;

  return (
    <div style={{ minHeight: "100vh", background: BG, padding: "32px 28px", fontFamily: "'DM Mono', 'Courier New', monospace" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@300;400;500&family=Syne:wght@600;700;800&display=swap');
        * { box-sizing: border-box; }
        input::placeholder, textarea::placeholder { color: #4A6B58; }
        input:focus, textarea:focus { border-color: #1A4D30 !important; box-shadow: 0 0 0 3px rgba(0,212,106,0.08); }
        ::-webkit-scrollbar { width: 6px; } ::-webkit-scrollbar-track { background: #080E0A; } ::-webkit-scrollbar-thumb { background: #1A2E24; border-radius: 3px; }
      `}</style>

      <div style={{ marginBottom: 32, display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 8 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 3, width: 28, height: 28 }}>
              {[0,1,2,3].map(i => <div key={i} style={{ borderRadius: 2, background: i === 1 ? G : "#1A2E24" }} />)}
            </div>
            <span style={{ fontFamily: "Syne, sans-serif", fontSize: 22, fontWeight: 800, color: TEXT, letterSpacing: -0.5 }}>
              RetailIQ <span style={{ color: G }}>ICP Scanner</span>
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: MUTED, paddingLeft: 42 }}>AI-powered prospect classification against Direct Retailer · Platform Operator · Channel Partner</p>
        </div>
        <button onClick={() => { localStorage.removeItem("riq_pw"); setPassword(null); }}
          style={{ background: "transparent", color: MUTED, border: "1px solid " + BORDER, borderRadius: 6, padding: "6px 12px", fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>
          Sign out
        </button>
      </div>

      <div style={{ display: "flex", gap: 4, marginBottom: 24, background: CARD, padding: 4, borderRadius: 10, width: "fit-content", border: "1px solid " + BORDER }}>
        {[["single","Single scan"],["bulk","Bulk scan"],["prospects","Prospects"]].map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)}
            style={{ background: tab === id ? G : "transparent", color: tab === id ? BG : TEXT2, border: "none", borderRadius: 7, padding: "8px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer", transition: "all 0.2s", fontFamily: "inherit" }}>
            {label}
          </button>
        ))}
      </div>

      {tab !== "prospects" && (
        <div style={{ display: "flex", gap: 10, marginBottom: 24, flexWrap: "wrap" }}>
          {[["A","Direct Retailer"],["B","Platform Operator"],["C","Channel Partner"]].map(([icp, label]) => (
            <div key={icp} style={{ display: "flex", alignItems: "center", gap: 8, background: CARD, border: "1px solid " + BORDER, borderRadius: 8, padding: "7px 14px" }}>
              <div style={{ width: 20, height: 20, borderRadius: 4, background: ICP_COLORS[icp] + "20", border: "1px solid " + ICP_COLORS[icp] + "50", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <span style={{ fontSize: 10, fontWeight: 900, color: ICP_COLORS[icp], fontFamily: "monospace" }}>{icp}</span>
              </div>
              <span style={{ fontSize: 12, color: TEXT2 }}>{label}</span>
            </div>
          ))}
          <div style={{ display: "flex", alignItems: "center", gap: 16, marginLeft: "auto", background: CARD, border: "1px solid " + BORDER, borderRadius: 8, padding: "7px 14px" }}>
            {[["18-24", G, "Tier 1"],["12-17","#FFD23B","Tier 2"],["<12",MUTED,"Out"]].map(([range, c, label]) => (
              <span key={label} style={{ fontSize: 11, color: TEXT2 }}><span style={{ color: c, fontWeight: 700 }}>{range}</span> {label}</span>
            ))}
          </div>
        </div>
      )}

      {tab === "single"     && <SingleScan  password={password} />}
      {tab === "bulk"       && <BulkScan    password={password} />}
      {tab === "prospects"  && <Prospects   password={password} />}
    </div>
  );
}
