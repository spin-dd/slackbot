---- MODULE pcr_c_ltonce ----
(* 陽性対照（StartedOnce）: bot を起動し直すと作業を始めた時刻を忘れ、前に書かれた承認の言葉だけの指示を続きの依頼にする。 *)
EXTENDS pc_report
====
