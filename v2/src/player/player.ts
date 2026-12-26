// Ported from v1 app/player.js, which plays to the end with the iPhone locked:
// one <audio> element, items played back to back, gaps made of silent WAV, Media Session controls.

export type QueueItem = {
  expressionId: string;
  lang: "pt" | "ja" | "gap" | "think";
  source: Blob;
  rate: number;
  title: string;
};

export type PlayerState = "idle" | "loading" | "playing" | "paused" | "finished" | "failed";

export function silence(seconds: number): Blob {
  const rate = 8000;
  const samples = Math.max(1, Math.round(seconds * rate));
  const buffer = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buffer);
  for (const [o, t] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) {
    for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i));
  }
  v.setUint32(4, buffer.byteLength - 8, true);
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  v.setUint32(40, samples * 2, true);
  return new Blob([buffer], { type: "audio/wav" });
}

export function createPlayer(
  audio: HTMLAudioElement,
  render: (state: PlayerState, item: QueueItem | undefined, index: number, message?: string) => void,
  artwork: string,
) {
  const media = "mediaSession" in navigator ? navigator.mediaSession : undefined;
  let queue: QueueItem[] = [];
  let index = 0;
  let url: string | undefined;
  let generation = 0;
  let state: PlayerState = "idle";

  function update(next: PlayerState, message?: string) {
    state = next;
    if (media) media.playbackState = state === "playing" ? "playing" : state === "paused" ? "paused" : "none";
    render(state, queue[index], index, message);
  }

  function clear() {
    generation++;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    queue = [];
    index = 0;
    if (media) media.metadata = null;
  }

  function finish(next: PlayerState, message?: string) {
    clear();
    update(next, message);
  }

  function advance() {
    const item = queue[index];
    const previous = url;
    url = URL.createObjectURL(item.source);
    audio.src = url;
    if (previous) URL.revokeObjectURL(previous);
    audio.defaultPlaybackRate = item.rate;
    audio.playbackRate = item.rate;
    if (media && "MediaMetadata" in window) {
      media.metadata = new MediaMetadata({ title: item.title, artist: "Caderno de Expressões", artwork: [{ src: artwork, sizes: "192x192", type: "image/png" }] });
    }
    play();
  }

  function play() {
    const request = ++generation;
    update("loading");
    audio.play().catch((error: Error) => {
      if (request === generation) finish("failed", `Não foi possível tocar (${error.name}).`);
    });
  }

  function pause() {
    if (state !== "playing" && state !== "loading") return;
    generation++;
    audio.pause();
    update("paused");
  }

  function resume() {
    if (state === "paused") play();
  }

  function stop() {
    finish("idle");
  }

  audio.addEventListener("playing", () => { if (!audio.paused && queue.length) update("playing"); });
  audio.addEventListener("pause", () => {
    if (audio.paused && !audio.ended && state === "playing") { generation++; update("paused"); }
  });
  audio.addEventListener("ended", () => {
    if (!audio.ended || !queue.length || state === "paused") return;
    index++;
    if (index < queue.length) advance();
    else finish("finished");
  });
  audio.addEventListener("error", () => { if (audio.error && queue.length) finish("failed", "Não foi possível carregar o áudio."); });

  if (media) {
    for (const [action, handler] of Object.entries({ play: resume, pause, stop })) {
      try { media.setActionHandler(action as MediaSessionAction, handler); } catch { /* varies by browser */ }
    }
  }

  return {
    start(items: QueueItem[]) {
      clear();
      queue = items;
      if (queue.length) advance();
      else update("idle", "Este cartão não tem áudio.");
    },
    pause,
    resume,
    stop,
    get state() { return state; },
  };
}
