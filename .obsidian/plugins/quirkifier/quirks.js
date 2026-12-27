/*
 * QUIRK LIST
 *
 * Every quirk in the menu comes from this list. To add one, copy a block from { to }, paste it
 * before the final ]; and change it. Save, then open the menu again: no restart needed.
 * If something is wrong in this file, the menu shows the error instead of opening.
 *
 * Each quirk has:
 *   name         what the menu shows. Must be different for every quirk.
 *   description  (optional) one line under the name in the menu.
 *   search       (optional) extra words that find it when typed in the menu, e.g. "gc latula".
 *   handle       (optional) the chumhandle, e.g. "CG". "Quirkify conversation" uses it to find the
 *                lines this quirk belongs to. If two quirks have the same handle, it asks which one.
 *   label        (optional) the name in capitals, without the colon, e.g. "KARKAT". Lines starting with
 *                KARKAT: are then found just like CG: lines. The spelling must match exactly:
 *                "Karkat:", "KARKAT :" and "KARKATFANTOM:" are left alone.
 *                Use Turkish capitals: "EQUİUS", not "EQUIUS".
 *                For several names, write a list: label: ["KARKAT", "KARKİTTY"].
 *   keepHandle   (optional) leave out to keep the chat handle or name (CG:, KARKAT:) untouched.
 *                Set to false if the quirk should change it too.
 *   quirk(line)  gets ONE line of text and returns the changed line.
 *                It can also be quirk(line, count = 0): count is how many lines this character
 *                had before this one in the file. Only "Quirkify conversation" counts; it is
 *                always 0 for "Quirkify selection".
 *
 * You don't need to worry about color tags, &lt; codes, [[links]] or the chat handle: they are
 * hidden from quirk(line), so it only ever sees the words. Don't remove the odd invisible
 * characters you might see in line while testing, those are the hidden parts' spots.
 *
 * Helpers you can use inside quirk(line) (they are Turkish-correct):
 *   upper(text)                  capitals: "işık" → "IŞIK", "i" → "İ"
 *   lower(text)                  small letters: "IŞIK" → "ışık", "İ" → "i"
 *   isLetter(ch)                 true for letters, Turkish ones included
 *   swap(text, { a: "4" })       swaps single characters using a table
 *   eachLetter(text, (ch, n, w) => ...)
 *                                runs on every letter; n counts letters only (0, 1, 2, ...),
 *                                so spaces and punctuation don't count.
 *                                w is the letter's place inside its word: w === 0 means it is
 *                                the first letter of a word ("Karkat'ın" is one word).
 *                                Example, capitalise every word:
 *                                  eachLetter(line, (ch, n, w) => (w === 0 ? upper(ch) : ch))
 *   insertAt(text, i, piece)     puts piece before character number i (counting from 0):
 *                                  insertAt("hey", 1, "e")  → "heey"
 *                                  insertAt("hey", 0, "o")  → "ohey"
 *                                  insertAt("hey", -1, "e") → "heey"  (negative counts from the end)
 *                                To double letters while going through them, eachLetter can
 *                                also just return ch + ch.
 *   isWordStart(text, i)         true if character number i of text starts a word
 *                                (for when you go through the line yourself, e.g. with
 *                                Array.from(line).map((ch, i) => ...))
 *
 * Normal JavaScript works too, e.g. line.replace(/ben/g, "b3n") or line.split(" ").
 */

/* ---------- checks that make a quirk safe to run twice ---------- */

// Doubles a letter, unless it is already doubled: doubleOnce("vay vvay", "v") → "vvay vvay".
// Capitals and small letters are separate: "v" doesn't touch "V".
function doubleOnce(text, letter) {
  const chars = Array.from(text);
  return chars
    .map((ch, i) => {
      const alreadyDoubled = chars[i - 1] === letter || chars[i + 1] === letter;
      return ch === letter && !alreadyDoubled ? letter + letter : ch;
    })
    .join("");
}

// Capitals everywhere except the letter of a face, so }:o) and :D stay as they were typed.
// A face letter comes right after : or ; (or :-) and has no other letter after it.
function upperExceptFaces(text) {
  const faceLetter = /([:;]-?)(\p{L})(?!\p{L})/gu;
  const parts = text.split(faceLetter); // [text, eyes, letter, text, eyes, letter, text, ...]
  return parts.map((part, i) => (i % 3 === 0 ? upper(part) : part)).join("");
}

/* ---------- the quirks ---------- */

