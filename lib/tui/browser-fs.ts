/** Browser stand-in for `node:fs`: browser TUI workers never write paste framing to a real terminal fd. */
export function writeSync(): void {}
