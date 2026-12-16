// WebSocket client to the round controller. Reconnects by itself with backoff; drops anything that does
// not validate. While disconnected the scene runs on autopilot.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const MIN_DELAY = 1000;
  const MAX_DELAY = 30000;
  const REPORTS = ["music_state", "beach_log", "track_ended"];

  // options.dev: also accept the dev center's commands (scene/dev.js); only ever true in dev mode.
  function connect(url, onMessage, onConnection, options) {
    // options.dev() is asked at every message: the controller's hello can turn dev mode on or off.
    const dev = () => Boolean(options && options.dev && options.dev());
    let delay = MIN_DELAY;
    let socket = null;

    function open() {
      try {
        socket = new WebSocket(url);
      } catch (err) {
        retry();
        return;
      }
      socket.onopen = () => {
        delay = MIN_DELAY;
        onConnection(true);
      };
      socket.onmessage = (event) => {
        let data;
        try {
          data = JSON.parse(event.data);
        } catch (err) {
          return;
        }
        const message = FM.messages.validate(data) || (dev() ? FM.dev.validate(data) : null);
        if (message) onMessage(message);
      };
      socket.onclose = () => {
        onConnection(false);
        retry();
      };
    }

    function retry() {
      setTimeout(open, delay);
      delay = Math.min(MAX_DELAY, delay * 2);
    }

    open();
    return {
      // Dev mode only: the scene's activity and who controls what, back to the dev center.
      send(message) {
        if (!dev() || !socket || socket.readyState !== 1) return;
        socket.send(JSON.stringify(message));
      },
      // Every mode: the music's state, for the controller's music watchdog, and the beach log's lines (#332);
      // nothing else goes this way.
      report(message) {
        if (!message || !REPORTS.includes(message.type) || !socket || socket.readyState !== 1) return;
        socket.send(JSON.stringify(message));
      },
    };
  }

  FM.wsClient = { connect };
})(typeof self !== "undefined" ? self : this);
