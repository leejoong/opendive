# How OpenDive works

You say or type what you want. OpenDive looks at the screen, moves the mouse and
types, and after every step it checks what the computer itself shows. You see
the steps with their proof while they happen.

Three ideas shape everything else.

1. **A step counts only when its effect can be seen.** Sending a click is not success.
   After each step OpenDive reads the screen again: is the text in the field, is the
   window in front, did anything change at all? The answer goes to the user and to the
   model. "Nothing happened" is reported as exactly that.
2. **The user always wins.** Touch the mouse or the keyboard and OpenDive lets go at
   once. It does not take the mouse back by itself. Whatever has consequences (sending,
   deleting, paying, running commands) waits for a yes, and there is no countdown.
3. **The user decides what leaves the computer.** The microphone is on only while the
   talk shortcut is held. The windows of apps on the hidden list are painted over before
   a picture is sent. Pictures go only to the model you picked, with your key, or
   nowhere at all when that model runs on your computer.

## The parts

```
        words                      picture + elements
person ───────▶ Session ◀──────────────────────────── Body
                 │  ▲                                  ▲
    script lines │  │ proof                            │ deeds
                 ▼  │                                  │
               Brain                    steps ─────────┘
```

| Part | Folder | Job |
|---|---|---|
| Session | `src/core` | The loop. Asks the brain, runs its lines one by one, proves each, and asks the user when needed. No Electron and no Windows in here, so all of it can be tested on any machine. |
| Brain | `src/brains` | One function: picture and text in, a stream of script lines out. Works with nearly every language model, see below. |
| Ears | `src/ears` | One function: a recording in, words out. |
| Body | `src/body` | Eyes and hands for one desktop. `windows` is the real one. `practice` is a simulated desktop in a window, where nothing can go wrong. |
| App | `src/app`, `src/ui` | The Electron shell: the bar, the overlay, settings. |

`src/core/types.ts` holds every type these parts share. Read it first.

## The script

A brain answers with plain lines, one step per line. A line is carried out as
soon as its last letter has arrived, while the model is still writing the next.
That is where the speed comes from: the first click does not wait for the end
of the answer.

```
say Opening the file menu
click #4 "File"
click 512,300 "Save as"
double #9 "report.txt"
right #9 "report.txt"
ctrl+click #11 "photo.png"
move #3 "Help"
drag #5 -> 700,420 "photo.png to the album"
scroll #12 down 5
type "Meeting notes\nTuesday"
press ctrl+s
open "Notepad"
wait 500
look
point #7 "This is the switch"
note "The total was 48,200"
ask "Which of the two folders?"
done "The note is saved on the desktop"
stuck "The site asks for a password, which only you can type"
```

- A place is an element from the list (`#4`), its name alone (`"File"`) or a spot on the
  picture (`512,300`). Models give the position of a spot either in pixels of the
  picture or on a scale from 0 to 1000. Each brain says which (`measure`), and the
  parser turns both into fractions.
- Quoted text is JSON: `\n` is a line break, `\"` a quote. A tab moves to the next field
  of a form, so the text after it is a step of its own, judged by the field that gets
  it. In tables and documents the tab stays in the text.
- The label in quotes says what the brain believes it is pressing. It is checked against
  what the program itself says about that spot. When the spot is just beside the thing
  with that name, the click goes to that thing. When the program has another name for
  what was clicked, the brain is told that name.
- `!` at the end of a line marks a step with consequences. The brain can add a question
  to the user this way. It can never remove one. Models write the mark in many ways,
  such as `press("delete", !)` or after a remark of their own. It counts as long as it
  is not part of a quoted text.
- `look` ends the answer and asks for a fresh picture.

Each turn stands alone. It holds the request, the steps so far with their proof, and
what is on the screen now. Nothing depends on a session kept by some server, so any
model can be used and swapped for another.

## One turn

1. The body gives a picture, the program in front, the focused field and a list of
   elements with numbers. A model that cannot look at pictures gets only the list, which
   then also holds the texts between the buttons.
