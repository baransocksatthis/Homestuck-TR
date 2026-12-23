/*
 * MSPFA Prep: colors the chat logs of the open page in MSPFA's format, with one shortcut.
 *
 * A log starts on the line after [spoiler open=...] and ends at [/spoiler]. Inside it, every line that
 * starts with a name from the color note and a colon (GC: ...) becomes [color=#008282] GC: ... [/color].
 * Everything outside the logs, and all other lines (narration, "... trollemeye başladı"), stays as it is.
 *
 * The colors come from the note "Renk Kodları.md". Each line there lists what a chat line may start with,
 * then the color: "Terezi, GC, Dragonsprite #008282". Text in brackets is only a remark for people:
 * "Karkat (Red text)" counts as Karkat.
 *
 * When a name is in the note more than once (Karkat, TT), the plugin asks which color to use.
 *
 * The beta and alpha kids share chumhandles (GG, GT, TG, TT). When a log has any of them, the plugin first
 * asks whether it's the beta or the alpha kids, and then only considers those kids. It asks again only if
 * more than one is left: TT with the alpha kids can be Dirk or Autoresponder.
 * Questions are asked once for each log.
 *
 * Colors added earlier with Character Colors (<span style="color:#...">) are turned into [color=#...],
 * keeping the color they had. Lines that already have [color=...] are skipped, so it can be run again.
 *
 * The file is in this order:
 *   1. Settings          the kids and the output format: most edits belong here
 *   2. Patterns          what the plugin looks for in the text
 *   3. The color note    reading "Renk Kodları.md"
 *   4. The logs          finding, asking about and coloring them
 *   5. The question box  the menu that asks which color to use
 *   6. The plugin        the shortcut, and changing the page
 */
const obsidian = require("obsidian");

/* ========== 1. Settings ========== */

const LIST_FILE = "Renk Kodları.md";

/** What a colored line looks like. */
function paint(color, text) {
  return `[color=${color}] ${text} [/color]`;
}

// The kids. Each name must be one of the names on that kid's line in the color note.
const KIDS = [
  {
    label: "Beta çocuklar (John, Rose, Dave, Jade)",
    members: ["John", "Rose", "Dave", "Jade"],
  },
  {
    label: "Alpha çocuklar (Jane, Jake, Roxy, Dirk)",
    members: ["Jane", "Jake", "Roxy", "Dirk", "Autoresponder"],
  },
];

// Chumhandles that make the plugin ask "beta or alpha?".
const KID_HANDLES = ["GG", "GT", "TG", "TT"];

/* ========== 2. Patterns ========== */

/*
 * Patterns are put together from pieces, in the order they appear in the text:
 *   "text in quotes"  is matched exactly as written
 *   NAMES             are the pieces below
 */
function pattern(...pieces) {
  const escapeSpecial = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const sources = pieces.map((piece) => (typeof piece === "string" ? escapeSpecial(piece) : piece.source));
  return new RegExp(sources.join(""));
}

/** The same pattern, but capital and small letters count as equal. */
const anyCase = (regex) => new RegExp(regex.source, "i");

/** The same pattern, but it finds every match in the text instead of only the first. */
const everywhere = (regex) => new RegExp(regex.source, "g");

