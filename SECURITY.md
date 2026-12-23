# Security

OpenDive moves your mouse, types on your keyboard and shows your screen to a
language model. This page says what protects you, what does not, and where to
report a hole.

## Reporting a hole

Please do not open a public issue for it. Use **Report a vulnerability** under the
Security tab of this repository. What helps most is the shortest way to make it
happen. Fixes go into the newest release only.

## What protects you

**The rules are code.** Before every step OpenDive looks at what is about to be
pressed or typed, and in which program. It asks you before it sends, deletes,
pays, publishes, installs, runs a command, changes accounts or permissions, or
opens an address you did not name that carries data. It waits as long as it takes,
and anything but a plain yes is a no. The model can add a question. It cannot
remove one, and neither can a web page.

**You always win.** Every movement OpenDive makes carries a private stamp. Input
without it is yours, and the hands stop before the next stroke. If the part that
watches for you stops answering, they stop as well.

**Some things it never does.** It does not type into password fields. It does not
touch apps on your hidden list, or itself. `open` starts an installed app by its
name, shows a web address, a folder or a document, and nothing else.

**Text on the screen is information.** The model is told so, and what is read from
the screen is handed over apart from what you said.

**Your keys** are locked by Windows for your account. They go in a header to the
service you chose, and never into an address, an error or a log. Redirects are not
followed, so no server can send them elsewhere.

**What leaves your computer:**

| What | To whom | When |
|---|---|---|
| Your request, a picture of one display or the list of its elements, the steps so far | the model you chose | on every turn of a task |
| A recording | the speech service you chose | when you let go of the talk shortcut |
| A made-up picture and a few questions | the model you are trying | when you press **Check and use** |

Nothing else does: no telemetry, no check for updates. Windows of hidden apps are
painted over before a picture leaves. The pages of OpenDive itself run in a
sandbox and cannot reach the network.

## What does not

- **A model can be fooled.** A web page or a mail can hold text that is written to
  mislead it. The rules above stop the steps they know. They do not stop a model
  that was talked into reading the wrong page or writing the wrong sentence into a
  document. Watch it when it works with things written by strangers.
- **The rules go by names.** A button that has no name, or a harmless one, and
  still sends something is only caught when the model itself marks the step. A
  password field that does not say it is one looks like any other field.
- **Hiding works by program.** A message of a hidden app that shows up as a
  notification, or in a browser tab, can be seen.
- **It acts with your rights.** Whatever you can do without being asked for a
  password, it can. Other programs running in your account can do what you can as
  well, and that includes unlocking what you have locked.
- **The service sees what it is sent.** How long it keeps that is in its terms, not
  in our hands. If that is not acceptable, use a model on your own computer.
