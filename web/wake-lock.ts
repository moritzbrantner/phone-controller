/**
 * Keeps the phone's screen on for the lifetime of a connection. A sleeping phone drops its player,
 * and a tilted or idle controller gets no touches that would keep it awake. Browsers release the
 * lock whenever the page is hidden, so it is taken again on return.
 */
export function keepAwake(signal: AbortSignal) {
  let lock: WakeLockSentinel | undefined;
  // Battery saver or a permissions policy can refuse. Play continues without the lock.
  const refused = () => {};

  function acquire() {
    if (document.hidden || !("wakeLock" in navigator)) {
      return;
    }
    navigator.wakeLock
      .request("screen")
      .then((next) => {
        lock = next;
        return signal.aborted ? next.release() : undefined;
      })
      .catch(refused);
  }

  document.addEventListener("visibilitychange", acquire, { signal });
  signal.addEventListener("abort", () => lock?.release().catch(refused), { once: true });
  acquire();
}
