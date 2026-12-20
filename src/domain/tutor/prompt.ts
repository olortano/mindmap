/** What src/ai/ sends to any provider. Starts with a `user` message, and the roles take turns. */
export interface TutorPrompt {
  readonly system: string;
  readonly messages: readonly PromptMessage[];
}

export interface PromptMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}
