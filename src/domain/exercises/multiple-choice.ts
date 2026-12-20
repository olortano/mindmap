export interface MultipleChoiceExercise {
  readonly prompt: string;
  readonly options: readonly string[];
  readonly correctIndex: number;
}

/** Returns a uniformly shuffled copy. `random` must yield values in [0, 1), like `Math.random`. */
export function shuffleOptions(
  exercise: MultipleChoiceExercise,
  random: () => number,
): MultipleChoiceExercise {
  const order = exercise.options.map((option, index) => ({ option, index }));
  const shuffled: typeof order = [];
  while (order.length > 0) {
    shuffled.push(...order.splice(Math.floor(random() * order.length), 1));
  }
  return {
    prompt: exercise.prompt,
    options: shuffled.map(({ option }) => option),
    correctIndex: shuffled.findIndex(({ index }) => index === exercise.correctIndex),
  };
}

export function isCorrect(exercise: MultipleChoiceExercise, chosenIndex: number): boolean {
  return chosenIndex === exercise.correctIndex;
}
