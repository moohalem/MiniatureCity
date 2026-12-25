/** The city that the page's address asks for: `?character=old-town&size=town&seed=7`, as the form writes it. */
export interface Choice {
  /** A character of the `cities` pack, or '' for the authored district. */
  readonly character: string;
  /** A size of the `cities` pack. The authored district has only one size. */
  readonly size: string;
  readonly seed: number;
}

/** What the address leaves out has its default. Wrong names and numbers are refused when the run starts. */
export function readChoice(search: string): Choice {
  const query = new URLSearchParams(search);
  return { character: query.get('character') ?? '', size: query.get('size') ?? 'town', seed: Number(query.get('seed') ?? 1) };
}
