import katex from "katex";
import "katex/contrib/mhchem";
const OPTIONS: katex.KatexOptions = {
  throwOnError: false,
  trust: false,
  strict: "ignore",
  maxSize: 20,
  maxExpand: 500,
  output: "htmlAndMathml",
};

export function renderMath(source: string, displayMode: boolean) {
  return katex.renderToString(source, { ...OPTIONS, displayMode });
}
