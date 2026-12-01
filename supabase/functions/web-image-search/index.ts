import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type GoogleWebImage = { url?: string; score?: number };
type GoogleWebPage = {
  url?: string;
  pageTitle?: string;
  score?: number;
  fullMatchingImages?: GoogleWebImage[];
  partialMatchingImages?: GoogleWebImage[];
};
type GoogleWebDetection = {
  fullMatchingImages?: GoogleWebImage[];
  partialMatchingImages?: GoogleWebImage[];
  visuallySimilarImages?: GoogleWebImage[];
  pagesWithMatchingImages?: GoogleWebPage[];
  bestGuessLabels?: { label?: string }[];
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return json({ error: "Please sign in before searching the public web." }, 401);
  }

  const apiKey = Deno.env.get("GOOGLE_CLOUD_VISION_API_KEY");
  if (!apiKey) return json({ error: "Web search is not configured yet. The administrator must add the Google Vision API secret." }, 503);

  let body: { imageBase64?: unknown; mimeType?: unknown; consent?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }

  if (body.consent !== true) return json({ error: "Explicit permission to send this image to Google is required." }, 400);
  if (!["image/jpeg", "image/png", "image/webp"].includes(String(body.mimeType))) {
    return json({ error: "Only JPEG, PNG and WebP images are supported." }, 415);
  }
  if (typeof body.imageBase64 !== "string" || body.imageBase64.length < 100 || body.imageBase64.length > 7_100_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.imageBase64)) {
    return json({ error: "The image is missing or exceeds the 5 MB search limit." }, 413);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = Deno.env.get("SUPABASE_ANON_KEY") ?? (() => {
    try { return JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}")?.default; } catch { return undefined; }
  })();
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !serviceRoleKey) {
    return json({ error: "The secure usage-limit service is not configured." }, 503);
  }

  try {
    const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { "apikey": publishableKey, "Authorization": authorization },
    });
    if (!userResponse.ok) return json({ error: "Your sign-in session is invalid or expired. Please sign in again." }, 401);
    const user = await userResponse.json();
    if (typeof user?.id !== "string") return json({ error: "A valid signed-in account is required." }, 401);

    const quotaResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/reserve_web_image_search`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": serviceRoleKey,
        "Authorization": `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({ p_user_id: user.id, p_daily_limit: 3 }),
    });
    if (!quotaResponse.ok) {
      console.error("Could not reserve web-search quota:", quotaResponse.status);
      return json({ error: "The search quota service is temporarily unavailable. No external search was started." }, 503);
    }
    const quotaReserved = await quotaResponse.json();
    if (quotaReserved !== true) {
      return json({ error: "Your daily search allowance or the application's monthly free-tier safety limit has been reached. Please try again later." }, 429);
    }
    const googleResponse = await fetch(
      `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requests: [{
            image: { content: body.imageBase64 },
            features: [{ type: "WEB_DETECTION", maxResults: 30 }],
          }],
        }),
      },
    );

    const payload = await googleResponse.json();
    if (!googleResponse.ok) {
      console.error("Google Web Detection request failed:", googleResponse.status, payload?.error?.message);
      if (googleResponse.status === 400 || googleResponse.status === 403) {
        return json({ error: "Google rejected the search request. Check that the Vision API is enabled, billing is configured, and the server API key is valid." }, 502);
      }
      if (googleResponse.status === 429) return json({ error: "The image-search provider quota or rate limit has been reached. Please try again later." }, 429);
      return json({ error: "The image-search provider is temporarily unavailable." }, 502);
    }

    const response = payload?.responses?.[0];
    if (response?.error?.message) return json({ error: "Google could not analyse this image. Try a different image." }, 422);

    const web = (response?.webDetection ?? {}) as GoogleWebDetection;
    const results: {
      id: string;
      title: string;
      sourceUrl: string;
      imageUrl: string | null;
      matchType: "full" | "partial" | "visually_similar" | "page";
      providerScore?: number;
    }[] = [];
    const seen = new Set<string>();
    const add = (
      rawSource: unknown,
      rawImage: unknown,
      title: string,
      matchType: "full" | "partial" | "visually_similar" | "page",
      score?: number,
    ) => {
      const sourceUrl = safeUrl(rawSource);
      if (!sourceUrl || seen.has(sourceUrl)) return;
      seen.add(sourceUrl);
      results.push({
        id: sourceUrl,
        title: title.slice(0, 300) || new URL(sourceUrl).hostname,
        sourceUrl,
        imageUrl: safeUrl(rawImage),
        matchType,
        ...(typeof score === "number" && Number.isFinite(score) ? { providerScore: score } : {}),
      });
    };

    for (const page of web.pagesWithMatchingImages ?? []) {
      const full = page.fullMatchingImages?.[0];
      const partial = page.partialMatchingImages?.[0];
      add(page.url, full?.url ?? partial?.url, page.pageTitle ?? "Page containing a matching image", "page", page.score);
    }
    for (const item of web.fullMatchingImages ?? []) add(item.url, item.url, "Full image match", "full", item.score);
    for (const item of web.partialMatchingImages ?? []) add(item.url, item.url, "Partial image match", "partial", item.score);
    for (const item of web.visuallySimilarImages ?? []) add(item.url, item.url, "Visually similar image", "visually_similar", item.score);

    return json({
      provider: "Google Cloud Vision Web Detection",
      searchedAt: new Date().toISOString(),
      results,
      bestGuessLabels: (web.bestGuessLabels ?? []).map((item) => item.label).filter((label): label is string => typeof label === "string").slice(0, 10),
      resultCount: results.length,
      note: "Results are references found by the provider, not proof of a person's identity, ownership, or wrongdoing. The provider does not cover the entire public internet.",
    });
  } catch (error) {
    console.error("Web image search error:", error);
    return json({ error: "The image search could not be completed. Please try again." }, 500);
  }
});
