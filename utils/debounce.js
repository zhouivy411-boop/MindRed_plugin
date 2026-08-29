(function () {
  function debounce(fn, wait) {
    let timer = null;
    return function debounced(...args) {
      const context = this;
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(context, args), wait);
    };
  }

  globalThis.XHS_TAG_DEBOUNCE = { debounce };
})();
