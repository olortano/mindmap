/** One subject with everything needed to study it. Mirrors schemaVersion 1 of olortano/mindmap-kb. */
export interface Subject {
  readonly id: string;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly mindMap: { readonly nodes: readonly MindMapNode[] };
  /** In the order in which the mind map first mentions them. */
  readonly topics: readonly Topic[];
  readonly glossary: readonly GlossaryTerm[];
  readonly exercises: readonly Exercise[];
}

export interface LocalizedText {
  readonly pl: string;
  readonly en: string;
}

export interface SourceRef {
  readonly type: 'own-words' | 'textbook-citation' | 'public-spec';
  readonly note: string;
  readonly url?: string;
}

export interface MindMapNode {
  readonly id: string;
  readonly label: LocalizedText;
  readonly parentId: string | null;
  readonly topicId?: string;
}

export interface Topic {
  readonly id: string;
  readonly title: LocalizedText;
  readonly summary: LocalizedText;
  /** Plain text; blank lines separate paragraphs. */
  readonly body: LocalizedText;
  readonly glossaryIds: readonly string[];
  readonly sourceRef: SourceRef;
  /** Where in the files of the student: "slajdy 5–7". Only maps of topics have it. */
  readonly place?: LocalizedText;
}

export interface GlossaryTerm {
  readonly id: string;
  readonly term: LocalizedText;
  readonly definition: LocalizedText;
  readonly sourceRef: SourceRef;
}

export interface Exercise {
  readonly id: string;
  readonly topicId: string;
  readonly title: LocalizedText;
  readonly prompt: LocalizedText;
  readonly parameters: readonly ExerciseParameter[];
  readonly answer: {
    readonly formula: string;
    readonly unit: string;
    readonly tolerance: { readonly type: 'absolute' | 'relative'; readonly value: number };
  };
  readonly sourceRef: SourceRef;
}

export interface ExerciseParameter {
  readonly name: string;
  readonly type: 'int' | 'float';
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit: string;
}
