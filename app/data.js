const storeName = 'entries';
const columns = ['portuguese', 'japanese', 'group'];

export function openLibrary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('caderno-expressoes-library', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('別のタブで開いているアプリを閉じてください。'));
  });
}

function transaction(database, mode, run) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(storeName, mode);
    const request = run(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error || new Error('保存処理を中断しました。'));
  });
}

export function readEntries(database) {
  return transaction(database, 'readonly', store => store.getAll());
}

export function saveEntries(database, entries) {
  return transaction(database, 'readwrite', store => {
    for (const entry of entries) store.put(entry);
  });
}

export function deleteEntry(database, id) {
  return transaction(database, 'readwrite', store => store.delete(id));
}

export function createCSV(entries) {
  const quote = value => '"' + value.replaceAll('"', '""') + '"';
  return '\uFEFF' + [columns, ...entries.map(entry => columns.map(key => entry[key]))]
    .map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

function parseRows(input) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;

  function finishField() {
    row.push(field);
    field = '';
    closed = false;
  }

  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === ',') {
      finishField();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && input[index + 1] === '\n') index++;
      finishField();
      rows.push(row);
      row = [];
    } else if (char === '"' && !field && !closed) {
      quoted = true;
    } else if (closed || char === '"') {
      throw new Error('CSVの引用符の形式を確認してください。');
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('CSVに閉じていない引用符があります。');
  if (row.length || field || closed) {
    finishField();
    rows.push(row);
  }
  return rows;
}

export function parseCSV(source) {
  const [header, ...rows] = parseRows(source.replace(/^\uFEFF/, ''));
  if (header?.length !== columns.length || columns.some((column, index) => header[index] !== column)) {
    throw new Error('CSVの列名を portuguese,japanese,group にしてください。書き出したCSVもひな型に使えます。');
  }
  return rows.flatMap((row, index) => {
    if (row.length === 1 && !row[0].trim()) return [];
    if (row.length !== columns.length || !row[0].trim()) {
      throw new Error('CSVのデータ行 ' + (index + 1) + ' の列数とポルトガル語欄を確認してください。');
    }
    return [{ portuguese: row[0].trim(), japanese: row[1].trim(), group: row[2].trim() }];
  });
}

const audioPackFormat = 'caderno-audio-v1';
const audioFields = [['ptMp3', 'ptAudio', 'portugues.mp3'], ['jaMp3', 'jaAudio', 'japones.mp3']];

function decodeMp3(encoded, name) {
  if (typeof encoded !== 'string') throw new Error('MP3のデータがありません。');
  const binary = atob(encoded);
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  const hasTag = binary.startsWith('ID3');
  const hasFrameSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  if (bytes.length < 10 || (!hasTag && !hasFrameSync)) throw new Error('MP3の形式を確認してください。');
  return new File([bytes], name, { type: 'audio/mpeg' });
}

export function parseAudioPack(source) {
  const pack = JSON.parse(source.replace(/^\uFEFF/, ''));
  if (pack?.format !== audioPackFormat || !Array.isArray(pack.entries) || !pack.entries.length) {
    throw new Error('Cadernoの音声付きファイルを選んでください。');
  }

  return pack.entries.map((row, index) => {
    if (!row || columns.some(key => typeof row[key] !== 'string') || !row.portuguese.trim()) {
      throw new Error((index + 1) + '件目の表現データが不正です。');
    }
    const entry = Object.fromEntries(columns.map(key => [key, row[key].trim()]));
    for (const [key, field, name] of audioFields) {
      if (key === 'ptMp3' || row[key] !== undefined) entry[field] = decodeMp3(row[key], name);
    }
    return entry;
  });
}

function entryKey(entry) {
  return JSON.stringify(columns.map(column => entry[column]));
}

export function mergeAudioPack(database, imported) {
  const counts = { added: 0, updated: 0 };
  return transaction(database, 'readwrite', store => {
    const request = store.getAll();
    request.onsuccess = () => {
      const entries = new Map(request.result.map(entry => [entryKey(entry), entry]));
      const changed = new Map();
      for (const entry of imported) {
        const key = entryKey(entry);
        const existing = entries.get(key);
        if (!existing) {
          counts.added++;
          changed.set(key, entry);
          entries.set(key, entry);
          continue;
        }

        let attached = false;
        for (const [, field] of audioFields) {
          if (!existing[field] && entry[field]) {
            existing[field] = entry[field];
            attached = true;
          }
        }
        if (attached && !changed.has(key)) {
          counts.updated++;
          changed.set(key, existing);
        }
      }
      for (const entry of changed.values()) store.put(entry);
    };
  }).then(() => counts);
}