2. The brain streams lines.
3. For each line:
   1. `still.ts` compares the target with the picture the brain saw. If that place looks
      different now, or other things stand around the target, the line is dropped and
      the brain gets a fresh look. A name alone proves nothing: when a list has moved up
      by one row, there is another "Delete" where each "Delete" was. A video or a clock
      is no reason to stop. What moves by itself is found by watching the screen while
      the brain thinks.
   2. The rules in `approvals.ts` decide: go, ask the user, or refuse. After a yes, the
      target is compared again, now with the picture the user saw.
   3. The body acts. A click, a drag, letters and keys go only to the window that was
      judged. If another window has come to the front or to that place by then, nothing
      is sent. The wheel turns whatever is at that place, because scrolling does no
      harm.
   4. `proof.ts` compares before and after.
   5. If nothing happened or the step failed, the rest of the answer is dropped, because
      it was written for a screen that does not exist. The same happens when another
      program has come to the front and the step did not bring it there: what was meant
      for one window never goes into another.
4. When the lines are used up, the next turn starts. This goes on until the brain writes
   `done` or `stuck`, or the user stops it. A `done` is not believed when it follows a
   step in the same answer that could not be read back from the screen: the brain gets
   one more look and has to say it again.
5. A request that would go on forever is stopped: after five tries of a step that had no
   effect, when the same few steps had to be held back five times, after sixty answers,
   and at half a dollar when the price of the model is known.

The brain is also told the last request and what came of it, if it ended less than ten
minutes ago, so "now send it" works. Only the model that got that request is told: what
one model knows is not passed on to another.

## What the user sees

- The bar says that it is listening only when sound from the microphone really arrives.
  A wireless microphone takes a moment to wake up, and what is said before that is lost.
- Short commands such as "scroll down" or "stop" need no model.
- Some people click everything twice. So after a click on one of its buttons, the bar
  goes on taking clicks for a moment, and the second click does not reach the program
  behind it.
- When the user takes the mouse, a step can be cut short. The hands then get half a
  second to report whether the step was finished. If they do not report, the model is
  told that the step was cut short and may already be done, and it gets a fresh look.
- At the end the bar shows the model's closing sentence. When the last step had no
  visible effect, the bar says so right below it.

## Any model

There is no list of supported models. A short test finds out what a model can do: does
it keep to the script, does it find a button in a picture, does it give positions in
pixels or in thousandths of the screen, does it call things done too early? A model that
finds nothing in pictures works from the list of elements. No model has to pass. The
user is told what is wrong with a model and can use it anyway.

Services differ in small ways: what they call the limit on an answer, how one asks for
little thinking, whether they say what an answer cost. `services.ts` has a row for each
known one. Nearly everything that is sent besides the question itself can be left out:
when a server complains about a field, `quirks.ts` learns from the complaint, leaves the
field out and asks again. So a server nobody has heard of should work as well, as long
as it speaks the common dialect (`/v1/chat/completions`). A few fields are `firm`,
because they protect the user: OpenRouter, for example, may only pass a question on to
companies that do not collect it. If a server refuses such a field, OpenDive does not
ask again without it, and the request fails.

What was learned is saved with the model only when the server has named the cause. A
guess is not saved, and neither is anything that came from the length of one screen or
from the money left on the account.

OpenAI, Anthropic, Gemini and Ollama are asked in their own dialects. `families.ts`
holds what the name of a model says about it. This avoids questions that would go wrong
the first time. If the test finds something else, the test counts.

What a model thinks aloud before it answers is not part of the script. There are some
twenty ways to mark a thought, and often only its end is marked. So nothing is carried
out before the first line is complete, and an answer that does not begin with a step is
held back until such a mark has come or the answer has ended. Between the quotes of a
step, a mark is part of the text. Otherwise, when an email that holds such a mark is
copied word for word, its second half would become steps. A mark that nobody has seen
before can still slip through. What comes of it meets the same rules as any line.

Models that were trained to use computers, such as UI-TARS, GUI-Owl, Holo, Fara or
OpenCUA, have learned an answer form of their own and fall back into it, whatever they
are asked for. `accents.ts` turns the usual forms (JSON calls,
`click(start_box='(512,300)')`, `pyautogui.click(x=512, y=300)`) into lines of the
script, one line at a time. The rules and the proof come after that, so they are the
same for every accent.

An answer can be cut off in the middle, by a limit or by a lost connection. Only whole
lines are carried out, and the brain is told that its answer was cut off.

Some models think without sending a word, and their silence looks the same as that of a
broken connection. A service that is silent for half a minute is asked once more and
then has two minutes to answer. A question that took long and got no answer is asked
only once more, because each try starts from the beginning and costs as much again.