module.exports = [

  {
    name: "Aradia Megido",
    handle: "AA",
    label: ["ARADİA", "ARADİABOT"],
    description: "Küçük harf, 'o,ö' = '0'",
    search: "aradia megido",
    quirk(line) {
      return swap(lower(line), { o: "0" });
    }
  },

  {
    name: "Tavros Nitram",
    handle: "AT",
    label: "TAVROS",
    description: "Capitilization ters, '.' = ','",
    search: "tavros nitram",
    quirk(line) {
      // Every letter capital, except in faces.
      const capitals = upperExceptFaces(line);

      // Every . becomes , except the ones at the very end of the line.
      const ending = capitals.match(/\.*$/)[0];
      const body = capitals.slice(0, capitals.length - ending.length);
      const withCommas = swap(body, { ".": "," }) + ending;

      // The first letter of the line, and the first letter after . , ! ? or …, is small: "tAMAM, eVET".
      // Only spaces, quotes and ( may come in between, so a face like }:D keeps its D.
      return withCommas.replace(/(^|[.,!?…])([\s"'“‘(]*)(\p{L})/gu, (all, mark, between, letter) => mark + between + lower(letter));
    }
  },

  {
    name: "Sollux Captor",
    handle: "TA",
    label: "SOLLUX",
    description: "double ii, ",
    search: "sollux captor",
    quirk(line) {
      const text = doubleOnce(doubleOnce(line, "i"), "İ");
      return swap(text, { s: "2", S: "2" });
    }
  },

  {
    name: "Karkat Vantas",
    handle: "CG",
    label: "KARKAT",
    description: "Büyük harf",
    search: "karkat vantas",
    quirk(line) {
      return upper(line);
    }
  },

  {
    name: "Nepeta Leijon",
    handle: "AC",
    label: "NEPETA",
    description: "Başta \":33 <\"",
    search: "nepeta leijon",
    quirk(line) {
      if (/^:33 (<|[\ue000-\uf8ff])/.test(line)) return line;
      return ":33 < " + line;
    }
  },

  {
    name: "Kanaya Maryam",
    handle: "GA",
    label: "KANAYA",
    description: "Capitilize each word",
    search: "kanaya maryam",
    quirk(line) {
      return eachLetter(line, (ch, n, w) => (w === 0 ? upper(ch) : ch));
    }
  },

  {
    name: "Terezi Pyrope",
    handle: "GC",
    label: "TEREZİ",
    description: "Büyük harf, 'E' = '3', 'A' = '4', 'I' = '1', 'İ' = '1'",
    search: "terezi pyrope",
    quirk(line) {
      return swap(upper(line), { E: "3", A: "4", I: "1", İ: "1" });
    }
  },

  {
    name: "Vriska Serket",
    handle: "AG",
    label: "VRİSKA",
    description: "b = 8, 8 extravaganza ::::)",
    search: "vriska serket ag 8",
    quirk(line) {
      const target = (run, size) => Math.ceil(run.length / size) * size;

      // A face's mouth right after the eyes: ) ( ] [ and so on, or a letter like D or P on its own.
      const mouth = /^-?(?:[)(\]\[}{|\/\\<>]|[DPpOoCc03](?![\p{L}\p{N}]))/u;

      // Eyes. A single colon is only changed when a mouth follows: "Not: evet" stays, ":)" becomes "::::)".
      const colons = (run, offset, all) => {
        const face = mouth.test(all.slice(offset + run.length));
        if (run.length === 1 && !face) return run;
        if (!face && !run.includes(":")) return run[0].repeat(target(run, 8)); // only semicolons
        return ":".repeat(target(run, 4) - run.length) + run; // ";)" becomes ":::;)"
      };

      const text = line
        .replace(/…/g, "...") // the one-character ellipsis some keyboards type
        .replace(/[:;]+/g, colons)
        // The same mark twice or more. * _ \ and # are left out because they are formatting.
        .replace(/([^\P{P}:;*_\\#])\1+/gu, (run, mark) => mark.repeat(target(run, 8)));

      return swap(text, { b: "8", B: "8" });
    }
  },

  {
    name: "Equius Zahhak",
    handle: "CT",
    label: "EQUİUS",
    description: "D -->, 'ks' = '%'",
    search: "equius zahhak",
    quirk(line) {
      const text = line.replace(/ks/gi, "%");
      if (/^D --(>|[\ue000-\uf8ff])/.test(text)) return text;
      return "D --> " + text;
    }
  },

  {
    name: "Gamzee Makara Pre-Sgrub",
    handle: "TC",
    label: "GAMZEE",
    description: "Büyük Küçük",
    search: "gamzee makara (Pre-Sgrub)",
    quirk(line, count = 0) {
      // His 1st line starts with a capital, his 2nd with a small letter, and so on.
      return eachLetter(line, (ch, n) => ((n + count) % 2 === 0 ? upper(ch) : lower(ch)));
    }
  },

  {
    name: "Gamzee Makara Post-Sgrub",
    handle: "TC",
    label: "GAMZEE",
    description: "Büyük Küçük, boşluk ve noktalama da sayılır",
    search: "gamzee makara (Post-Sgrub)",
    quirk(line, count = 0) {
      // Like Pre-Sgrub, but spaces, punctuation and numbers count too.
      let n = count;
      return Array.from(line)
        .map((ch, i, all) => {
          if (ch === "\\" && all[i + 1] === "*") return ch; // the \ in \* isn't visible, so it doesn't count
          return n++ % 2 === 0 ? upper(ch) : lower(ch);
        })
        .join("");
    }
  },

  {
    name: "Eridan Ampora",
    handle: "CA",
    label: "ERİDAN",
    description: "'v' = 'vv'",
    search: "eridan ampora",
    quirk(line) {
      return doubleOnce(doubleOnce(line, "v"), "V");
    }
  },

  {
    name: "Feferi Peixes",
    handle: "CC",
    label: "FEFERİ",
    description: "'h' = ')(', 'E' = '-E'",
    search: "feferi peixes",
    quirk(line) {
      // Take away the dashes that are already there first, so "-E" doesn't become "--E".
      const plain = line.replaceAll("-E", "E");
      return swap(plain, { h: ")(", H: ")(", E: "-E" });
    }
  }

];
