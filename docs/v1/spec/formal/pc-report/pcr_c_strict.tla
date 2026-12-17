---- MODULE pcr_c_strict ----
(* 陽性対照（StartedOnce）: 作業を始めた時刻と同じ秒を「前」に倒さない（同じ秒は続きの依頼として起動する）。 *)
EXTENDS pc_report
====
