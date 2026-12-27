/*
 * Quirkifier: rewrites the selected text in a character's typing quirk.
 *
 * The quirks themselves live in quirks.js, next to this file. That is the only file you need to
 * touch to add or change a quirk; this file is the machinery (the menu, and keeping the text's
 * formatting safe). quirks.js is read again every time the menu opens, so edits show up at once,
 * without restarting Obsidian.
 *
 * Parts of the text that are formatting, not words, are hidden from the quirk so it can't break them:
 * color tags like <span style="color:#008282">, codes like &lt;, [[links]], %% comments %%,
 * `code`, web addresses. The chat handle or name (CG:, KARKAT:) and the color tags around a line are cut off
 * first, so the start and end of what the quirk gets are the start and end of the words themselves.
 *
 * Asterisks are escaped afterwards (* becomes \*), so they show up instead of making text italic.
 */
const obsidian = require("obsidian");

const QUIRKS_FILE = "quirks.js";
const RECENT_COUNT = 5;
const SAMPLE = "Merhaba! Işık, gölge ve çiçekler; iyi şanslar Karkat.";

// Things a quirk must never change. Each one is swapped for a single placeholder character while
// the quirk runs, then put back.
const PROTECTED = new RegExp(
  [
    /<\/?[a-zA-Z][^>]*>/.source, // HTML tags, e.g. color spans
    /&#?[a-zA-Z0-9]+;/.source, // codes like &lt; &gt; &#39;
    /\[\/?spoiler[^\]]*\]/.source, // [spoiler open="..."] and [/spoiler] around chat logs
    /\[\[[^\]]*\]\]/.source, // [[links]]
    /%%[\s\S]*?%%/.source, // %% comments %%
    /`[^`]*`/.source, // `code`
    /https?:\/\/\S+/.source, // web addresses
  ].join("|"),
  "g"
);
const PLACEHOLDER_BASE = 0xe000; // Unicode "private use" characters: never in real text, never letters
const PLACEHOLDER = /[-]/g;
// What can come before the words: spaces, quote marks, list bullets. (>:] is a face, not a quote mark.)
const LINE_START = /^(?:\s+|>(?=[\s>])|(?:[-*+]|\d+[.)])\s+)/;
// Who is talking: capital letters with a colon right after them. findSpeaker decides if it counts.
const SPEAKER = /^(\p{Lu}+):\s?/u;
// The names from quirks.js that count as a speaker, and whose they are: { KARKAT: "CG" }.
let labels = new Map();

/* ---------- helpers that quirks.js can use ---------- */

const helpers = {
  /** Turkish-correct capitals: i → İ, ı → I. */
  upper: (text) => text.toLocaleUpperCase("tr"),
  /** Turkish-correct small letters: I → ı, İ → i. */
  lower: (text) => text.toLocaleLowerCase("tr"),
  /** True for any letter, Turkish ones included (ç, ğ, ı, İ, ö, ş, ü). */
  isLetter: (ch) => /\p{L}/u.test(ch),
  /** Swaps single characters by a table, e.g. swap(text, { a: "4", A: "4" }). */
  swap: (text, table) =>
    Array.from(text)
      .map((ch) => (Object.prototype.hasOwnProperty.call(table, ch) ? table[ch] : ch))
      .join(""),
  /**
   * Runs fn(letter, n, w) on every letter. n counts letters only (0, 1, 2, ...) across the line;
   * w is the place inside the current word, so w === 0 means the letter starts a word.
   * Numbers and an apostrophe between letters (Karkat'ın) count as part of the word.
   */
  eachLetter: (text, fn) => {
    const chars = Array.from(text);
    let n = 0;
    let w = 0;
    return chars
      .map((ch, i) => {
        if (/\p{L}/u.test(ch)) return fn(ch, n++, w++);
        const isNumber = /\p{N}/u.test(ch);
        const isInnerApostrophe =
          /['’]/.test(ch) && /[\p{L}\p{N}]/u.test(chars[i - 1] || "") && /\p{L}/u.test(chars[i + 1] || "");
        if (isNumber) w++; // so the n in "2nci" isn't a word start
        else if (!isInnerApostrophe) w = 0;
        return ch;
      })
      .join("");
  },
  /**
   * Puts piece into text before character number i (counting from 0): insertAt("hey", 1, "e") → "heey".
   * A negative i counts from the end: insertAt("hey", -1, "e") → "heey". Past the end, it adds at the end.
   */
  insertAt: (text, i, piece) => {
    const chars = Array.from(text);
    const at = i < 0 ? Math.max(0, chars.length + i) : Math.min(i, chars.length);
    chars.splice(at, 0, piece);
    return chars.join("");
  },
  /** True if position i of text is the first letter of a word. */
  isWordStart: (text, i) => {
    const chars = Array.from(text);
    if (!/\p{L}/u.test(chars[i] || "")) return false;
    const prev = chars[i - 1] || "";
    if (/[\p{L}\p{N}]/u.test(prev)) return false;
    if (/['’]/.test(prev) && /[\p{L}\p{N}]/u.test(chars[i - 2] || "")) return false;
    return true;
  },
};

/* ---------- loading quirks.js ---------- */

/** Runs the text of quirks.js and returns its list of quirks, or throws a readable error. */
function loadQuirks(code) {
  const module = { exports: null };
  const names = Object.keys(helpers);
  // eslint-disable-next-line no-new-func
  new Function("module", ...names, code)(module, ...names.map((n) => helpers[n]));
  const list = module.exports;
  if (!Array.isArray(list)) throw new Error("quirks.js must end with module.exports = [ ... ];");
  const newLabels = new Map();
  list.forEach((q, i) => {
    if (!q || typeof q.name !== "string" || typeof q.quirk !== "function") {
      throw new Error(`Quirk number ${i + 1} needs a name and a quirk(line) function.`);
    }
    if (q.handle !== undefined && !/^[A-Z]{2,3}$/.test(q.handle)) {
      throw new Error(`"${q.name}": handle must be 2 or 3 capital letters, like "CG".`);
    }
    if (q.label === undefined) return;
    const names = labelsOf(q);
    if (!names.length || !names.every((name) => typeof name === "string" && /^\p{Lu}{2,}$/u.test(name))) {
      throw new Error(
        `"${q.name}": label must be a name in capital letters without the colon, like "KARKAT", or a list like ["KARKAT", "KARKİTTY"].`
      );
    }
    for (const name of names) {
      if (newLabels.has(name) && newLabels.get(name) !== speakerOf(q)) {
        throw new Error(`"${q.name}": label "${name}" is already used by another character.`);
      }
      newLabels.set(name, speakerOf(q));
    }
  });
  labels = newLabels;
  return list;
}

/** A quirk's names as a list: label can be one name or several. */
function labelsOf(quirk) {
  return quirk.label === undefined ? [] : [].concat(quirk.label);
}

/** What a quirk's lines are filed under: its handle, or its first name if it has no handle. */
function speakerOf(quirk) {
  return quirk.handle || labelsOf(quirk)[0];
}

/**
 * The speaker text starts with: ["CG", length of "CG: "], or null. "KARKAT:" gives "CG" too, so a name
 * and its handle are the same person. Handles are any 2-3 capital letters; a name must be spelled
 * exactly like a label in quirks.js, so "Karkat:", "KARKAT :" and "KARKATFANTOM:" are not speakers.
 */
function findSpeaker(text) {
  const match = text.match(SPEAKER);
  if (!match) return null;
  const [all, name] = match;
  if (labels.has(name)) return [labels.get(name), all.length];
  return /^[A-Z]{2,3}$/.test(name) ? [name, all.length] : null;
}

/* ---------- applying a quirk safely ---------- */

/** Puts a backslash before every * that doesn't have one, so it isn't read as italic or bold. */
function escapeAsterisks(text) {
  return text.replace(/(\\*)\*/g, (all, slashes) => (slashes.length % 2 ? all : slashes + "\\*"));
}

/** Splits a masked line into [what comes before the words, the words, what comes after them, the handle]. */
function splitLine(masked, kept, keepHandle) {
  const isTag = (ch) => {
    const part = kept[ch.charCodeAt(0) - PLACEHOLDER_BASE];
    return part !== undefined && part.startsWith("<");
  };
  let start = 0;
  let handleDone = false;
  let handleName = null;
  while (start < masked.length) {
    const rest = masked.slice(start);
    const speaker = handleDone ? null : findSpeaker(rest);
    if (speaker) {
      handleName = speaker[0];
      if (!keepHandle) break;
      start += speaker[1];
      handleDone = true;
      continue;
    }
    // A quote mark stuck to the speaker: ">CG: ..."
    if (!handleDone && rest[0] === ">" && findSpeaker(rest.slice(1))) {
      start += 1;
      continue;
    }
    // After the handle only spaces and tags are skipped: a > or - there belongs to the words.
    const lead = rest.match(handleDone ? /^\s+/ : LINE_START);
    if (lead) start += lead[0].length;
    else if (isTag(rest[0])) start += 1;
    else break;
  }
  let end = masked.length;
  while (end > start && (/\s/.test(masked[end - 1]) || isTag(masked[end - 1]))) end -= 1;
  return [masked.slice(0, start), masked.slice(start, end), masked.slice(end), handleName];
}

/** Hides formatting behind placeholders: [the masked line, the hidden parts]. */
function maskLine(line) {
  const kept = [];
  const masked = line.replace(PROTECTED, (part) => {
    kept.push(part);
    return String.fromCharCode(PLACEHOLDER_BASE + kept.length - 1);
  });
  return [masked, kept];
}

/** The chat handle of a line that starts with "CG:" or "KARKAT:", or null. With nothing after it, it doesn't count. */
function lineHandle(line) {
  const [masked, kept] = maskLine(line);
  const [, words, , handle] = splitLine(masked, kept, true);
  return words ? handle : null;
}

/** Every quirk that could be meant by the handles in text: { TC: [pre, post], CG: [karkat] }. */
function quirksInText(text, quirks) {
  const found = {};
  for (const line of text.split("\n")) {
    const handle = lineHandle(line);
    if (!handle || found[handle]) continue;
    const matching = quirks.filter((q) => speakerOf(q) === handle);
    if (matching.length) found[handle] = matching;
  }
  return found;
}

/**
 * Applies to every line the quirk chosen for its handle, e.g. { CG: karkat }. Other lines stay as they are.
 * Each handle's lines are counted from the top of the file, and the quirk gets that count (0, 1, 2, ...).
 * above is the part of the file before text: its lines are counted but not changed.
 */
function quirkConversation(text, chosen, above = "") {
  const counts = {};
  const nextCount = (handle) => {
    const count = counts[handle] || 0;
    counts[handle] = count + 1;
    return count;
  };
  for (const line of above.split("\n")) {
    const handle = lineHandle(line);
    if (handle) nextCount(handle);
  }
  return text
    .split("\n")
    .map((line) => {
      const handle = lineHandle(line);
      if (!handle) return line;
      const count = nextCount(handle);
      return chosen[handle] ? quirkLine(line, chosen[handle], count) : line;
    })
    .join("\n");
}

/** Applies one quirk to one line, keeping formatting and the chat handle as they were. */
function quirkLine(line, quirk, count = 0) {
  if (!line.trim()) return line;
  const [masked, kept] = maskLine(line);
  const [before, words, after] = splitLine(masked, kept, quirk.keepHandle !== false);
  if (!words) return line;
  const changed = before + escapeAsterisks(String(quirk.quirk(words, count))) + after;
  const found = changed.match(PLACEHOLDER) || [];
  if (found.length !== kept.length) {
    throw new Error(`"${quirk.name}" removed or doubled some formatting; nothing was changed.`);
  }
  return changed.replace(PLACEHOLDER, (ch) => kept[ch.charCodeAt(0) - PLACEHOLDER_BASE]);
}

/** Applies a quirk to every line of text. */
function quirkText(text, quirk) {
  return text
    .split("\n")
    .map((line) => quirkLine(line, quirk))
    .join("\n");
}

/** Search: recent quirks first, then the rest; matches the name, the search words and the description. */
function filterQuirks(quirks, recentNames, query) {
  const q = query.trim().toLocaleLowerCase("tr");
  const haystack = (x) => [x.name, x.search || "", x.description || ""].join(" ").toLocaleLowerCase("tr");
  const matches = quirks.filter((x) => !q || haystack(x).includes(q));
  const rank = (x) => (!q ? 0 : x.name.toLocaleLowerCase("tr").startsWith(q) ? 0 : 1);
  matches.sort((a, b) => rank(a) - rank(b));
  const recent = recentNames.map((n) => matches.find((x) => x.name === n)).filter(Boolean);
  return recent.map((x) => ({ quirk: x, recent: true })).concat(
    matches.filter((x) => !recent.includes(x)).map((x) => ({ quirk: x, recent: false }))
  );
}

/* ---------- the menu ---------- */

/** One row of a menu: the quirk's name, its description, and the preview line in that quirk. */
function renderQuirk(el, quirk, preview, recent) {
  el.addClass("quirkifier-row");
  const top = el.createDiv({ cls: "quirkifier-top" });
  top.createSpan({ cls: "quirkifier-name", text: quirk.name });
  if (recent) top.createSpan({ cls: "quirkifier-recent", text: "son kullanılan" });
  if (quirk.description) el.createDiv({ cls: "quirkifier-desc", text: quirk.description });
  let example;
  try {
    example = quirkLine(preview, quirk);
  } catch (e) {
    example = "⚠ " + e.message;
  }
  el.createDiv({ cls: "quirkifier-preview", text: example });
}

class QuirkPicker extends obsidian.SuggestModal {
  constructor(plugin, editor, quirks, preview) {
    super(plugin.app);
    this.plugin = plugin;
    this.editor = editor;
    this.quirks = quirks;
    this.preview = preview; // the first line of the selection, shown quirked in each row
    this.setPlaceholder("Quirk ara… (ör. Terezi, büyük harf, 4)");
    this.setInstructions([
      { command: "↑↓", purpose: "seç" },
      { command: "↵", purpose: "uygula" },
      { command: "esc", purpose: "kapat" },
    ]);
  }

  getSuggestions(query) {
    return filterQuirks(this.quirks, this.plugin.getRecent(), query);
  }

  renderSuggestion(item, el) {
    renderQuirk(el, item.quirk, this.preview, item.recent);
  }

  onChooseSuggestion(item) {
    this.plugin.applyQuirk(this.editor, item.quirk);
  }
}

/** Asks which quirk to use when several share a handle (Gamzee before or after Sgrub). */
class HandleQuestion extends obsidian.SuggestModal {
  constructor(app, handle, quirks, preview, onChoose) {
    super(app);
    this.quirks = quirks;
    this.preview = preview; // the first line with this handle
    this.onChoose = onChoose;
    this.setPlaceholder(`${handle}: hangi quirk kullanılsın?`);
    this.setInstructions([
      { command: "↑↓", purpose: "seç" },
      { command: "↵", purpose: "uygula" },
      { command: "esc", purpose: "vazgeç (hiçbir şey değişmez)" },
    ]);
  }

  getSuggestions(query) {
    const q = query.trim().toLocaleLowerCase("tr");
    return this.quirks.filter((x) => x.name.toLocaleLowerCase("tr").includes(q));
  }

  renderSuggestion(quirk, el) {
    renderQuirk(el, quirk, this.preview, false);
  }

  onChooseSuggestion(quirk) {
    this.onChoose(quirk);
  }
}

/* ---------- the plugin ---------- */

class Quirkifier extends obsidian.Plugin {
  async onload() {
    this.addCommand({
      id: "quirkify-conversation",
      name: "Quirkify conversation (by chumhandle or name)",
      editorCallback: (editor) => this.quirkifyConversation(editor),
    });
    this.addCommand({
      id: "quirkify",
      name: "Quirkify selection…",
      editorCallback: (editor) => this.openPicker(editor),
    });
    this.addStyle();
  }

  addStyle() {
    const style = document.createElement("style");
    style.textContent = `
      .quirkifier-row { display: flex; flex-direction: column; gap: 2px; }
      .quirkifier-top { display: flex; gap: 8px; align-items: baseline; }
      .quirkifier-name { font-weight: var(--font-semibold); }
      .quirkifier-recent, .quirkifier-desc { color: var(--text-muted); font-size: var(--font-ui-smaller); }
      .quirkifier-preview { font-family: var(--font-monospace); font-size: var(--font-ui-smaller);
        color: var(--text-normal); white-space: pre-wrap; word-break: break-word; }`;
    document.head.appendChild(style);
    this.register(() => style.remove());
  }

  async readQuirks() {
    const path = obsidian.normalizePath(`${this.manifest.dir}/${QUIRKS_FILE}`);
    let code;
    try {
      code = await this.app.vault.adapter.read(path);
    } catch (e) {
      throw new Error(`${QUIRKS_FILE} bulunamadı (${path}).`);
    }
    try {
      return loadQuirks(code);
    } catch (e) {
      throw new Error(`${QUIRKS_FILE} içinde hata: ${e.message}`);
    }
  }

  async openPicker(editor) {
    let quirks;
    try {
      quirks = await this.readQuirks();
    } catch (e) {
      new obsidian.Notice(e.message, 10000);
      return;
    }
    if (!quirks.length) {
      new obsidian.Notice(`${QUIRKS_FILE} içinde hiç quirk yok.`);
      return;
    }
    const sel = editor.getSelection();
    const source = sel || editor.getLine(editor.getCursor().line);
    const preview = source.split("\n").find((l) => l.trim()) || SAMPLE;
    new QuirkPicker(this, editor, quirks, preview.length > 120 ? preview.slice(0, 120) + "…" : preview).open();
  }

  /** Quirks every line by the chumhandle or name it starts with: the selected lines, or the entire file. */
  async quirkifyConversation(editor) {
    let quirks;
    try {
      quirks = await this.readQuirks();
    } catch (e) {
      new obsidian.Notice(e.message, 10000);
      return;
    }
    let first = 0;
    let last = editor.lastLine();
    if (editor.getSelection()) {
      // Whole lines, even if the selection starts or ends in the middle of one.
      first = editor.getCursor("from").line;
      const end = editor.getCursor("to");
      // A selection that ends at the very start of a line doesn't include that line.
      last = end.line > first && end.ch === 0 ? end.line - 1 : end.line;
    }
    const from = { line: first, ch: 0 };
    const to = { line: last, ch: editor.getLine(last).length };
    const text = editor.getRange(from, to);

    const found = quirksInText(text, quirks);
    const handles = Object.keys(found);
    if (!handles.length) {
      new obsidian.Notice("Quirk'i olan bir chumhandle veya isim bulunamadı (ör. CG: ya da KARKAT:).");
      return;
    }

    const chosen = {};
    const questions = [];
    for (const handle of handles) {
      if (found[handle].length === 1) chosen[handle] = found[handle][0];
      else questions.push(handle);
    }
    const next = () => {
      if (!questions.length) {
        this.applyConversation(editor, from, to, text, chosen);
        return;
      }
      const handle = questions.shift();
      const preview = text.split("\n").find((l) => lineHandle(l) === handle);
      new HandleQuestion(this.app, handle, found[handle], preview, (quirk) => {
        chosen[handle] = quirk;
        next();
      }).open();
    };
    next();
  }

  applyConversation(editor, from, to, text, chosen) {
    try {
      // A sync may have changed the note while the question was open.
      if (editor.getRange(from, to) !== text) {
        new obsidian.Notice("Metin bu sırada değişti; hiçbir şey yapılmadı. Tekrar dene.");
        return;
      }
      const before = text.split("\n");
      const above = editor.getRange({ line: 0, ch: 0 }, from);
      const after = quirkConversation(text, chosen, above).split("\n");
      // Only the lines that differ are replaced, all in one undo step, so the cursor stays where it was.
      const changes = [];
      before.forEach((old, i) => {
        if (after[i] === old) return;
        const line = from.line + i;
        changes.push({ from: { line, ch: 0 }, to: { line, ch: old.length }, text: after[i] });
      });
      if (changes.length) editor.transaction({ changes });
      new obsidian.Notice(`${changes.length} satır değişti (${Object.keys(chosen).join(", ")}).`);
    } catch (e) {
      new obsidian.Notice(`Quirk uygulanamadı: ${e.message}`, 10000);
    }
  }

  applyQuirk(editor, quirk) {
    try {
      if (editor.getSelection()) {
        editor.replaceSelection(quirkText(editor.getSelection(), quirk));
      } else {
        // No selection: quirk the whole line the cursor is on.
        const line = editor.getCursor().line;
        const text = editor.getLine(line);
        editor.replaceRange(quirkText(text, quirk), { line, ch: 0 }, { line, ch: text.length });
      }
      this.addRecent(quirk.name);
    } catch (e) {
      new obsidian.Notice(`Quirk uygulanamadı: ${e.message}`, 10000);
    }
  }

  // Recent quirks are kept in this computer's browser storage, never in the vault, so they never sync.
  recentKey() {
    return "quirkifier-recent-" + this.app.appId;
  }

  getRecent() {
    try {
      return JSON.parse(window.localStorage.getItem(this.recentKey())) || [];
    } catch (e) {
      return [];
    }
  }

  addRecent(name) {
    const recent = [name].concat(this.getRecent().filter((n) => n !== name)).slice(0, RECENT_COUNT);
    try {
      window.localStorage.setItem(this.recentKey(), JSON.stringify(recent));
    } catch (e) {
      /* storage unavailable: just don't remember */
    }
  }
}

module.exports = Quirkifier;
module.exports.default = Quirkifier;
module.exports._test = { loadQuirks, quirkLine, quirkText, quirksInText, quirkConversation, filterQuirks, helpers };
