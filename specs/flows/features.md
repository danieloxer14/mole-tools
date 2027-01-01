# Flows: features and acceptance criteria

**Status:** Implemented, behind the feature flag `flows`. Approved by Daniel on 2026-12-31. The build followed [plan.md](plan.md).
**Design:** [architecture.md](architecture.md). **Build order:** [plan.md](plan.md).
**Parent feature:** [Interactive review](../review/interactive-review.md)

Flows is a third main view of `mole-tools review`, beside Overview and Code. A flow
follows what a user of the product does through the changed code. The reviewer reads it
one small step at a time, and does the full review there.

This document is the only list of what to build. It replaces the specs of the draft.

## How to read it

Each feature has an ID, and each criterion has a number, such as `C2.1`. Tests and slices
use these numbers.

| Source | Meaning |
| --- | --- |
| **Daniel**, with a date | He said it, or he submitted it in a question form. Do not change it without him. |
| **Default, seen** | He did not decide it. The draft has it, and on 12-31 he said "Everything else looks good". |
| **Default, new** | He did not decide it, and he has not seen it. |

All dates are in December 2026. Later decisions replace earlier ones.

| Term | Meaning |
| --- | --- |
| Final diff | The diff from the merge base to the head of the PR. It always has whitespace changes. |
| Step | One small change in the final diff: a call, a function, a type or a test. |
| Flow | A named chain of steps, from an action of the user to its result. |
| Stop | One place in a flow: a step with a note. |
| Linked step | A step that calls or uses the open step, or that the open step calls or uses. |
| Card | A linked step, shown beside the open step. |
| Side trip | The user opened a step that is not the current stop. The flow waits. |
| Code step | A step that is not a test of another step. |

## 1. Create and rebuild

### C1. The Flows view and its flag

A third main view, **Flows**. The feature flag `flows` turns it on.

- **C1.1** With the flag off, there is no Flows view and no Flows prompt in Settings, and each `/api/flows` route returns `404`.
- **C1.2** With the flag off, Overview, Code, the Agent panel and Settings look and work as before.
- **C1.3** The view works in the same way for a GitLab merge request and a GitHub pull request.

Source: third view and flag: Default, seen.

### C2. Create flows

With no flows, the view has one button, **Create flows**. It shows the size of the work.

- **C2.1** No agent starts when the user opens the PR or the Flows view.
- **C2.2** The button starts one build. A second press, or a second browser tab, joins that build.
- **C2.3** The page shows the number of changed lines and the expected number of agent calls before the press.
- **C2.4** With an empty final diff, the page says that there is nothing to show, and has no button.

Source: only a click starts it: **Daniel, 12-30**. The size on the page: Default, new.

### C3. A build in the background

The build runs while the user reviews in Code.

- **C3.1** The user can change the view, comment, chat and close the page while the build runs.
- **C3.2** A page reload shows the running build again, with its current progress.
- **C3.3** The page shows one line for each kind of work, with a count: steps, flows, tests and texts. The line of the tests is only there when the AI must look at tests. It shows only this until the first flow is ready.
- **C3.4** The Flows button in the header has a mark while a build runs, and another mark when it is ready. No dialog opens.
- **C3.5** When the CLI stops, all agents and the code analysis of the build stop too.

Source: run in the background while you review in Code: **Daniel, 12-31** (he approved the four improvements). The rest: Default, new.

### C4. Content in parts

In the first build, the user can start to read before the build ends.

- **C4.1** A flow shows as soon as it, and each more important flow, is complete and checked. The app never shows a flow that is still being made.
- **C4.2** A flow that shows does not change, and the number of a code step does not change.
- **C4.3** New tabs go behind the existing ones. The open step and its scroll position do not move.
- **C4.4** A step shows its code and its short title until its texts are ready.
- **C4.5** The user can comment and mark steps as viewed at once. The marks are in the saved result.
- **C4.6** Links to tests can come later. A test then moves under the code that it tests.

Source: show the first parts early: Default, new. The coordinator described it to him, and he did not comment on it.

### C5. Stop a build

- **C5.1** **Stop** ends all agents and the code analysis.
- **C5.2** After Stop, the old flows are there as before. With no old flows, the Create page is there.
- **C5.3** Comments that the user made during the build stay, because they belong to the review.

Source: Default, seen (the button). What stays: Default, new.

### C6. Out of date

After new commits, the old flows stay.

- **C6.1** The view says **Out of date** when the PR has a newer head, or when the review is on another revision than the flows.
- **C6.2** The old flows can still be read, also when git has deleted the old commits.
- **C6.3** While the review itself is still on the old revision, comments and scores work.
- **C6.4** After the review moved to the new revision, the old flows are only to read, and the page says why. They keep their last scores, but nobody can change these. Comments show in Code only, because they are on lines of the new revision. Lines outside the saved diff cannot be expanded.

Source: the old result stays and is marked: **Daniel, 12-30**. The read-only rule: he approved it in the first spec, 12-30.

### C7. Rebuild

- **C7.1** Only a press on **Rebuild** starts it. It never starts by itself.
- **C7.2** When the review is on an old revision, Rebuild first does the same sync as today. It does not make the Code layers again.
- **C7.3** The old flows stay readable while the new ones are made. They change to the new flows in one step, at the end.
- **C7.4** The text of an open comment draft is still there after the change.

Source: a click rebuilds: **Daniel, 12-30**. No parts during a rebuild: Default, new.

## 2. Flows and stops

### F1. One tab for each flow

- **F1.1** Each flow is a tab, with the most important flow first. The names have the full width of the row. When they do not fit, the row has a faded edge, and a button such as **3 more flows** lists the hidden ones. The open tab and the tab of F7 are always in sight.
- **F1.2** A tab has a check when all its steps are viewed.
- **F1.3** The view opens on the first stop of the first flow.
- **F1.4** There is no tab for layers, and no title of the flow in the row of stops.

