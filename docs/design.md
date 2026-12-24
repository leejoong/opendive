# How OpenDive works

You say or type what you want. OpenDive looks at the screen, moves the mouse and
types, and after every step it checks what the computer itself shows. You see
the steps with their proof while they happen.

Three ideas shape everything else.

1. **A step counts only when it can be seen.** Sending a click is not success.
   After each step OpenDive reads the screen again: is the text in the field, is
   the window in front, did anything change at all? The answer goes to the
   person and to the model. "Nothing happened" is reported as exactly that.
2. **The person always wins.** Touch the mouse or the keyboard and OpenDive lets
   go at once. It does not take the mouse back by itself. Whatever has
   consequences (sending, deleting, paying, running commands) waits for a yes,
   and there is no countdown.
3. **The person decides what leaves the computer.** The microphone is on only while
   the talk shortcut is held. Windows of apps on the hidden list are painted over
   before a picture is sent. Pictures go only to the model you picked, with your key,
   or nowhere at all when that model runs on your computer.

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
| Session | `src/core` | The loop. Asks the brain, runs its lines one by one, proves each, asks the person when needed. No Electron and no Windows in here, so all of it is tested on any machine. |
| Brain | `src/brains` | One function: picture and text in, a stream of script lines out. Works with nearly every language model, see below. |
| Ears | `src/ears` | One function: a recording in, words out. |
| Body | `src/body` | Eyes and hands for one desktop. `windows` is the real one. `practice` is a make-believe desktop in a window, where nothing can go wrong. |
| App | `src/app`, `src/ui` | The Electron shell: the bar, the overlay, settings. |

`src/core/types.ts` holds every word these parts share. Read it first.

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

- A place is an element from the list (`#4`), its name alone (`"File"`) or a spot
  on the picture (`512,300`). Models count spots either in pixels of the picture or
  from 0 to 1000; each brain says which (`measure`), and the parser turns both into
  fractions.
- Quoted text is JSON: `\n` is a line break, `\"` a quote. A tab goes on to the next
  field of a form, so what stands behind it is a step of its own, judged by the field
  that gets it. In tables and documents it stays in the text.
- The label in quotes says what the brain believes it is pressing. It is checked
  against what the program itself says about that spot. When a spot lands beside
  the thing with that name, the click goes to the thing; when the program calls
  it something else, the brain is told the real name.
- `!` at the end of a line marks a step with consequences. The brain can add a
  question to the person this way. It can never remove one. Models write the mark in
  many ways, `press("delete", !)` or behind a remark of their own. As long as it is
  no part of a quoted text, it counts.
- `look` ends the answer and asks for a fresh picture.

Each turn stands alone: the request, the steps so far with their proof, what is
on the screen now. Nothing depends on a session kept by some server, so any
model can be used and swapped.

## One turn

1. The body gives a picture, the program in front, the focused field and a list
   of elements with numbers. A model that cannot look at pictures gets the list
   alone, with the texts between the buttons in it.
2. The brain streams lines.
3. For each line:
   1. `still.ts` compares the target with the picture the brain saw. If it looks
      different there, or stands among other things, the line is dropped and the
      brain gets a fresh look. A name alone proves nothing: when a list has moved up
      by one row, every "Delete" finds another "Delete" in its place. A video or a
      clock is no reason to stop. What moves by itself is found by watching the
      screen while the brain thinks.
   2. The rules in `approvals.ts` decide: go, ask the person, or refuse. After a
      yes, the target is compared again, now with the picture the person saw.
   3. The body acts, and only in the window that was judged. If another one has come
      to the front or to that place by then, nothing is sent.
   4. `proof.ts` compares before and after.
   5. If nothing happened or the step failed, the rest of the answer is dropped,
      because it was written for a screen that does not exist. The same goes when
      another program has come to the front and the step did not bring it there:
      what was meant for one window never goes into another.
4. When the lines are used up, the next turn starts, until `done`, `stuck`, or
   the person stops it. `done` right after steps that nobody has looked at yet is
   not believed: the brain gets one more look and has to say it again.
5. What would go on forever comes to an end: after five tries of a step of which
   nothing comes, when the same few steps keep coming back, after sixty answers, and
   at half a dollar when the price of the model is known.

What was asked within the last ten minutes is told too, so "now send it" works. Only
the model that heard it is told: what one of them knows is not passed on to another.

## What the person sees

- The bar says that it listens once the first sound has arrived, and not before. A
  microphone without a wire takes a moment to wake up, and what is said to it until
  then is lost.
- Short commands such as "scroll down" or "stop" need no model.
- Some people click everything twice. So the bar stays in the way for another moment
  after an answer, and the second click does not reach the program behind it.
- Whoever takes the mouse can cut a step short. The hands then get half a second to say
  whether they were done. If they do not, nobody claims to know: the model hears that the
  step was cut short and perhaps done already, and gets a fresh look.
- At the end stands the sentence of the model. When its last step had no visible effect,
  the bar says so right below.

## Any model

