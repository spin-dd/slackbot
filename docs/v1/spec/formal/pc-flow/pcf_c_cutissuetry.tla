---- MODULE pcf_c_cutissuetry ----
(* 陽性対照: 起動し直したとき、時間の上限で打ち切って課題へ「打ち切った」を書けなかった依頼に、もう 1 度書こうとする（課題の「打ち切った」も 1 回だけ試み、書けなくても書き直さない。request.md:72・F5-25・F5-27 を壊す）。
   書けなかった試みなので、CutIssueOnce（書けた回数）では見えず、CutIssueTry だけが見る。CutIssueTry だけを検査する *)
EXTENDS pcf
====
