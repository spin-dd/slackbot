---- MODULE pcr_c_nounbind ----
(* 陽性対照（BoundHasBasis）: 最初の指示が課題に書く前に失敗しても紐づけを外さない。受け付けた指示の無いスレッドが紐づいたまま残るはず。 *)
EXTENDS pc_report
====
