export type WikiKind = 'product' | 'technical';

export type WikiHeading = {
  id: string;
  text: string;
  level: number;
  line: number;
};

export type WikiTreeNode = {
  id: number;
  title: string;
  parentId: number | null;
  collectionId: number | null;
  position: number;
  updatedAt: string;
  url: string;
  children: WikiTreeNode[];
};

export type WikiDocument = Omit<WikiTreeNode, 'children'> & {
  markdown: string;
  headings: WikiHeading[];
};

export type WikiTrees = Record<WikiKind, WikiTreeNode[]>;

export type CreateWikiDocumentInput = {
  kind: WikiKind;
  parentId?: number | null;
  title: string;
  markdown: string;
};

export type UpdateWikiDocumentInput = {
  title: string;
  markdown: string;
};
