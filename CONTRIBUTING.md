# Contributing

Bug reports, ideas and pull requests are welcome. Larger changes work best as an issue first, so that the approach can be agreed on before any code is written.

## Working on the code

1. Install Node in the version from `.node-version`, then run `npm ci` and `npm run dev` ([docs/04-impl.md](docs/04-impl.md), Local development).
2. Follow the rules in [AGENTS.md](AGENTS.md) and [docs/01-devplan.md](docs/01-devplan.md): docs before code, English everywhere, commit messages as Conventional Commits.
3. Run `npm run check` before pushing; the UI tests with `npm run test:e2e` when you change the UI.

## Pull requests

The maintainer reviews a pull request and applies it as a patch to the main line of development, with you as co-author (`Co-authored-by`). It appears here with the next release, and the pull request is then closed with a reference to that release.

By contributing, you agree that your contribution is licensed under the [MIT license](LICENSE) of the project.
