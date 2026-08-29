try {
  importScripts("../utils/logger.js", "./tag_client.js");
} catch (error) {
  console.error("[XHS_TAG_EXTENSION] importScripts failed", error);
  throw error;
}

const logger = globalThis.XHS_TAG_LOGGER;
const syncClient = globalThis.XHS_TAG_TAG_CLIENT;
const LOG_STORAGE_KEY = "xhs_tag_request_logs";
const CURRENT_QUEUE_KEY = "xhs_tag_visible_queue_state";
const TAG_CACHE_KEY = "xhs_tag_tag_cache_state";
const TAG_EVENT_CURSOR_KEY = "xhs_tag_tag_event_cursor_state";
const STORAGE_SCHEMA_VERSION_KEY = "xhs_tag_storage_schema_version";
const STORAGE_SCHEMA_VERSION = 2;
const MAX_LOG_ENTRIES = 300;
const TAG_EVENT_POLL_MS = 2000;
const LEGACY_DISPLAY_TAGS = new Set(["待入库", "入库中", "已入库", "分析中", "同步失败"]);

let logQueue = Promise.resolve();
let tagCacheState = null;
let tagCacheLoadPromise = null;
let tagEventCursorState = null;
let tagEventCursorLoadPromise = null;

function formatError(error) {
  if (error instanceof Error) {
    return {
      name: error.name || "Error",
      message: error.message || "",
      stack: error.stack || ""
    };
  }

  if (error && typeof error === "object") {
    try {
      return {
        name: error.name || "Error",
        message: error.message || JSON.stringify(error),
        stack: error.stack || ""
      };
    } catch (_) {
      return {
        name: "Error",
        message: String(error),
        stack: ""
      };
    }
  }

  return {
    name: "Error",
    message: String(error || ""),
    stack: ""
  };
}

async function appendLog(entry) {
  logQueue = logQueue.then(async () => {
    const item = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      ts: Date.now(),
      ...entry
    };

    const stored = await chrome.storage.local.get({
      [LOG_STORAGE_KEY]: []
    });
    const logs = Array.isArray(stored[LOG_STORAGE_KEY]) ? stored[LOG_STORAGE_KEY] : [];
    logs.unshift(item);
    await chrome.storage.local.set({
      [LOG_STORAGE_KEY]: logs.slice(0, MAX_LOG_ENTRIES)
    });
    return item;
  }).catch((error) => {
    logger.error("append log failed", error);
  });

  return logQueue;
}

function normalizeQueue(queue) {
  if (!Array.isArray(queue)) {
    return [];
  }

  return queue
    .filter((item) => item && typeof item === "object")
    .map((item, index) => {
      const postId = String(item.post_id || "");
      return {
        order: Number.isFinite(item.order) ? item.order : index,
        post_id: postId,
        title: typeof item.title === "string" ? item.title : "",
        author: typeof item.author === "string" ? item.author : "",
        url: typeof item.url === "string" ? item.url : "",
        content: typeof item.content === "string" ? item.content : "",
        content_hash: typeof item.content_hash === "string" ? item.content_hash : "",
        likes: Number.isFinite(item.likes) ? item.likes : 0,
        images: Array.isArray(item.images) ? item.images : []
      };
    })
    .filter((item) => Boolean(item.post_id));
}

function buildDiff(previousQueue, nextQueue) {
  const previousIds = Array.isArray(previousQueue) ? previousQueue.map((item) => item.post_id) : [];
  const nextIds = Array.isArray(nextQueue) ? nextQueue.map((item) => item.post_id) : [];
  const previousSet = new Set(previousIds);
  const nextSet = new Set(nextIds);

  return {
    added: nextIds.filter((postId) => !previousSet.has(postId)),
    removed: previousIds.filter((postId) => !nextSet.has(postId)),
    reordered: nextIds.filter((postId, index) => previousSet.has(postId) && previousIds.indexOf(postId) !== index)
  };
}

function queueSignature(queue) {
  return Array.isArray(queue) ? queue.map((item) => item.post_id).join("||") : "";
}

function normalizeDisplayTag(value) {
  const tag = String(value || "").trim();
  if (!tag || LEGACY_DISPLAY_TAGS.has(tag)) {
    return "";
  }
  return tag;
}

