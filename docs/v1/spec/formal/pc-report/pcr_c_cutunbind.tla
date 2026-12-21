---- MODULE pcr_c_cutunbind ----
(* 陽性対照（CutFirstKeepsBinding）: 最初の指示が課題に書く途中で bot が止まって打ち切りになったとき、紐づけを外す（課題に書く前の失敗と同じに扱う。Q-D-108 に反する）。 *)
EXTENDS pc_report
Mut == "cutunbind"
====