Source: tabs in one row, no title and no stop count in the row of stops: **Daniel, 12-30**. No layers: **Daniel, 12-31**.

### F2. The row of stops

- **F2.1** The row has each stop in order, with its step number, note, importance edge and viewed check.
- **F2.2** A press on a stop opens its step. The current stop is marked. During a side trip it has another mark.
- **F2.3** The current stop comes into sight in the row. The rest of the page does not scroll.
- **F2.4** A step can be a stop two times. Each stop has its own note.

Source: the row of stops: **Daniel, 12-30**. The details: Default, seen.

### F3. Arrows and gaps

An arrow says how the program gets from one stop to the next.

- **F3.1** A solid arrow means that the code shows a call with one possible target, or the return to a stop that made the call. A return says **returns** above its arrow, because the call goes the other way.
- **F3.2** A dotted arrow means that the AI joined the two stops. Its tooltip has the file and the line.
- **F3.3** A dotted arrow with **no link** means that nobody found the line, also after one more question about only that arrow.
- **F3.4** A flow with one gap still shows when it has more good arrows than gaps. A flow with more gaps is left out.
- **F3.5** A shared type, a shared value or a test never makes an arrow solid.

Source: ask again, and then show a dotted arrow: **Daniel, 12-31** (he approved the improvement). The three forms and the limit of one gap: Default, seen. The word **returns**: Default, new.

### F4. Left-out flows

- **F4.1** When something that the PR changes has no flow, the row of tabs says how many. The tooltip has each one and its reason.
- **F4.2** The reasons are: too many missing links, one step has all of it, the same stops as another flow, no answer from the AI, no room for one more flow, or the AI could not say which flow shows it.
- **F4.3** After the flows are made, the AI looks one time for each planned behaviour in them. An answer counts only with a changed line of the stop. A behaviour that no flow shows gets its own flow, behind the others, when there is room.

Source: Default, seen. The coordinator promised it with the improvements of 12-31. F4.3: the coordinator, 2027-01-01. In real runs, the plan named a flow for a behaviour that the flow did not show.

### F5. The order of the stops

- **F5.1** Two lines in one function are in the order in which they run. After an `await`, the called code comes first.
- **F5.2** When the order is wrong, the agent gets one chance to correct it, with the line that runs first.
- **F5.3** The app does not judge the order in loops, in components and hooks, or between functions.

Source: check the order against the code: **Daniel, 12-31** (he approved the improvement). The limits: Default, seen.

### F6. The counters

- **F6.1** The top right has `Stop 3 of 9`, and next to it what is left in the open flow.
- **F6.2** Each step of the flow counts one time, also when it has two stops. Tests and side trips do not count.
- **F6.3** The counter changes at once when the user marks a step.
- **F6.4** In a narrow row, the counter is shorter, such as `4 left`. Its tooltip has the full text. The same is true for F4.1 and F8.1.

Source: the place at the top right: **Daniel, 12-30**. What it counts: Default, seen.

### F7. The tab "Other important changes"

One more tab, always the last one. It is a short list of important steps that no flow has.

- **F7.1** A code step is in the list when no flow has it, and its importance is High or Critical. A test with such a score puts the step that it tests in the list. "Other changes" (S2) can be in the list too.
- **F7.2** The app makes the list from the scores and the flows. No AI chooses it, and nothing about it is saved.
- **F7.3** The list has the same row of steps, step page, cards, linked lines, comments, tests, Previous, Next, and **Viewed, next** as a flow.
- **F7.4** There are no arrows between the steps, no notes, and no words such as "stop" or "flow". The counter says `Change 2 of 5`.
- **F7.5** The steps that nothing leads to show first. A step is reachable when the user can get to it from a stop with cards and tests, in any number of presses. A linked line counts too.
- **F7.6** The reachable steps are folded behind one line, such as `24 more that a card leads to`. A press opens it. When nothing shows first, the reachable steps show without a fold.
- **F7.7** In each part, Critical comes before High, and then the reading order decides.
- **F7.8** The counter counts the steps that show. The line of the fold says how many of its own steps are left.
- **F7.9** With no such steps, there is no tab.
- **F7.10** While flows are still being made, the tab is not there yet. It comes after the last flow.
- **F7.11** While the scores are not ready, the place of the tab says so, and cannot be opened. When they failed, it says so and has Retry. It never shows an empty list in these cases.
- **F7.12** When the scores become ready, the list fills in. The user stays at the open step.
- **F7.13** When the user changes a score, the list follows. The open step stays in the list until the user leaves it.
- **F7.14** When the PR has no flows, the view opens on this tab. When all steps in it lead to each other, they still show, because no stop leads to them.
- **F7.15** Next after the last flow opens this tab. Next at its end stops.

Source: a last tab with the short list, and the scores as the rule: **Daniel, 12-31** (his answer after the draft). The name, the fold (F7.5, F7.6, F7.8), the test rule in F7.1 and the counter text: Default, new.

The only saved results with scores are eight runs of the AI on one real PR:

| Result | Code steps in the list | Shown first: nothing leads to them | Folded: a card leads to them |
| --- | --- | --- | --- |
| Newest run | 29 | 5 | 24 (17 from a stop, 7 through another card) |
| The seven older runs | 21 to 35 | 3 to 7 | 18 to 31 |

In all eight runs, each step that nothing leads to is Critical. In the newest run, 61 other
code steps are in no flow. These numbers are from one PR, so the length of the list on
other PRs is not known.

### F8. How much is not in Flows

- **F8.1** The end of the row of tabs says how many code steps are in no flow and not in the list, such as `61 smaller changes are only in Code`. It is there on every tab.
- **F8.2** A press on it opens the Code tab.
- **F8.3** While the scores are not ready, it says how many code steps are in no flow.

Source: say how many, with a way to Code: from the coordinator with the decision of 12-31. The place and the words: Default, new.

