// What the "Your starting point is set" card says after placement.

export interface PlacedSummary {
  /** Placement answers given. */
  asked: number;
  /** Concepts placed as mastered, or null when placement had already finished. */
  mastered: number | null;
  /** Concepts in the course, when known. */
  concepts: number | null;
}

export function placedMessage({ asked, mastered, concepts }: PlacedSummary): string {
  const refine = 'It’s a first estimate: your practice answers refine it from here.';
  const fromStart = 'practice starts at the beginning of the course and moves at your pace.';
  if (!asked) return `${fromStart.charAt(0).toUpperCase()}${fromStart.slice(1)} ${refine}`;
  if (!mastered) return `From ${asked} answers, ${fromStart} ${refine}`;
  if (concepts && mastered >= concepts) {
    return `From ${asked} answers, all ${concepts} concepts in this course look known already. Practice will check that and keep them fresh. ${refine}`;
  }
  const known = `${mastered}${concepts ? ` of the ${concepts}` : ''} concept${mastered === 1 && !concepts ? '' : 's'}`;
  return `From ${asked} answers, ${known} ${mastered === 1 ? 'looks' : 'look'} known already, so practice starts beyond ${mastered === 1 ? 'it' : 'them'}. ${refine}`;
}
