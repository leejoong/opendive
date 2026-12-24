# Security

OpenDive moves your mouse, types on your keyboard and shows your screen to a
language model. This page says what protects you, what does not, and where to
report a hole.

## Reporting a hole

Please do not describe it in a public issue. Use **Report a vulnerability** under the
Security tab of this repository. If there is no such button, open an issue that only
asks for a private way to write. What helps most is the shortest way to reproduce it.
Fixes go into the newest release only.

## What protects you

**The rules are code.** Before every step OpenDive looks at what is about to be
pressed or typed, and in which program. It asks you before it

- sends something or starts a call,
- deletes something, or closes a window whose title says that something is not saved,
- pays, orders, books or cancels something,
- publishes something,
- installs a program, starts one from a file, or runs a command,
- changes an account, a permission or a security setting, or accepts terms,
- types what looks like a card number, an identity number or a secret key, or puts
  it into an address,
- opens an address that carries data and that you did not name.

It waits as long as it takes, and anything but a plain yes is a no. The model can
add a question. It cannot take away one that the name of a button calls for, and
neither can a web page.

**A yes counts only for what you saw.** When something else is at that place by the time
you have answered, or the keyboard focus has moved to another field, you are asked
again. When a program does not say in time what stands next to a button called OK, you
are asked as well. In the file manager and in mail programs, the question before
deleting says how many files or emails are selected and names the first three, not only
the one that the model meant. When the same thing would be sent or paid for once more
within one request, the question says that it is the second time.

**A step belongs to one window.** When a chat or a call jumps in front at the last
moment, it gets neither the click nor a single letter of what was meant for another
window.

**You always win.** Every movement OpenDive makes carries a private stamp. What comes
without it is yours, whether from the mouse, the keyboard, a touch screen or a pen, and
the hands stop before the next stroke. `Ctrl`, `Alt` and `Shift` do nothing by
themselves, so OpenDive only holds still while one of them is down, and lets go with the
key that follows. If the part that watches for your input stops answering, the hands
stop as well.

**Some things it never does.** It does not type into password fields, not even when a
text that fills in several fields of a form reaches one. It does not press or type
anything in the apps on your hidden list, or in itself. `open` starts an installed app
by its name, including one on your hidden list, and shows a web address, a page of the
Windows settings, a folder or a document on this computer. `open` does nothing else.

**Text on the screen is information.** The model is told so, and it gets what is read
from the screen separately from what you said.

**Your keys** are encrypted by Windows, so that only your account can read them. They go
in a header to the service you chose, and never into an address, an error message or a
log. Redirects are not followed, so no server can send them elsewhere. A key from an
environment variable goes to the usual address of its service. It goes to another
address only after you have pressed **Check and use** with that address.

**What leaves your computer:**

| What | To whom | When |
|---|---|---|
| Your request and what you answer or add on the way, the steps so far, a picture of one display, and the title of its front window with the list of what is in it and the text at the caret. A model that cannot see gets no picture | the model you chose | on every turn of a task |
| Your last request and what came of it | the same model, and no other | with what you ask for within the next ten minutes |
| A recording | the speech service you chose | when you let go of the talk shortcut |
| A request for the list of models, with your key | the service chosen in the settings | when you choose it, give it a key or an address, click into the field for the model, or press **Check and use** |
| A made-up picture and a few questions | the model you are trying | when you press **Check and use** |
| The request to load the model | Ollama or LM Studio, if you use one of them | when you press the talk shortcut, open the typing field or press **Check and use** |

Nothing else leaves your computer: no telemetry, no check for updates. The windows of
hidden apps are painted over before a picture leaves, and the model learns no more than
the name of the program. The pages of OpenDive itself run in a sandbox and cannot reach
the network.

## What is not covered

- **A model can be fooled.** A web page or an email can hold text that is written to
  mislead it. The rules above stop the steps they know. They do not stop a model that
  was talked into reading the wrong page or writing the wrong sentence into a document.
  Watch it when it works with things written by strangers.
- **The rules go by names**, in English, Korean, Japanese, Chinese, Spanish, French and
  German. Switches and buttons that turn off a protection, such as the firewall or
  two-step sign-in, are known in English and Korean. A button that has no name, or a
  harmless one, or one in another language, and still sends something is only caught
  when the model itself marks the step. A password field that does not say it is one
  looks like any other field. A program in the file manager is recognised by its file
  extension, by the file type shown beside it, or by a name like `Setup-x64`. Where
  Windows shows neither the extension nor the type, `AnyDesk` looks like any other file.
- **The rules look at one step at a time.** A card number that the model types in four
  steps, one for each field, is not recognised, and neither is an identity number typed
  in two.
- **Files can be handed over without a question** when they are dropped onto a web page
  or an email, or chosen in the file window of a page, unless the model marks the step.
  Dropping one into a known chat program is asked about.
- **After an Enter in the middle of a text,** OpenDive asks the program where the caret
  is now. A program that does not answer at once gets the rest of the text, even if a
  password field has the caret by then.
- **Unsaved work is known by the title of the window.** Where the title does not show
  it, only the program itself can ask before it closes.
- **Some addresses open without a question:** a search on a well-known search engine,
  including the search words, and an address of up to 70 characters that has no question
  mark in it. Both can carry a few words from your screen.
- **Documents are edited freely.** Rows, slides and comments are deleted without a
  question, because `Ctrl+Z` brings them back.
- **Hiding works by program.** A message from a hidden app that shows up as a
  notification, or in a browser tab, can be seen. So can its button on the task bar,
  with what is written on it.
- **It acts with your rights.** Whatever you can do without being asked for a password,
  it can. Other programs that run in your account can also do what you can, and that
  includes reading the keys that OpenDive has saved.
- **The service sees what it is sent.** Its terms say how long it keeps that. We cannot
  change this. If that is not acceptable, use a model on your own computer.
- **A program that runs models on your computer can pass everything on.** Ollama does so
  for some models, and the settings say so. For **Another server** they show only the
  address, even when it runs on your computer, because OpenDive cannot tell what it
  does.
