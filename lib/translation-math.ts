// Text supplied by the current workspace is authoritative. Mathematical delimiters
// are rendered by the same Markdown/KaTeX path as the rest of the reader.
export function translationMathBody(block:{source:string;zh:string;page:number},_pdfSha?:string):string {
  return block.zh;
}
