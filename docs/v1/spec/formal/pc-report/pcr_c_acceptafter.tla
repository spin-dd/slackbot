---- MODULE pcr_c_acceptafter ----
(* 陽性対照（AfterNeedsLaunch）: 承認を受け付けた時（起動の処理を始める前）に作業の後へ進める。起動の直前に読めず失敗・計画が変わって断ると、作業の後なのに起動を始めていない。 *)
EXTENDS pc_report
====
