# Syllabus Passport

You take a course on exchange. Will it count when you get home?

Universities publish the rule: how similar the content must be, how many class hours, who has to agree and by when. Students still have to apply it to two syllabi themselves, often in two languages. Syllabus Passport does the counting and shows the source line behind every number.

**Try it:** https://bo-lee-programming.github.io/syllabus-passport/

![Result for one course pair](docs/screens/01_result.png)

## What you can do

- **Check a course.** Pick the home course, the course taken abroad and the written rule. Each teaching unit is marked covered, disputed or not covered.
- **Read the evidence.** Click a unit to see the lines from both syllabi, and overrule the match if you disagree.
- **Bring your own courses.** Paste two topic lists and type in your university's rule. The page suggests matching lines from shared words, and nothing counts until you confirm it.
- **Change the rule.** Three real documents are included. They differ on content overlap, class hours and prior approval.
- **Make it count.** Finds the smallest change that closes the gap, such as three units to confirm with the instructor.
- **Hand over a packet.** A printable statement in English and Chinese, plus a draft email. A reviewer view lets the instructor agree or doubt line by line.

## Run it

Needs Node 22 or later. There is nothing to install.

```
node pipeline/serve.mjs
```

Open http://localhost:4173. Tests: `npm test`.

## How it works

For the courses in the library, a language model matched the units ahead of time, in three separate runs with the order shuffled. Where the runs disagree, the unit is shown as disputed. Everything after that is plain code: counting, class-hour conversion and the rule checks. The page never calls a model, and nothing leaves the browser.

The three runs gave the same coverage class in 95 of 99 cells. That measures agreement between runs, not correctness; no instructor has checked the matches.

Lists you paste yourself never go through a model. Code compares the words in the headings (`site/engine/own.js`), so a topic with a different name has to be matched by hand.

## Limits

- The library has nine courses and five evaluated pairs. Your own syllabi are pasted as text; PDFs are not read.
- The pairings are examples, not real students' cases.
- The rule profiles are an unofficial reading. The instructor and the faculty decide.

## Sources and licences

Course text comes from MIT OpenCourseWare (CC BY-NC-SA 4.0), NTU OpenCourseWare (CC BY-NC-SA 3.0 TW) and NYCU OpenCourseWare (CC BY-NC-SA). Full credits are on the Method page. The rule documents are quoted from the public websites of Shanghai Jiao Tong University and Zhejiang University, which are not affiliated with this project.

Claude (Anthropic) was used to write code, transcribe the rule documents and run the unit matching. The quoted rule text was then checked by script against the saved sources.

The code is under the MIT licence (`LICENSE`). Course and rule text keeps the terms above.
