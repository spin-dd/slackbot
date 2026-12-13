# 形式検査のモデル: PC の形の業務フロー

| 項目 | 記録 |
| --- | --- |
| 対象 | `docs/v1/spec/request.md` の「共通」の「依頼の状態」（届いた順・先に届いた受け付けた・課題に書いたの依頼を追い越さない。RT7）と F4（起動前の発言。RT8）・F5（時間の上限での打ち切り・止める手段を作らない——Q-S-038 暫定）、bot の停止で打ち切った文（RT16）、決定表 3〜7・13 行目。PC の形のチャンネルごとの順番待ち・時間の上限での打ち切り・結果を返した後も止まらない実行・bot の停止と起動し直しを形式化した |
| 検査器 | TLC 2.19（`java -cp "$HOME/.local/share/formal-tools/tla2tools.jar" tlc2.TLC`） |
| 構成の大きさ | 1 チャンネルに依頼 3 件（m1・m2・m3）。別のチャンネルは `pc_par`、cloud のチャンネルは `pc_cloud`、結果を返した後も止まらない実行がある場面は `pc_hung` |
| 結果 | 反例なし（本体 4 本 `pc`・`pc_cloud`・`pc_par`・`pc_hung` で不変条件と `TerminalStable`・`Termination` が通った） |
| 陽性対照 | `pc_c_cloudlive` → `LiveAtMostOneAll` 違反、`pc_c_cut` → `CutNotOnTime` 違反、`pc_c_dedup` → `IssueOnce` 違反、`pc_c_donelive` → `LiveAtMostOne` 違反、`pc_c_live` → `LiveAtMostOne` 違反、`pc_c_promote` → `AtMostOneRunning` 違反、`pc_c_strict` → `FIFO` 違反、`pc_c_uniq` → `CorrectAttr` 違反、`pc_c_arrival`（届いた順の規則を外す）→ `FIFO` 違反、`pc_f_nodie` → Temporal 違反、`pc_f_noreap` → Deadlock。到達の確かめ `pc_reach1`〜`pc_reach8` も到達した（7 は先の依頼を待つ、8 は先の依頼が失敗した後に次が動く） |
| 置いた前提 | 前回の前提を `request.md:30-57`・`138-150`・`468-505` で確かめ直した。利用者が止める手段は無い（Q-S-038）。ローカルの実行の停止と F4 の起動前の発言は失った依頼として扱った。停止で打ち切った文を課題に書くこと（RT16）はモデルに入れていない。起動した時刻ちょうどの発言は時刻を持たないので確かめていない。F5 の「止められなかった」は終わりの状態の `打ち切った` で終わり（request.md:489）、`Cut` で止められなかった実行が残る分岐と合う。request.md:505 の「止まったと確かめられるまで次を進めない」は `GuardLive` が写す。決定表 7 行目の追記は文言だけで状態を変えない |
| 前回のモデル | 直さず使った（周 3 の 1 回目。周 2 の狭いパスのモデルのまま） |
| モデルのファイル | `pc.tla`・`pc.cfg`・`pc_cloud.tla`・`pc_cloud.cfg`・`pc_par.tla`・`pc_par.cfg`・`pc_hung.tla`・`pc_hung.cfg` |
| 陽性対照のファイル | `pc_c_cloudlive.tla`・`pc_c_cloudlive.cfg`・`pc_c_cut.tla`・`pc_c_cut.cfg`・`pc_c_dedup.tla`・`pc_c_dedup.cfg`・`pc_c_donelive.tla`・`pc_c_donelive.cfg`・`pc_c_live.tla`・`pc_c_live.cfg`・`pc_c_promote.tla`・`pc_c_promote.cfg`・`pc_c_strict.tla`・`pc_c_strict.cfg`・`pc_c_uniq.tla`・`pc_c_uniq.cfg`・`pc_c_arrival.tla`・`pc_c_arrival.cfg`・`pc_f_nodie.tla`・`pc_f_nodie.cfg`・`pc_f_noreap.tla`・`pc_f_noreap.cfg`・`pc_reach1.tla`・`pc_reach1.cfg`・`pc_reach2.tla`・`pc_reach2.cfg`・`pc_reach3.tla`・`pc_reach3.cfg`・`pc_reach4.tla`・`pc_reach4.cfg`・`pc_reach5.tla`・`pc_reach5.cfg`・`pc_reach6.tla`・`pc_reach6.cfg`・`pc_reach7.tla`・`pc_reach7.cfg`・`pc_reach8.tla`・`pc_reach8.cfg` |
| 図の対応のファイル | `view.json` |
| 検査の重さ | `pc.tla` 217534 状態・11.1 秒、`pc_cloud.tla` 792394 状態・33.4 秒、`pc_par.tla` 1352702 状態・61.9 秒、`pc_hung.tla` 164192 状態・9.4 秒、`pc_c_cloudlive.tla` 1984 状態・1.2 秒、`pc_c_cut.tla` 129 状態・0.9 秒、`pc_c_dedup.tla` 79 状態・0.9 秒、`pc_c_donelive.tla` 1830 状態・1.3 秒、`pc_c_live.tla` 1725 状態・1.3 秒、`pc_c_promote.tla` 837 状態・1.3 秒、`pc_c_strict.tla` 853 状態・1.2 秒、`pc_c_uniq.tla` 7542 状態・1.2 秒、`pc_c_arrival.tla` 95 状態・0.9 秒、`pc_f_nodie.tla` 134959 状態・4.2 秒、`pc_f_noreap.tla` 4067 状態・1.2 秒、`pc_reach1.tla` 107075 状態・1.3 秒、`pc_reach2.tla` 535 状態・0.8 秒、`pc_reach3.tla` 2221 状態・0.9 秒、`pc_reach4.tla` 2568 状態・0.9 秒、`pc_reach5.tla` 1516 状態・0.8 秒、`pc_reach6.tla` 825 状態・0.8 秒、`pc_reach7.tla` 99 状態・0.8 秒、`pc_reach8.tla` 238 状態・1.0 秒 |
| 残した回 | v1・2026-12-13・周 3 の 1 回目のレビュー |
