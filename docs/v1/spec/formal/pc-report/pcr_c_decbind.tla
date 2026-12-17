---- MODULE pcr_c_decbind ----
(* 陽性対照（BoundHasBasis）: 動いている依頼で断った最初の指示でも紐づける。受け付けた指示の無いスレッドが紐づくはず。 *)
EXTENDS pc_report
====
