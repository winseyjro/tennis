// searchCourts filters and ranks courts by name and area for the court finder (S17 D8, R6). It is pure.
import type { CourtView } from "@tennis/api-contracts";

/** Lower case, no accents, punctuation as word breaks, so "Café", "cafe" and "St. James's" compare as words. */
function wordsOf(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word: string) => word !== "");
}

/** Every query word must start some word (R6.1). Matching word starts, not substrings, keeps "well" from finding Brockwell. */
function matchesAll(queryWords: readonly string[], words: readonly string[]): boolean {
  return queryWords.every((q: string) => words.some((word: string) => word.startsWith(q)));
}

interface Candidate {
  readonly court: CourtView;
  readonly inName: boolean;
  readonly startsWithQuery: boolean;
}

/**
 * Courts whose name and area together hold every query word, best first (R6.2): matches within the name, then names
 * that start with the query, then shorter names, then name order. Doesn't change its input.
 */
export function searchCourts(courts: readonly CourtView[], query: string): readonly CourtView[] {
  const queryWords: string[] = wordsOf(query);
  if (queryWords.length === 0) return [...courts];
  const normalisedQuery: string = queryWords.join(" ");

  const candidates: Candidate[] = [];
  for (const court of courts) {
    const nameWords: string[] = wordsOf(court.name);
    if (!matchesAll(queryWords, [...nameWords, ...wordsOf(court.area)])) continue;
    candidates.push({
      court,
      inName: matchesAll(queryWords, nameWords),
      startsWithQuery: nameWords.join(" ").startsWith(normalisedQuery),
    });
  }

  return candidates
    .sort((a: Candidate, b: Candidate): number => {
      if (a.inName !== b.inName) return a.inName ? -1 : 1;
      if (a.startsWithQuery !== b.startsWithQuery) return a.startsWithQuery ? -1 : 1;
      if (a.court.name.length !== b.court.name.length) return a.court.name.length - b.court.name.length;
      if (a.court.name === b.court.name) return 0;
      return a.court.name < b.court.name ? -1 : 1;
    })
    .map((candidate: Candidate): CourtView => candidate.court);
}
