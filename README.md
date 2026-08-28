# menes-schedule-sync

出勤スケジュール自動更新システム。第一段階として、エステ魂 (estama.jp) の管理画面から
出勤スケジュールを読み取り、共通のJSON形式に変換して `data/schedule.json` に保存する。

## セットアップ

```bash
npm install
cp .env.example .env   # ローカルで試す場合。.env は git 管理外
```

`.env`（またはGitHub Secrets）に以下を設定する。

- `ESTAMA_USERNAME`
- `ESTAMA_PASSWORD`

## 実行

```bash
node scripts/scrape-estama.js            # 今日の日付
node scripts/scrape-estama.js 2026-08-28 # 日付指定
```

結果は `data/schedule.json` に以下の形式で出力される。

```json
{
  "date": "2026-08-28",
  "schedule": [
    { "therapist": "琍々", "start": "14:00", "end": "17:00" },
    { "therapist": "舞菜", "start": "19:30", "end": "24:00" }
  ]
}
```

## 動作確認済み

実際の estama.jp 管理画面に対してログイン〜スケジュール取得〜JSON変換まで
動作確認済みです。日付は `?view=daily&week=N&days=M`（今日からのオフセット）
形式のため、今日以降の日付のみ取得できます（過去日は非対応）。

デバッグ時は `SCRAPE_DEBUG_DIR=<dir>` を設定すると、各ステップのHTML/
スクリーンショットをそのディレクトリに保存します（リポジトリには含めないこと）。

## GitHub Actions

`.github/workflows/sync-estama-schedule.yml` から手動実行（`workflow_dispatch`）できる。
リポジトリの Secrets に `ESTAMA_USERNAME` / `ESTAMA_PASSWORD` を登録すること。

## 今後の予定

- 他4サイトへの書き込み対応（次段階）