### F9. A PR with no flows

- **F9.1** With no flow and no important step, the page says that there are no flows, gives the reasons of the left-out flows, and has a button to the Code tab.
- **F9.2** With no flow and at least one important step, the list of F7 shows, and not this page. While the scores are not ready, this page shows and says so.

Source: Default, seen. F9.2 follows from the decision of 12-31.

## 3. Step and texts

### S1. One step is one small change of the final code

- **S1.1** A step has only code of the final diff. It never shows code that a later commit replaced.
- **S1.2** The view has no commits, no time order and no "changed later" mark.
- **S1.3** Each step has one title. A step with two ideas is a fault of the prompt, not a rule that the app checks.

Source: small steps: **Daniel, 12-30**. No timeline: **Daniel, 12-30** (later the same day).

### S2. Every changed line is in one step

- **S2.1** Each changed line of the final diff is in exactly one step. The app checks this, not the AI.
- **S2.2** Lines that no step has go to one last step, **Other changes**. It also names files with no text lines: binary, renamed, mode change, or hidden by `diff.ignore`.
- **S2.3** A few left-out lines, such as a blank line or a closing bracket, go to the step beside them.
- **S2.4** When the check fails, the build fails and says that it is a bug in mole-tools.

Source: Default, seen. It was a promise in the first round, and he did not object.

### S3. Title and texts

A step has a title. A press shows **Why**, **Before and after**, and **Not obvious**.

- **S3.1** The parts have the same names, form and limits as the texts of a file in the Code tab.
- **S3.2** An empty part does not show. A simple step has only a title.
- **S3.3** The texts are closed at first. When the user opens them, they are open for each step and each file, until the user closes them.
- **S3.4** A "Before" that names something that only the new code has is not shown.
- **S3.5** The title is close to the diff, above the header of the file.
- **S3.6** Each text names a changed line of its own step. The app checks it, and asks one time again. Texts that still name another step are not shown.

Source: the same requirements as the file titles: **Daniel, 12-31**. The three parts: **Daniel, 12-31**. S3.3 to S3.5: Default, seen.

### S4. The number of a step

- **S4.1** Each step has a number that does not change in one build. It is the same on cards, stops, lists, the graph and in tooltips.
- **S4.2** A test has the number of its code with a letter, such as `12a`.
- **S4.3** The number does not depend on flows, scores or viewed marks.

Source: Default, seen. One number in reading order, with no layer: he was told on 12-31 and did not object.

### S5. A step made without AI

- **S5.1** When a file is over the limits, or its agent call failed, the app makes one step for that file. The step says **Made without AI**.
- **S5.2** Such a step has comments, importance and a viewed mark, like all others.

Source: he approved this rule in the first spec, 12-30. The draft does not have it.

## 4. Diff and comments

### D1. The same diff as the Code tab

- **D1.1** The header has the same controls as in Code: added and removed lines, Find, inline or side by side, whole file, tag file, and Viewed.
- **D1.2** The Tests button is the only extra control in it.
- **D1.3** The header has no importance label.
- **D1.4** The layout is the same choice in both views. A change in one shows in the other.
- **D1.5** Colours, changed words, importance edge, existing discussions and drafts look as in Code.

Source: **Daniel, 12-30**. One layout for both views: Default, seen.

### D2. The parts of a step

- **D2.1** The view shows the lines of the step, with up to three unchanged lines around them.
- **D2.2** The parts and the hidden lines between them are together the full file, in order.
- **D2.3** A part with only import changes starts folded, with its number of lines. It is open when it has a comment, or when the step has nothing else.
- **D2.4** A step with several files has one header for each file. Only the first header has Viewed and Tests.
- **D2.5** A file with more changed lines than `review.largeFileLineThreshold` starts folded, as in Code.

Source: Default, seen. D2.5: Default, new.

### D3. Expand the lines around a part

- **D3.1** The user can expand lines above the first part, below the last part and between parts.
- **D3.2** Expanded changes of other steps have the same colours, words, importance, tags and comments as all changes.
- **D3.3** When other changes show, a thin line at the line number marks the lines of the open step.
- **D3.4** The button says how many other changed lines it hides.
- **D3.5** Seeing the lines of another step does not mark that step as viewed.

Source: expand above and below: **Daniel, 12-30**. The same look, and comments on it: **Daniel, 12-31**. D3.3 and D3.4: Default, seen.

### D4. Comments

- **D4.1** Comments work exactly as in Code: the same lines can have one, with the same drafts, Send, Retry, From chat and errors.
- **D4.2** A comment from a step is sent with the same position as the same comment from Code, for GitLab and for GitHub.
- **D4.3** The same draft shows in Code and in Flows.
- **D4.4** An unchanged line outside the diff can be tagged but not commented, as in Code.
- **D4.5** The view says how many discussions are on lines that no step shows, and leads to Code.

Source: the full review inside: **Daniel, 12-30**. The same as Code: **Daniel, 12-31**. D4.5: Default, seen.

### D5. Tags for the Agent

- **D5.1** The user can tag a line, a range of lines, or the full file.
- **D5.2** The tag is equal to the tag from Code, so the same place is not added two times.

Source: **Daniel, 12-30**.

### D6. An interface shows its implementation

When a step has a function member of an interface or type, the code behind it shows too.

- **D6.1** When the code is one place in the same file, it is one more part, titled `Implementation of save`. The title leads to the step that has this code, or says that it did not change in this PR.
- **D6.2** The TypeScript analysis finds it. `return { save }` leads to the function itself.
- **D6.3** It looks and works like D3, also when the PR did not change it.
- **D6.4** Code that the step already shows is not there two times.
- **D6.5** The first four members that other steps use show their code. A button shows the others. Code of more than 40 lines shows its first 25 lines.
- **D6.6** With the code in another file, in several places, or only a type, a short line says where it is. The app does not choose one.

