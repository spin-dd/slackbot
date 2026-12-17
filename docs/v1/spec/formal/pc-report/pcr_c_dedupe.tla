---- MODULE pcr_c_dedupe ----
(* 陽性対照（AtMostOnce）: 同じ発言の再送を覚えない。同じ発言で課題のコメント・対応の依頼・返信が 2 回になるはず。 *)
EXTENDS pc_report
====