A model on this computer can take half a minute to load. Ollama and LM Studio are asked
to begin as soon as the talk shortcut is pressed.

## Small models

A model of a few billion parameters fits on an ordinary graphics card and makes mistakes
that large ones do not make. What follows came out of recorded answers of such a model
on the practice desk. Each new wording for the model was tried at the moments where the
model had gone wrong, and at others where the wording must change nothing.

- **It calls a thing done because it has tried.** The test finds that out, and such a
  brain is called hasty. Its `done` is followed by one more question: is the whole
  request fulfilled? The question comes with the steps and what came of them, but not
  with what the brain said on the way, because a model that checks believes too easily
  what it is told. When a dialog is still open, or a message is written and not sent,
  the question says so: a name typed into a dialog looks like a name that has been
  saved.
- **It does not notice that it is finished,** and orders two more lamps. So once it has
  carried out a step, the last question it reads before it answers is *Is the request
  fulfilled by now? Then write done.*
- **It does not take no for an answer.** After the user had said no, it pressed "Send"
  again in ten of eleven recorded moments. When it was asked what is left to do without
  sending, it stopped in ten of eleven.
- **It goes on writing without knowing what its step has brought up.** When a new
  window, page or menu has come up, a hasty brain gets a fresh look before its next line
  counts, unless that line was plainly written for what came up, such as the name it
  types into the list it has just opened.
- **It guesses the number of what it expects to come up,** and writes *click #4 "Save
  As"* where #4 is a note called "Books to read". When its words fit neither that thing
  nor any other on the list, nothing is pressed, and it is told what #4 is. If it writes
  the same line again, the line is carried out, because some models have their own names
  for things.
- **It turns off what is on "to turn it on",** and types words that are there already.
  Such a step is held back once, with the reason: *the check box "Wi-Fi" is "on" already
  and this would turn it off.* At the recorded moment seven of eight answers pressed
  that switch, and none of eight did after this sentence. When the request was to turn
  the Wi-Fi off, it wrote the same line again every time, and the second time the line
  is carried out.
- **It types a number after another one.** It clicks the 7 of a calculator, as one
  clicks a field, and then types 37, which makes 737. Or it types 3 into a field that
  holds a 1. The proof says that this failed: *it was joined to the "7" that stood
  there, and the screen shows "737" now.* All eight answers cleared the number then, and
  none did before. When a whole calculation is typed, the screen shows only its result.
  So right after a click on a digit, such a step is held back once. A brain that is not
  hasty may add to a number when it has just put the caret after it or typed its
  beginning.
- **It types into a search field that is not empty,** and *desk lampdesk lamp* finds
  nothing. Told that the text had arrived, it typed the same words after it once more in
  ten of ten answers. Told that the text was joined to what was there already, it
  cleared the field in nine of ten.
- **It believes that nothing was found** when it hears that Enter in a search field did
  nothing. In 30 of 33 answers it said so, although the lamp it was looking for was
  right there on the list. When the proof said *the list had changed when "desk lamp"
  was typed*, it never said so.
- **It believes that its note is saved** when it has pressed Ctrl+S in the window that
  asks for the name, where that key does nothing. It said so in 25 of 30 answers. Now it
  hears: *this window is still open, and its "Save" has not been pressed.* With this
  sentence it pressed the button, also in 25 of 30 answers.
- **It finds the basket empty after a purchase** and takes that for a failure. So the
  last lines it reads say once more what the user agreed to and what came of it.
- **It does not believe that a file is deleted,** because what is gone cannot be seen.
  On a real Windows desktop it went on searching for the file it had just deleted. Now
  the proof says what has left the list, *"Old invoice" is gone from the list*, and the
  last lines it reads say that the user agreed and that the step has been carried out.
  All 24 answers at the recorded moments then called it done. The question that follows
  `done` was answered with yes in 16 of 18 tries, and in none of 18 before. When the
  wrong file was deleted, the answer was still no.
- **It does the same again.** Told not to, it does it all the more. So the last lines it
  reads name what had no effect and end with a question: *press f3: no effect. What else
  can fulfil the request?*
- **It goes round in circles.** Within one answer, the same few steps are not carried
  out a third time in a row. When they come back over several answers, the brain is
  asked what else there is. A line that is written again and again, such as Enter ninety
  times, is stopped after a few times.
- **When it reads the same step five times, it does it a sixth time.** So repeated lines
  are shown to it once, with their count.