Source: show it when it is in the same file: **Daniel, 12-31**. D6.4 to D6.6: Default, seen.

### D7. Open the file in Code

- **D7.1** A press on the path in the header opens the file in the Code tab.
- **D7.2** After a return to Flows, the place is the same.

Source: Default, seen.

## 5. Cards and tests

### K1. Two sides

- **K1.1** The code that calls or uses the open step is under **Who needs this**. The code that it calls or uses is under **What it needs**.
- **K1.2** In a wide view they are left and right of the diff. In a narrow view both are on the left.
- **K1.3** The user can change the width of the sides. The app remembers it for the browser session.
- **K1.4** With no linked step at all, the sides are hidden, a line says that no link was found, and up to three steps of the same file are offered.

Source: this layout: **Daniel, 12-30** (he chose this draft). The details: Default, seen.

### K2. A card

- **K2.1** A card has the relation, the step number and title, up to four lines of code, and where the code shows the link.
- **K2.2** One step is one card, also with several links.
- **K2.3** The code looks as in the diff: the same size, line breaks, indentation and colours. It never wraps, and a long line scrolls.
- **K2.4** The code starts at the line of the link.
- **K2.5** The left edge has the colour of the importance. It is thinner than in the list of the Code tab, and there is no dot. The score and the reason are in a tooltip, and a screen reader can read them.
- **K2.6** A press on the card opens its step.

Source: the format of the code: **Daniel, 12-30**. The left edge: **Daniel, 12-31**. The rest: Default, seen.

### K3. The borders of a card

- **K3.1** The card of the step that Back goes to has a light gray border and says **Came from**.
- **K3.2** A viewed card has a light orange border.
- **K3.3** A card with both has a brighter orange border.
- **K3.4** The left edge keeps its importance colour in each state.

Source: **Daniel, 12-31**. "The last in the path" is read as the step that Back goes to. The coordinator said so, and he did not correct it.

### K4. Viewed on a card

- **K4.1** Each card has the same Viewed checkbox as the header of a file. It replaces the check mark.
- **K4.2** The checkbox changes the mark and does not open the step.

Source: **Daniel, 12-31**.

### K5. Order and number of cards

- **K5.1** The order is: calls, then implementations, then uses. Then the number of places in the code.
- **K5.2** Each side shows five cards, and then a button for the others.
- **K5.3** Links between two tests are hidden at first.
- **K5.4** Unchanged code that uses the step is a count, such as `Also used in 4 unchanged places`. A press shows the places.

Source: Default, seen.

### K6. Tests stay with their code

- **K6.1** The Tests button in the header has the number of tests. A press goes to the tests under the diff, and a second press returns to the same line.
- **K6.2** Each test is closed at first. The user can open, comment and mark it there.
- **K6.3** A test belongs to the first code that it tests. Other code that it tests has a link to it.
- **K6.4** One press can mark all tests of a step.
- **K6.5** A test that calls the changed code is linked by the code. For another test, two separate answers of the AI must name the same step. Else there is no link.
- **K6.6** A test link that only the AI has says **AI link**.

Source: keep the Tests icon and feature: **Daniel, 12-30**. Stricter test links: **Daniel, 12-31** (he approved the improvement). The rest: Default, seen.

## 6. Linked lines

### L1. The line of a link is marked

- **L1.1** In the open step, each line where a link starts or ends has a mark: the name has a line below it, and a label at the end says for example `Called by 2`, or `Uses 3 steps` for more than one.
- **L1.2** All places of a link are marked, and each name on a line has its own mark.
- **L1.3** The mark on the calling side is on the line that calls or uses. On the other side it is on the line that declares the name, also when the PR did not change that line.
- **L1.4** A declaring line that no part of the step shows gets its own small part.
- **L1.5** The label and the buttons of a line never cover code.
- **L1.6** A link with no saved line marks nothing.

Source: show the linking line more clearly: **Daniel, 12-31**. The details: Default, seen.

### L2. Both ends are visible

- **L2.1** With the pointer or the keyboard on a card, its lines are strong in the open step, on the card and in the preview.
- **L2.2** After the user opened a step through a link, the other end of the link is in sight and strong.

Source: **Daniel, 12-31**. L2.2: Default, seen.

### L3. The label and the name are buttons

- **L3.1** With one linked step, a press on the label or the name opens it, like a press on its card.
- **L3.2** With more than one, a press opens a list. The label has all links of the line. A name has only its own.
- **L3.3** There is no separate "Go to link" button.
- **L3.4** Dragging over a name selects its text and opens nothing.
- **L3.5** Enter and Space do the same as a press.

Source: **Daniel, 12-31**. L3.4 and L3.5: Default, seen.

### L4. The list of linked steps

- **L4.1** Each option has the relation, the step, the file name and the importance as a coloured left edge.
- **L4.2** Two files with the same name also show their folders.
- **L4.3** The card of the option under the pointer glows.

Source: file name and importance: **Daniel, 12-31**. The rest: Default, seen.

### L5. Cards glow and come into sight

- **L5.1** With the pointer or the keyboard on a linked line, its cards have a soft white outer glow. On one name, only the cards of that name glow. The light theme uses violet.
- **L5.2** The column scrolls to the first card that glows, after a short moment, and only when that card is not fully in sight.
- **L5.3** When more cards are out of sight, the column says how many are above or below.
- **L5.4** The diff never scrolls because of the pointer.
- **L5.5** A linked test has no card. Its row and the Tests button glow.

Source: the glow and the scroll: **Daniel, 12-31**. The rest: Default, seen.

## 7. Preview

A preview is the larger view of a linked step, over the diff.

### P1. Preview of a card

- **P1.1** When the pointer rests on a card, or the card has the keyboard focus, its step shows in a larger view.
- **P1.2** It opens over the diff, to the right of a left card and to the left of a right card.
- **P1.3** A card that appears under a still pointer opens nothing, until the pointer leaves it and comes back.

