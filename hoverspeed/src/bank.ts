// Reading a question-bank export (a PDF the player supplies) into questions.
// Nothing leaves the browser: the file is read in place and what is kept goes
// into this browser's storage. The vocabulary questions ("Words in Context")
// are marked as such; of the rest, those that need a graph, a table or an
// underlined passage to make sense are left out. The layout expected is
//
//   Question ID: ...            (then a small table naming the skill)
//   Question                    the passage, then the question asked of it
//   Answer                      A. ... B. ... C. ... D. ...
//   Correct Answer: B
//   Rationale                   Choice B is the best answer because ...
//                               Choice A is incorrect because ...

export interface BankQuestion {
  id: string;
  text: string;
  /** In the order they were printed, so the letters in the explanations still fit. */
  choices: string[];
  right: number;
  /** Why each choice is right or wrong, by choice. */
  why: string[];
  /** A vocabulary question, as against one on reading or grammar. */
  vocab: boolean;
}

const SKILL = "Words in Context";
/** What is asked of every passage with a gap in it, in one wording or another: no need to show it. */
const STEM = /\s*Which choice (?:most logically )?completes the text[^?]*\?\s*$/;
const NEEDS_PICTURE = /\b(graph|table|chart|figure|underlined)\b/i;

/** Lines of text, top to bottom, through the whole document. */
export function parseBank(lines: string[]): BankQuestion[] {
  const out: BankQuestion[] = [], seen = new Set<string>();
  let id = "", part = "", head = "", text: string[] = [], answers: string[] = [], right = -1, why: string[] = [];
  const flush = () => {
    const vocab = head.includes(SKILL);
    if (id && answers.length >= 3 && answers.length <= 5 && right >= 0 && right < answers.length && !seen.has(id)) {
      let t = text.join(" ").replace(/\s+/g, " ").replace(/_{3,}/g, "___").replace(/\s+([,.;:?!])/g, "$1").trim();
      if (t.includes("___")) t = t.replace(STEM, "");
      // the rationale, cut where each "Choice X is ..." begins
      const all = why.join(" ").replace(/\s+/g, " ").trim(), by: string[] = answers.map(() => "");
      const cuts = [...all.matchAll(/Choices? ([A-E])((?:(?:, and | and |, )[A-E])*) (?:is|are) /g)];
      cuts.forEach((m, i) => {
        const piece = all.slice(m.index!, i + 1 < cuts.length ? cuts[i + 1].index! : all.length).trim();
        for (const letter of (m[1] + m[2]).match(/[A-E]/g)!) { const k = letter.charCodeAt(0) - 65; if (k < by.length && !by[k]) by[k] = piece; }
      });
      if (t.length > 20 && (vocab || !NEEDS_PICTURE.test(t))) { seen.add(id); out.push({ id, text: t.slice(0, 1500), choices: answers.map((a) => a.replace(/\s+/g, " ").trim().slice(0, 400)), right, why: by.map((w) => w.slice(0, 1400)), vocab }); }
    }
    id = ""; part = ""; head = ""; text = []; answers = []; right = -1; why = [];
  };
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    const q = /^Question ID:\s*(\S+)/.exec(l);
    if (q) { flush(); id = q[1]; part = "head"; continue; }
    if (!id) continue;
    if (part === "head") { if (l === "Question") part = "text"; else head += " " + l; continue; }
    if (part === "text") { if (l === "Answer") part = "answers"; else text.push(l); continue; }
    if (part === "answers") {
      const c = /^Correct Answer:\s*([A-E])\b/.exec(l), a = /^([A-E])\.\s*(.*)$/.exec(l);
      if (c) { right = c[1].charCodeAt(0) - 65; part = "why"; }
      else if (a && a[1].charCodeAt(0) - 65 === answers.length) answers.push(a[2]);
      else if (answers.length) answers[answers.length - 1] += " " + l;
      continue;
    }
    if (l !== "Rationale") why.push(l);
  }
  flush();
  return out;
}

/**
 * One page's pieces of text (as pdf.js gives them: a string, where it starts,
 * and spaces as pieces of their own) put back into lines, top to bottom.
 */
export function linesOf(items: any[]): string[] {
  const bits = items.filter((it) => typeof it.str === "string" && it.str !== "").map((it) => ({ x: it.transform[4] as number, y: it.transform[5] as number, s: /\S/.test(it.str) ? (it.str as string).replace(/\s+/g, "") : " " }));
  // (a space inside a piece is only a kerning gap, as in "suppor t": the real ones come as pieces of their own)
  bits.sort((a, b) => b.y - a.y || a.x - b.x);
  const out: string[] = [];
  let row: typeof bits = [], y = Infinity;
  const end = () => { if (row.length) out.push(row.sort((a, b) => a.x - b.x).map((p) => p.s).join("").replace(/\s+/g, " ").trim()); row = []; };
  for (const p of bits) {
    if (y - p.y > 4) { end(); y = p.y; }
    row.push(p);
  }
  end();
  return out.filter(Boolean);
}

/**
 * Read a PDF's text with pdf.js (fetched only now, from beside this script) and
 * parse it. The file is read a piece at a time, so a very large one does not
 * have to fit in memory.
 */
export async function readPdf(file: Blob, progress: (done: number, of: number) => void): Promise<BankQuestion[]> {
  const base = new URL(".", import.meta.url).href, lib = base + "pdf.min.mjs";
  const pdfjs: any = await import(/* @vite-ignore */ lib);
  pdfjs.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
  const url = URL.createObjectURL(file);
  try {
    const task = pdfjs.getDocument({ url, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 20 }), doc = await task.promise;
    const lines: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), content = await page.getTextContent();
      lines.push(...linesOf(content.items));
      page.cleanup();
      if (n % 10 === 0 || n === doc.numPages) progress(n, doc.numPages);
    }
    void Promise.resolve(task.destroy?.()).catch(() => {});
    return parseBank(lines);
  } finally { URL.revokeObjectURL(url); }
}
