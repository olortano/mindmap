# Questions of real tests

Counts for tests made by `scripts/check-open-tests.ts` on a copy of a student's database. The questions
quote private files, so the lists are not in the repository. An agent that did not write the code read
every question and marked it.

A question is faulty when it asks only about a title, is garbled, is about the files or the platform,
lacks its subject, does not fit its answer, or repeats another one.

## On the device, one whole test for each of 13 subjects

|                                           | Before | After |
| ----------------------------------------- | ------ | ----- |
| Questions                                 | 1023   | 823   |
| "Explain the topic" or "what does X mean" | 1023   | 0     |
| Only about a title                        | 1023   | 0     |

46 of the 823 questions (5.6%) have another fault:

| Fault                                   | Questions |
| --------------------------------------- | --------- |
| The sentence lacks its subject          | 22        |
| About the files, the platform or a quiz | 9         |
| Garbled text of a slide or a table      | 7         |
| The answer does not fit the question    | 6         |
| Repeats another question                | 2         |

The tests of 4 subjects have none of these faults. They hold 100, 9, 4 and 1 questions.

After this reading one last correction replaced 8 of these questions and added 2, so the tests now have
825. The author of the change read these 10.

Earlier readings of the same tests found 32%, 16%, 17% and 10% faulty. Each led to a stricter rule.
The word check in the script passed nearly all of those questions, so it does not replace reading.

## By a model, one topic in each of 10 subjects

617 questions, 27 faulty (4.4%), 2 of them only about a title. 40 answers were looked up in the
material: 39 were there, and one gave one number of two.

Most faults said "in the analysed example" without naming it. After the prompt got the title above each
passage, and the app began to refuse such questions, three topics were asked about again: 124 questions,
none with that wording. These 124 were read by the author of the change only.

The model was Claude Sonnet behind a server on the same computer that speaks like OpenAI.
