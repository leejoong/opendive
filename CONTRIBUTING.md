# Contributing

Thank you for looking in here. Reports of what went wrong are as welcome as code,
above all: which model, which program, which request, and which marks the steps got
(●, ○, ┈ or ✕).

## Getting started

```
npm install
npm run practice     the practice desk, which needs no model
npm run check        types
npm test             everything that needs no real mouse, no network and no key
```

[docs/design.md](docs/design.md) explains the parts. `src/core/types.ts` holds the
words they share. Start with those two.

On Ubuntu 23.10 and later, Electron only starts when the helper for its sandbox
belongs to root:

```
npx install-electron
sudo chown root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

The tests open windows that nobody sees. On a Linux machine without a display, run
them with `xvfb-run -a npm test`.

`npm run test:windows` moves the real mouse, but only with `OPENDIVE_TEST_DESKTOP=yes`
in the environment. Without that it tests nothing. Run it only on a machine you do
not need, or let the pull request do it: every push runs it on a fresh one.

## Adding a service

Most need nothing: choose **Another server** and type the address. To give one a
name and good defaults, add a row to
[`src/brains/services.ts`](src/brains/services.ts):

- `baseUrl`, `keyPage` and `variables` from the documentation of the service.
- `calm`: how it wants to be asked for little thinking. Speed depends on it.
- `models`: two or three that see and answer quickly, the quickest first, with
  their price.

Only write down what differs from the others. Then put your key into the environment
variable you have named there, and `npm run bench -- --service=yours` tries the service
on the practice desk. Please put the table it prints into the pull request.

The runs behind the README and [docs/measurements.md](docs/measurements.md) are in
`docs/measurements.json`. After a change there, `node scripts/measurements.ts` draws the
charts and fills in the tables of the requests again. The numbers in the text, such as 42
of 48, are written by hand.

## Adding a language

Add it to `Language` in `src/core/types.ts`, and TypeScript tells what is missing:
`src/core/i18n.ts` has every sentence of the bar and `languageFor`, which picks the
language, `src/ui/settings/words.ts` those of the settings, `src/ui/practice/words.ts`
those of the practice desk. Two lists cannot tell that something is missing.
`src/core/instant.ts` has the words for yes, no and stop. `src/core/words.ts` has those
that make OpenDive ask first, and there a missing one means a missing question, so take
care with them.

The files, mails and prices of the practice desk stand in pairs of English and Korean in
`src/ui/practice/world.ts`. So do the forms of a date in `src/ui/practice/windows.ts` and
some answers in `src/bench/tasks.ts`. A third language gets the Korean ones there until it
has its own.

## What makes a good change

- It does one thing, with a test that fails without it.
- It needs no new dependency.
- It keeps what the README promises under [What you see](README.md#what-you-see). A change
  that lets a step pass unseen, leaves out a question before something that counts, takes
  the mouse back from a person, or sends something somewhere new will not be merged,
  however useful it is.
- It reads like the code around it. The rules are at the end of the design
  document.

A hole in the security goes a different way: see [SECURITY.md](SECURITY.md).
