export type WikiKind = 'product' | 'technical';

export type WikiHeading = {
  id: string;
  text: string;
  level: number;
  line: number;
};

export type WikiDocument = {
  id: number;
  title: string;
  markdown: string;
  headings: WikiHeading[];
  updatedAt: string;
  url: string;
};
