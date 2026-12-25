# Questions of real tests

Only an AI model writes the questions, and only when the student asks. The app does not check whether
they are correct. It makes sure that the whole material is covered: a test asks about the chosen topic
or subject, up to 100 questions, and the next test starts with what got no question.

`scripts/check-open-tests.ts` makes a test on a copy of a student's database, and checks that each
question is in a reply of the model and belongs to a part of the material. The questions quote private
files, so the lists are not in the repository.

Tests in `src/app/open-test-work.test.ts` check the coverage, and `pnpm verify:offline` checks it in the
real app with a mock model.