function normalizeTagCache(items) {
  if (!Array.isArray(items)) {
    return [];
  }

  const seen = new Set();
  return items
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const postId = String(item.post_id || "");
      return {
        post_id: postId,
        tag: normalizeDisplayTag(item.tag),
        confidence: Number.isFinite(item.confidence) ? item.confidence : 0,
        reason: typeof item.reason === "string" ? item.reason : "",
        status: typeof item.status === "string" ? item.status : "idle",
        error: typeof item.error === "string" ? item.error : "",
        updated_at: Number.isFinite(item.updated_at) ? item.updated_at : 0,
        last_requested_at: Number.isFinite(item.last_requested_at) ? item.last_requested_at : 0,
        request_count: Number.isFinite(item.request_count) ? item.request_count : 0,
        title: typeof item.title === "string" ? item.title : "",
        author: typeof item.author === "string" ? item.author : "",
        url: typeof item.url === "string" ? item.url : "",
        content: typeof item.content === "string" ? item.content : "",
        content_hash: typeof item.content_hash === "string" ? item.content_hash : "",
        likes: Number.isFinite(item.likes) ? item.likes : 0,
        images: Array.isArray(item.images) ? item.images : [],
        cover_image_url: typeof item.cover_image_url === "string" ? item.cover_image_url : "",
        cover_image_path: typeof item.cover_image_path === "string" ? item.cover_image_path : "",
        cover_image_mime: typeof item.cover_image_mime === "string" ? item.cover_image_mime : "",
        cover_image_saved_at: Number.isFinite(item.cover_image_saved_at) ? item.cover_image_saved_at : 0,
        sync_status: typeof item.sync_status === "string" ? item.sync_status : "",
        synced_at: Number.isFinite(item.synced_at) ? item.synced_at : 0,
        content_status: typeof item.content_status === "string" ? item.content_status : ""
      };
    })
    .filter((item) => {
      if (!item.post_id || seen.has(item.post_id)) {
        return false;
      }

      seen.add(item.post_id);
      return true;
    });
}

function tagCacheToMap(state) {
  const map = new Map();
  for (const item of Array.isArray(state?.items) ? state.items : []) {
    map.set(item.post_id, item);
  }
  return map;
}

function getDefaultTagCacheState() {
  return {
    items: [],
    updated_at: 0
  };
}

async function ensureTagCacheLoaded() {
  if (tagCacheState) {
    return tagCacheState;
  }

  if (!tagCacheLoadPromise) {
    tagCacheLoadPromise = chrome.storage.local.get({
      [TAG_CACHE_KEY]: getDefaultTagCacheState()
    }).then((stored) => {
      const normalized = {
        ...getDefaultTagCacheState(),
        ...stored[TAG_CACHE_KEY],
        items: normalizeTagCache(stored[TAG_CACHE_KEY]?.items)
      };
      tagCacheState = normalized;
      return normalized;
    }).finally(() => {
      tagCacheLoadPromise = null;
    });
  }

  return tagCacheLoadPromise;
}

async function persistTagCache(reason) {
  if (!tagCacheState) {
    return getDefaultTagCacheState();
  }

  tagCacheState.updated_at = Date.now();
  await chrome.storage.local.set({
    [TAG_CACHE_KEY]: tagCacheState
  });

  logger.info("sync cache stored", {
    reason,
    item_count: tagCacheState.items.length
  });

  return tagCacheState;
}

function getTagCacheEntry(postId) {
  const map = tagCacheToMap(tagCacheState);
  return map.get(postId) || null;
}