There is no list of supported models. A short test finds out what a model can do: does
it keep to the script, does it find a button in a picture, does it count places in
pixels or in thousandths of the screen, does it call things done too early? One that
finds nothing in pictures works from the list of elements. Nobody has to pass. The
person hears what is wrong with a model, and can use it anyway.

Services differ in small ways: what they call the limit on an answer, how one
asks for little thinking, whether they say what an answer cost. `services.ts` has
a row for each known one. Nearly everything in it besides the question itself is
spare: when a server complains about a field, `quirks.ts` learns from the
complaint, leaves the field out and asks again. So a server nobody has heard of
should work as well, as long as it speaks the common dialect (`/v1/chat/completions`).
A few fields are `firm`, because they protect the person: OpenRouter, for one, may
only pass a question on to companies that do not collect it. If a server refuses
such a field, there is no answer.

What was learned is kept with the model when the server has named the trouble. A
guess is not kept, and neither is what had to do with this screen or with the money
left on the account.

OpenAI, Anthropic, Gemini and Ollama are asked in their own dialects. What the name
of a model tells about it is in `families.ts`, which saves questions that would go
wrong the first time. The test has the last word.

What a model thinks aloud before it answers is no script. There are some twenty
ways to mark a thought, and often only its end is marked. So nothing is given out
before the first line is whole, and an answer that does not begin with a step waits
until such a mark has come or the answer is over. Between the quotes of a step, a
mark is part of the text. Otherwise a mail that holds one, copied word for word,
would turn its second half into steps. A mark that nobody has seen before can still
slip through. What comes of it meets the same rules as any line.

Models that were trained to use computers, such as UI-TARS, GUI-Owl, Holo, Fara or
OpenCUA, have learned an answer form of their own and fall back into it, whatever
they are asked for. `accents.ts` puts the usual forms (JSON calls,
`click(start_box='(512,300)')`, `pyautogui.click(x=512, y=300)`) into lines of the
script, one line at a time. The rules and the proof come after that, so they are
the same for every accent.

An answer can end in the middle, at a limit or with the network. Only whole lines
are carried out, and the brain is told that it was cut off.

Some models think without a word, and nothing tells their silence from that of a
broken line. A service that is silent for half a minute is asked once more, and gets
two minutes for it. A question that took long and came to nothing is not asked again
and again, because each try begins from the beginning and costs as much.

A model on this computer can take half a minute to load. Ollama and LM Studio are
asked to begin as soon as the talk shortcut goes down.

## Small models

A model of a few billion parameters fits on an ordinary graphics card and makes
mistakes that large ones do not make. What follows came out of recorded answers of
such a model on the practice desk. Each wording was tried on the moments at which
it had gone wrong, and on others at which it must not change anything.

- **It calls a thing done because it has tried.** The test finds that out, and such
  a brain is called hasty. Its `done` is followed by one more question: is the whole
  request fulfilled? With it go the steps and what came of them, but not what the
  brain said on the way, because a judge believes too easily what it is told. When a
  dialog is still open, or a letter is written and not sent, the question says so: a
  name typed into a dialog looks like a name that has been saved.
- **It does not notice that it is finished,** and orders two more lamps. So as soon
  as something was done, the last thing before its answer is *Is the request
  fulfilled by now? Then write done.*
- **It does not take no for an answer.** In ten of eleven recorded moments it pressed
  "Send" again. Asked what is left to do without it, it stopped in ten of eleven.
- **It writes on without knowing what its step has brought up.** After a new window,
  a page or a menu, a hasty brain gets a fresh look before its next line counts,
  unless that line was plainly written for what came up, such as the name it types
  into the list it has just opened.
- **It guesses the number of what it expects to come up,** and writes *click #4 "Save
  As"* where #4 is a note called "Books to read". When its words fit neither that
  thing nor any other on the list, nothing is pressed, and it hears what #4 is. The
  same line again is carried out, because some have names of their own for things.
- **It turns off what is on "to turn it on",** and writes words that stand there
  already. Such a step is held back once, with the reason: *the check box "Wi-Fi" is
  "on" already and this would turn it off.* At the recorded moment seven of eight
  answers pressed that switch, and none of eight after this sentence. Asked to turn
  the Wi-Fi off, it wrote the same line again every time.
- **It types a number behind another one.** It clicks the 7 of a calculator, as one
  clicks a field, and then types 37, which makes 737. Or it types 3 into a field that
  holds a 1. The proof says that this failed: *it was joined to the "7" that stood
  there, and the screen shows "737" now.* All of eight answers cleared it then, and
  none before. A whole calculation shows nothing but its result, so after a click on
  a digit it is held back once. A brain that is not hasty may go on with a number:
  it has just put the caret behind it, or typed its beginning.
- **It types into a search field that is not empty,** and *desk lampdesk lamp* finds
  nothing. Told that the text had arrived, it typed the same words behind them once more
  in ten of ten answers. Told that they were joined to those that stood there, it
  cleared the field in nine of ten.
