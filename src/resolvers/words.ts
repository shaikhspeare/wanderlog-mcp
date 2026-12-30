/** The words of a name without case, accents or punctuation: "Mama's Café" is mamas, cafe. */
export function wordsOf(text: string): string[] {
  const plain = text.normalize("NFD").replace(/[\p{M}'’]/gu, "");
  return plain.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}