function upsertTagCacheEntry(post, patch) {
  if (!tagCacheState) {
    tagCacheState = getDefaultTagCacheState();
  }

  const postId = String(post?.post_id || patch?.post_id || "");
  if (!postId) {
    return null;
  }

  const map = tagCacheToMap(tagCacheState);
  const previous = map.get(postId) || {
    post_id: postId,
    tag: "",
    confidence: 0,
    reason: "",
    status: "idle",
    error: "",
    updated_at: 0,
    last_requested_at: 0,
    request_count: 0,
    title: "",
    author: "",
    url: "",
    content: "",
    content_hash: "",
    likes: 0,
    images: [],
    cover_image_url: "",
    cover_image_path: "",
    cover_image_mime: "",
    cover_image_saved_at: 0,
    sync_status: "",
    synced_at: 0,
    content_status: ""
  };

  const nextTag = normalizeDisplayTag(patch?.tag) || normalizeDisplayTag(previous.tag);

  const next = {
    ...previous,
    ...patch,
    post_id: postId,
    tag: nextTag,
    title: typeof post?.title === "string" ? post.title : previous.title,
    author: typeof post?.author === "string" ? post.author : previous.author,
    url: typeof post?.url === "string" ? post.url : previous.url,
    content: typeof post?.content === "string" ? post.content : previous.content,
    content_hash: typeof post?.content_hash === "string" ? post.content_hash : previous.content_hash,
    likes: Number.isFinite(post?.likes) ? post.likes : previous.likes,
    images: Array.isArray(post?.images) ? post.images : previous.images,
    cover_image_url: typeof post?.cover_image_url === "string" ? post.cover_image_url : previous.cover_image_url,
    cover_image_path: typeof post?.cover_image_path === "string" ? post.cover_image_path : previous.cover_image_path,
    cover_image_mime: typeof post?.cover_image_mime === "string" ? post.cover_image_mime : previous.cover_image_mime,
    cover_image_saved_at: Number.isFinite(post?.cover_image_saved_at) ? post.cover_image_saved_at : previous.cover_image_saved_at
  };

  map.set(postId, next);
  tagCacheState.items = Array.from(map.values());
  return next;
}

function badgeLabelForEntry(entry) {
  if (!entry) {
    return "同步中";
  }

  if (normalizeDisplayTag(entry.tag)) {
    return entry.tag;
  }

  if (entry.status === "error") {
    return "同步失败";
  }

  if (entry.status === "syncing" || entry.sync_status === "pending") {
    return "同步中";
  }

  return "待分析";
}

async function syncVisiblePosts(posts, reason) {
  const queue = normalizeQueue(posts);
  if (!queue.length) {
    return [];
  }

  await ensureTagCacheLoaded();

  const now = Date.now();
  for (const post of queue) {
    const postId = String(post.post_id || "");
    const entry = getTagCacheEntry(postId);
    upsertTagCacheEntry(post, {
      confidence: 0,
      reason: typeof reason === "string" ? reason : "visible_sync",
      status: "syncing",
      error: "",
      updated_at: now,
      last_requested_at: now,
      request_count: (entry?.request_count || 0) + 1,
      sync_status: "pending"
    });
  }

  await persistTagCache(reason);

  const startedAt = Date.now();
  await appendLog({
    source: "background",
    type: "SYNC_REQUEST",
    phase: "start",
    reason,
    count: queue.length,
    post_ids: queue.map((item) => item.post_id)
  });

  logger.info("sync request start", {
    reason,
    count: queue.length
  });

  try {
    const result = await syncClient.syncPosts(queue);
    const items = Array.isArray(result?.results) ? result.results : [];
    const byPostId = new Map();
    for (const item of items) {
      if (item && typeof item.post_id === "string" && item.post_id) {
        byPostId.set(item.post_id, item);
      }
    }

    for (const post of queue) {
      const synced = byPostId.get(post.post_id) || {};
      const syncedTag = normalizeDisplayTag(synced.tag);
      upsertTagCacheEntry(post, {
        tag: syncedTag || "",
        confidence: 1,
        reason: typeof synced.sync_status === "string" ? synced.sync_status : "",
        status: "synced",
        error: "",
        updated_at: Date.now(),
        synced_at: Number.isFinite(synced.updated_at) ? synced.updated_at : Date.now(),
        sync_status: typeof synced.sync_status === "string" ? synced.sync_status : "hit",
        content_status: typeof synced.content_status === "string" ? synced.content_status : "",
        title: typeof synced.title === "string" ? synced.title : post.title,
        author: typeof synced.author === "string" ? synced.author : post.author,
        url: typeof synced.url === "string" ? synced.url : post.url,
        content: typeof synced.content === "string" ? synced.content : post.content,
        content_hash: typeof synced.content_hash === "string" ? synced.content_hash : post.content_hash,
        likes: Number.isFinite(synced.likes) ? synced.likes : post.likes,
        images: Array.isArray(synced.images) ? synced.images : post.images,
        cover_image_url: typeof synced.cover_image_url === "string" ? synced.cover_image_url : post.cover_image_url,
        cover_image_path: typeof synced.cover_image_path === "string" ? synced.cover_image_path : post.cover_image_path,
        cover_image_mime: typeof synced.cover_image_mime === "string" ? synced.cover_image_mime : post.cover_image_mime,
        cover_image_saved_at: Number.isFinite(synced.cover_image_saved_at) ? synced.cover_image_saved_at : post.cover_image_saved_at
      });
    }

    await persistTagCache("sync_success");
    await appendLog({
      source: "background",
      type: "SYNC_REQUEST",
      phase: "success",
      count: items.length,
      post_ids: items.map((item) => item.post_id),
      duration_ms: Date.now() - startedAt
    });

    logger.info("sync request success", {
      count: items.length,
      duration_ms: Date.now() - startedAt
    });

    return items;
  } catch (error) {
    const errorInfo = formatError(error);
    for (const post of queue) {
      upsertTagCacheEntry(post, {
        confidence: 0,
        reason: "",
        status: "error",
        error: errorInfo.message,
        updated_at: Date.now()
      });
    }

    await persistTagCache("sync_error");
    await appendLog({
      source: "background",
      type: "SYNC_REQUEST",
      phase: "error",
      error: errorInfo.message,
      error_name: errorInfo.name,
      error_stack: errorInfo.stack,
      reason,
      count: queue.length,
      duration_ms: Date.now() - startedAt
    });

    logger.error(
      "sync request failed",
      `error_name=${errorInfo.name}`,
      `error_message=${errorInfo.message}`,
      errorInfo.stack ? `error_stack=${errorInfo.stack}` : ""
    );
    return [];
  }
}

