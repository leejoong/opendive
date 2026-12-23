# Contributing

Thank you for looking in here. Reports of what went wrong are as welcome as code,
above all: which model, which program, which request, and what the line of knots
showed.

## Getting started

```
npm install
npm run practice     the practice desk, without a model
npm run check        types
npm test             everything that needs no screen, no network and no key
```

[docs/design.md](docs/design.md) explains the parts. `src/core/types.ts` holds the
words they share. Start with those two.

`npm run test:windows` moves the real mouse. Run it only on a machine you do not
need, or let the pull request do it: every push runs it on a fresh one.

## Adding a service

Most need nothing: choose **Another server** and type the address. To give one a
name and good defaults, add a row to
[`src/brains/services.ts`](src/brains/services.ts):

- `baseUrl`, `keyPage` and `variables` from the documentation of the service.
- `calm`: how it wants to be asked for little thinking. Speed depends on it.
- `models`: two or three that see and answer quickly, the quickest first, with
  their price.

Only write down what differs from the others. Then
`npm run bench -- --service=yours` tries it on the practice desk. Please put the
table it prints into the pull request.

## Adding a language

`src/core/i18n.ts` has every sentence of the bar, `src/ui/settings/words.ts` those
of the settings, `src/ui/practice/words.ts` those of the practice desk. TypeScript
tells what is missing. The words that make OpenDive ask first are in
`src/core/words.ts`, and there a missing one means a missing question, so take
care with them.

## What makes a good change

- It does one thing, with a test that fails without it.
- It needs no new dependency.
- It keeps the three promises of the README. A change that lets a step pass
  unseen, takes the mouse back from a person, or sends something somewhere new
  will not be merged, however useful it is.
- It reads like the code around it. The rules are at the end of the design
  document.

A hole in the security goes a different way: see [SECURITY.md](SECURITY.md).
