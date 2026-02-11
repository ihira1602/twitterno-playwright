# twitterno-playwright
PlaywrightでTwitter/Xのアカウント `media` タイムラインをスクロールし、投稿画像を一括保存するCLIです。

動画(`mp4`)はこの版では対象外にしています。

## Features
- Chrome拡張なしで実行
- `@username` または `https://x.com/<username>` を入力して実行
- 自動スクロールで画像URLを収集
- 収集した画像をローカルに保存
- スクロール/収集/保存のデバッグログを詳細表示

## Requirements
- Node.js 20+

## Setup
```bash
npm install
npx playwright install chromium
```

## Optional: Login State Save
ログインが必要な投稿を取りたい場合は、先にstorage stateを保存します。

```bash
npm run login -- --state playwright/.auth/x-login.json
```

## Usage
```bash
npm run start -- \
  --input https://x.com/jack \
  --storage-state playwright/.auth/x-login.json \
  --browser auto \
  --max-scrolls 200 \
  --scroll-delay 1200
```

主なオプション:
- `--input`: 必須。`@username` or URL
- `--out-dir`: 保存先（デフォルト: `downloads/<username>`）
- `--max-scrolls`: 最大スクロール回数
- `--scroll-delay`: スクロール間隔(ms)
- `--max-idle-rounds`: 新規なし停止の連続回数
- `--min-scrolls`: 停止判定を始める最小スクロール回数
- `--browser`: `auto | chromium | chrome`（デフォルト `auto`）
- `--executable-path`: ブラウザ実行ファイルを明示指定
- `--cdp-url`: 起動済みChromeにCDP接続して既存ログイン状態を使う
- `--headless` / `--headed`: ブラウザ表示の有無
- `--wait-for-login`: 起動後、Enter待ちで手動ログイン可能

## Output
- 画像: `downloads/<username>/`
- 失敗ログ（あれば）: `downloads/<username>/_errors.log`

## Notes
- 対象は `https://x.com/<username>/media` 上で見える画像です。
- 利用規約・著作権・プライバシーを守って利用してください。

## Troubleshooting
- `libnspr4.so` など共有ライブラリ不足エラー:
```bash
sudo npx playwright install-deps chromium
```
- それでも起動しない場合:
`--browser chrome` または `--executable-path /path/to/chrome` を指定

- 普段使いのChromeセッションを使いたい場合（Linux例）:
```bash
# いったんChromeを完全終了してから
google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.config/google-chrome" --profile-directory=Default
```
別ターミナルで:
```bash
npm run start -- --input https://x.com/<username> --cdp-url http://127.0.0.1:9222
```
