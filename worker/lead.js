// Cloudflare Worker: receives the landing-page form and adds the contact to systeme.io.
// Secrets (set in Cloudflare, never in this file):
//   SYSTEME_API_KEY  - your systeme.io public API key
// Optional variables:
//   SYSTEME_TAG_ID   - tag to apply to every new lead: its numeric ID or its exact name (e.g. mmai-free-chapter)
//   ALLOWED_ORIGINS  - comma-separated site origins allowed to call this Worker
const API = "https://api.systeme.io/api";

// Accepts a numeric tag ID, or a tag name which is looked up in systeme.io.
async function resolveTagId(value, headers) {
  const v = String(value).trim();
  if (/^\d+$/.test(v)) return Number(v);
  const r = await fetch(`${API}/tags?limit=100`, { headers });
  if (!r.ok) return null;
  const j = await r.json();
  const list = j.items || j["hydra:member"] || [];
  const t = list.find((x) => String(x.name).toLowerCase() === v.toLowerCase());
  return t ? Number(t.id) : null;
}

export default {
  async fetch(request, env) {
    const allowed = (env.ALLOWED_ORIGINS || "https://1-304-919-5044.com,https://www.1-304-919-5044.com,http://1-304-919-5044.com,http://www.1-304-919-5044.com")
      .split(",").map((s) => s.trim());
    const origin = request.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
    };
    const reply = (status, body) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return reply(405, { error: "Method not allowed" });
    if (!allowed.includes(origin)) return reply(403, { error: "Forbidden" });
    if (!env.SYSTEME_API_KEY) return reply(500, { error: "Server not configured" });

    let data;
    try { data = await request.json(); } catch { return reply(400, { error: "Bad request" }); }
    const email = String(data.email || "").trim().toLowerCase();
    const name = String(data.name || "").trim().slice(0, 80);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return reply(400, { error: "Invalid email" });

    const headers = { "X-API-Key": env.SYSTEME_API_KEY, "Content-Type": "application/json", Accept: "application/json" };
    const payload = { email, locale: "en" };
    if (name) payload.fields = [{ slug: "first_name", value: name }];

    try {
      const res = await fetch(`${API}/contacts`, { method: "POST", headers, body: JSON.stringify(payload) });
      // 422 usually means the contact already exists, which is still a good lead for the visitor.
      if (!res.ok && res.status !== 422) {
        console.error("systeme.io error", res.status, await res.text());
        return reply(502, { error: "Upstream error" });
      }
      if (res.ok && env.SYSTEME_TAG_ID) {
        // Tagging is best-effort: the lead is already saved even if this part fails.
        try {
          const c = await res.json();
          const tagId = await resolveTagId(env.SYSTEME_TAG_ID, headers);
          if (tagId) {
            await fetch(`${API}/contacts/${c.id}/tags`, { method: "POST", headers, body: JSON.stringify({ tagId }) });
          } else {
            console.error("Tag not found:", env.SYSTEME_TAG_ID);
          }
        } catch (e) { console.error("tagging failed", e); }
      }
      return reply(200, { ok: true });
    } catch (e) {
      console.error(e);
      return reply(502, { error: "Upstream error" });
    }
  },
};
