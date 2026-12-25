# Questions of real tests

Only an AI model writes the questions. `scripts/check-open-tests.ts` makes the tests on a copy of a
student's database. The questions quote private files, so the lists are not in the repository. The
counts of the last export and of its readings are in the pull request, because the export comes from
the last commit.

## How the questions are read

Agents that did not write the code read every question. They compare the question and its reference
with all files of the subject.

A question is faulty when it asks only about a title, is garbled, is about the files or the platform,
lacks its subject, has a cut-off reference, has more than one right answer in the material, says what
the material does not say, does not fit its answer, or repeats another one.

## One topic in each of 10 subjects, and the subject on health and safety

| Code                                                  | Questions | Faulty |
| ----------------------------------------------------- | --------- | ------ |
| First version of 6.6, without the source files        | 617       | 27     |
| With the check of the model, without the source files | 419       | 4      |
| 6.6d, compared with the whole subject                 | 455       | 6      |
| 6.6d, with a last look at all questions               | 391       | 2      |
| 6.6d, with the rules from the two rounds above        | 425       | 0      |
| 6.6d, after a code review changed the rules           | 461       | 1      |

The readers called all 9 faults of 6.6d borderline. The first round led to the last look at all
questions and to a rule against sentences with their end cut off. The second led to rules against
asking which question to answer and against asking what a training recommends. The fourth led to no
questions about the parts that tell about the course itself, such as "Zakres materiału": these parts
had given two questions in four rounds, both faulty. The second test on health and safety was not read
in the first two rounds.

Each round is a new set of questions. No round can prove that a model never writes a faulty one.

## Why the check compares with the whole subject

The check was measured on 21 questions that readers had marked faulty and 187 that they had not.

| What the check sees                  | Faulty questions found | Good questions refused |
| ------------------------------------ | ---------------------- | ---------------------- |
| The chosen topic, 4,000 characters   | 16                     | 10                     |
| The chosen topic, 12,000 characters  | 16                     | 5                      |
| The whole subject, 4,000 characters  | 17                     | 9                      |
| The whole subject, 12,000 characters | 20                     | 9                      |

The first row counts a question as found when one of three tries found it, the second row has one try,
and the last two have two tries. More tries did not help: a missed question was missed each time,
because its second right answer was in another topic, which the check did not see.

A model on the student's own computer gets the shorter requests, so its check finds less.

The model was Claude Sonnet behind a server on the same computer that speaks like OpenAI.
