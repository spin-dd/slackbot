---- MODULE cloud_o_order ----
\* 観察のモデル（本体の判定に入れない）: 作業を頼むコメントを先に付け、状態を残す前に処理が止まる順（実装の手順によっては起きる。scope.md の範囲の外の行）。
\* 周 4 の 2 回目: 本体の cloud.tla が両方の順を持つようになったので、cfg で CommentFirst を On にするだけにした（前の版は StartRun を差し替えていた）。
EXTENDS cloud
AskedIsWorking == \A m \in Msgs : run[m] # "none" => st[m] \in { "working", "done", "cut", "fail" }
====
