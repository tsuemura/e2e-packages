# e2e-packages

A pnpm monorepo for developing and publishing community packages (reporters, tools, and engines) for [e2e](https://www.npmjs.com/package/e2e). Packages live under `packages/` and are published to npm as `e2e-<name>`.

[`examples/reception-kiosk`](examples/reception-kiosk) is a runnable demo of `e2e-arrange`: a check-in that takes about 30 taps through the UI and ends in one request.

## Create a package

```sh
pnpm new <name>
pnpm install
```

This copies `templates/package/` to `packages/<name>/` and sets the npm name to `e2e-<name>`. `<name>` may contain only lowercase letters, digits, and hyphens, and must not start with `e2e-`.

## Check

```sh
pnpm check
```

Runs lint, typecheck, build, and test in that order. CI runs the same command.

## Changesets and releases

Add a changeset for each package you change.

```sh
pnpm changeset
```

To release, bump the versions, commit, and publish.

```sh
pnpm version-packages
git commit -am "chore: version packages"
pnpm release
```
