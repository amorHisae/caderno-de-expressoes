function silentAudio(seconds) {
  const sampleRate = 8000;
  const samples = Math.round(seconds * sampleRate);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  for (const [offset, text] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  }
  view.setUint32(4, buffer.byteLength - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, samples * 2, true);
  return new Blob([buffer], { type: 'audio/wav' });
}

export function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

export function makeQueue(entries, settings) {
  const playable = entries.filter(entry => entry.ptAudio);
  if (settings.random) shuffle(playable);

  const silence = settings.gap ? silentAudio(settings.gap) : null;
  const queue = [];
  function add(entry, label, source) {
    if (silence && queue.length) queue.push({ entry: queue.at(-1).entry, label: '間隔', source: silence, rate: 1 });
    queue.push({ entry, label, source, rate: settings.rate });
  }
  for (const entry of playable) {
    for (let repeat = 0; repeat < settings.repeat; repeat++) {
      add(entry, 'ポルトガル語', entry.ptAudio);
      if (settings.both && entry.jaAudio) add(entry, '日本語', entry.jaAudio);
    }
  }
  return queue;
}

export function createPlayer(audio, render) {
  const media = navigator.mediaSession;
  let queue = [];
  let index = 0;
  let url;
  let generation = 0;
  let state = 'idle';

  function update(next, message) {
    state = next;
    if (media) media.playbackState = state === 'playing' ? 'playing' : state === 'paused' ? 'paused' : 'none';
    render(state, queue[index], message);
  }

  function clear() {
    generation++;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    queue = [];
    index = 0;
    if (media) media.metadata = null;
  }

  function finish(next, message) {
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
    if (media && 'MediaMetadata' in window) {
      media.metadata = new MediaMetadata({
        title: item.entry.portuguese,
        artist: 'Caderno de Expressões',
        artwork: [{ src: new URL('./icon.png', location.href).href, sizes: '192x192', type: 'image/png' }],
      });
    }
    play();
  }

  function play() {
    const request = ++generation;
    update('loading');
    audio.play().catch(error => {
      if (request === generation) finish('failed', '再生できませんでした（' + error.name + '）。MP3を確認してください。');
    });
  }

  function pause() {
    if (state !== 'playing' && state !== 'loading') return;
    generation++;
    audio.pause();
    update('paused');
  }

  function resume() {
    if (state === 'paused') play();
  }

  function stop() {
    finish('idle', '停止しました。');
  }

  audio.addEventListener('playing', () => {
    if (!audio.paused && queue.length) update('playing');
  });
  audio.addEventListener('pause', () => {
    if (audio.paused && !audio.ended && state === 'playing') {
      generation++;
      update('paused');
    }
  });
  audio.addEventListener('ended', () => {
    if (!audio.ended || !queue.length || state === 'paused') return;
    index++;
    if (index < queue.length) advance();
    else finish('finished', '復習が完了しました。');
  });
  audio.addEventListener('error', () => {
    if (audio.error && queue.length) finish('failed', '音声を読み込めませんでした。MP3を確認してください。');
  });

  if (media) {
    for (const [action, handler] of Object.entries({ play: resume, pause, stop })) {
      try {
        media.setActionHandler(action, handler);
      } catch {
        // Individual actions vary across browsers.
      }
    }
  }

  return {
    start(items) {
      clear();
      queue = items;
      if (queue.length) advance();
      else update('idle', 'このグループにポルトガル語のMP3が添付された表現がありません。');
    },
    pause,
    resume,
    stop,
  };
}
