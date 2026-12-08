import { openLibrary, readEntries, saveEntries, deleteEntry, createCSV, parseCSV, parseAudioPack, mergeAudioPack } from './data.js';
import { createPlayer, makeQueue, shuffle } from './player.js?v=6';

const byId = id => document.getElementById(id);
const editor = byId('editor');
const flashcard = byId('flashcard');
const cardAnswer = byId('card-answer');
const repetitions = byId('card-repeat');
const cardOrder = byId('card-order');
const form = byId('entry-form');
const saveButton = byId('save');
const playerStatus = byId('player-status');
const currentTranslation = byId('current-translation');
const showTranslation = byId('show-translation');
const settings = ['review-group', 'order', 'languages', 'speed', 'repeat', 'gap'];
let database;
let entries = [];
let editing;
let busy = false;
let playbackState = 'idle';
let currentItem;
let cardEntries = [];
let cardIndex = 0;

function updateTranslation() {
  const translation = currentItem?.entry.japanese || '';
  currentTranslation.textContent = translation;
  currentTranslation.hidden = !showTranslation.checked || !translation;
}

function renderPlayer(state, item, message) {
  playbackState = state;
  currentItem = item;
  const active = state === 'playing' || state === 'loading';
  const paused = state === 'paused';
  if (flashcard.open) {
    const text = state === 'loading' ? '読み込み中' : state === 'playing' ? item.label + 'を再生中' : paused ? '一時停止中' : message;
    byId('card-status').textContent = text;
    renderCardControls();
    return;
  }
  byId('play').disabled = !database || active;
  byId('play').textContent = paused ? '再開' : '再生';
  byId('pause').disabled = !active;
  byId('stop').disabled = !active && !paused;
  for (const id of settings) byId(id).disabled = active || paused;
  const label = state === 'paused' ? '一時停止中' : state === 'loading' ? '読み込み中' : item?.label;
  playerStatus.textContent = item ? label + ' · ' + item.entry.portuguese : message;
  updateTranslation();
}

const player = createPlayer(byId('audio'), renderPlayer);

function entriesForGroup(id) {
  const group = byId(id).value;
  return group ? entries.filter(entry => entry.group === group) : entries;
}

