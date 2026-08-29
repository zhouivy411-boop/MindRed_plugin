(function () {
  const TAG_SERVICE_CONFIG = {
    baseUrl: "http://127.0.0.1:60000",
    timeoutMs: 120000,
  };

  function trimTrailingSlash(url) {
    return String(url || "").replace(/\/+$/, "");
  }

  function extractJsonCandidate(text) {
    const raw = String(text || "").trim();
    if (!raw) {
      return null;
    }

    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      return fenced[1].trim();
    }

    const firstBrace = raw.indexOf("{");
    const lastBrace = raw.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return raw.slice(firstBrace, lastBrace + 1).trim();
    }

    return raw;
  }

  function safeJsonParse(text) {
    try {
      return JSON.parse(text);
    } catch (error) {
      return null;
    }
  }

  async function fetchWithTimeout(url, init, timeoutMs) {
    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => controller.abort(new Error("request timeout")), timeoutMs);

    try {
      return await fetch(url, {
        ...init,
        signal: controller.signal
      });
    } finally {
      globalThis.clearTimeout(timeoutId);
    }
  }

  function normalizeSyncResult(data) {
    if (!data || typeof data !== "object") {
      return null;
    }

    const results = Array.isArray(data.results) ? data.results : [];
    return {
      ok: Boolean(data.ok),
      results: results
        .filter((item) => item && typeof item === "object")
        .map((item) => {
          return {
            post_id: String(item.post_id || ""),
            tag: typeof item.tag === "string" ? item.tag : "",
            title: typeof item.title === "string" ? item.title : "",
            author: typeof item.author === "string" ? item.author : "",
            url: typeof item.url === "string" ? item.url : "",
            content: typeof item.content === "string" ? item.content : "",
            content_hash: typeof item.content_hash === "string" ? item.content_hash : "",
            images: Array.isArray(item.images) ? item.images : [],
            cover_image_url: typeof item.cover_image_url === "string" ? item.cover_image_url : "",
            cover_image_path: typeof item.cover_image_path === "string" ? item.cover_image_path : "",
            cover_image_mime: typeof item.cover_image_mime === "string" ? item.cover_image_mime : "",
            cover_image_saved_at: Number.isFinite(item.cover_image_saved_at) ? item.cover_image_saved_at : 0,
            content_status: typeof item.content_status === "string" ? item.content_status : "",
            sync_status: typeof item.sync_status === "string" ? item.sync_status : "",
            badge_label: typeof item.badge_label === "string" ? item.badge_label : "",
            created_at: Number.isFinite(item.created_at) ? item.created_at : 0,
            updated_at: Number.isFinite(item.updated_at) ? item.updated_at : 0
          };
        }),
      summary: typeof data.summary === "object" && data.summary ? data.summary : {}
    };
  }

  async function syncPosts(posts) {
    const baseUrl = trimTrailingSlash(TAG_SERVICE_CONFIG.baseUrl);
    const endpoint = `${baseUrl}/v1/posts/sync`;
    let response;
    try {
      response = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            posts: Array.isArray(posts) ? posts : []
          })
        },
        TAG_SERVICE_CONFIG.timeoutMs
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error || "");
      throw new Error(`sync request failed: ${message}`);
    }

    if (!response.ok) {
      const responseText = await response.text().catch(() => "");
      throw new Error(`sync request failed: ${response.status}${responseText ? ` ${responseText.slice(0, 500)}` : ""}`);
    }

    const data = await response.json();
    const normalized = normalizeSyncResult(data);

    if (!normalized) {
      throw new Error("Empty sync response");
    }

    return normalized;
  }

  function normalizeTagEvents(data) {
    if (!data || typeof data !== "object") {
      return null;
    }

    const events = Array.isArray(data.events) ? data.events : [];
    return {
      ok: Boolean(data.ok),
      cursor: Number.isFinite(data.cursor) ? data.cursor : 0,
      events: events
        .filter((item) => item && typeof item === "object")
        .map((item) => {
          return {
            post_id: String(item.post_id || ""),
            tag: typeof item.tag === "string" ? item.tag : "",
            tag_status: typeof item.tag_status === "string" ? item.tag_status : "",
            tag_confidence: Number.isFinite(item.tag_confidence) ? item.tag_confidence : 0,
            tag_reason: typeof item.tag_reason === "string" ? item.tag_reason : "",
            tag_source: typeof item.tag_source === "string" ? item.tag_source : "",
            title: typeof item.title === "string" ? item.title : "",
            author: typeof item.author === "string" ? item.author : "",
            url: typeof item.url === "string" ? item.url : "",
            content: typeof item.content === "string" ? item.content : "",
            content_hash: typeof item.content_hash === "string" ? item.content_hash : "",
            images: Array.isArray(item.images) ? item.images : [],
            cover_image_url: typeof item.cover_image_url === "string" ? item.cover_image_url : "",
            cover_image_path: typeof item.cover_image_path === "string" ? item.cover_image_path : "",
            cover_image_mime: typeof item.cover_image_mime === "string" ? item.cover_image_mime : "",
            cover_image_saved_at: Number.isFinite(item.cover_image_saved_at) ? item.cover_image_saved_at : 0,
            content_status: typeof item.content_status === "string" ? item.content_status : "",
            tag_updated_at: Number.isFinite(item.tag_updated_at) ? item.tag_updated_at : 0,
            updated_at: Number.isFinite(item.updated_at) ? item.updated_at : 0,
            badge_label: typeof item.badge_label === "string" ? item.badge_label : ""
          };
        })
    };
  }

  async function fetchTagEvents(since, postIds) {
    const baseUrl = trimTrailingSlash(TAG_SERVICE_CONFIG.baseUrl);
    const endpoint = new URL(`${baseUrl}/v1/posts/tag-events`);
    endpoint.searchParams.set("since", String(Number.isFinite(since) ? since : 0));
    if (Array.isArray(postIds) && postIds.length) {
      endpoint.searchParams.set("post_ids", postIds.map((item) => String(item || "")).filter(Boolean).join(","));
    }

    let response;
    try {
      response = await fetchWithTimeout(endpoint.toString(), { method: "GET" }, TAG_SERVICE_CONFIG.timeoutMs);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error || "");
      throw new Error(`tag event request failed: ${message}`);
    }

    if (!response.ok) {
      const responseText = await response.text().catch(() => "");
      throw new Error(`tag event request failed: ${response.status}${responseText ? ` ${responseText.slice(0, 500)}` : ""}`);
    }

    const data = await response.json();
    const normalized = normalizeTagEvents(data);
    if (!normalized) {
      throw new Error("Empty tag event response");
    }

    return normalized;
  }

  globalThis.XHS_TAG_TAG_CLIENT = {
    TAG_SERVICE_CONFIG,
    syncPosts,
    normalizeSyncResult,
    fetchTagEvents,
    normalizeTagEvents
  };
})();
