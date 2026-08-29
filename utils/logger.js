(function () {
  const namespace = "XHS_TAG_LOGGER";

  function format(level, args) {
    return [`[${namespace}:${level}]`, ...args];
  }

  const logger = {
    debug(...args) {
      console.debug(...format("debug", args));
    },
    info(...args) {
      console.info(...format("info", args));
    },
    warn(...args) {
      console.warn(...format("warn", args));
    },
    error(...args) {
      console.error(...format("error", args));
    }
  };

  globalThis[namespace] = logger;
})();
