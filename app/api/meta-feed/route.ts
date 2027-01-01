import { NextRequest, NextResponse } from "next/server"

export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * Storefront proxy to the backend Meta product feed.
 *
 * SECURITY:
 * - Never reads or injects process.env.META_CATALOG_FEED_TOKEN.
 * - Requires the caller to supply a token (header preferred; query allowed for Meta tools).
 * - Forwards only the caller-supplied credential upstream.
 * - Never echoes tokens in error bodies.
 */
function extractClientToken(req: NextRequest): { token: string; via: "header" | "query" | null } {
  const headerToken =
    req.headers.get("x-catalog-feed-token") ||
    req.headers.get("x-meta-feed-token") ||
    ""
  if (headerToken.trim()) {
    return { token: headerToken.trim(), via: "header" }
  }

  const auth = req.headers.get("authorization") || ""
  if (/^Bearer\s+/i.test(auth)) {
    return { token: auth.replace(/^Bearer\s+/i, "").trim(), via: "header" }
  }

  const q =
    req.nextUrl.searchParams.get("access_token") ||
    req.nextUrl.searchParams.get("token") ||
    ""
  if (q.trim()) {
    return { token: q.trim(), via: "query" }
  }

  return { token: "", via: null }
}

function backendFeedUrl(base: string): string {
  return `${base.replace(/\/$/, "")}/api/v1/meta/product-feed`
}

export async function GET(req: NextRequest) {
  const { token, via } = extractClientToken(req)

  if (!token) {
    return NextResponse.json(
      {
        success: false,
        message: "Missing feed access token",
        code: "UNAUTHORIZED",
      },
      {
        status: 401,
        headers: { "Cache-Control": "private, no-store" },
      },
    )
  }

  const base =
    process.env.META_FEED_API_URL ||
    process.env.NEXT_PUBLIC_API_PROXY ||
    "http://127.0.0.1:5000"

  const upstream = new URL(backendFeedUrl(base))
  // Prefer header forwarding; only put token in query when the client used query
  // (Meta Commerce Manager often uses access_token=).
  const headers: HeadersInit = {
    Accept: "text/tab-separated-values, text/plain, */*",
  }

  if (via === "header") {
    headers["X-Catalog-Feed-Token"] = token
    const auth = req.headers.get("authorization")
    if (auth) headers.Authorization = auth
  } else {
    upstream.searchParams.set("access_token", token)
  }

  try {
    const res = await fetch(upstream.toString(), { headers, cache: "no-store" })
    const body = await res.text()

    if (!res.ok) {
      try {
        const json = JSON.parse(body) as Record<string, unknown>
        // Strip any accidental token fields from upstream JSON errors
        delete json.access_token
        delete json.token
        return NextResponse.json(json, {
          status: res.status,
          headers: { "Cache-Control": "private, no-store" },
        })
      } catch {
        return NextResponse.json(
          {
            success: false,
            message: `Upstream feed failed (${res.status})`,
            code: "UPSTREAM_ERROR",
          },
          {
            status: res.status,
            headers: { "Cache-Control": "private, no-store" },
          },
        )
      }
    }

    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": "text/tab-separated-values; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Meta-Feed-Proxy": "scosha-backend",
      },
    })
  } catch {
    return NextResponse.json(
      { success: false, message: "Meta feed proxy failed", code: "BAD_GATEWAY" },
      { status: 502, headers: { "Cache-Control": "private, no-store" } },
    )
  }
}