function updateGroups() {
  const groups = [...new Set(entries.map(entry => entry.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
  for (const id of ['review-group', 'list-group']) {
    const select = byId(id);
    const previous = select.value;
    select.replaceChildren(new Option('すべてのグループ', ''));
    for (const name of groups) select.add(new Option(name, name));
    select.value = groups.includes(previous) ? previous : '';
  }
  byId('group-names').replaceChildren(...groups.map(name => new Option(name, name)));
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderEntries() {
  const visible = entriesForGroup('list-group');
  const list = byId('entries');
  list.replaceChildren();
  byId('count').textContent = visible.length + '件';
  byId('empty').hidden = visible.length > 0;
  byId('empty').textContent = entries.length ? 'このグループに表現がありません。' : '表現を追加するか、ファイルを取り込むとここに並びます。';
  for (const entry of visible) {
    const row = element('li', '', 'entry');
    const expression = element('p', entry.portuguese, 'expression');
    expression.lang = 'pt-BR';
    row.append(expression);
    if (showTranslation.checked && entry.japanese) row.append(element('p', entry.japanese, 'translation'));
    const audio = entry.ptAudio ? (entry.jaAudio ? 'ポルトガル語・日本語 MP3あり' : 'ポルトガル語 MP3あり') : 'ポルトガル語 MP3未添付';
    row.append(element('p', [entry.group, audio].filter(Boolean).join(' · '), 'muted'));
    const actions = element('div', '', 'actions');
    for (const [label, action] of [
      ['カード', () => openCards(entry.id)],
      ['編集', () => openEditor(entry)],
      ['削除', () => remove(entry)],
    ]) {
      const button = element('button', label);
      button.type = 'button';
      button.setAttribute('aria-label', label + ' · ' + entry.portuguese);
      button.addEventListener('click', action);
      actions.append(button);
    }
    row.append(actions);
    list.append(row);
  }
}

function renderCardControls() {
  const active = playbackState === 'loading' || playbackState === 'playing';
  const paused = playbackState === 'paused';
  byId('card-play').disabled = cardAnswer.hidden || !cardEntries[cardIndex]?.ptAudio || active;
  byId('card-play').textContent = paused ? '再開' : '再生';
  byId('card-pause').disabled = !active;
  byId('card-stop').disabled = !active && !paused;
  repetitions.disabled = active || paused;
}

function revealAnswer(revealed) {
  cardAnswer.hidden = !revealed;
  byId('flip-card').setAttribute('aria-expanded', String(revealed));
  byId('card-hint').textContent = revealed ? 'タッチして答えを隠す' : 'タッチしてポルトガル語を表示';
  renderCardControls();
}

function showCard(index, focus = true) {
  if (index < 0 || index >= cardEntries.length) return;
  if (['loading', 'playing', 'paused'].includes(playbackState)) player.stop();
  cardIndex = index;
  const entry = cardEntries[index];
  byId('card-question').textContent = entry.japanese || '日本語訳がありません';
  cardAnswer.textContent = entry.portuguese;
  byId('card-status').textContent = entry.ptAudio ? '' : 'ポルトガル語の音声が添付されていません。';
  byId('card-position').textContent = (index + 1) + ' / ' + cardEntries.length + ' 件';
  byId('previous-card').disabled = index === 0;
  byId('next-card').disabled = index === cardEntries.length - 1;
  revealAnswer(false);
  if (focus) byId('flip-card').focus();
}

function setCardOrder(firstId) {
  cardEntries = [...entriesForGroup('list-group')];
  if (cardOrder?.value !== 'random') {
    return Math.max(0, cardEntries.findIndex(entry => entry.id === firstId));
  }
  shuffle(cardEntries);
  const first = cardEntries.findIndex(entry => entry.id === firstId);
  if (first > 0) [cardEntries[0], cardEntries[first]] = [cardEntries[first], cardEntries[0]];
  return 0;
}

function openCards(id) {
  if (busy || flashcard.open) return;
  const first = setCardOrder(id);
  if (!cardEntries.length) {
    report('この画面にはまだ表現がありません。「取り込み・書き出し」から音声付きファイルかCSVを読み込むと、単語カードを使えます。');
    byId('library-status').focus();
    return;
  }
  if (['loading', 'playing', 'paused'].includes(playbackState)) player.stop();
  flashcard.showModal();
  showCard(first);
}

cardOrder?.addEventListener('change', () => showCard(setCardOrder(), false));

byId('open-cards').addEventListener('click', () => openCards());
byId('close-card').addEventListener('click', () => flashcard.close());
flashcard.addEventListener('close', () => {
  if (['loading', 'playing', 'paused'].includes(playbackState)) player.stop();
  cardEntries = [];
});
byId('previous-card').addEventListener('click', () => showCard(cardIndex - 1));
byId('next-card').addEventListener('click', () => showCard(cardIndex + 1));
byId('flip-card').addEventListener('click', () => {
  if (!cardAnswer.hidden && ['loading', 'playing', 'paused'].includes(playbackState)) player.stop();
  revealAnswer(cardAnswer.hidden);
});
byId('card-play').addEventListener('click', () => {
  if (playbackState === 'paused') {
    player.resume();
    return;
  }
  if (!repetitions.reportValidity()) return;
  const gap = byId('gap');
  player.start(makeQueue([cardEntries[cardIndex]], {
    rate: Number(byId('speed').value),
    repeat: repetitions.valueAsNumber,
    gap: gap.validity.valid ? gap.valueAsNumber : 1,
  }));
});
byId('card-pause').addEventListener('click', player.pause);
byId('card-stop').addEventListener('click', player.stop);

function renderReviewCount() {
  const count = entriesForGroup('review-group').filter(entry => entry.ptAudio).length;
  byId('review-count').textContent = '音声付き ' + count + '件';
}

async function refresh() {
  entries = await readEntries(database);
  updateGroups();
  renderReviewCount();
  renderEntries();
}

function openEditor(entry) {
  if (busy) return;
  editing = entry;
  form.reset();
  byId('editor-title').textContent = entry ? '表現を編集' : '表現を追加';
  byId('editor-status').textContent = '';
  byId('pt').value = entry?.portuguese || '';
  byId('ja').value = entry?.japanese || '';
  byId('group').value = entry?.group || '';
  for (const code of ['pt', 'ja']) {
    const audio = entry?.[code + 'Audio'];
    byId(code + '-attached').textContent = audio ? '保存済み · ' + audio.name : '';
    byId(code + '-remove-label').hidden = !audio;
  }
  editor.showModal();
  byId('pt').focus();
}

function attachment(code) {
  const file = byId(code + '-file').files[0];
  if (file) {
    if (!file.size || !(/\.mp3$/i.test(file.name) || file.type === 'audio/mpeg')) {
      throw new Error('空でないMP3ファイルを選んでください。');
    }
    return file;
  }
  return byId(code + '-remove').checked ? undefined : editing?.[code + 'Audio'];
}

function report(message) {
  byId('library-status').textContent = message;
}

async function remove(entry) {
  if (busy || !window.confirm('「' + entry.portuguese + '」と添付したMP3を削除しますか？')) return;
  busy = true;
  try {
    await deleteEntry(database, entry.id);
    await refresh();
    report('表現を削除しました。');
    byId('new').focus();
  } catch (error) {
    report('削除に失敗しました。' + error.message);
  } finally {
    busy = false;
  }
}

byId('new').addEventListener('click', () => openEditor());
byId('cancel').addEventListener('click', () => { if (!busy) editor.close(); });
editor.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  saveButton.disabled = true;
  try {
    const portuguese = byId('pt').value.trim();
    if (!portuguese) throw new Error('ポルトガル語の表現を入力してください。');
    const entry = {
      portuguese,
      japanese: byId('ja').value.trim(),
      group: byId('group').value.trim(),
      ptAudio: attachment('pt'),
      jaAudio: attachment('ja'),
    };
    if (editing) entry.id = editing.id;
    await saveEntries(database, [entry]);
    await refresh();
    editor.close();
    report('表現を保存しました。');
    byId('new').focus();
  } catch (error) {
    byId('editor-status').textContent = '保存に失敗しました。' + error.message;
  } finally {
    saveButton.disabled = false;
    busy = false;
  }
});

byId('review-group').addEventListener('change', renderReviewCount);
byId('list-group').addEventListener('change', renderEntries);
showTranslation.addEventListener('change', () => {
  renderEntries();
  updateTranslation();
});
byId('play').addEventListener('click', () => {
  if (playbackState === 'paused') {
    player.resume();
    return;
  }
  const invalid = [byId('repeat'), byId('gap')].find(input => !input.validity.valid);
  if (invalid) {
    byId('playback-settings').open = true;
    invalid.reportValidity();
    return;
  }
  player.start(makeQueue(entriesForGroup('review-group'), {
    random: byId('order').value === 'random',
    both: byId('languages').value === 'both',
    rate: Number(byId('speed').value),
    repeat: byId('repeat').valueAsNumber,
    gap: byId('gap').valueAsNumber,
  }));
});
byId('pause').addEventListener('click', player.pause);
byId('stop').addEventListener('click', player.stop);

const csvFile = byId('csv-file');
byId('import').addEventListener('click', () => { if (!busy) csvFile.click(); });
csvFile.addEventListener('change', async () => {
  const file = csvFile.files[0];
  csvFile.value = '';
  if (!file || busy) return;
  busy = true;
  byId('import').disabled = true;
  const status = byId('csv-status');
  try {
    const imported = parseCSV(await file.text());
    await saveEntries(database, imported);
    await refresh();
    status.textContent = imported.length + '件の表現を追加しました。';
  } catch (error) {
    status.textContent = 'CSVの読み込みに失敗しました。' + error.message;
  } finally {
    byId('import').disabled = false;
    busy = false;
  }
});

const packFile = byId('pack-file');
const packButton = byId('import-pack');
packButton.addEventListener('click', () => { if (!busy) packFile.click(); });
packFile.addEventListener('change', async () => {
  const file = packFile.files[0];
  packFile.value = '';
  if (!file || busy) return;
  const status = byId('pack-status');
  busy = true;
  packButton.disabled = true;
  status.textContent = '音声付きデータを読み込んでいます。';
  try {
    const imported = parseAudioPack(await file.text());
    const { added, updated } = await mergeAudioPack(database, imported);
    await refresh();
    status.textContent = added + '件を追加し、' + updated + '件の既存の表現に音声を添付しました。';
  } catch (error) {
    status.textContent = '読み込みに失敗しました。' + error.message;
  } finally {
    packButton.disabled = false;
    busy = false;
  }
});

byId('export').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([createCSV(entries)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'caderno-expressoes.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});

async function initialize() {
  try {
    database = await openLibrary();
    await refresh();
    for (const id of ['new', 'open-cards', 'play', 'import', 'export', 'import-pack']) byId(id).disabled = false;
  } catch (error) {
    database = undefined;
    report('端末の保存領域を開けませんでした。' + error.message);
    byId('library-status').focus();
  }
}

void initialize();
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(error => {
    console.warn('Service Worker registration failed:', error);
  });
}
