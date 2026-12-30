export type Result = number | "lost";

/** The lowest time wins. A loss ranks after any finish. */
export function verdict(...times: readonly Result[]) {
  const best = Math.min(...times.map((time) => (time === "lost" ? Infinity : time)));
  if (best === Infinity) {
    return times.length === 2 ? "Both lost" : "All lost";
  }
  const winners = times.flatMap((time, index) => (time === best ? [index + 1] : []));
  if (winners.length === times.length) {
    return "Draw";
  }
  if (winners.length > 1) {
    return "Tie · Players " + winners.join(", ");
  }
  return "Player " + String(winners) + " wins";
}