async function storeVisibleQueue(payload) {
  const queue = normalizeQueue(payload?.queue);
  const previousStored = await chrome.storage.local.get({
    [CURRENT_QUEUE_KEY]: {
      page_key: "",
      page_version: 0,
      reason: "",
      queue: [],
      visible_count: 0,
      post_ids: [],
      updated_at: 0,
      added_ids: [],
      removed_ids: [],
      reordered_ids: []
    }
  });

  const previousQueueState = previousStored[CURRENT_QUEUE_KEY] || {};
  const previousQueue = Array.isArray(previousQueueState.queue) ? previousQueueState.queue : [];
  const diff = buildDiff(previousQueue, queue);
  const nextPageKey = typeof payload?.page_key === "string" ? payload.page_key : "";
  const nextPageVersion = Number.isFinite(payload?.page_version) ? payload.page_version : 0;
  const previousSignature = queueSignature(previousQueue);
  const nextSignature = queueSignature(queue);
  const hasStructuralChange =
    previousQueueState.page_key !== nextPageKey ||
    previousQueueState.page_version !== nextPageVersion ||
    previousSignature !== nextSignature ||
    diff.added.length > 0 ||
    diff.removed.length > 0 ||
    diff.reordered.length > 0;

  if (!hasStructuralChange) {
    return previousQueueState;
  }

  const queueState = {
    page_key: nextPageKey,
    page_version: nextPageVersion,
    reason: typeof payload?.reason === "string" ? payload.reason : "scan",
    queue,
    visible_count: queue.length,
    post_ids: queue.map((item) => item.post_id),
    added_ids: Array.isArray(payload?.added_ids) ? payload.added_ids : diff.added,
    removed_ids: Array.isArray(payload?.removed_ids) ? payload.removed_ids : diff.removed,
    reordered_ids: Array.isArray(payload?.reordered_ids) ? payload.reordered_ids : diff.reordered,
    updated_at: Date.now()
  };

  await chrome.storage.local.set({
    [CURRENT_QUEUE_KEY]: queueState
  });

  if (queueState.added_ids.length || queueState.removed_ids.length || queueState.reordered_ids.length || queueState.reason === "page_changed") {
    await appendLog({
      source: "background",
      type: "VISIBLE_QUEUE",
      phase: "update",
      page_key: queueState.page_key,
      page_version: queueState.page_version,
      reason: queueState.reason,
      visible_count: queueState.visible_count,
      post_ids: queueState.post_ids,
      added_ids: queueState.added_ids,
      removed_ids: queueState.removed_ids,
      reordered_ids: queueState.reordered_ids
    });
  }

  logger.info("visible queue stored", {
    page_key: queueState.page_key,
    page_version: queueState.page_version,
    visible_count: queueState.visible_count
  });

  return {
    queueState,
    diff
  };
}