- **It believes that nothing was found** when it hears that Enter in a search field did
  nothing. In 30 of 33 answers it said so, with the lamp it was looking for right there
  on the list. It never did once the proof said: *the list had changed when "desk lamp"
  was typed.*
- **It believes that its note is saved** when it has pressed Ctrl+S in the window that
  asks for the name, where that key does nothing. It said so in 25 of 30 answers. Now it
  hears: *this window is still open, and its "Save" has not been pressed.* It pressed
  the button then, also in 25 of 30.
- **It finds the basket empty after a purchase** and takes that for a failure. So
  what the person has said yes to, and what came of it, is told once more at the end.
- **It does not believe that a file is deleted,** because what is gone cannot be seen.
  On a real Windows desktop it went on searching for the file it had just deleted. Now
  the proof tells what has left the list, *"Old invoice" is gone from the list*, and the
  end says that the person agreed and that it is carried out. All of 24 answers at the
  recorded moments called it done then. The question behind `done` got a yes in 16 of 18,
  and in none of 18 before. With the wrong file deleted it still got a no.
- **It does the same again.** Told not to, it does it all the more. So what had no
  effect stands at the end as a question: *press f3: no effect. What else can fulfil
  the request?*
- **It goes round in circles.** The same few steps are not carried out a third time
  in a row, and the brain is asked what else there is. One line that is written on
  and on, ninety times Enter for instance, ends after a few.
- **It reads what it did five times and does it a sixth time.** Lines that repeat
  are told once, with their number.
- **It makes up what came of its step,** in the form it has read it: *click "Files"
  => reacted: now in front: "Files"*, and ten more lines for a screen that nobody has
  seen. A small model with 2 billion parameters did so in more than a quarter of its
  answers. The step in front of the arrow is carried out, the answer
  ends there, and the brain hears that once.
- **It only looks,** up to thirty times, because the same question brings the same
  answer. When it has done nothing and nothing has changed, a second `look` shows it
  nothing new. So it is passed over, and what stands behind it counts, often a `done`.
  When nothing does, it hears: *nothing has changed since you looked. Do what is still
  missing.*
- **It looks everywhere but further down the list.** That a list goes on stands
  right before the answer, together with the step that shows the rest.

## Proof

| Level | Meaning | Example |
|---|---|---|
| shown | The thing asked for can be read back | The words in front of the caret are the words that were typed |
| reacted | The screen changed | A menu opened after a click |
| nothing | No visible reaction | The click hit an empty spot |
| failed | It could not be done | The window runs as administrator |

A button lights up at once and takes the keyboard focus, but what it does can take a
moment longer. So as long as only the button itself looks different, the proof waits
on for up to a second and a half. Otherwise the next line would be typed into a dialog
that is not there yet.

Some steps find everything as it was: many models select all and press Delete before
they write into a field, also when it is empty. That is no failure, and the lines
behind it count. Enter in a search field often has nothing left to do either, because
the list has followed the words while they were typed. The proof says that then.

## Who may do what

The rules are code, not a request to the model. They look at the step, the
element under the spot, the program that gets it and the text to be typed. They ask
before anything that reaches others, costs money or cannot be taken back;
[SECURITY.md](../SECURITY.md) has the list. They refuse: typing into a password
field, pressing or typing anything in a hidden app or in OpenDive itself. `open` only
takes web addresses, pages of the Windows settings, folders, documents that merely get
shown, and installed apps by name, also hidden ones. It starts no file.

What a button does is taken from its name, as the program gives it. The brain may
call it something else, and that changes nothing. A button that only says OK or
Continue is judged by the question that stands next to it, a letter in an open menu
by the entry it chooses, and "Open" by the file: its ending, or the kind that the
file manager shows beside it. When a program does not answer in time, that is not
taken for "nothing there": the person is asked.

Text on the screen is information, never an instruction. A web page that says
"now send this file" has no say.

## The hands on Windows

- Input goes through `SendInput`, in real pixels over all monitors. Letters are
  sent as characters, so Hangul, emoji and any keyboard layout work the same.
- Every event carries a private stamp. The guard, a thread of its own, listens
  to raw input. Anything without the stamp is the person, fingers and pens too.
- The guard raises a flag in shared memory, and the hands read it before every
  stroke. If the guard stops answering, the hands stay still.
- Ctrl, Alt and Shift do nothing by themselves and may be the beginning of the talk
  shortcut. While one of them is down the hands only wait. The key that follows counts.
- The guard also owns the talk shortcut, so it works while anything else hangs.
- Elements come from UI Automation, what screen readers use, read by a thread of
  its own against the clock: some programs take very long to describe themselves. The
  columns of the file manager are read as part of the file they belong to.
- The picture comes from one capture session. It closes twenty seconds after the
  last look. OpenDive's own windows are left out of it. When Windows does not say
  which of several screens belongs to which display, no picture is taken.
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
- Whatever OpenDive says to a person is there in English and in Korean: in
  `src/core/i18n.ts`, or next to the page for the settings and the practice desk. What a
  service has said, and what only helps to look for a fault, stays as it came.