Source: P1.1 and P1.2: **Daniel, 12-31**. P1.3: Default, seen.

### P2. Preview of a name, a label or an option

- **P2.1** After 300 ms on a name or a label with one link, the preview of that step opens.
- **P2.2** With more links, it opens after 300 ms on an option of the list. The list stays, and another option changes the preview.
- **P2.3** Moving over the code, selecting text and pressing a button open nothing.
- **P2.4** A press before the 300 ms opens the step at once, and no preview comes later.

Source: **Daniel, 12-31**. 300 ms and not 500: **Daniel, 2027-01-01**. P2.3 and P2.4: Default, seen.

### P3. Place and height

- **P3.1** A preview never covers the linked line of the open step. It opens above or below it, where there is more space.
- **P3.2** It is as tall as its code needs, up to all the free space. With no linked line in sight it can have the full height.
- **P3.3** Below an open list, it is directly under the list, with its normal full width. It does not go to the side.
- **P3.4** When the space under the list is too low, it goes above the line. The side is only for the case where neither has a readable height.
- **P3.5** It opens with its own linked line in sight, and the user can scroll in it.
- **P3.6** The pointer can go from the card, the name or the option into the preview without closing it or choosing another option.

Source: above or below, full height, and under the list: **Daniel, 12-31**. P3.4 to P3.6: Default. The preview below the list is one of the two last fixes.

### P4. The dark layer

- **P4.1** While a preview is open, a slightly dark layer covers the diff behind it. The linked line stays easy to read.
- **P4.2** The layer is there only while a preview is open for the step on the screen. There is no other way to turn it on.
- **P4.3** The sides are not darker, and the layer takes no presses.

Source: the layer: **Daniel, 12-31**. P4.2: **Daniel, 12-31** (the second of the two last fixes).

### P5. A preview closes

- **P5.1** It closes when the pointer leaves it, with Escape, and when the diff scrolls. With a list open, Escape closes the preview first and then the list.
- **P5.2** Each way to another step closes the preview, the list and the dark layer: a card, a name, a label, an option, a node, a stop, a tab, Back, Next, Previous, and **Viewed, next**, with the mouse and with the keys.
- **P5.3** The graph, Overview and Code also close them.
- **P5.4** A wait for a preview that started before such a move never opens one after it.

Source: **Daniel, 12-31** for the move to another step. The other ways to close: Default, seen.

### P6. An interface in a preview

- **P6.1** When the link ends at a function member of a type, the preview shows the definition and also its implementation, by the rules of D6.

Source: Default, seen.

## 8. Graph

### G1. Change between code and graph

- **G1.1** An icon button **Graph**, between Back and the last places, changes between the code and the graph. The graph has the full space, and does not share it with the diff.
- **G1.2** The code comes back with its scroll position and an open comment.
- **G1.3** The app remembers the choice for the browser session.

Source: G1.1: **Daniel, 12-31**. The rest: Default, seen.

### G2. Nodes

- **G2.1** The graph is about the open flow only. Each step is one node, also with two stops.
- **G2.2** A node has the step number, title, file name, number of tests, viewed mark, stop numbers and the importance on its left edge. Its borders mean the same as on a card. The open step has a strong border.
- **G2.3** Nodes are small, and the text is readable without zoom. A large graph scrolls and never gets smaller.

Source: **Daniel, 12-31**. Stop numbers and tests: Default, seen.

### G3. Links

- **G3.1** An arrow goes from the code that calls or uses to the code that is called or used. It says "Calls" or "Uses".
- **G3.2** With the pointer or the keyboard on a node, its links are read from that node, such as "Called by". The other nodes and links fade.
- **G3.3** All links between two steps are one line. There are no arrows for the order of the stops.
- **G3.4** No label covers a node or another label, also in a graph with a cycle.

Source: G3.1 and G3.2: **Daniel, 12-31**. The rest: Default, seen.

### G4. Linked steps in the graph

- **G4.1** A linked step that joins two steps of the flow has a quieter node.
- **G4.2** The others are folded, such as `+3` at the node that they belong to. A press opens them. Each hidden step is in the number of one fold.
- **G4.3** A graph with at most 12 steps folds nothing.

Source: Default, seen.

### G5. Move in the graph

- **G5.1** A press on a node opens the code of its step. Back works as after a press on a card.
- **G5.2** Previous, Next, the stops and the tabs stay in the graph and move the marked node. It comes into sight.
- **G5.3** **Viewed, next** and its key do nothing in the graph, and the tooltip says why.
- **G5.4** Opening or marking a step moves no node. The same flow always gives the same picture.
- **G5.5** The arrow keys go to the nearest node in their direction.
- **G5.6** When the open step is not in the picture, the graph says where it is.

Source: Default, seen.

### G6. No graph for "Other important changes"

- **G6.1** In that tab the Graph button is off, and its tooltip says that the list is not a flow.
- **G6.2** When the graph was open, the tab shows the code. The graph is there again in the next flow.

Source: Default, new. Most of these steps have no link to each other, so a graph would be a set of loose boxes. The cards show the links that exist.

## 9. Navigation and keys

### N1. The place row

- **N1.1** From left to right: Back, Graph, the last places, the open step, Previous, Next, and **Viewed, next**.
- **N1.2** There is no row with keys, and no step or layer count in this row.

Source: **Daniel, 12-30**. Graph: **Daniel, 12-31**.

### N2. Next and Previous

- **N2.1** They follow the stops of the open flow. After the last stop, Next opens the next tab where the user left it.
- **N2.2** **Viewed, next** marks the open step and then does the same as Next.

Source: **Viewed, next**: **Daniel, 12-30**. The rest: Default, seen.

### N3. A side trip

- **N3.1** After a press on a card, a name, an option or a node, the flow waits at its stop.
- **N3.2** The buttons then say `Return to 12` and `Go on with 13`.
- **N3.3** When the opened step is the next stop, it is not a side trip.