function getDefaultTagEventCursorState() {
  return {
    cursor: 0,
    updated_at: 0
  };
}

async function ensureTagEventCursorLoaded() {
  if (tagEventCursorState) {
    return tagEventCursorState;
  }

  if (!tagEventCursorLoadPromise) {
    tagEventCursorLoadPromise = chrome.storage.local.get({
      [TAG_EVENT_CURSOR_KEY]: getDefaultTagEventCursorState()
    }).then((stored) => {
      const normalized = {
        ...getDefaultTagEventCursorState(),
        ...stored[TAG_EVENT_CURSOR_KEY]
      };
      tagEventCursorState = normalized;
      return normalized;
    }).finally(() => {
      tagEventCursorLoadPromise = null;
    });
  }

  return tagEventCursorLoadPromise;
}

async function persistTagEventCursor(reason) {
  if (!tagEventCursorState) {
    return getDefaultTagEventCursorState();
  }

  tagEventCursorState.updated_at = Date.now();
  await chrome.storage.local.set({
    [TAG_EVENT_CURSOR_KEY]: tagEventCursorState
  });

  logger.info("tag event cursor stored", {
    reason,
    cursor: tagEventCursorState.cursor
  });

  return tagEventCursorState;
}

async function updateBadgeFromTagEvents(events, reason) {
  const normalized = Array.isArray(events) ? events : [];
  if (!normalized.length) {
    return 0;
  }

  await ensureTagCacheLoaded();
  let updated = 0;
  let maxCursor = 0;
  for (const item of normalized) {
    const postId = String(item.post_id || "");
    if (!postId) {
      continue;
    }

    const eventCursor = Number.isFinite(item.tag_updated_at) ? item.tag_updated_at : Number.isFinite(item.cursor) ? item.cursor : 0;
    if (eventCursor > maxCursor) {
      maxCursor = eventCursor;
    }

    upsertTagCacheEntry(
      {
        post_id: postId,
        title: typeof item.title === "string" ? item.title : "",
        author: typeof item.author === "string" ? item.author : "",
        url: typeof item.url === "string" ? item.url : "",
        content: typeof item.content === "string" ? item.content : "",
        content_hash: typeof item.content_hash === "string" ? item.content_hash : "",
        likes: Number.isFinite(item.likes) ? item.likes : 0,
        images: Array.isArray(item.images) ? item.images : [],
        cover_image_url: typeof item.cover_image_url === "string" ? item.cover_image_url : "",
        cover_image_path: typeof item.cover_image_path === "string" ? item.cover_image_path : "",
        cover_image_mime: typeof item.cover_image_mime === "string" ? item.cover_image_mime : "",
        cover_image_saved_at: Number.isFinite(item.cover_image_saved_at) ? item.cover_image_saved_at : 0
      },
      {
        tag: normalizeDisplayTag(item.tag),
        confidence: Number.isFinite(item.tag_confidence) ? item.tag_confidence : 1,
        reason: typeof item.tag_reason === "string" ? item.tag_reason : reason || "tag_event",
        status: "synced",
        error: "",
        updated_at: Date.now(),
        synced_at: Number.isFinite(item.updated_at) ? item.updated_at : Date.now(),
        sync_status: "event",
        content_status: typeof item.content_status === "string" ? item.content_status : "",
        cover_image_url: typeof item.cover_image_url === "string" ? item.cover_image_url : "",
        cover_image_path: typeof item.cover_image_path === "string" ? item.cover_image_path : "",
        cover_image_mime: typeof item.cover_image_mime === "string" ? item.cover_image_mime : "",
        cover_image_saved_at: Number.isFinite(item.cover_image_saved_at) ? item.cover_image_saved_at : 0
      }
    );
    updated += 1;
  }

  if (updated) {
    await persistTagCache("tag_events");
  }

  if (maxCursor > 0) {
    await ensureTagEventCursorLoaded();
    if (maxCursor > (tagEventCursorState?.cursor || 0)) {
      tagEventCursorState.cursor = maxCursor;
      await persistTagEventCursor("tag_events");
    }
  }

  return updated;
}

