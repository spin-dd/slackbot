---- MODULE pcf_c_noreslocal ----
(* 陽性対照: local で結果のコメントを付けずに終わった実行を、すぐ失敗にしない（F2「エラー」request.md:293-294・F2-5 を壊す）。LocalNoResultFails だけを検査する *)
EXTENDS pcf
====
