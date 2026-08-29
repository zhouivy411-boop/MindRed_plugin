(function () {
  const LOG_STORAGE_KEY = "xhs_tag_request_logs";
  const logList = document.getElementById("log-list");
  const totalCount = document.getElementById("total-count");
  const latestStatus = document.getElementById("latest-status");
  const currentPage = document.getElementById("current-page");
  const currentPageMeta = document.getElementById("current-page-meta");
  const currentQueueCount = document.getElementById("current-queue-count");
  const currentQueueReason = document.getElementById("current-queue-reason");
  const queueList = document.getElementById("queue-list");
  const refreshBtn = document.getElementById("refresh");
  const clearBtn = document.getElementById("clear");
  const CURRENT_QUEUE_KEY = "xhs_tag_visible_queue_state";

  function isContextInvalidatedError(error) {
    const message = error instanceof Error ? error.message : String(error || "");
    return /Extension context invalidated/i.test(message);
  }

  function showReloadHint() {
    logList.innerHTML = '<div class="empty">扩展上下文已失效，请重新加载扩展后再查看日志</div>';
  }

  function formatTime(ts) {
    return new Date(ts).toLocaleString("zh-CN", { hour12: false });
  }

  function renderCurrentQueue(state) {
    const queue = Array.isArray(state?.queue) ? state.queue : [];
    currentPage.textContent = state?.page_key || "-";
    currentPageMeta.textContent = state
      ? `version ${state.page_version || 0} · updated ${state.updated_at ? formatTime(state.updated_at) : "-"}`
      : "-";
    currentQueueCount.textContent = String(queue.length);
    currentQueueReason.textContent = [
      state?.reason || "-",
      `+${Array.isArray(state?.added_ids) ? state.added_ids.length : 0}`,
      `-${Array.isArray(state?.removed_ids) ? state.removed_ids.length : 0}`,
      `~${Array.isArray(state?.reordered_ids) ? state.reordered_ids.length : 0}`
    ].join(" · ");

    if (!queue.length) {
      queueList.innerHTML = '<div class="empty">当前没有可见帖子</div>';
      return;
    }

    queueList.innerHTML = queue
      .map((item) => {
        return `
          <article class="queue-item">
            <div class="queue-id">${escapeHtml(item.post_id || "-")}</div>
            <div class="queue-meta">
              <span>order: ${Number.isFinite(item.order) ? item.order : 0}</span>
              ${item.author ? `<span>author: ${escapeHtml(item.author)}</span>` : ""}
              ${item.title ? `<span>title: ${escapeHtml(item.title)}</span>` : ""}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderLogs(logs) {
    totalCount.textContent = String(logs.length);
    latestStatus.textContent = logs[0] ? `${logs[0].type}:${logs[0].phase}` : "-";

    if (!logs.length) {
      logList.innerHTML = '<div class="empty">暂无日志</div>';
      return;
    }

    logList.innerHTML = logs
      .map((entry) => {
        const meta = [
          entry.type || "-",
          entry.phase || "-",
          entry.post_id ? `post:${entry.post_id}` : "",
          typeof entry.count === "number" ? `count:${entry.count}` : "",
          typeof entry.visible_count === "number" ? `visible:${entry.visible_count}` : "",
          entry.page_key ? `page:${entry.page_key}` : "",
          typeof entry.page_version === "number" ? `v${entry.page_version}` : "",
          entry.cached ? "cached" : ""
        ]
          .filter(Boolean)
          .join(" · ");

        const detail = [
          entry.source ? `<div class="detail">source: ${escapeHtml(entry.source)}</div>` : "",
          entry.reason ? `<div class="detail">reason: ${escapeHtml(entry.reason)}</div>` : "",
          entry.post_ids ? `<div class="detail">post_ids: ${escapeHtml(JSON.stringify(entry.post_ids))}</div>` : "",
          entry.queue ? `<div class="detail">queue: ${escapeHtml(JSON.stringify(entry.queue.map((item) => item.post_id || item)))}</div>` : "",
          entry.added_ids ? `<div class="detail">added: ${escapeHtml(JSON.stringify(entry.added_ids))}</div>` : "",
          entry.removed_ids ? `<div class="detail">removed: ${escapeHtml(JSON.stringify(entry.removed_ids))}</div>` : "",
          entry.reordered_ids ? `<div class="detail">reordered: ${escapeHtml(JSON.stringify(entry.reordered_ids))}</div>` : "",
          entry.tag ? `<div class="detail">tag: ${escapeHtml(entry.tag)}</div>` : "",
          typeof entry.confidence === "number" ? `<div class="detail">confidence: ${entry.confidence}</div>` : "",
          typeof entry.duration_ms === "number" ? `<div class="detail">duration_ms: ${entry.duration_ms}</div>` : "",
          entry.page_key ? `<div class="detail">page_key: ${escapeHtml(entry.page_key)}</div>` : "",
          typeof entry.page_version === "number" ? `<div class="detail">page_version: ${entry.page_version}</div>` : "",
          typeof entry.visible_count === "number" ? `<div class="detail">visible_count: ${entry.visible_count}</div>` : "",
          typeof entry.count === "number" ? `<div class="detail">count: ${entry.count}</div>` : "",
          entry.title ? `<div class="detail">title: ${escapeHtml(entry.title)}</div>` : "",
          entry.tags ? `<div class="detail">tags: ${escapeHtml(JSON.stringify(entry.tags))}</div>` : "",
          entry.error ? `<div class="detail error">error: ${escapeHtml(entry.error)}</div>` : ""
        ].join("");

        return `
          <article class="log-item">
            <div class="top">
              <span class="time">${formatTime(entry.ts)}</span>
              <span class="meta">${escapeHtml(meta)}</span>
            </div>
            ${detail}
          </article>
        `;
      })
      .join("");
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  async function loadLogs() {
    try {
      const result = await chrome.storage.local.get({
        [LOG_STORAGE_KEY]: [],
        [CURRENT_QUEUE_KEY]: {
          page_key: "",
          page_version: 0,
          reason: "",
          queue: [],
          visible_count: 0,
          post_ids: [],
          added_ids: [],
          removed_ids: [],
          reordered_ids: [],
          updated_at: 0
        }
      });
      renderCurrentQueue(result[CURRENT_QUEUE_KEY]);
      renderLogs(Array.isArray(result[LOG_STORAGE_KEY]) ? result[LOG_STORAGE_KEY] : []);
    } catch (error) {
      if (isContextInvalidatedError(error)) {
        showReloadHint();
        return;
      }

      throw error;
    }
  }

  async function clearLogs() {
    try {
      await chrome.storage.local.set({
        [LOG_STORAGE_KEY]: []
      });
      await loadLogs();
    } catch (error) {
      if (isContextInvalidatedError(error)) {
        showReloadHint();
        return;
      }

      throw error;
    }
  }

  refreshBtn.addEventListener("click", loadLogs);
  clearBtn.addEventListener("click", clearLogs);
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && (changes[LOG_STORAGE_KEY] || changes[CURRENT_QUEUE_KEY])) {
      loadLogs();
    }
  });

  loadLogs();
})();