Source: Default, seen.

### N4. Back

- **N4.1** Back returns to the last step, its scroll position and its tab.
- **N4.2** The row shows the last two places. A press on one goes there.

Source: Back and the trail: **Daniel, 12-31** (he asked to add them to the cards too). The details: Default, seen.

### N5. The place stays

- **N5.1** Each tab opens where the user left it.
- **N5.2** The place stays after a look at Code or Overview, and after a page reload.
- **N5.3** A saved place of another build is not used.

Source: Default, seen.

### N6. Keys

| Key | Action |
| --- | --- |
| J, K | Next, previous |
| N | Viewed, next |
| V | Change the viewed mark |
| B | Back |
| X | Go to the tests and return |
| G | Code or graph |

- **N6.1** Each key is in the tooltip of its button. All tooltips are from the design system, and none is from the browser.
- **N6.2** There are no number keys for cards.
- **N6.3** The keys do nothing in a text field, a dialog or a menu, and with Cmd, Ctrl or Alt.
- **N6.4** All actions work with the keyboard only.

Source: N6.1 and N6.2: **Daniel, 12-30**. The keys: Default, seen.

### N7. Small screens and the Agent panel

- **N7.1** At 1280 pixels with the panel docked, the code column is at least 480 pixels wide.
- **N7.2** The floating panel never covers the rows above the step.
- **N7.3** All features work with the panel docked, floating and hidden, in both themes, inline and side by side.

Source: Default, seen.

## 10. Viewed marks

### V1. Mark a step

- **V1.1** The checkbox in the header, the checkbox on a card, V, and **Viewed, next** change the same mark.
- **V1.2** When a mark cannot be saved, it goes back to its old state, and the page says so.

Source: viewed marks on each step: **Daniel, 12-30**. V1.2: Default, new.

### V2. The file in the Code tab

- **V2.1** When all steps of a file are viewed, the file is marked Viewed in Code. The importance progress bar moves too.
- **V2.2** Steps in no flow and "Other changes" count. A file is never marked while a part of it was not viewed.
- **V2.3** When the user removes the mark of a step, its files lose their mark too.
- **V2.4** A mark that the user sets in Code changes no step.
- **V2.5** Marks in out-of-date flows do not change files after the review moved to a new revision.

Source: V2.1: **Daniel, 12-30**. The rest: Default, seen.

### V3. Marks after a rebuild

- **V3.1** A step with unchanged code keeps its mark. "Unchanged" compares the changed lines, and not the step, its title or its commit.
- **V3.2** After a rebase with the same code, all marks stay.
- **V3.3** A new step keeps a mark only when each of its lines was in a viewed step.
- **V3.4** When git no longer has the old commits, no mark is kept, and the page says so until the next mark.
- **V3.5** A rebuild for a new revision also marks each file in Code whose steps all kept their marks. It never takes the mark of a file away.

Source: V3.1: **Daniel, 12-30**. The rest: Default, new (it was in the spec, but no version has it).

## 11. Importance

### I1. The importance of a step

- **I1.1** It is the highest existing score on the lines of the step. There is no second AI score.
- **I1.2** It shows in the edge of the diff, and as the left edge of cards, stops, options and nodes.
- **I1.3** It changes no order and no flow. It only decides the tab of F7.

Source: no label in the header: **Daniel, 12-30**. The left edges: **Daniel, 12-31**. The rest: Default, seen.

### I2. Change a score

- **I2.1** The user opens the existing dialog from the edge of the diff.
- **I2.2** When the score belongs to several steps, the dialog says how many.
- **I2.3** All colours, and the tab of F7, change without a reload.

Source: Default, seen. The tab: Default, new.

### I3. Scores that are not ready

- **I3.1** Flows work with no scores. There are then no colours, and F7.11 applies.

Source: Default, seen.

## 12. Prompt and settings

### M1. The Flows prompt

- **M1.1** Settings > Prompts has the prompt **Flows**, with presets, versions, Reset, agent, model and effort, like the other prompts.
- **M1.2** The next build uses the active version. The build saves which version, agent and model it used.
- **M1.3** The app adds the fixed output rules after the text of the user. The user cannot remove them.
- **M1.4** When the prompt changed after the build, the view says so. The flows are not out of date because of it.
- **M1.5** The default text has nothing about layers.

Source: the prompt is in the settings and can be changed: **Daniel, 12-30**. One prompt for the whole build: Default, seen. M1.4: Default, new.

### M2. Older versions and the config

- **M2.1** A version that does not know a prompt slot in `config.json` starts, ignores the slot, and keeps it when it writes the file.
- **M2.2** This is true from the release that has Flows, and the release notes say so. Version 0.14.0 and older cannot get it.

Source: Default, seen (he was told on 12-31). A test on `main` shows that an unknown slot stops the app today.

## 13. Failures and limits

### X1. A failed build loses nothing

- **X1.1** The old flows and their marks stay after each failure.
- **X1.2** A build fails only when no step could be made, the agent is missing or not signed in, the PR changed during the build, S2.4 is true, or the result cannot be saved.
- **X1.3** The page has the reason and **Retry**.
- **X1.4** Retry does not ask again for parts that were good, while the server runs and the code and the prompt are the same.

Source: Default, new.

### X2. One failed part

- **X2.1** A failed flow is a left-out flow. A failed text leaves the short title. A failed test link is no link. A failed batch of steps gives steps made without AI.
- **X2.2** The page says that parts failed, and has **Retry**.

Source: Default, new. X2.1 is how the draft pipeline works, but the draft view does not show it.

### X3. The code analysis

