---- MODULE pcf_c_issuefail ----
(* 陽性対照: 課題を作れなかったのに、失敗にせず課題に書いたことにして進める（F1・F4「エラー」request.md:170・:489 を壊す）。IssueFails だけを検査する *)
EXTENDS pcf
====
