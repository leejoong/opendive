# Security

OpenDive moves your mouse, types on your keyboard and shows your screen to a
language model. This page says what protects you, what does not, and where to
report a hole.

## Reporting a hole

Please do not describe it in a public issue. Use **Report a vulnerability** under the
Security tab of this repository. If there is no such button, open an issue that only
asks for a private way to write. What helps most is the shortest way to make it
happen. Fixes go into the newest release only.

## What protects you

**The rules are code.** Before every step OpenDive looks at what is about to be
pressed or typed, and in which program. It asks you before it

- sends something or starts a call,
- deletes something, or closes what has not been saved,
- pays, orders or books, or calls something off,
- publishes something,
- installs a program, starts one from a file, or runs a command,
- changes an account, a permission or a security setting, or accepts terms,
- types what looks like a card number, an identity number or a secret key, or puts
  it into an address,
- opens an address that carries data and that you did not name.

It waits as long as it takes, and anything but a plain yes is a no. The model can
add a question. It cannot take away one that the name of a button calls for, and
neither can a web page.

**A yes counts for what you saw.** When something else stands at that place by the
time you have answered, or the keyboard has gone to another field, you are asked
again. When a program does not say in time what stands next to a button called OK,
you are asked as well. In the file manager and in mail programs, the question before
deleting says how many are chosen and names the first three, not only the one that was
meant. When the same thing would be sent or paid for once more, the question says that it
is the second time.

**A step belongs to one window.** When a chat or a call jumps in front at the last
moment, it gets neither the click nor a single letter of what was meant for another
window.

**You always win.** Every movement OpenDive makes carries a private stamp. What
comes without it is yours, whether from the mouse, the keyboard, a touch screen or
a pen, and the hands stop before the next stroke. `Ctrl`, `Alt` and `Shift` do nothing
by themselves, so OpenDive only holds still while one of them is down, and lets go
with the key that follows. If the part that watches for you stops answering, the hands
stop as well.

**Some things it never does.** It does not type into password fields, also not when
a text that fills in a form comes to one. It does not press or type anything in the
apps on your hidden list, or in itself. `open` starts an installed app by its name,
also a hidden one, and shows a web address, a page of the Windows settings, a folder or
a document of this computer. It does nothing else.

**Text on the screen is information.** The model is told so, and what is read from
the screen is handed over apart from what you said.

**Your keys** are locked by Windows for your account. They go in a header to the
service you chose, and never into an address, an error or a log. Redirects are not
followed, so no server can send them elsewhere. A key from an environment variable
goes to the usual address of its service, and to another one only after you have
pressed **Check and use** there.

**What leaves your computer:**

| What | To whom | When |
|---|---|---|
| Your request, the steps so far, a picture of one display and the list of what is in its front window. A model that cannot see gets the list alone | the model you chose | on every turn of a task |
| Your last request and what came of it | the same model, and no other | with what you ask for within the next ten minutes |
| A recording | the speech service you chose | when you let go of the talk shortcut |
| The question which models there are, with your key | the service open in the settings | when you choose it, give it a key or an address, click into the field for the model, or press **Check and use** |
| A made-up picture and a few questions | the model you are trying | when you press **Check and use** |
| The request to load the model | Ollama or LM Studio, if you use one of them | when you press the talk shortcut, open the typing field or press **Check and use** |

Nothing else does: no telemetry, no check for updates. Windows of hidden apps are
painted over before a picture leaves, and the model learns no more than the name of
the program. The pages of OpenDive itself run in a sandbox and cannot reach the
network.

## What does not

- **A model can be fooled.** A web page or a mail can hold text that is written to
  mislead it. The rules above stop the steps they know. They do not stop a model
  that was talked into reading the wrong page or writing the wrong sentence into a
  document. Watch it when it works with things written by strangers.
- **The rules go by names**, in English, Korean, Japanese, Chinese, Spanish, French
  and German. A button that has no name, or a harmless one, or one in another
  language, and still sends something is only caught when the model itself marks the
  step. A password field that does not say it is one looks like any other field. A
  program in the file manager is known by its ending, by the kind that stands beside
  it, or by a name like `Setup-x64`. Where Windows shows neither ending nor kind,
  `AnyDesk` looks like any other file.
- **The rules look at one step at a time.** A card number that the model types with four
  steps, one for each field, is not recognised, and neither is an identity number in two.
- **Some addresses open without a question:** a search on a well-known search engine, with
  the words it looks for, and an address of up to 70 letters with nothing behind a question
  mark. Both can carry a few words from your screen.
- **Documents are edited freely.** Rows, slides and comments go without a question,
  because `Ctrl+Z` brings them back.
- **Hiding works by program.** A message of a hidden app that shows up as a
  notification, or in a browser tab, can be seen. So can its button on the task bar,
  with what is written on it.
- **It acts with your rights.** Whatever you can do without being asked for a
  password, it can. Other programs running in your account can do what you can as
  well, and that includes unlocking what you have locked.
- **The service sees what it is sent.** How long it keeps that is in its terms, not
  in our hands. If that is not acceptable, use a model on your own computer.
- **A program on your computer can pass everything on.** Ollama does it for some
  models, and the settings say so. Of **Another server** they only say its address,
  even when it runs right here, because nobody can tell what it does.
