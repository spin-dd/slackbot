---- MODULE pcr_c_oldignore ----
(* 陽性対照（AtMostOnce）: 再起動より前の発言を起動の後に拾う。同じ発言が起動の前後で 2 回処理されるはず。 *)
EXTENDS pc_report
====