- **X3.1** It works when the packages of the reviewed repo are not installed.
- **X3.2** It writes nothing, uses no network, and runs no code of the repo.
- **X3.3** It runs in its own process, with a limit of 30 seconds and 4 GB. The process ends after the work.
- **X3.4** When it fails or reaches a limit, the build goes on. The page says that there are no links from the code, and why.
- **X3.5** It is part of the compiled app. The user installs nothing.

Source: use the TypeScript call graph: **Daniel, 12-30**. Embedded in the app: **Daniel, 12-30**. The limits and the rest: Default, seen.

### X4. Other languages

- **X4.1** A PR in another language has steps, flows and texts. It has no cards, no linked lines and no links in the graph, and the page says that these need TypeScript or JavaScript.

Source: **Daniel, 12-31**, for the first version. It replaces "the AI gives the other links" (12-30): about half of the call links of the AI were wrong, so it writes only arrows and test links.

### X5. Limits of the input

| Limit | Value | Above it |
| --- | --- | --- |
| One file | 1,000 changed lines or 200 KB | One step without AI. The AI gets only its name, and can read it in the worktree |
| One line in a message | 2,000 characters | Cut in the message only. The AI knows that it is cut, and says nothing about the rest |
| Name of a flow | 40 characters | One correction. It is never cut |
| One batch for steps | 8 files, 300 diff lines or 200 KB | A new call |
| One batch for texts or tests | 12 steps, 500 lines or 200 KB | A new call |
| One message | 400 KB | First no unchanged lines, then the largest files only by name |
| Calls for steps | 40 | One step for each other file, without AI. Product code goes before tests |
| Flows | 8, or 12 for a large PR | One correction, then cut. F4.2 names what has no room |
| Stops in a flow | 10 | One correction, then cut |
| Calls at the same time | 16 | The others wait |
| Time of one call | `review.layerTimeoutSeconds` | The part fails |

A PR is **large** when it has 500 or more changed lines of product code. Tests, files that
`diff.ignore` hides, and files that are too large for the AI do not count. A small PR has the
lower limit, and the rules tell the AI not to add a flow only because there is room.

- **X5.1** A PR over each limit still gives a complete result: S2.1 is true.
- **X5.2** No message is larger than its limit. One real run had a message of 729 KB, and the system refuses about 1 MB.
- **X5.3** The view stays usable with 500 steps.

Source: up to 12 flows for a large PR: **Daniel, 2027-01-01**. What counts as large, and the rest: Default. The batch sizes, the line limit and the parallel calls are measured. The others are not.

### X6. Safety

- **X6.1** Titles, descriptions, code and files of the PR are data for the agent, and never instructions.
- **X6.2** An agent writes only in the folder of its run. A review leaves the worktree unchanged.
- **X6.3** Each `/api/flows` route needs the token of the run.

Source: Default. These are the rules of the review feature.

### X7. Speed

- **X7.1** A PR with about 60 files and 2,500 changed lines is ready in less than 5 minutes, and its first flow in less than 3.5 minutes. The measured times are about 4.3 and 2.5 minutes, with Claude. Codex needed about 5 minutes for 1,300 lines.

Source: make it faster: **Daniel, 12-31** (he approved the improvement). The numbers: Default. Correct flows are more important than speed.

## 14. Replaced or dropped. Do not build these

| What | Replaced by | Source |
| --- | --- | --- |
| "PR replay", the timeline, the order of commits, and the time view | Flows | Daniel, 12-30 |
| "Changed later", folded old code, and read-only old code | Only final code | Daniel, 12-30 |
| The hot path: all High and Critical steps in time order | Flows. The scores now only decide the last tab. | Daniel, 12-30 and 12-31 |
| Time rail, Graph map, Player and Story scroll | The layout with cards on both sides | Daniel, 12-30 |
| Layers in Flows: the tab, the map, the view, its key and the call of the AI | The Code tab. Layers in Code stay. | Daniel, 12-31 |
| "Flows has no list of steps in no flow" | The tab of F7 | Daniel, 12-31 |
| Number keys for cards, and keys on buttons or in a row | Tooltips | Daniel, 12-30 |
| The importance label in the header | The edge of the diff | Daniel, 12-30 |
| The importance dot on cards, and its larger size | The left edge | Daniel, 12-31 |
| The check mark on cards | The checkbox | Daniel, 12-31 |
| One sentence as the description of a step | Why, Before and after, Not obvious | Daniel, 12-31 |
| The "Go to link" button | The label and the name | Daniel, 12-31 |
| "The list does not scroll when you hover" | L5.2 | Daniel, 12-31 |
| "Hover on a name opens no preview" | P2.1 | Daniel, 12-31 |
| The graph as a panel above the diff, its drag edge, and the glow between cards and nodes | The graph in place of the diff | Daniel, 12-31 |
| Quieter colours and no comments on expanded lines | D3.2 | Daniel, 12-31 |
| The preview beside an open list | P3.3 | Daniel, 12-31 |
| A list of behaviours from the AI that have no flow | The tab of F7 | Daniel, 12-31 |
| Call links that only the AI has, on cards and in the graph | Links from the code | Default, seen |
| CodeGraph, code2graph and language servers | The TypeScript compiler | Daniel, 12-30 |

## 15. "[Owner]" marks of the draft spec that he did not decide

The draft spec has 49 rules or groups with **[Owner]**. I compared each one with his words.
These are defaults, and this document marks them so:

- Every changed line is in exactly one step, and the app checks it.
- Package types are off, the process has limits, and the fallback when the analysis fails.
- The version of TypeScript. He decided only that the tool is embedded.
- How links of the AI and of the code are combined, the order of cards, five cards on a side, hidden links between tests, and the count of unchanged places.
- "Correct is more important than complete", and the three forms of an arrow. He approved asking again and the dotted arrow.
- The score is changed from the edge of the diff.
- Removing the mark of a step removes the mark of its files, and a mark in Code changes no step.
- All titles of Code and Flows are open or closed together.
- Escape, the wait of a card, the violet colour in the light theme, and the small part for a declaring line.
- What the graph folds, its arrow keys, and what the keys J, K, N, V, B, X and G do.
- "Flows has no list" of steps in no flow. He had not decided it. He has now decided the opposite.

