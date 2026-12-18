// PDFKit does not select fallback fonts, including for its built-in WinAnsi fonts.
// Keep the preferred face where possible and embed a Unicode fallback per glyph.
export function installPdfFontFallback(doc, fallbackNames) {
  const primary = doc._font;
  const fallbacks = fallbackNames.filter(Boolean).map(name => { doc.font(name); return doc._font; });
  doc.font(primary.name);
  const originalText = doc.text;
  const originalHeight = doc.heightOfString;
  const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
  const choices = new Map();
  const supports = (font, character) => {
    if (/^[\r\n\t]$/.test(character)) return true;
    const point = character.codePointAt(0);
    if (typeof font.font.hasGlyphForCodePoint === "function") return font.font.hasGlyphForCodePoint(point);
    return font.font.characterToGlyph(point) !== ".notdef";
  };
  function split(text, preferred) {
    const runs = [];
    for (const { segment } of segmenter.segment(String(text ?? ""))) {
      if (/^[\r\n]+$/.test(segment)) { runs.push({ font: preferred, text: segment, newline: true }); continue; }
      const key = `${preferred.id}:${segment}`;
      let font = choices.get(key);
      if (!font) {
        font = [preferred, ...fallbacks].find(candidate => Array.from(segment).every(character => supports(candidate, character)));
        if (!font) {
          const points = Array.from(segment, character => `U+${character.codePointAt(0).toString(16).toUpperCase()}`).join(" ");
          throw new Error(`No PDF font supports ${points}. Configure SEEKBRAIN_PDF_CJK_FONT or SEEKBRAIN_PDF_BODY_FONT with a suitable Unicode font.`);
        }
        choices.set(key, font);
      }
      const previous = runs.at(-1);
      if (previous?.font === font && !previous.newline) previous.text += segment;
      else runs.push({ font, text: segment });
    }
    return runs;
  }
  function render(text, x, y, options, lineCallback) {
    if (typeof x === "object" && x !== null) { options = x; x = undefined; y = undefined; }
    options ||= {};
    const preferred = doc._font, runs = split(text, preferred);
    if (runs.every(run => run.font === preferred)) {
      if (lineCallback) return doc._text(text, x ?? options, y, x == null ? undefined : options, lineCallback);
      if (typeof x === "number" || typeof y === "number") return originalText.call(doc, text, x ?? doc.x, y ?? doc.y, options);
      return originalText.call(doc, text, options);
    }
    if (!runs.length) runs.push({ font: preferred, text: "" });
    const startX = typeof x === "number" ? x : doc.x;
    const emit = (text, runOptions, positioned) => {
      if (lineCallback) {
        if (positioned) doc._text(text, x ?? doc.x, y ?? doc.y, runOptions, lineCallback);
        else doc._text(text, runOptions, undefined, undefined, lineCallback);
      } else if (positioned) originalText.call(doc, text, x ?? doc.x, y ?? doc.y, runOptions);
      else originalText.call(doc, text, runOptions);
    };
    try {
      runs.forEach((run, index) => {
        doc.font(run.font.name);
        const positioned = index === 0 && (typeof x === "number" || typeof y === "number");
        if (run.newline) {
          // End the line but retain the same column flow and its original top.
          const wrapper = doc._wrapper;
          emit(run.text, { ...options, continued: false }, positioned);
          if (wrapper && (index < runs.length - 1 || options.continued)) {
            wrapper.continuedX = 0;
            doc._wrapper = wrapper;
            doc._textOptions = { ...options, continued: true };
            doc.x = wrapper.startX + (wrapper.column - 1) * (wrapper.lineWidth + wrapper.columnGap);
          } else doc.x = startX;
          return;
        }
        const continued = index < runs.length - 1 || Boolean(options.continued);
        emit(run.text, { ...options, continued }, positioned);
      });
    } finally { doc.font(preferred.name); }
    return doc;
  }
  doc.text = function (text, x, y, options) { return render(text, x, y, options); };
  doc.heightOfString = function (text, options = {}) {
    const runs = split(text, doc._font);
    if (runs.every(run => run.font === doc._font)) return originalHeight.call(doc, text, options);
    const saved = { x: doc.x, y: doc.y, wrapper: doc._wrapper, textOptions: doc._textOptions };
    try {
      doc._wrapper = null; doc._textOptions = null;
      const lineGap = options.lineGap || doc._lineGap || 0;
      render(text, { ...options, height: Infinity, continued: false }, undefined, undefined, () => {
        doc.y += doc.currentLineHeight(true) + lineGap;
      });
      return doc.y - saved.y;
    } finally {
      doc.x = saved.x; doc.y = saved.y;
      doc._wrapper = saved.wrapper; doc._textOptions = saved.textOptions;
    }
  };
}
