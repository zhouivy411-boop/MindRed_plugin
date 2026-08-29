(function () {
  function getVisibleText(node, maxLength = 2000) {
    if (!node) {
      return "";
    }

    const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
    return text.slice(0, maxLength);
  }

  function getPostIdFromUrl(url) {
    if (!url) {
      return "";
    }

    const match = String(url).match(/\/explore\/([^/?#]+)/i);
    return match ? match[1] : "";
  }

  function isLikelyFeedLink(anchor) {
    if (!(anchor instanceof HTMLAnchorElement)) {
      return false;
    }

    const href = anchor.getAttribute("href") || "";
    return /\/explore\//i.test(href);
  }

  function findCardRootFromAnchor(anchor) {
    let node = anchor;
    let candidate = anchor;
    for (let depth = 0; depth < 6 && node && node !== document.body; depth += 1) {
      if (node.matches && node.matches("article, li, section")) {
        return node;
      }

      const textLength = getVisibleText(node, 500).length;
      const imageCount = node.querySelectorAll ? node.querySelectorAll("img").length : 0;
      const buttonCount = node.querySelectorAll ? node.querySelectorAll("button").length : 0;

      if (textLength > 80 && (imageCount > 0 || buttonCount > 0)) {
        candidate = node;
      }

      node = node.parentElement;
    }

    return candidate;
  }

  function collectAnchors(root = document) {
    const anchors = Array.from(root.querySelectorAll('a[href*="/explore/"]'));
    return anchors.filter(isLikelyFeedLink);
  }

  function extractPostFromRoot(root) {
    if (!root) {
      return null;
    }

    const anchor = root.querySelector('a[href*="/explore/"]');
    const url = anchor ? anchor.href : location.href;
    const postId = root.dataset?.xhsTagPostId || getPostIdFromUrl(url);
    const text = getVisibleText(root);
    const authorNode =
      root.querySelector('[class*="author"], [class*="nickname"], [data-testid*="author"]') || null;
    const author = getVisibleText(authorNode, 80) || "";
    const titleNode =
      root.querySelector('h1, h2, h3, [class*="title"], [data-testid*="title"]') || null;
    const title = getVisibleText(titleNode, 120) || text.split(" ").slice(0, 18).join(" ");
    const imageUrls = Array.from(root.querySelectorAll("img"))
      .map((img) => img.currentSrc || img.src || "")
      .filter(Boolean)
      .slice(0, 9);

    const likeTextNode =
      root.querySelector('[aria-label*="like"], [class*="like"], [data-testid*="like"]') || null;
    const likes = Number.parseInt(getVisibleText(likeTextNode, 32).replace(/[^\d]/g, ""), 10) || 0;

    return {
      post_id: postId || "",
      title: title || "",
      content: text || "",
      author,
      likes,
      images: imageUrls,
      url
    };
  }

  function extractPostsFromDocument(root = document) {
    const seen = new Set();
    const posts = [];

    for (const anchor of collectAnchors(root)) {
      const cardRoot = findCardRootFromAnchor(anchor);
      if (!cardRoot) {
        continue;
      }

      const post = extractPostFromRoot(cardRoot);
      if (post) {
        const stableSignature =
          cardRoot.dataset?.xhsTagFingerprint ||
          post.post_id ||
          getPostIdFromUrl(post.url) ||
          [post.title, post.author, post.content.slice(0, 120)].join("|");
        if (seen.has(stableSignature)) {
          continue;
        }

        seen.add(stableSignature);
        cardRoot.dataset.xhsTagFingerprint = stableSignature;
        cardRoot.dataset.xhsTagPostId = post.post_id || stableSignature;
        posts.push({ ...post, __root: cardRoot });
      }
    }

    return posts;
  }

  globalThis.XHS_TAG_EXTRACTOR = {
    collectAnchors,
    extractPostFromRoot,
    extractPostsFromDocument,
    findCardRootFromAnchor,
    getPostIdFromUrl
  };
})();
