# Map spec

A map of a topic turns the files of one class into a tree that a student can learn from. It can be
made on the device or by a model. Both follow these rules.

The rules come from Profesor, the study app that MindMap replaces. Its browser version asked a model
for a map of pasted notes, and its Mac app imported finished maps. MindMap keeps its node shape and
its rules about content. It drops every limit on size, because an exam can ask about any detail.

## The node

| Field      | What it holds                                                            |
| ---------- | ------------------------------------------------------------------------ |
| `title`    | What the material says here: a concept, a condition or a whole statement |
| `note`     | The explanation, with every specific the material gives                  |
| `places`   | The slides or pages of the material, or the file when it has neither     |
| `children` | The nodes that belong to this one by meaning                             |

`MapNote` in `src/domain/course/map-note.ts` is this shape. `toStudySet` in the same file is the only
way from it to a map in the app.

## The rules

1. **Nothing comes from outside the material.** A fact, a number, an example or a name that the
   material does not have does not appear on the map.
2. **Nothing is left out.** Every condition, list item, number, threshold, deadline, definition,
   example and exception of the material is on the map, in a title or in a note.
3. **There is no size limit.** The length of a title or a note, the number of branches, the depth and
   the number of nodes follow the material. A detail is never dropped, merged or shortened to fit.
4. **A title names the content.** It is never "Slajd 5" or a range of slides.
5. **Every node below the root has a note.** The note says more than the title. It never ends in the
   middle of a list or a sentence. The note of a node that only groups others names them.
6. **The slide or page is the source and nothing else.** The student sees it with the node.
7. **Nodes are nested by meaning, not by the order of the slides.** Slides about one thing share a
   node, and its parts are its children.
8. **Own words mean clear wording.** They do not mean a shorter or a more general version.

## What Profesor had and MindMap drops

- Titles of at most 5 words, notes of 1 to 3 sentences.
- 4 to 7 main branches, at most 3 levels below the root, 20 to 60 nodes.
- Material cut after 70 000 characters.

## What the code checks

- `noteProblems` checks rules 4 to 6 on a single node.
- `checkDetails` in `src/domain/course/map-details.ts` goes through the material line by line and
  names the node that holds each line. A line without such a node breaks rule 2.
- `addedNumbers` finds numbers above 12 on the map that the material does not have, which breaks rule 1.
  Smaller ones can be a count of what the material lists. An added fact without a number is not found.

The map from a model goes through all three before it is saved. A line that the model still leaves out
after it was asked again is added to the map in the words of the material.

## Limits of the device

The device does not understand the text. It nests by what the author wrote: headings, titles that
repeat, lists, terms with a definition, tables. It quotes the material instead of rewording it.

The text of a PDF has no cells and no columns, and its order can differ from the page. When the order
does not tell which name an explanation belongs to, the lines stay together in one note. Some diagrams
and tables still end up under the wrong name. A map from a model reads those better.

A link keeps its text. Its address stays in the file.
