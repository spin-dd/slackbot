---- MODULE pcf_c_cutearly ----
(* 陽性対照: 時間の上限を過ぎる前にも、対応中の依頼を打ち切る（F5「測る値」request.md:632・F5「状態遷移」:608 を壊す）。CutOnTime だけを検査する *)
EXTENDS pcf
====
