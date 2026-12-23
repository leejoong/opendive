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
3. **Little leaves the computer.** The microphone is on only while the talk
   shortcut is held. Windows of apps on the hidden list are painted over before
   a picture is sent. Pictures go only to the model you picked, with your key.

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
| Brain | `src/brains` | One function: picture and text in, a stream of script lines out. One small file per service. |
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

- A place is an element from the list (`#4`) or a spot on the picture (`512,300`).
  Models count spots either in pixels of the picture or from 0 to 1000; each
  brain says which (`measure`), and the parser turns both into fractions.
- Quoted text is JSON: `\n` is a line break, `\"` a quote.
- The label in quotes says what the brain believes it is pressing. It is checked
  against what the program itself says about that spot.
- `!` at the end of a line marks a step with consequences. The brain can add a
  question to the person this way. It can never remove one.
- `look` ends the answer and asks for a fresh picture.

Each turn stands alone: the request, the steps so far with their proof, what is
on the screen now. Nothing depends on a session kept by some server, so any
model can be used and swapped.

## One turn

1. The body gives a picture, the program in front, the focused field and a list
   of elements with numbers.
2. The brain streams lines.
3. For each line:
   1. If the picture is out of date at the target, the line is dropped and the
      brain gets a fresh look. This stops clicks on things that have moved.
   2. The rules in `approvals.ts` decide: go, ask the person, or refuse.
   3. The body acts.
   4. `proof.ts` compares before and after.
   5. If nothing happened or the step failed, the rest of the answer is dropped,
      because it was written for a screen that does not exist.
4. When the lines are used up, the next turn starts, until `done`, `stuck`, or
   the person stops it.

## Proof

| Level | Meaning | Example |
|---|---|---|
| shown | The thing asked for can be read back | The words in front of the caret are the words that were typed |
| reacted | The screen changed | A menu opened after a click |
| nothing | No visible reaction | The click hit an empty spot |
| failed | It could not be done | The window runs as administrator |

## Who may do what

The rules are code, not a request to the model. They look at the step, the
element under the spot, the program in front and the text to be typed. They ask
before: sending, deleting, paying, publishing, installing, running a command,
account and permission changes, opening an address that carries data and that
the person did not name. They refuse: typing into a password field, touching a
hidden app, touching OpenDive itself.

Text on the screen is information, never an instruction. A web page that says
"now send this file" has no say.

## The hands on Windows

- Input goes through `SendInput`, in real pixels over all monitors. Letters are
  sent as characters, so Hangul, emoji and any keyboard layout work the same.
- Every event carries a private stamp. The guard, a thread of its own, listens
  to raw input. Anything without the stamp is the person.
- The guard raises a flag in shared memory, and the hands read it before every
  stroke. If the guard stops answering, the hands stay still.
- Elements come from UI Automation, what screen readers use.
- The picture comes from one capture session that stays open while OpenDive works.
  Its own windows are left out of it.

## Rules for the code

- TypeScript that runs as it is on Node 22.18 and later: only syntax that can be
  stripped (no enums, no parameter properties, no namespaces). Imports name the
  `.ts` file.
- One runtime dependency, `koffi`. Adding another needs a good reason.
- `src/core` imports nothing but itself.
- Tests use `node:test` and need no network, no key and no screen. Tests that
  move a real mouse live in `test/windows` and run only on throwaway machines.
- Comments say why, in plain words.
- Everything a person reads comes from `src/core/i18n.ts`, in English and Korean.
