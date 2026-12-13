# 形式検査のモデル: PC の形の業務フロー

| 項目 | 記録 |
| --- | --- |
| 対象 | `docs/v1/spec/request.md` の「共通」の「依頼の状態」（届いた順・先に届いた受け付けた・課題に書いたの依頼を追い越さない。RT7）と F4（起動前の発言。RT8）・F5（時間の上限での打ち切り・止める手段を作らない——Q-S-038 暫定）、bot の停止で打ち切った文（RT16）、決定表 3〜7・13 行目。PC の形のチャンネルごとの順番待ち・時間の上限での打ち切り・結果を返した後も止まらない実行・bot の停止と起動し直しを形式化した |
| 検査器 | TLC 2.19（`java -cp "$HOME/.local/share/formal-tools/tla2tools.jar" tlc2.TLC`） |
| 構成の大きさ | 1 チャンネルに依頼 3 件（m1・m2・m3）。別のチャンネルは `pc_par`、cloud のチャンネルは `pc_cloud`、結果を返した後も止まらない実行がある場面は `pc_hung` |
| 結果 | 反例なし（本体 4 本 `pc`・`pc_cloud`・`pc_par`・`pc_hung` で不変条件と `TerminalStable`・`Termination` が通った） |
| 陽性対照 | `pc_c_cloudlive` → `LiveAtMostOneAll` 違反、`pc_c_cut` → `CutNotOnTime` 違反、`pc_c_dedup` → `IssueOnce` 違反、`pc_c_donelive` → `LiveAtMostOne` 違反、`pc_c_live` → `LiveAtMostOne` 違反、`pc_c_promote` → `AtMostOneRunning` 違反、`pc_c_strict` → `FIFO` 違反、`pc_c_uniq` → `CorrectAttr` 違反、`pc_c_arrival`（届いた順の規則を外す）→ `FIFO` 違反、`pc_f_nodie` → Temporal 違反、`pc_f_noreap` → Deadlock。到達の確かめ `pc_reach1`〜`pc_reach8` も到達した（7 は先の依頼を待つ、8 は先の依頼が失敗した後に次が動く） |
| 置いた前提 | 前回の前提を `request.md:30-57`・`138-150`・`468-495` で確かめ直した。利用者が止める手段は無い（Q-S-038）。ローカルの実行の停止と F4 の起動前の発言は失った依頼として扱った。停止で打ち切った文を課題に書くこと（RT16）はモデルに入れていない。起動した時刻ちょうどの発言は時刻を持たないので確かめていない |
| 前回のモデル | 直さず使った（狭いパス。2 回目のレビューで届いた順の印 `Arrival` と順番待ちに入る前の待ち `Pend` を足したモデルのまま。F5 の止められなかったときの終わりの状態は `Cut` と合う） |
| モデルのファイル | `pc.tla`・`pc.cfg`・`pc_cloud.tla`・`pc_cloud.cfg`・`pc_par.tla`・`pc_par.cfg`・`pc_hung.tla`・`pc_hung.cfg` |
| 陽性対照のファイル | `pc_c_cloudlive.tla`・`pc_c_cloudlive.cfg`・`pc_c_cut.tla`・`pc_c_cut.cfg`・`pc_c_dedup.tla`・`pc_c_dedup.cfg`・`pc_c_donelive.tla`・`pc_c_donelive.cfg`・`pc_c_live.tla`・`pc_c_live.cfg`・`pc_c_promote.tla`・`pc_c_promote.cfg`・`pc_c_strict.tla`・`pc_c_strict.cfg`・`pc_c_uniq.tla`・`pc_c_uniq.cfg`・`pc_c_arrival.tla`・`pc_c_arrival.cfg`・`pc_f_nodie.tla`・`pc_f_nodie.cfg`・`pc_f_noreap.tla`・`pc_f_noreap.cfg`・`pc_reach1.tla`・`pc_reach1.cfg`・`pc_reach2.tla`・`pc_reach2.cfg`・`pc_reach3.tla`・`pc_reach3.cfg`・`pc_reach4.tla`・`pc_reach4.cfg`・`pc_reach5.tla`・`pc_reach5.cfg`・`pc_reach6.tla`・`pc_reach6.cfg`・`pc_reach7.tla`・`pc_reach7.cfg`・`pc_reach8.tla`・`pc_reach8.cfg` |
| 図の対応のファイル | `view.json` |
| 検査の重さ | `pc.tla` 217534 状態・9 秒、`pc_cloud.tla` 792394 状態・30 秒、`pc_par.tla` 1352702 状態・56 秒、`pc_hung.tla` 164192 状態・8 秒、`pc_c_cloudlive.tla` 1191 状態・0 秒、`pc_c_cut.tla` 159 状態・0 秒、`pc_c_dedup.tla` 75 状態・0 秒、`pc_c_donelive.tla` 1457 状態・0 秒、`pc_c_live.tla` 1320 状態・0 秒、`pc_c_promote.tla` 940 状態・0 秒、`pc_c_strict.tla` 758 状態・0 秒、`pc_c_uniq.tla` 7626 状態・0 秒、`pc_c_arrival.tla` 100 状態・0 秒、`pc_f_nodie.tla` 130957 状態・3 秒、`pc_f_noreap.tla` 4602 状態・0 秒、`pc_reach1.tla` 103750 状態・0 秒、`pc_reach2.tla` 465 状態・0 秒、`pc_reach3.tla` 1653 状態・0 秒、`pc_reach4.tla` 2399 状態・0 秒、`pc_reach5.tla` 1700 状態・0 秒、`pc_reach6.tla` 701 状態・0 秒、`pc_reach7.tla` 98 状態・0 秒、`pc_reach8.tla` 212 状態・0 秒 |
| 残した回 | v1・2026-12-13・周 2 の狭いパス（モデルは 2 回目のレビューのものと同じ。検査の重さは 2 回目の記録——狭いパスの報告は `pc_reach2`〜`pc_reach8` の状態数を持たない） |
