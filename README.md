# e2e-packages

[e2e](https://www.npmjs.com/package/e2e) のコミュニティパッケージ（reporter、tool、engine）を開発・公開するための pnpm モノレポです。パッケージは `packages/` 以下に置き、npm では `e2e-<name>` として公開します。

## 新しいパッケージを作る

```sh
pnpm new <name>
pnpm install
```

`templates/package/` を `packages/<name>/` にコピーし、npm 名を `e2e-<name>` にします。`<name>` は小文字の英数字とハイフンのみで、`e2e-` で始められません。

## チェック

```sh
pnpm check
```

lint、typecheck、build、test を順に実行します。CI も同じコマンドを実行します。

## changeset とリリース

変更したパッケージごとに changeset を追加します。

```sh
pnpm changeset
```

リリース時は、バージョンを上げてコミットし、公開します。

```sh
pnpm version-packages
git commit -am "chore: version packages"
pnpm release
```