// The pieces. Brackets ( ) around a piece mean its match can be read afterwards, as match[1], match[2]...
const LINE_START = /^\s*/; // the start of the line, and any spaces there
const LINE_END = /\s*$/; // any spaces, then the end of the line
const SPACES = /\s*/; // any number of spaces, or none
const STARS = /\**/; // any number of *, or none (Obsidian's **bold**)
const ANYTHING = /([\s\S]*)/; // any text
const COLOR_CODE = /(#[0-9a-fA-F]{6})/; // #008282

// [spoiler open="Laflog'u aç" close="Laflog'u kapat"]
const LOG_OPENS = anyCase(pattern("[spoiler open"));

// [/spoiler]   or   **[/spoiler]**   at the end of a line
const LOG_CLOSES = anyCase(pattern(SPACES, STARS, "[/spoiler]", STARS, LINE_END));

// [color=#008282] GC: H3Y [/color]
const ALREADY_DONE = anyCase(pattern(LINE_START, "[color="));

// <span style="color:#008282">
const SPAN_OPENS = pattern('<span style="color:', SPACES, COLOR_CODE, '">');

// <span style="color:#008282">GC: H3Y</span>   as the entire line
const WHOLE_LINE_SPAN = pattern(LINE_START, SPAN_OPENS, ANYTHING, "</span>", LINE_END);

// (Red text)
const REMARK = /\([^()]*\)/;

// %% a comment in Obsidian %%
const COMMENT = /%%[\s\S]*?%%/;

/* ========== 3. The color note ========== */

/**
 * Reads the color note. Gives one entry for each color:
 *   { label: "Terezi, GC, Dragonsprite", names: ["Terezi", "GC", "Dragonsprite"], color: "#008282" }
 * A line with several colors (Trickster) gives one entry for each of them.
 */
function readColorNote(note) {
  const entries = [];
  for (const line of note.replace(everywhere(COMMENT), "").split("\n")) {
    const colors = line.match(everywhere(COLOR_CODE));
    if (!colors) continue;

    const label = line.slice(0, line.indexOf("#")).trim();
    const names = label
      .replace(everywhere(REMARK), "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name !== "");

    for (const color of colors) entries.push({ label, names, color: color.toLowerCase() });
  }
  return entries;
}

/** Makes KARKAT, Karkat and karkat equal, and the Turkish İ and ı equal to i. */
function ignoreCapitals(text) {
  return text.replace(/[İı]/g, "i").toLowerCase();
}

/**
 * The entries of the color note that list this name. More than one means the plugin has to ask.
 * A name written exactly as in the note goes first, so UU and uu can be two different characters.
 */
function findEntries(entries, name) {
  const exact = entries.filter((entry) => entry.names.includes(name));
  if (exact.length) return exact;

  const wanted = ignoreCapitals(name);
  return entries.filter((entry) => entry.names.some((other) => ignoreCapitals(other) === wanted));
}

/** True if the entry belongs to one of these kids (an item of KIDS). */
function belongsTo(entry, kids) {
  return entry.names.some((name) => kids.members.includes(name));
}

/* ========== 4. The logs ========== */

// Lines are counted from 0 in the code, and from 1 in the messages, like Obsidian shows them.

/** Every chat log in the page: [{ first, last }]. Without a [/spoiler], it goes on to the next log or the end. */
function findLogs(lines) {
  const logs = [];
  let current = null; // the log we are inside of

  lines.forEach((line, i) => {
    if (LOG_OPENS.test(line)) {
      if (current) logs.push({ ...current, last: i - 1 });
      current = { first: i + 1 };
    } else if (current && LOG_CLOSES.test(line)) {
      logs.push({ ...current, last: i });
      current = null;
    }
  });

  if (current) logs.push({ ...current, last: lines.length - 1 });
  return logs;
}

/**
 * Takes a line apart:
 *   text       the line without the color around it and without [/spoiler]
 *   speaker    what comes before the first colon ("GC"), or "". It may not be a name at all.
 *   ownColor   the color it was given by hand with Character Colors, or null
 *   spoilerEnd the [/spoiler] at its end, or ""
 *   done       true if it already has [color=...]
 */
function readLine(line) {
  let text = line;
  let spoilerEnd = "";
  let ownColor = null;

  const closing = text.match(LOG_CLOSES);
  if (closing) {
    spoilerEnd = closing[0];
    text = text.slice(0, closing.index);
  }

  const span = text.match(WHOLE_LINE_SPAN);
  if (span) {
    const [, color, inside] = span;
    const isOneSpan = !inside.includes("<span") && !inside.includes("</span");
    if (isOneSpan) {
      ownColor = color.toLowerCase();
      text = inside;
    }
  }

  const colon = text.indexOf(":");
  const speaker = colon === -1 ? "" : text.slice(0, colon).trimStart();
  return { text, speaker, ownColor, spoilerEnd, done: ALREADY_DONE.test(text) };
}

/** Turns color tags around single words into MSPFA's format too. */
function convertSpans(text) {
  const count = (piece) => text.split(piece).length - 1;
  const colorSpans = (text.match(everywhere(SPAN_OPENS)) || []).length;

  // With other kinds of spans, or a missing </span>, we can't tell which </span> belongs to a color.
  const isSafe = colorSpans === count("<span") && colorSpans === count("</span>");
  if (!isSafe) return text;

  return text.replace(everywhere(SPAN_OPENS), "[color=$1]").replaceAll("</span>", "[/color]");
}

/** The name an answer is stored under: "0 TT" is TT in the first log. */
function answerKey(logNumber, speaker) {
  return `${logNumber} ${speaker}`;
}

/**
 * What has to be asked: [{ logNumber, speaker, line, aboutKids }]. line is the first one with that speaker.
 * The "beta or alpha?" question has aboutKids: true, and comes before the other questions about the same log.
 * Its answer can settle some of those, so not all of them are shown.
 */
function findQuestions(lines, logs, entries) {
  const questions = [];

  logs.forEach((log, logNumber) => {
    const seen = new Set();
    let kidsQuestion = null;
    const colorQuestions = [];

    for (let line = log.first; line <= log.last; line++) {
      const { speaker, ownColor, done } = readLine(lines[line]);
      const needsColor = speaker && !ownColor && !done;
      if (!needsColor || seen.has(speaker)) continue;
      seen.add(speaker);

      if (KID_HANDLES.includes(speaker) && !kidsQuestion) {
        kidsQuestion = { logNumber, speaker, line, aboutKids: true };
      }
      if (findEntries(entries, speaker).length > 1) {
        colorQuestions.push({ logNumber, speaker, line, aboutKids: false });
      }
    }

    if (kidsQuestion) questions.push(kidsQuestion);
    questions.push(...colorQuestions);
  });
  return questions;
}

/**
 * Colors the logs. answers holds the chosen colors: { "0 TT": "#f2a400" }.
 * Gives the changed lines: [{ line, text }].
 */
function colorLogs(lines, logs, entries, answers) {
  const changes = [];

  const findColor = (speaker, logNumber) => {
    const options = findEntries(entries, speaker);
    if (options.length === 1) return options[0].color;
    return answers[answerKey(logNumber, speaker)];
  };

  logs.forEach((log, logNumber) => {
    for (let line = log.first; line <= log.last; line++) {
      const { text, speaker, ownColor, spoilerEnd, done } = readLine(lines[line]);
      if (done || !text.trim()) continue;

      const color = ownColor || findColor(speaker, logNumber);
      let newText = convertSpans(text);
      if (color) newText = paint(color, newText.trim());
      newText += spoilerEnd;
      if (newText !== lines[line]) changes.push({ line, text: newText });
    }
  });
  return changes;
}

/* ========== 5. The question box ========== */

/** Moves the items that pass the test to the front of the list; otherwise the order stays the same. */
function putFirst(list, test) {
  return [...list.filter((item) => test(item)), ...list.filter((item) => !test(item))];
}

/** A menu of options: [{ label, color }]. The color may be left out. example is the chat line shown under each. */
class QuestionBox extends obsidian.SuggestModal {
  constructor(app, title, options, example, onChoose) {
    super(app);
    this.options = options;
    this.example = example;
    this.onChoose = onChoose;
    this.setPlaceholder(title);
    this.setInstructions([
      { command: "↑↓", purpose: "seç" },
      { command: "↵", purpose: "uygula" },
      { command: "esc", purpose: "vazgeç (hiçbir şey değişmez)" },
    ]);
  }

  textOf(option) {
    return option.color ? `${option.label} ${option.color}` : option.label;
  }

  getSuggestions(query) {
    const small = (text) => text.toLocaleLowerCase("tr");
    return this.options.filter((option) => small(this.textOf(option)).includes(small(query.trim())));
  }

  renderSuggestion(option, el) {
    el.createDiv({ text: this.textOf(option) });
    const example = el.createDiv({ cls: "mspfa-prep-example", text: this.example });
    if (option.color) example.style.color = option.color;
  }

  onChooseSuggestion(option) {
    this.onChoose(option);
  }
}

/* ========== 6. The plugin ========== */

class MspfaPrep extends obsidian.Plugin {
  onload() {
    this.addCommand({
      id: "prepare-page",
      name: "Prepare page for MSPFA",
      hotkeys: [{ modifiers: ["Mod", "Shift"], key: "M" }], // Mod is Ctrl on Windows, Cmd on Mac
      editorCallback: (editor) => this.preparePage(editor),
    });
    this.addStyle();
  }

  addStyle() {
    const style = document.createElement("style");
    style.textContent = `
      .mspfa-prep-example { font-family: var(--font-monospace); font-size: var(--font-ui-smaller); }`;
    document.head.appendChild(style);
    this.register(() => style.remove());
  }

  /** What the shortcut does: find the logs, ask the questions, then color everything at once. */
  async preparePage(editor) {
    const note = this.findColorNote();
    if (!note) {
      new obsidian.Notice(`"${LIST_FILE}" bulunamadı. Renk listesi bu isimde bir notta olmalı.`);
      return;
    }
    const entries = readColorNote(await this.app.vault.cachedRead(note));

    const page = editor.getValue();
    const lines = page.split("\n");
    const logs = findLogs(lines);
    if (!logs.length) {
      new obsidian.Notice("Bu sayfada [spoiler open=...] ile başlayan bir laflog yok.");
      return;
    }

    const questions = findQuestions(lines, logs, entries);
    this.askAll(questions, lines, entries, (answers) => {
      const changedLines = colorLogs(lines, logs, entries, answers);
      this.changePage(editor, page, changedLines, logs.length);
    });
  }

  findColorNote() {
    // Macs can store the ı in the file name differently; normalize makes both spellings equal.
    const wanted = LIST_FILE.normalize("NFC");
    return this.app.vault.getMarkdownFiles().find((file) => file.name.normalize("NFC") === wanted);
  }

  /** Asks the questions one after another, then calls whenDone(answers). Esc stops it, so nothing changes. */
  askAll(questions, lines, entries, whenDone) {
    const answers = {};
    const previous = {}; // the last answer to each question, shown first the next time
    let kids = null; // beta or alpha, for the log being asked about

    const askNext = (index) => {
      if (index === questions.length) {
        whenDone(answers);
        return;
      }
      const { logNumber, speaker, line, aboutKids } = questions[index];
      const example = readLine(lines[line]).text.slice(0, 120);
      const where = `(satır ${line + 1})`;

      if (aboutKids) {
        const options = putFirst(KIDS, (option) => option === previous.kids);
        new QuestionBox(this.app, `Beta mı alpha mı? ${where}`, options, example, (chosen) => {
          kids = previous.kids = chosen;
          askNext(index + 1);
        }).open();
        return;
      }

      let options = findEntries(entries, speaker);
      if (KID_HANDLES.includes(speaker)) {
        options = options.filter((entry) => belongsTo(entry, kids));
      }
      if (options.length <= 1) {
        // Beta or alpha already settled it, so there is nothing to ask.
        if (options.length === 1) answers[answerKey(logNumber, speaker)] = options[0].color;
        askNext(index + 1);
        return;
      }

      options = putFirst(options, (entry) => entry === previous[speaker]);
      new QuestionBox(this.app, `${speaker} için hangi renk? ${where}`, options, example, (chosen) => {
        previous[speaker] = chosen;
        answers[answerKey(logNumber, speaker)] = chosen.color;
        askNext(index + 1);
      }).open();
    };

    askNext(0);
  }

  changePage(editor, oldPage, changedLines, logCount) {
    // A sync may have changed the page, or another page may have been opened, while a question was open.
    if (editor.getValue() !== oldPage) {
      new obsidian.Notice("Sayfa bu sırada değişti; hiçbir şey yapılmadı. Tekrar dene.");
      return;
    }

    // Only the lines that differ are replaced, all in one undo step, so the cursor stays where it was.
    const changes = changedLines.map(({ line, text }) => ({
      from: { line, ch: 0 },
      to: { line, ch: editor.getLine(line).length },
      text,
    }));
    if (changes.length) editor.transaction({ changes });

    new obsidian.Notice(`${logCount} laflog, ${changes.length} satır değişti.`);
  }
}

module.exports = MspfaPrep;
module.exports.default = MspfaPrep;
module.exports._test = { readColorNote, findLogs, findQuestions, colorLogs };