async function pollTagEvents(reason) {
  const stored = await chrome.storage.local.get({
    [CURRENT_QUEUE_KEY]: {
      post_ids: [],
      queue: []
    }
  });
  const queue = Array.isArray(stored[CURRENT_QUEUE_KEY]?.queue) ? stored[CURRENT_QUEUE_KEY].queue : [];
  const postIds = queue.map((item) => String(item?.post_id || "")).filter(Boolean);
  if (!postIds.length) {
    return 0;
  }

  await ensureTagEventCursorLoaded();
  const since = Number.isFinite(tagEventCursorState?.cursor) ? tagEventCursorState.cursor : 0;
  const result = await syncClient.fetchTagEvents(since, postIds);
  const updated = await updateBadgeFromTagEvents(result.events, reason || "tag_poll");
  if (Number.isFinite(result.cursor) && result.cursor > since) {
    tagEventCursorState.cursor = result.cursor;
    await persistTagEventCursor("tag_poll");
  }
  return updated;
}

chrome.runtime.onMessage.addListener((message) => {
  if (!message || typeof message.type !== "string") {
    return undefined;
  }

  const task = async () => {
    if (message.type === "VISIBLE_QUEUE_UPDATE") {
      const result = await storeVisibleQueue(message.payload);
      const queue = Array.isArray(result?.queueState?.queue) ? result.queueState.queue : [];
      const syncResults = await syncVisiblePosts(queue, "visible_queue_changed");
      return {
        ok: true,
        visible_count: result.queueState.visible_count,
        page_key: result.queueState.page_key,
        page_version: result.queueState.page_version,
        synced_count: syncResults.length
      };
    }

    if (message.type === "REFRESH_VISIBLE_POSTS" || message.type === "REFRESH_VISIBLE_TAGS") {
      const posts = normalizeQueue(message.payload?.queue);
      const syncResults = await syncVisiblePosts(posts, "refresh");
      return { ok: true, synced_count: syncResults.length };
    }

    if (message.type === "POLL_TAG_EVENTS") {
      const updated = await pollTagEvents("content_poll");
      return { ok: true, updated_count: updated };
    }

    if (message.type === "PING") {
      const stored = await chrome.storage.local.get({
        [CURRENT_QUEUE_KEY]: {
          page_key: "",
          page_version: 0,
          queue: [],
          visible_count: 0,
          post_ids: [],
          updated_at: 0,
          added_ids: [],
          removed_ids: [],
          reordered_ids: []
        },
        [TAG_CACHE_KEY]: getDefaultTagCacheState()
      });
      return {
        ok: true,
        current_queue: stored[CURRENT_QUEUE_KEY],
        sync_cache: stored[TAG_CACHE_KEY]
      };
    }

    if (message.type === "LOG_EVENT" && message.entry) {
      await appendLog({
        source: "content",
        ...message.entry
      });
      return { ok: true };
    }

    return undefined;
  };

  return task().catch((error) => {
    logger.error("message handling failed", error);
    void appendLog({
      source: "background",
      type: message?.type || "UNKNOWN",
      phase: "error",
      error: error instanceof Error ? error.message : String(error)
    });
    return {
      error: error instanceof Error ? error.message : String(error)
    };
  });
});

chrome.runtime.onInstalled.addListener(() => {
  logger.info("service worker installed");
});

async function resetLegacyStorageIfNeeded() {
  const stored = await chrome.storage.local.get({
    [STORAGE_SCHEMA_VERSION_KEY]: 0
  });
  const currentVersion = Number(stored[STORAGE_SCHEMA_VERSION_KEY] || 0);
  if (currentVersion >= STORAGE_SCHEMA_VERSION) {
    return;
  }

  await chrome.storage.local.remove([TAG_CACHE_KEY, TAG_EVENT_CURSOR_KEY]);
  await chrome.storage.local.set({
    [STORAGE_SCHEMA_VERSION_KEY]: STORAGE_SCHEMA_VERSION
  });
  tagCacheState = null;
  tagCacheLoadPromise = null;
  tagEventCursorState = null;
  tagEventCursorLoadPromise = null;
  logger.info("legacy storage cleared", {
    from_version: currentVersion,
    to_version: STORAGE_SCHEMA_VERSION
  });
}

void resetLegacyStorageIfNeeded();

globalThis.setInterval(() => {
  void pollTagEvents("interval");
}, TAG_EVENT_POLL_MS);
