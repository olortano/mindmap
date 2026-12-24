# Questions of real tests

Counts for tests made by `scripts/check-open-tests.ts` on a copy of a student's database. The questions
quote private files, so the lists are not in the repository. Agents that did not write the code read
every question and marked it.

A question is faulty when it asks only about a title, is garbled, is about the files or the platform,
lacks its subject, has a cut-off reference, asks to guess how a sentence goes on, does not fit its
answer, or repeats another one. A question marked faulty once stays faulty until it is gone.

## On the device, one whole test for each of 13 subjects

|                                           | Before 6.6 | First version | Now |
| ----------------------------------------- | ---------- | ------------- | --- |
| Questions                                 | 1023       | 825           | 560 |
| "Explain the topic" or "what does X mean" | 1023       | 0             | 0   |
| End in "Co mówi dalej?"                   | 0          | 263           | 0   |
| Faulty, by the last reading               | 1023       | 46 of 823     | 0   |

| Reading | Questions read | Faulty |
| ------- | -------------- | ------ |
| 1       | 713            | 131    |
| 2       | 604            | 45     |
| 3       | 563            | 17     |
| 4       | 52             | 6      |
| 5       | 5              | 1      |
| 6       | 22             | 0      |
| 7       | 1              | 0      |

Readings 1 to 3 covered the whole tests. After that only questions that nobody had read went to a
reader. Each faulty question led to a stricter rule, so the tests got shorter.

## Passages without a question on the device

812 passages had a question before 6.6 and had none in three tests of the new version. Two agents
marked each one.

| The passage                                           | Passages |
| ----------------------------------------------------- | -------- |
| States nothing, such as a heading or a list of files  | 460      |
| Is asked about by another question, named in the list | 61       |
| Got a question again after that                       | 16       |
| States something and has no question on the device    | 275      |

Rules for words cannot ask about the last group without the faults above. The path with a model does not
depend on these rules.

In the subject of the review, 10 passages are in the last group. Two tests by a model in a row, of 64 and
55 questions, ask about 8 of them, and the second test starts with a passage that the first one left out.
Two sentences have no question at all. The other subjects were not checked in this way.

## By a model, one topic in each of 10 subjects

|                      | Questions | Faulty |
| -------------------- | --------- | ------ |
| First version of 6.6 | 617       | 27     |
| New prompt           | 498       | 18     |
| Now, with the check  | 419       | 4      |

The model now checks its questions, and those that it refuses are written again up to twice. The 4 that
are left are in 3 topics, and their readers called each one borderline. The other 7 topics have none.
Another run gives other questions, so a few such questions can be expected in every few hundred.

Six of the 10 lists were made before the last rule, which refuses a statement with "Do czego?" after it.
None of their questions has that shape.

The model was Claude Sonnet behind a server on the same computer that speaks like OpenAI.