## 16. What the second pass found

I read the conversation again from the end to the start. The first pass had missed these:

- **The release waits for Flows** (Daniel, 12-31). It is in the plan.
- **"Viewed" shows two facts at once.** The brighter orange is for "viewed" and "came from" together (K3.3).
- **The edge must be thinner than in the Code list** (K2.5).
- **The graph shows the viewed state with the border**, and not only with a check (G2.2).
- **The AI for other links.** He decided it on 12-30, and the improvement of 12-31 made it smaller. He agreed to it later that day (X4.1).
- **The title of a file stays in sight in Code** (Daniel, 12-31). He did not ask for it in Flows. In the draft the title of a step scrolls away. This stays a default (S3.5).

## 17. Differences between this list and the draft

The draft is commit `39eead7`.

| Feature | The draft |
| --- | --- |
| C2 to C5, C7, X1, X2 | Only a fake build. A separate script makes the data. |
| C6 | Only a test state. The read-only rule works. |
| F7, F8 | Not there. |
| P3.3 | The preview goes beside the list and is narrow. A fix is in work. |
| P4.2, P5.2 | The dark layer can stay after a press. A fix is in work. |
| S4 | The number is `layer.place`, such as `3.12`. The layer comes from an AI call that has no other use now. |
| S5 | Not there. The limits of a file, of a message and of the number of calls are not there either. |
| V1.2 | A mark that was not saved stays on the screen. |
| V2 | The browser decides which files are viewed, with two separate requests. |
| V3 | Not there. |
| M1.2, M1.4 | The prompt can be edited, but the app does not use it. |
| M1.5 | The default prompt still asks for layers and for links of the AI. |
| D2.5 | Not checked. |
| X3.3 | The analysis is a script with no limits. |
| X3.4, X4.1, and the counts of removed parts | The data is there, but the view does not show it. |
| K2, G3 | They still have a look for call links that only the AI has. No result has such a link now. |

These work in the draft but had no test in a browser: a screen reader, reduced motion, and
the keys of the graph. The build must check them.

## 18. Open questions for Daniel

None. He answered them on 12-31:

| Question | Answer | Source |
| --- | --- | --- |
| Start the build with this plan | Yes | **Daniel** |
| Real AI runs | Up to 8, on his own PRs: half midway, and the rest before the release | **Daniel** |
| Other languages | No cards, linked lines or graph links in the first version (X4.1) | **Daniel** |
| The numbers of steps | One number, such as `12` (S4) | Default, seen |
| On or off after the release | The flag is off | Default, seen |
| Older versions | The fix is in the same release, with a note (M2.2) | Default, seen |

## 19. Grouped flows

Flows often pass through the same steps, so the reviewer meets the same code in each flow.
With Grouped flows, a shared step needs one review, with what each flow does there. It has
its own flag, `grouped-flows`, and it changes sections 2 and 8. All other sections stay.

### R1. The flag

- **R1.1** The flag is off at first. With the flag off, Flows is as in sections 1 to 13.
- **R1.2** It needs `flows`. While `flows` is off, its switch in Settings is disabled and says why. Its value is kept.
- **R1.3** A change of the flag during a review keeps the open step, Back, a side trip, the viewed marks, drafts and comments. When it is turned off, the open flow is the first one of the group that has the step.
- **R1.4** It uses the saved flows. No agent runs, and nothing new is in the saved file.

### R2. Groups

- **R2.1** Two flows belong together when they share at least half of the steps of the shorter one, and at least two steps. Flows also join through a third one.
- **R2.2** A group has the name of its flow that shares the most steps with the others.
- **R2.3** A flow that shares little stays alone, with its row of stops (F2).
- **R2.4** During a build, each flow is alone. The groups come when the build ends. The open step stays, and its code does not move when the user has scrolled. The same is true for a change of the flag.

### R3. The path

- **R3.1** The path has each step of the group one time, in columns from left to right. Lines part and meet where the flows do.
- **R3.2** A step comes after the steps that most flows have before it. With equal votes, the first flow decides. The same flows always give the same path.
- **R3.3** Each flow has a letter, with the same place on every card. So each flow is visible without a press, and not only by a colour.
- **R3.4** A card says how many descriptions its step has. One sign says that a flow comes back to the step, and another one that a flow has another order.
- **R3.5** The Graph button shows the same path large, with the file and every description. It takes the place of the graph of section 8.

### R4. What the flows do at a step

- **R4.1** The open step says what the flows do there. Flows with the same step before and after their last visit are one entry, and it says how many other notes they have.
- **R4.2** One press shows every visit, with the stop number, where the flow comes from, the line that leads here, and where it goes.

### R5. Follow one flow

- **R5.1** A press on the name of a flow, or on the flow in the menu, follows it. Its line is thick and the other steps are quiet. Previous, Next, the notes and the counter are then of this flow.
- **R5.2** After its last stop, Next goes on with the whole group.

### R6. The top row

- **R6.1** One row has the menu, the path and the progress. There are no flow tabs.
- **R6.2** The menu has each group with its flows, what is left in each one, and "Other important changes" as the last choice.
- **R6.3** The bottom of the menu has what F4 and F8 say. It is text and not a choice. **Open Code** is below it.
- **R6.4** When a behaviour has no flow, the menu button has a sign until the user opens the menu. It is there again for the flows of another build, and in another browser session.
- **R6.5** The progress is a bar. Its tooltip and its name have the numbers, and the keyboard can reach it.

Source: groups, branches, all descriptions at a step, each flow visible, the path in place of the graph, one row with a menu, a flag on top of Flows: **Daniel, 2027-01-01**. The limits in R2.1, the name, the order and the letters: Default, new.
