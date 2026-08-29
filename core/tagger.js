(function () {
  function contentHash(value) {
    const text = String(value || "");
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return `h${(hash >>> 0).toString(16)}`;
  }

  function buildPostKey(post) {
    return post.post_id || post.url || contentHash([post.title, post.content, post.author].join("|"));
  }

  function dedupePosts(posts) {
    const seen = new Set();
    return posts.filter((post) => {
      const key = buildPostKey(post);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  globalThis.XHS_TAG_TAGGER = {
    contentHash,
    buildPostKey,
    dedupePosts
  };
})();
