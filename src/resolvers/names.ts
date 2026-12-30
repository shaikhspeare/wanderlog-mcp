import { wordsOf } from "./words.js";

/**
 * Does a search result have the name that was asked for? Searches always answer with something
 * near, so the top result can be another place altogether.
 *
 * True when the name has no word more than was asked for, and every asked word is in the name or in
 * the text that says where it is: "Sagrada Família, Barcelona" is "Sagrada Familia" in Barcelona,
 * but "Lotte Hotel Jeju" is not "LOTTE City Hotel Jeju", and "Baden" is not "Baden-Baden". Case,
 * accents and punctuation don't count.
 */
export function hasName(asked: string, name: string, where = ""): boolean {
  const askedWords = wordsOf(asked);
  const nameWords = wordsOf(name);
  const known = new Set([...nameWords, ...wordsOf(where)]);
  const count = (words: string[], word: string) => words.filter((own) => own === word).length;
  return (
    nameWords.length > 0 &&
    nameWords.every((word) => count(nameWords, word) <= count(askedWords, word)) &&
    askedWords.every((word) => known.has(word))
  );
}
