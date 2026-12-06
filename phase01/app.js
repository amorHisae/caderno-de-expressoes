'use strict';

const byId = id => document.getElementById(id);
const audio = byId('audio');
const mode = byId('mode');
const speed = byId('speed');
const playButton = byId('play');
const pauseButton = byId('pause');
const stopButton = byId('stop');
const logDisplay = byId('log');
const session = navigator.mediaSession;
const rounds = 20;
const modes = {
  C: { files: ['long.mp3'], detail: '約10分の単一ファイルを再生します。' },
  D: { files: ['track1.mp3', 'track2.mp3', 'track3.mp3'], detail: '低・中・高の順で切り替わる3ファイルを20周再生します。' },
  E: { files: ['track1.mp3'], detail: '短い低音のファイルを繰り返し再生します。' },
};
const statusText = {
  idle: '待機中', starting: '読み込み中', playing: '再生中',
  paused: '一時停止中', finished: '再生完了', failed: '再生エラー',
};
const clock = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
});
let state = 'idle';
let step = 0;
let playRequest = 0;

function selectedMode() {
  return modes[mode.value];
}

function filename() {
  return selectedMode().files[step % selectedMode().files.length];
}

function time(seconds) {
  if (!Number.isFinite(seconds)) return '--:--';
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

function updatePosition() {
  byId('position').textContent = time(audio.currentTime) + ' / ' + time(audio.duration);
  const progress = byId('progress');
  progress.max = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 1;
  progress.value = audio.currentTime;
}

function render() {
  byId('mode-detail').textContent = selectedMode().detail;
  byId('filename').textContent = filename();
  byId('cycle').textContent = mode.value === 'D'
    ? Math.floor(step / selectedMode().files.length) + 1 + ' / ' + rounds + ' 周'
    : '';
  byId('status').textContent = statusText[state];
  const active = state === 'starting' || state === 'playing';
  playButton.disabled = active;
  pauseButton.disabled = !active;
  stopButton.disabled = state === 'idle';
  updatePosition();
  if (session) {
    session.playbackState = state === 'playing' ? 'playing' : state === 'paused' ? 'paused' : 'none';
  }
}

function record(event, detail = '') {
  const follow = logDisplay.scrollHeight - logDisplay.scrollTop - logDisplay.clientHeight < 20;
  const context = '[' + mode.value + ' / ' + filename() + ' @ ' + time(audio.currentTime) + ']';
  logDisplay.append(clock.format(new Date()) + ' ' + event + ' ' + context + (detail ? ' ' + detail : '') + '\n');
  if (follow) logDisplay.scrollTop = logDisplay.scrollHeight;
}

function reset() {
  playRequest++;
  state = 'idle';
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  audio.loop = mode.value === 'E';
  step = 0;
  if (session) session.metadata = null;
  render();
}

function loadTrack() {
  audio.src = './' + filename();
  audio.playbackRate = Number(speed.value);
  if (session && 'MediaMetadata' in window) {
    session.metadata = new MediaMetadata({
      title: '方式 ' + mode.value + ' / ' + filename(),
      artist: 'Caderno de Expressões',
      album: 'Phase 0.1 / Ver.0.0.2',
      artwork: [{ src: new URL('./icon.png', location.href).href, sizes: '192x192', type: 'image/png' }],
    });
  }
  record('音声ファイル切り替え', mode.value === 'D' ? '通算 ' + (step + 1) + ' / 60' : '');
}

async function play(origin) {
  if (state === 'starting' || state === 'playing') return;
  if (state !== 'paused') {
    reset();
    loadTrack();
  }
  await startPlayback(origin);
}

async function startPlayback(origin) {
  const request = ++playRequest;
  state = 'starting';
  render();
  record('再生開始', origin);
  try {
    await audio.play();
  } catch (error) {
    if (request !== playRequest || state === 'failed') return;
    state = 'failed';
    record('error', error.name + ' ' + error.message);
    render();
  }
}

function pause() {
  if (state !== 'starting' && state !== 'playing') return;
  playRequest++;
  audio.pause();
  state = 'paused';
  render();
}

function stop() {
  record('停止');
  reset();
}

playButton.addEventListener('click', () => play('画面ボタン'));
pauseButton.addEventListener('click', pause);
stopButton.addEventListener('click', stop);
mode.addEventListener('change', () => {
  reset();
  record('再生方式変更');
});

function updateSpeed() {
  const rate = Number(speed.value);
  byId('speed-value').value = rate.toFixed(1) + ' 倍';
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
}

speed.addEventListener('input', () => {
  updateSpeed();
  record('再生速度変更', speed.value + ' 倍（適用値 ' + audio.playbackRate + ' 倍）');
});

audio.addEventListener('playing', () => {
  record('playing');
  if (!audio.paused) {
    state = 'playing';
    render();
  }
});
audio.addEventListener('pause', () => {
  record('pause');
  if (audio.paused && !audio.ended && (state === 'starting' || state === 'playing')) {
    playRequest++;
    state = 'paused';
    render();
  }
});
audio.addEventListener('ended', () => {
  record('ended');
  if (!audio.ended || (state !== 'playing' && state !== 'starting')) return;
  if (mode.value === 'D' && step + 1 < selectedMode().files.length * rounds) {
    step++;
    loadTrack();
    void startPlayback('ended');
  } else {
    state = 'finished';
    render();
  }
});
audio.addEventListener('error', () => {
  if (!audio.error) return;
  state = 'failed';
  record('error', 'MediaError ' + audio.error.code + ' ' + audio.error.message);
  render();
});
for (const event of ['waiting', 'stalled']) {
  audio.addEventListener(event, () => record(event));
}
for (const event of ['timeupdate', 'loadedmetadata', 'durationchange']) {
  audio.addEventListener(event, updatePosition);
}

document.addEventListener('visibilitychange', () => record('visibilitychange', document.visibilityState));
for (const event of ['pagehide', 'pageshow']) {
  window.addEventListener(event, change => record(event, 'persisted=' + change.persisted));
}

const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const environment = byId('environment');
environment.textContent = (standalone ? 'ホーム画面' : 'ブラウザ') + ' / ' + navigator.userAgent;
byId('copy').addEventListener('click', async () => {
  const copyStatus = byId('copy-status');
  const log = logDisplay.textContent;
  try {
    await navigator.clipboard.writeText(
      'Phase 0.1 / Ver.0.0.2\n' + new Date().toISOString() + '\n' + environment.textContent + '\n' + log,
    );
    copyStatus.textContent = 'ログをコピーしました。';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(logDisplay);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    copyStatus.textContent = '選択したログを手動でコピーしてください。';
  }
});

if (session) {
  for (const [action, handler] of Object.entries({
    play: () => play('Media Session'),
    pause,
    stop,
  })) {
    try {
      session.setActionHandler(action, handler);
    } catch (error) {
      record('Media Session', action + ' ' + error.name);
    }
  }
}

updateSpeed();
reset();
record('検証ページ起動');
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js', { scope: './' })
    .then(() => record('Service Worker 登録'))
    .catch(error => record('Service Worker 登録エラー', error.message));
}