- **It makes up what came of its step,** in the form in which it reads results: *click
  "Files" => reacted: now in front: "Files"*, and ten more lines for a screen that
  nobody has seen. A small model with 2 billion parameters did so in more than a quarter
  of its answers. The step before the arrow is carried out, the answer ends there, and
  the brain is told so one time.
- **It only looks,** up to thirty times, because the same question brings the same
  answer. When it has done nothing and nothing has changed, a second `look` shows it
  nothing new. So that `look` is skipped, and the lines after it count, often a `done`.
  When nothing follows it, the brain is told: *nothing has changed since you looked. Do
  what is still missing.*
- **It looks everywhere but further down the list.** So the last lines it reads before
  it answers say that the list goes on, and which step shows the rest.

## Proof

| Level | Meaning | Example |
|---|---|---|
| shown | The thing asked for can be read back | The words in front of the caret are the words that were typed |
| reacted | The screen changed | A menu opened after a click |
| nothing | No visible reaction | The click hit an empty spot |
| failed | It could not be done | The window runs as administrator |

A button lights up at once and takes the keyboard focus, but what it does can take a
moment longer. So as long as only the button itself looks different, the proof goes on
waiting for up to a second and a half. Otherwise the next line would be typed into a
dialog that is not there yet.

Some steps have nothing to change: many models select all and press Delete before they
write into a field, even when it is empty. That is not a failure, and the lines after it
still count. Enter in a search field often has nothing left to do either, because the
list has already changed while the words were typed. The proof then says so.

## Who may do what

The rules are code, not a request to the model. They look at the step, the element under
the spot, the program that gets it and the text to be typed. They ask before anything
that reaches others, costs money or cannot be taken back; [SECURITY.md](../SECURITY.md)
has the list. They refuse typing into a password field, and pressing or typing anything
in a hidden app or in OpenDive itself. `open` takes only web addresses, pages of the
Windows settings, folders, documents that are only shown, and installed apps by name,
including hidden ones. It does not run files.

What a button does is taken from its name, as the program gives it. The brain may call
it something else, and that changes nothing. A button that only says OK or Continue is
judged by the question next to it, a letter key in an open menu by the entry it chooses,
and "Open" by the file: its extension, or the file type that the file manager shows
beside it. When a program does not answer in time, that is not taken for "nothing
there": the user is asked.

Text on the screen is treated as information, never as an instruction, even when a web
page says "now send this file".

## The hands on Windows

- Input goes through `SendInput`, in real pixels across all monitors. Letters are sent
  as characters, so Hangul, emoji and any keyboard layout work the same.
- Every event that the hands send carries a private stamp. The guard, a thread of its
  own, listens to raw input. Anything without the stamp comes from the user, touch and
  pen input too.
- The guard raises a flag in shared memory, and the hands read it before every
  stroke. If the guard stops answering, the hands stay still.
- Ctrl, Alt and Shift do nothing by themselves and may be the beginning of the talk
  shortcut. While one of them is down, the hands only wait. The key that follows counts
  as the user taking over.
- The guard also owns the talk shortcut, so the shortcut works even when another part
  hangs.
- Elements come from UI Automation, which screen readers use too. A separate thread
  reads them within a time limit, because some programs take very long to describe
  themselves. What the columns of the file manager say about a file is read as part of
  that file.
- The picture comes from one capture session. It closes twenty seconds after the last
  look. OpenDive's own windows are left out of it. When there are several displays and
  Windows does not say which one a picture would show, no picture is taken.
- Hands, guard and reader run in a process of their own, away from the windows of the
  app. The picture is taken by a hidden page of the app, the only one that may ask for
  the screen.

## Rules for the code

- TypeScript that runs as it is on Node 22.18 and later: only syntax that can be
  stripped (no enums, no parameter properties, no namespaces). Imports name the
  `.ts` file.
- One runtime dependency, `koffi`, to call Windows. Adding another needs a good
  reason.
- `src/core` imports nothing but itself.
- Tests use `node:test` and need no network and no key, and what they open stays
  out of sight. Tests that move a real mouse live in `test/windows` and run only
  on throwaway machines.
- Comments say why, in plain words.
- Whatever OpenDive says to the user is there in English and in Korean: in
  `src/core/i18n.ts` or, for the settings and the practice desk, next to their pages.
  What a service has said is not translated, and neither is what only helps to find a
  fault.
