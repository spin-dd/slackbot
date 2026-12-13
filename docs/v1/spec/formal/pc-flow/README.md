# 形式検査のモデル: PC の形の業務フロー

| 項目 | 記録 |
| --- | --- |
| 対象 | `docs/v1/spec/request.md` の「共通」の「依頼の状態」「結果のコメントの印」と F1〜F5（Q-S-002・Q-S-003・Q-S-004・Q-S-013）、決定表 3〜7・13 行目。PC の形の依頼の受け付け・順番待ち・打ち切り・bot の止まりを形式化した |
| 検査器 | TLC 2.19（`java -cp "$HOME/.local/share/formal-tools/tla2tools.jar" tlc2.TLC -workers auto`） |
| 構成の大きさ | 依頼 3 件（チャンネル c1 に新しい依頼 m1・続きの依頼 m2・新しい依頼 m3）。別のチャンネルは `pc_par` で確かめた。再送 1 回・bot の止まり 1 回まで |
| 結果 | 反例なし（`pc`・`pc_cloud`・`pc_par` で不変条件と `TerminalStable`・`Termination` が通った。結果を返した後も `claude -p` が動いている場面も確かめた） |
| 陽性対照 | `pc_c_dedup` → `IssueOnce` 違反、`pc_c_live` → `LiveAtMostOne` 違反、`pc_c_strict` → `FIFO` 違反、`pc_c_promote` → `AtMostOneRunning` 違反、`pc_c_cut` → `CutNotOnTime` 違反、`pc_c_uniq` → `CorrectAttr` 違反、`pc_c_cloudlive` → `LiveAtMostOneAll` 違反、`pc_c_donelive`（結果を返した実行の生存を数えない）→ `LiveAtMostOne` 違反、`pc_f_nodie` → `Termination` 違反。到達の確かめ `pc_reach1`〜`pc_reach5` も到達した |
| 置いた前提 | 1. Slack の発言は ID・時刻で同じかが分かり、再送は 1 回まで。2. 結果の返信の失敗は依頼の状態に効かない。3. bot が止まるとき、`受け付けた` は拾わず、`課題に書いた`・`順番待ち`・`対応中` は `打ち切った`、local の実行は止まる（止まりは 1 回まで）。4. 結果のコメントの時刻は上限の前か後かだけで見る。5. cloud（`claude --cloud`）の実行は終わりを bot が知れず、上限で打ち切る。6. 止められなかった実行はいつか止まる（公平性）。7. 結果のコメントを付けた後も `claude -p` は止まるまで生きている。8. 起動した時刻ちょうどの受け付け（F1-19）は時刻を持たないので確かめていない |
| 前回のモデル | 直して使った（2 回目のレビューのモデルの `Post` で実行の生存を落としていたのを直し、`pc_c_donelive`・`pc_reach5` を足した） |
| モデルのファイル | `pc.tla`・`pc.cfg`・`pc_cloud.tla`・`pc_cloud.cfg`・`pc_par.tla`・`pc_par.cfg` |
| 陽性対照のファイル | `pc_c_dedup.tla`・`pc_c_dedup.cfg`・`pc_c_live.tla`・`pc_c_live.cfg`・`pc_c_strict.tla`・`pc_c_strict.cfg`・`pc_c_promote.tla`・`pc_c_promote.cfg`・`pc_c_cut.tla`・`pc_c_cut.cfg`・`pc_c_uniq.tla`・`pc_c_uniq.cfg`・`pc_c_cloudlive.tla`・`pc_c_cloudlive.cfg`・`pc_c_donelive.tla`・`pc_c_donelive.cfg`・`pc_f_nodie.tla`・`pc_f_nodie.cfg`・`pc_reach1.tla`・`pc_reach1.cfg`・`pc_reach2.tla`・`pc_reach2.cfg`・`pc_reach3.tla`・`pc_reach3.cfg`・`pc_reach4.tla`・`pc_reach4.cfg`・`pc_reach5.tla`・`pc_reach5.cfg` |
| 図の対応のファイル | `view.json` |
| 状態遷移図のファイル | `statechart.md` |
| 検査の重さ | `pc.tla` 167,906 状態・9 秒、`pc_cloud.tla` 638,058 状態・28 秒、`pc_par.tla` 381,484 状態・21 秒、`pc_c_dedup.tla` 60 状態・0 秒、`pc_c_live.tla` 716 状態・0 秒、`pc_c_strict.tla` 4,068 状態・0 秒、`pc_c_promote.tla` 527 状態・0 秒、`pc_c_cut.tla` 170 状態・0 秒、`pc_c_uniq.tla` 5,271 状態・0 秒、`pc_c_cloudlive.tla` 736 状態・0 秒、`pc_c_donelive.tla` 836 状態・0 秒、`pc_f_nodie.tla` 151,061 状態・3 秒、`pc_reach1.tla` 66,800 状態・0 秒、`pc_reach2.tla` 695 状態・0 秒、`pc_reach3.tla` 1,319 状態・0 秒、`pc_reach4.tla` 2,361 状態・0 秒、`pc_reach5.tla` 1,369 状態・0 秒 |
| 残した回 | v1・2026-12-12・狭いパス |
