export type ReplaceReviewMatch = Readonly<{
  line: number;
  before: string;
  original: string;
  replacement: string;
  after: string;
}>;

export type ReplaceReview = Readonly<{
  count: number;
  match(index: number): ReplaceReviewMatch;
  apply(isSelected: (index: number) => boolean): { replaced: number } | null;
}>;
