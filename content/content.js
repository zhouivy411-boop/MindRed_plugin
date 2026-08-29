(function () {
  const logger = globalThis.XHS_TAG_LOGGER;
  const { debounce } = globalThis.XHS_TAG_DEBOUNCE;
  const extractor = globalThis.XHS_TAG_EXTRACTOR;
  const tagger = globalThis.XHS_TAG_TAGGER || {
    contentHash(value) {
      const text = String(value || "");
      let hash = 2166136261;
      for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
      }
      return `h${(hash >>> 0).toString(16)}`;
    },
    buildPostKey(post) {
      return post.post_id || post.url || this.contentHash([post.title, post.content, post.author].join("|"));
    }
  };

  if (!logger || !debounce || !extractor) {
    console.error("[XHS_TAG_EXTENSION] missing dependencies", {
      logger: Boolean(logger),
      debounce: Boolean(debounce),
      extractor: Boolean(extractor),
      tagger: Boolean(globalThis.XHS_TAG_TAGGER)
    });
    return;
  }

  const CURRENT_QUEUE_KEY = "xhs_tag_visible_queue_state";
  const TAG_CACHE_KEY = "xhs_tag_tag_cache_state";
  const TAG_EVENT_POLL_MS = 2000;
  const MIN_VISIBLE_RATIO = 0.5;
  const TOP_VISIBLE_RATIO = 0.5;
  const SYNC_REFRESH_MS = 6000;
  const LEGACY_DISPLAY_TAGS = new Set(["待入库", "入库中", "已入库", "分析中", "同步失败"]);

  const state = {
    pageKey: getPageKey(),
    pageVersion: 0,
    feedFingerprint: "",
    lastQueueSignature: "",
    lastQueue: [],
    visiblePosts: [],
    badgeLabelByPostId: new Map(),
    badgeMetaByPostId: new Map(),
    terminated: false,
    scanScheduled: false,
    rafScheduled: false,
    refreshScheduled: false
  };

  injectBadgeStyles();

  function getPageKey() {
    return `${location.pathname}${location.search}${location.hash}`;
  }

  function isContextInvalidatedError(error) {
    const message = error instanceof Error ? error.message : String(error || "");
    return /Extension context invalidated/i.test(message);
  }

  function contentHash(value) {
    return tagger.contentHash(value);
  }

  function normalizeDisplayTag(value) {
    const tag = String(value || "").trim();
    if (!tag || LEGACY_DISPLAY_TAGS.has(tag)) {
      return "";
    }
    return tag;
  }

  function buildPostKey(post) {
    return tagger.buildPostKey(post);
  }

  function buildFeedFingerprint(posts) {
    const items = posts.slice(0, 5).map((post) => {
      return [post.post_id || "", post.title || "", post.author || "", post.url || ""].join("|");
    });

    return contentHash(items.join("||"));
  }

  function isVisibleInViewport(root) {
    if (!(root instanceof Element)) {
      return false;
    }

    const rect = root.getBoundingClientRect();
    const viewWidth = window.innerWidth || document.documentElement.clientWidth;
    const viewHeight = window.innerHeight || document.documentElement.clientHeight;
    const visibleWidth = Math.min(rect.right, viewWidth) - Math.max(rect.left, 0);
    const visibleHeight = Math.min(rect.bottom, viewHeight) - Math.max(rect.top, 0);
    const visibleArea = Math.max(0, visibleWidth) * Math.max(0, visibleHeight);
    const totalArea = Math.max(0, rect.width) * Math.max(0, rect.height);
    const visibleRatio = totalArea > 0 ? visibleArea / totalArea : 0;
    const topVisibleHeight = Math.min(Math.max(viewHeight - rect.top, 0), rect.height);
    const topVisibleRatio = rect.height > 0 ? topVisibleHeight / rect.height : 0;
    const topEnteredViewport = rect.top >= 0 && rect.top < viewHeight;

    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < viewHeight &&
      rect.left < viewWidth &&
      visibleRatio >= MIN_VISIBLE_RATIO &&
      topEnteredViewport &&
      topVisibleRatio >= TOP_VISIBLE_RATIO
    );
  }

  function buildQueue(posts) {
    return posts.map((post, index) => {
      const postId = buildPostKey(post);
      return {
        order: index,
        post_id: postId,
        title: post.title || "",
        author: post.author || "",
        url: post.url || "",
        content: post.content || "",
        likes: Number.isFinite(post.likes) ? post.likes : 0,
        content_hash: contentHash([post.title, post.content, post.author].join("|")),
        images: Array.isArray(post.images) ? post.images : []
      };
    });
  }

  function queueSignature(queue) {
    return queue.map((item) => item.post_id).join("||");
  }

  function diffQueue(previousQueue, nextQueue) {
    const previousIds = previousQueue.map((item) => item.post_id);
    const nextIds = nextQueue.map((item) => item.post_id);
    const previousSet = new Set(previousIds);
    const nextSet = new Set(nextIds);

    return {
      added: nextIds.filter((postId) => !previousSet.has(postId)),
      removed: previousIds.filter((postId) => !nextSet.has(postId)),
      reordered: nextIds.filter((postId, index) => {
        return previousSet.has(postId) && previousIds.indexOf(postId) !== index;
      })
    };
  }

  function sortVisiblePosts(posts) {
    return [...posts].sort((left, right) => {
      const leftTop = left.__root instanceof Element ? left.__root.getBoundingClientRect().top : 0;
      const rightTop = right.__root instanceof Element ? right.__root.getBoundingClientRect().top : 0;
      if (leftTop !== rightTop) {
        return leftTop - rightTop;
      }

      return buildPostKey(left).localeCompare(buildPostKey(right));
    });
  }

  function sendMessageSafely(message, callback) {
    try {
      chrome.runtime.sendMessage(message, callback);
    } catch (error) {
      if (isContextInvalidatedError(error)) {
        state.terminated = true;
        return false;
      }

      throw error;
    }

    return true;
  }

  function emitLog(entry) {
    if (state.terminated) {
      return;
    }

    sendMessageSafely({
      type: "LOG_EVENT",
      entry: {
        source: "content",
        ts: Date.now(),
        ...entry
      }
    }, () => {
      if (chrome.runtime.lastError) {
        const message = chrome.runtime.lastError.message || "";
        logger.error("log event failed", message);
        if (isContextInvalidatedError(message)) {
          state.terminated = true;
        }
      }
    });
  }

  function createBadgeLayer(root) {
    if (!(root instanceof Element)) {
      return null;
    }

    const computed = window.getComputedStyle(root);
    if (computed.position === "static") {
      root.style.position = "relative";
    }

    let layer = root.querySelector(':scope > [data-xhs-badge-layer="1"]');
    if (layer) {
      return layer;
    }

    layer = document.createElement("div");
    layer.setAttribute("data-xhs-badge-layer", "1");
    layer.className = "xhs-badge-layer";
    root.appendChild(layer);
    return layer;
  }

  function injectBadgeStyles() {
    const existing = document.querySelector('style[data-xhs-tag-styles="1"]');
    if (existing) {
      return;
    }

    const style = document.createElement("style");
    style.setAttribute("data-xhs-tag-styles", "1");
    style.textContent = `
      [data-xhs-badge-layer="1"] {
        position: absolute;
        top: 10px;
        right: 10px;
        z-index: 2147483647;
        pointer-events: none;
      }

      .xhs-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        max-width: 180px;
        padding: 6px 10px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.9);
        border: 1px solid rgba(148, 163, 184, 0.35);
        color: #f8fafc;
        font-size: 12px;
        font-weight: 700;
        line-height: 1;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.28);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    `;

    (document.head || document.documentElement).appendChild(style);
  }

  function renderBadge(root, label, postId) {
    if (!(root instanceof Element)) {
      return;
    }

    const layer = createBadgeLayer(root);
    if (!layer) {
      return;
    }

    layer.innerHTML = "";
    const badge = document.createElement("div");
    badge.className = "xhs-badge";
    badge.textContent = label || "待分析";
    badge.title = postId || "";
    layer.appendChild(badge);
  }

  function badgeLabelForPostId(postId) {
    const meta = state.badgeMetaByPostId.get(postId) || null;
    const taggedLabel = normalizeDisplayTag(state.badgeLabelByPostId.get(postId));
    if (taggedLabel) {
      return taggedLabel;
    }

    if (!meta) {
      return "同步中";
    }

    if (meta.status === "error") {
      return "同步失败";
    }

    if (meta.status === "syncing" || meta.sync_status === "pending") {
      return "同步中";
    }

    return "待分析";
  }

  function renderVisibleBadges() {
    const visibleIds = new Set();
    for (const post of state.visiblePosts) {
      const root = post.__root;
      if (!(root instanceof Element)) {
        continue;
      }

      const postId = buildPostKey(post);
      visibleIds.add(postId);
      renderBadge(root, badgeLabelForPostId(postId), postId);
    }

    document.querySelectorAll('[data-xhs-badge-layer="1"]').forEach((layer) => {
      const host = layer.parentElement;
      if (!(host instanceof Element)) {
        return;
      }

      const postId = host.dataset.xhsTagPostId || "";
      if (!visibleIds.has(postId)) {
        layer.remove();
      }
    });
  }

  function hasVisibleUnsyncedPosts() {
    for (const post of state.visiblePosts) {
      const postId = buildPostKey(post);
      const meta = state.badgeMetaByPostId.get(postId) || null;
      if (!meta || meta.status !== "synced") {
        return true;
      }
    }

    return false;
  }

  function syncCacheFromStorage(cacheState) {
    const items = Array.isArray(cacheState?.items) ? cacheState.items : [];
    const badgeLabelByPostId = new Map();
    const badgeMetaByPostId = new Map();

    for (const item of items) {
      if (!item || typeof item !== "object") {
        continue;
      }

      const postId = String(item.post_id || "");
      if (!postId) {
        continue;
      }

      const label = normalizeDisplayTag(item.tag);
      badgeLabelByPostId.set(postId, label);
      badgeMetaByPostId.set(postId, {
        status: typeof item.status === "string" ? item.status : label ? "synced" : "idle",
        sync_status: typeof item.sync_status === "string" ? item.sync_status : "",
        confidence: Number.isFinite(item.confidence) ? item.confidence : 0,
        reason: typeof item.reason === "string" ? item.reason : "",
        error: typeof item.error === "string" ? item.error : "",
        updated_at: Number.isFinite(item.updated_at) ? item.updated_at : 0,
        synced_at: Number.isFinite(item.synced_at) ? item.synced_at : 0,
        last_requested_at: Number.isFinite(item.last_requested_at) ? item.last_requested_at : 0,
        request_count: Number.isFinite(item.request_count) ? item.request_count : 0,
        content_status: typeof item.content_status === "string" ? item.content_status : ""
      });
    }

    state.badgeLabelByPostId = badgeLabelByPostId;
    state.badgeMetaByPostId = badgeMetaByPostId;
    renderVisibleBadges();
  }

  async function hydrateCacheFromStorage() {
    try {
      const stored = await chrome.storage.local.get({
        [TAG_CACHE_KEY]: {
          items: [],
          updated_at: 0
        }
      });
      syncCacheFromStorage(stored[TAG_CACHE_KEY]);
    } catch (error) {
      if (isContextInvalidatedError(error)) {
        state.terminated = true;
        return;
      }

      throw error;
    }
  }

  function syncPageContext() {
    if (state.terminated) {
      return false;
    }

    const nextPageKey = getPageKey();
    if (nextPageKey !== state.pageKey) {
      logger.info("page context changed", {
        from: state.pageKey,
        to: nextPageKey
      });
      state.pageKey = nextPageKey;
      state.pageVersion += 1;
      state.feedFingerprint = "";
      state.lastQueueSignature = "";
      state.lastQueue = [];
      state.visiblePosts = [];
      return true;
    }

    return false;
  }

  function emitQueueUpdate(queue, reason) {
    if (state.terminated) {
      return;
    }

    const previousQueue = state.lastQueue || [];
    const { added, removed, reordered } = diffQueue(previousQueue, queue);
    const payload = {
      page_key: state.pageKey,
      page_version: state.pageVersion,
      reason,
      queue,
      added_ids: added,
      removed_ids: removed,
      reordered_ids: reordered
    };

    logger.info("visible queue updated", {
      page_key: state.pageKey,
      page_version: state.pageVersion,
      reason,
      visible_count: queue.length,
      post_ids: queue.map((item) => item.post_id),
      added_ids: added,
      removed_ids: removed,
      reordered_ids: reordered
    });

    sendMessageSafely(
      {
        type: "VISIBLE_QUEUE_UPDATE",
        payload
      },
      () => {
        if (chrome.runtime.lastError) {
          const message = chrome.runtime.lastError.message || "";
          logger.error("visible queue update failed", message);
          if (isContextInvalidatedError(message)) {
            state.terminated = true;
          }
        }
      }
    );

    state.lastQueue = queue;
  }

  function requestSyncRefresh() {
    if (state.terminated || !state.lastQueue.length || !hasVisibleUnsyncedPosts()) {
      return;
    }

    if (state.refreshScheduled) {
      return;
    }

    state.refreshScheduled = true;
    const sent = sendMessageSafely(
      {
        type: "REFRESH_VISIBLE_POSTS",
        payload: {
          page_key: state.pageKey,
          page_version: state.pageVersion,
          queue: state.lastQueue
        }
      },
      () => {
        state.refreshScheduled = false;
        if (chrome.runtime.lastError) {
          const message = chrome.runtime.lastError.message || "";
          logger.error("refresh visible posts failed", message);
          if (isContextInvalidatedError(message)) {
            state.terminated = true;
          }
        }
      }
    );

    if (!sent) {
      state.refreshScheduled = false;
    }
  }

  function requestTagEventPoll() {
    if (state.terminated || !state.lastQueue.length) {
      return;
    }

    sendMessageSafely(
      {
        type: "POLL_TAG_EVENTS",
        payload: {
          page_key: state.pageKey,
          page_version: state.pageVersion,
          queue: state.lastQueue
        }
      },
      () => {
        if (chrome.runtime.lastError) {
          const message = chrome.runtime.lastError.message || "";
          logger.error("poll tag events failed", message);
          if (isContextInvalidatedError(message)) {
            state.terminated = true;
          }
        }
      }
    );
  }

  function scheduleRafScan() {
    if (state.terminated || state.rafScheduled) {
      return;
    }

    state.rafScheduled = true;
    window.requestAnimationFrame(() => {
      state.rafScheduled = false;
      scanVisiblePosts();
    });
  }

  function scanVisiblePosts() {
    if (state.terminated) {
      return;
    }

    const pageChanged = syncPageContext();
    const posts = extractor.extractPostsFromDocument(document).filter((post) => Boolean(post.__root));
    const feedFingerprint = buildFeedFingerprint(posts);

    if (feedFingerprint && feedFingerprint !== state.feedFingerprint) {
      logger.info("feed fingerprint changed", {
        from: state.feedFingerprint,
        to: feedFingerprint,
        page_key: state.pageKey,
        page_version: state.pageVersion
      });
      state.feedFingerprint = feedFingerprint;
      state.pageVersion += 1;
      state.lastQueueSignature = "";
      state.lastQueue = [];
    }

    const visiblePosts = sortVisiblePosts(
      posts.filter((post) => isVisibleInViewport(post.__root))
    );

    const queue = buildQueue(visiblePosts);
    const signature = queueSignature(queue);
    const changed = pageChanged || signature !== state.lastQueueSignature;

    logger.info("scan summary", {
      page_key: state.pageKey,
      page_version: state.pageVersion,
      page_changed: pageChanged,
      total_posts: posts.length,
      visible_posts: queue.length,
      signature_changed: signature !== state.lastQueueSignature,
      min_visible_ratio: MIN_VISIBLE_RATIO,
      top_visible_ratio: TOP_VISIBLE_RATIO
    });

    state.visiblePosts = visiblePosts;
    renderVisibleBadges();

    if (!changed) {
      return;
    }

    state.lastQueueSignature = signature;
    emitQueueUpdate(queue, pageChanged ? "page_changed" : "scan_changed");
  }

  const scheduleScan = debounce(() => {
    state.scanScheduled = false;
    scanVisiblePosts();
  }, 120);

  function requestScan() {
    if (state.terminated) {
      return;
    }

    syncPageContext();
    if (!state.scanScheduled) {
      state.scanScheduled = true;
      scheduleScan();
    }
  }

  function observeDom() {
    if (state.terminated) {
      return;
    }

    const observer = new MutationObserver(() => {
      requestScan();
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true
    });

    window.addEventListener(
      "scroll",
      () => {
        scheduleRafScan();
      },
      { passive: true }
    );

    window.addEventListener(
      "resize",
      () => {
        requestScan();
      },
      { passive: true }
    );

    window.addEventListener("popstate", requestScan);
    window.addEventListener("hashchange", requestScan);
    window.setInterval(requestScan, 1000);
    window.setInterval(requestSyncRefresh, SYNC_REFRESH_MS);
    window.setInterval(requestTagEventPoll, TAG_EVENT_POLL_MS);

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") {
        return;
      }

      if (changes[TAG_CACHE_KEY]) {
        syncCacheFromStorage(changes[TAG_CACHE_KEY].newValue || {
          items: [],
          updated_at: 0
        });
      }
    });
  }

  async function boot() {
    logger.info("content script booted", {
      page_key: state.pageKey
    });
    await hydrateCacheFromStorage();
    observeDom();
    requestScan();
    requestSyncRefresh();
    requestTagEventPoll();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      void boot();
    }, { once: true });
  } else {
    void boot();
  }
})();
